const { getSupabaseAdmin } = require('./auth');
const { queueVerifiedPaymentAccesses } = require('./code-access');
const { sendPaymentEmail } = require('./payment-email');
const { normalizeRegistrationDiscovery } = require('./registration-discovery');
const { claimPaidReferral } = require('./referral-code');
const { normalizeContractRegistrationDetails } = require('./contract-registration-details');
const { normalizeContractPurchaseSnapshot } = require('./contract-purchase-snapshot');

function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function nextMonthlyCharge(fromDate = new Date(), anchorDay) {
    const next = new Date(fromDate);
    if (!Number.isFinite(next.getTime())) throw new Error('INVALID_INSTALLMENT_DATE');
    const day = Math.min(31, Math.max(1, Number(anchorDay) || next.getUTCDate()));
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
    next.setUTCDate(Math.min(day, lastDay));
    return next.toISOString();
}

async function loadMatchedInstallmentPlan(supabase, payment) {
    const { planReference, paymentReference, installmentNumber } = payment;
    const isRegistration = payment.source === 'registration';
    const isInstallment = payment.source === 'installment_payment'
        || (isRegistration && (payment.installments || planReference || installmentNumber));
    if (!isInstallment) return null;
    const intentId = /^pi_[a-zA-Z0-9_]+$/;
    const correctReference = isRegistration
        ? installmentNumber === 1 && paymentReference === planReference
        : installmentNumber > 1 && paymentReference !== planReference;
    if (payment.currency !== 'eur' || !intentId.test(planReference) || !intentId.test(paymentReference)
        || !Number.isInteger(installmentNumber) || !correctReference) {
        throw new Error('INSTALLMENT_PAYMENT_MISMATCH');
    }
    const { data: plan, error: planError } = await supabase
        .from('installment_plans')
        .select('*')
        .eq('initial_payment_intent_id', planReference)
        .maybeSingle();
    if (planError) throw planError;
    const expectedCents = plan?.installment_amounts_cents?.[installmentNumber - 1];
    if (!plan || payment.email !== normalizeEmail(plan.user_email) || payment.packId !== plan.pack_id
        || !payment.stripeCustomerId || payment.stripeCustomerId !== plan.stripe_customer_id
        || payment.installments !== plan.installment_count || installmentNumber > plan.installment_count
        || !Number.isSafeInteger(expectedCents) || expectedCents <= 0 || payment.amount !== expectedCents / 100) {
        throw new Error('INSTALLMENT_PAYMENT_MISMATCH');
    }
    return plan;
}

async function advanceInstallmentPlan(supabase, payment) {
    const plan = await loadMatchedInstallmentPlan(supabase, payment);
    const { installmentNumber } = payment;
    if (!plan || Number(plan.paid_installments || 0) >= installmentNumber) return;
    if (installmentNumber !== Number(plan.paid_installments || 0) + 1) {
        throw new Error('INSTALLMENT_SEQUENCE_ERROR');
    }

    const completed = installmentNumber >= Number(plan.installment_count);
    const dueBase = plan.next_charge_at ? new Date(plan.next_charge_at) : new Date();
    const anchor = plan.created_at ? new Date(plan.created_at).getUTCDate() : dueBase.getUTCDate();
    const cancelled = plan.status === 'cancelled';
    const update = {
        paid_installments: installmentNumber,
        stripe_payment_method_id: payment.stripePaymentMethodId || plan.stripe_payment_method_id,
        status: cancelled ? 'cancelled' : completed ? 'completed' : 'active',
        next_charge_at: completed || cancelled ? null : nextMonthlyCharge(dueBase, anchor),
        last_error: null,
        updated_at: new Date().toISOString()
    };
    const { data: updatedPlan, error: updateError } = await supabase
        .from('installment_plans')
        .update(update)
        .eq('id', plan.id)
        .eq('paid_installments', plan.paid_installments)
        .eq('status', plan.status)
        .select('id')
        .maybeSingle();
    if (updateError) throw updateError;
    if (!updatedPlan) throw new Error('INSTALLMENT_PLAN_CHANGED');
}

async function ensureRegistrationAccount(supabase, payment) {
    const { data: pending, error: pendingError } = await supabase
        .from('pending_registrations')
        .select('*')
        .eq('stripe_payment_intent_id', payment.paymentReference)
        .maybeSingle();
    if (pendingError) throw pendingError;
    if (!pending) throw new Error('PENDING_REGISTRATION_NOT_FOUND');

    const profile = pending.profile || {};
    let contractDetails = normalizeContractRegistrationDetails(profile);
    const intake = profile.contract_student_details?.contract_intake;
    if (intake?.source === 'student_registration' && intake?.version === 1) {
        contractDetails = require('./contract-registration-details').studentRegistrationQualification(contractDetails);
    }
    contractDetails = require('./public-form-consent').preserveRegistrationCommunicationPreferences(contractDetails, profile);
    const termsAcceptance = require('./contract-cgv').acceptedTermsSnapshot(profile.contract_student_details?.terms_acceptance);
    if (termsAcceptance) contractDetails.terms_acceptance = termsAcceptance;
    const purchaseSnapshot = normalizeContractPurchaseSnapshot(profile.contract_purchase_snapshot);
    const discovery = normalizeRegistrationDiscovery(profile);
    const { data: currentUser, error: currentError } = await supabase
        .from('users')
        .select('id,forfait,hours_goal,lesson_unit_minutes,transmission_type,active_lesson_contract_id')
        .ilike('email', pending.user_email.replace(/[\\%_]/g, '\\$&'))
        .maybeSingle();
    if (currentError) throw currentError;

    const userPayload = {
        prenom: profile.prenom,
        nom: profile.nom,
        email: pending.user_email,
        telephone: profile.telephone,
        date_nais: profile.date_nais,
        adresse: profile.adresse,
        code_postal: profile.code_postal,
        ville: profile.ville,
        numero_neph: profile.numero_neph,
        contract_student_details: contractDetails,
        contract_purchase_snapshot: purchaseSnapshot,
        password_hash: profile.password_hash,
        forfait: pending.pack,
        hours_goal: Math.max(Number(currentUser?.hours_goal || 0), Number(pending.hours_purchased || 0)),
        transmission_type: pending.transmission_type,
        lesson_unit_minutes: pending.lesson_unit_minutes || profile.lesson_unit_minutes || 45
    };
    // Replayed webhooks must not reset a later password, profile, balance or lesson format.
    const { data: activation, error: userError } = await supabase.rpc('activate_pending_registration_account', {
        p_reference: payment.paymentReference, p_data: userPayload,
        p_paid_amount: payment.amount, p_provider: payment.paymentMethod || 'stripe'
    });
    if (userError) throw userError;
    if (activation?.state === 'review_required') {
        const error = new Error('REGISTRATION_SUPERSEDED'); error.code = error.message; throw error;
    }
    if (activation?.state === 'already_recorded') return;
    if (activation?.state !== 'activated') throw new Error('INVALID_REGISTRATION_ACTIVATION');

    // A registration can be paid after a provisional account has already been
    // created. Complete only a missing format on the exact new paid pack. Do
    // not rewrite a legacy/current contract or any historical lesson record.
    const sameNewPack = String(currentUser?.forfait || '').trim() === String(pending.pack || '').trim()
        && String(pending.pack || '').startsWith('tarif-');
    const canCompleteProvisionalProfile = currentUser
        && currentUser.active_lesson_contract_id == null
        && ![45, 120].includes(Number(currentUser.lesson_unit_minutes))
        && sameNewPack;
    if (canCompleteProvisionalProfile) {
        const { error: formatError } = await supabase.from('users').update({
            lesson_unit_minutes: userPayload.lesson_unit_minutes,
            transmission_type: currentUser.transmission_type || pending.transmission_type
        }).eq('id', currentUser.id).is('lesson_unit_minutes', null).is('active_lesson_contract_id', null);
        if (formatError) throw formatError;
    }

    const notification = {
        ...discovery,
        user_email: pending.user_email,
        user_name: `${profile.prenom || ''} ${profile.nom || ''}`.trim(),
        user_prenom: profile.prenom,
        user_nom: profile.nom,
        user_telephone: profile.telephone,
        user_date_naissance: profile.date_nais,
        user_adresse: profile.adresse,
        user_code_postal: profile.code_postal,
        user_ville: profile.ville,
        numero_neph: profile.numero_neph,
        contract_student_details: contractDetails,
        contract_purchase_snapshot: purchaseSnapshot,
        pack: pending.pack,
        pack_label: pending.pack_label,
        hours_purchased: pending.hours_purchased,
        lesson_unit_minutes: userPayload.lesson_unit_minutes,
        amount_paid: payment.amount,
        transmission_type: pending.transmission_type,
        payment_method: payment.paymentMethod,
        stripe_payment_intent_id: payment.paymentReference
    };
    notification.code_obtained = profile.code_obtained === true;

    if (payment.documents && Object.keys(payment.documents).length > 0) {
        notification.documents = payment.documents;
        notification.documents_count = Object.keys(payment.documents).length;
    }

    if (profile.referral_code && Number(pending.hours_purchased) > 0) {
        const claimedCode = await claimPaidReferral(supabase, {
            code: profile.referral_code, email: pending.user_email, name: notification.user_name
        });
        if (claimedCode) notification.referral_code = claimedCode;
    }
    const { data: existingNotification, error: notificationLookupError } = await supabase
        .from('inscription_notifications')
        .select('id,status')
        .eq('stripe_payment_intent_id', payment.paymentReference)
        .maybeSingle();
    if (notificationLookupError) throw notificationLookupError;

    const enrichments = {
        ...discovery,
        ...(notification.referral_code ? { referral_code: notification.referral_code } : {}),
        ...(payment.documents && Object.keys(payment.documents).length
            ? { documents: notification.documents, documents_count: notification.documents_count } : {})
    };
    const existingNotificationUpdate = {
        code_obtained: notification.code_obtained,
        ...(enrichments || {}),
        ...(canCompleteProvisionalProfile ? { lesson_unit_minutes: userPayload.lesson_unit_minutes } : {})
    };
    let notificationToApprove = null;
    if (existingNotification && Object.keys(existingNotificationUpdate).length) {
        let notificationUpdateQuery = supabase
            .from('inscription_notifications')
            .update(existingNotificationUpdate)
            .eq('id', existingNotification.id);
        const { error: notificationUpdateError } = await notificationUpdateQuery;
        if (notificationUpdateError) throw notificationUpdateError;
        if (existingNotification.status === 'pending'
            || (existingNotification.status === 'approved' && notification.referral_code)) notificationToApprove = existingNotification.id;
    } else if (!existingNotification) {
        const { data: insertedNotification, error: notificationInsertError } = await supabase
            .from('inscription_notifications')
            .insert({ ...notification, status: 'pending' })
            .select('id,status')
            .maybeSingle();

        if (notificationInsertError?.code === '23505' && Object.keys(enrichments).length) {
            // The webhook and browser finalization can arrive together. A retry must
            // enrich the existing row without resetting an admin decision to pending.
            const { error: notificationRetryError } = await supabase
                .from('inscription_notifications')
                .update(enrichments)
                .eq('stripe_payment_intent_id', payment.paymentReference);
            if (notificationRetryError) throw notificationRetryError;
        } else if (notificationInsertError && notificationInsertError.code !== '23505') {
            throw notificationInsertError;
        } else if (insertedNotification?.id) {
            notificationToApprove = insertedNotification.id;
        }
    }

    if (!notificationToApprove) {
        const { data: pendingNotification, error: pendingNotificationError } = await supabase
            .from('inscription_notifications')
            .select('id,status')
            .eq('stripe_payment_intent_id', payment.paymentReference)
            .maybeSingle();
        if (pendingNotificationError) throw pendingNotificationError;
        if (pendingNotification?.status === 'pending'
            || (pendingNotification?.status === 'approved' && notification.referral_code)) notificationToApprove = pendingNotification.id;
    }

    if (notificationToApprove) {
        const { error: approvalError } = await supabase.rpc('decide_registration', {
            p_notification_id: String(notificationToApprove),
            p_decision: 'approved',
            p_rejection_message: '',
            p_reviewed_by: payment.paymentMethod === 'paypal' ? 'paypal-payment' : 'stripe-payment'
        });
        if (approvalError) throw approvalError;
    }

    payment.studentName = notification.user_name;
    payment.packId = pending.pack;
    payment.packLabel = pending.pack_label;
    payment.hours = Number(pending.hours_purchased || 0);
    payment.transmission = pending.transmission_type;
}

async function queueRegistrationCodeAccess(supabase, paymentReference) {
    const { data: notification, error } = await supabase
        .from('inscription_notifications')
        .select('id,user_email,user_name,user_prenom,user_nom,pack,amount_paid,payment_method,stripe_payment_intent_id,created_at,code_obtained,status')
        .eq('stripe_payment_intent_id', paymentReference)
        .maybeSingle();
    if (error) throw error;
    if (!notification) return;
    await queueVerifiedPaymentAccesses(supabase, [notification]);
}

async function sendInvoiceIfNeeded(supabase, paymentReference, hoursAvailable, { invoiceId } = {}) {
    const { data: invoice, error } = await supabase
        .from('invoices')
        .select('*')
        .eq(invoiceId ? 'id' : 'stripe_payment_intent_id', invoiceId || paymentReference)
        .maybeSingle();
    if (error) throw error;
    if (!invoice || invoice.confirmation_email_sent) return invoice;

    const staleClaim = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const claimedAt = new Date().toISOString();
    const { data: claimedInvoice, error: claimError } = await supabase
        .from('invoices')
        .update({ confirmation_email_claimed_at: claimedAt })
        .eq('id', invoice.id)
        .eq('confirmation_email_sent', false)
        .or(`confirmation_email_claimed_at.is.null,confirmation_email_claimed_at.lt.${staleClaim}`)
        .select('*')
        .maybeSingle();
    if (claimError) throw claimError;
    if (!claimedInvoice) return invoice;

    try {
        await sendPaymentEmail(claimedInvoice, hoursAvailable, { db: supabase });
        const { error: updateError } = await supabase
            .from('invoices')
            .update({
                confirmation_email_sent: true,
                confirmation_email_sent_at: new Date().toISOString(),
                confirmation_email_claimed_at: null
            })
            .eq('id', claimedInvoice.id);
        if (updateError) throw updateError;
        return claimedInvoice;
    } catch (emailError) {
        await supabase
            .from('invoices')
            .update({ confirmation_email_claimed_at: null })
            .eq('id', claimedInvoice.id)
            .eq('confirmation_email_claimed_at', claimedAt);
        throw emailError;
    }
}

async function processSuccessfulPayment(input) {
    const supabase = getSupabaseAdmin();
    const payment = {
        eventId: String(input.eventId || `manual:${input.paymentReference}`),
        paymentReference: String(input.paymentReference || ''),
        email: normalizeEmail(input.email),
        amount: Number(input.amount || 0),
        currency: String(input.currency || ''),
        source: String(input.source || 'student_pack'),
        contractId: input.contractId || null,
        lessonUnitMinutes: Number(input.lessonUnitMinutes || 0) || null,
        packId: String(input.packId || 'heures-conduite'),
        packLabel: String(input.packLabel || input.packId || 'Paiement Auto-Ecole Breteuil'),
        hours: Number(input.hours || 0),
        transmission: input.transmission === 'auto' ? 'auto' : 'manual',
        paymentMethod: String(input.paymentMethod || 'stripe'),
        installments: Number(input.installments || 0) || null,
        studentName: String(input.studentName || ''),
        documents: input.documents || null,
        planReference: String(input.planReference || ''),
        installmentNumber: Number(input.installmentNumber || 0),
        stripeCustomerId: String(input.stripeCustomerId || ''),
        stripePaymentMethodId: String(input.stripePaymentMethodId || ''),
        expressRequestId: String(input.expressRequestId || '')
    };
    if (!payment.paymentReference || !payment.email || !Number.isFinite(payment.amount) || payment.amount <= 0) {
        throw new Error('INVALID_PAYMENT_DATA');
    }

    const installmentPlan = await loadMatchedInstallmentPlan(supabase, payment);
    if (payment.source === 'registration') await ensureRegistrationAccount(supabase, payment);

    const boundTopup = ['student_pack','additional_hours'].includes(payment.source) && payment.hours > 0;
    const paymentArgs = {
        p_event_id: payment.eventId,
        p_payment_reference: payment.paymentReference,
        p_user_email: payment.email,
        p_student_name: payment.studentName || payment.email,
        p_amount: payment.amount,
        p_source: payment.source,
        p_pack_id: payment.packId,
        p_pack_label: payment.packLabel,
        p_hours: payment.hours,
        p_transmission: payment.transmission,
        p_payment_method: payment.paymentMethod,
        p_installments_count: payment.installments,
        ...(['registration', 'installment_payment'].includes(payment.source) && payment.planReference && payment.installmentNumber > 0 ? {
            p_installment_plan_reference: payment.planReference,
            p_installment_number: payment.installmentNumber
        } : {})
    };
    const { data: rpcResult, error: rpcError } = boundTopup
        ? await supabase.rpc('record_contract_topup', { p_payment: { ...paymentArgs, contract_id: payment.contractId, lesson_unit_minutes: payment.lessonUnitMinutes } })
        : await supabase.rpc('record_successful_payment', paymentArgs);
    if (rpcError) throw rpcError;
    await require('./express-approval').markApprovalPaid(supabase, payment.expressRequestId, payment.packId, payment.email, payment.paymentReference);

    const hoursAvailable = Number(rpcResult?.hours_available ?? payment.hours);
    if (payment.source === 'registration') {
        await queueRegistrationCodeAccess(supabase, payment.paymentReference).catch((error) => {
            // Payment remains valid if this secondary notification fails. The admin
            // listing rebuilds any missing pending access from verified payments.
            console.error('code access notification:', error.message);
        });
    }
    if (installmentPlan) await advanceInstallmentPlan(supabase, payment);
    await sendInvoiceIfNeeded(supabase, payment.paymentReference, hoursAvailable).catch((error) => {
        console.error('payment confirmation email:', error.message);
    });
    return rpcResult || { ok: true, hours_available: hoursAvailable };
}

module.exports = { processSuccessfulPayment, sendInvoiceIfNeeded, _test: { nextMonthlyCharge, advanceInstallmentPlan, ensureRegistrationAccount } };

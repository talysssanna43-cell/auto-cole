const {
    assertSessionActive,
    getBearerToken,
    getEnv,
    getSupabaseAdmin,
    hashPassword,
    verifySession
} = require('./_lib/auth');
const { getHourlyPriceCents, getOfficialHours, getPackDefinition, getPurchaseBaseAmount, normalizeTransmission, isExpressPack, isExpressEligible } = require('./_lib/catalog');
const { sendDecisionEmail } = require('./_lib/decision-email');
const { includesCodeAccess, oneYearAfter } = require('./_lib/code-access');
const { sanitizeDocuments } = require('./_lib/documents');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { randomUUID } = require('node:crypto');
const { normalizeRegistrationDiscovery, assertRegistrationDiscoveryStorage, registrationDiscoveryResponse } = require('./_lib/registration-discovery');
const { assertContractRegistrationDetails, isCategoryBRegistration } = require('./_lib/contract-registration-details');
const { buildContractPurchaseSnapshot } = require('./_lib/contract-purchase-snapshot');
const { normalizeRegistrationNeph } = require('./_lib/registration-neph');
const { assertCashRegistrationInput, assertAgencyReceiptReference, cashInstallmentErrorResponse, publicCashPlan } = require('./_lib/agency-cash-installments');
const { contractFramework, needsContractReview } = require('./_lib/contract-framework');
const { PROFESSIONAL_PAYMENT_SCHEDULE_VERSION, professionalPaymentSchedule } = require('./_lib/professional-training-contract');

function text(value, maxLength = 200) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, maxLength);
}

function email(value) {
    return text(value, 254).toLowerCase();
}

function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function normalizeGenre(value) {
    return ['homme', 'femme', 'autre'].includes(value) ? value : null;
}

const adjustableRegistrationPack = /^tarif-(?:chill|premium|accelere|aac|supervisee)(?:-auto)?(?:-accelere)?-\d+$/;

function packDetails(packId, submittedHours, submittedTransmission) {
    const id = text(packId, 80);
    const transmission = normalizeTransmission(submittedTransmission);
    if (id === 'heures-conduite') {
        const hours = Number(submittedHours);
        if (!Number.isInteger(hours) || hours < 1 || hours > 40) throw new Error('INVALID_HOURS');
        return { id, hours, transmission };
    }

    const pack = getPackDefinition(id);
    if (!pack) throw new Error('INVALID_PACK');
    if (pack.transmissions && !pack.transmissions.includes(transmission)) throw new Error('INVALID_TRANSMISSION');
    return { id, hours: pack.hours, transmission };
}

function packAmountEuros(packId, hours, transmission) {
    if (packId === 'heures-conduite') {
        return (hours * getHourlyPriceCents(transmission)) / 100;
    }
    const pack = getPackDefinition(packId);
    return Number(pack?.amounts?.[0] || 0) / 100;
}

async function createAdminInvoice(supabase, profile, details) {
    const amount = profile.contract_purchase_snapshot.total_due_cents / 100;
    if (!amount || amount <= 0) return null;

    let invoiceNumber = null;
    const { data: generatedNumber, error: numberError } = await supabase.rpc('generate_invoice_number');
    if (!numberError && generatedNumber) {
        invoiceNumber = generatedNumber;
    } else {
        invoiceNumber = `FACT-ADMIN-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    }

    const invoice = {
        invoice_number: invoiceNumber,
        user_email: profile.email,
        student_name: `${profile.prenom} ${profile.nom}`.trim(),
        amount,
        payment_method: 'admin',
        description: `Forfait ${profile.pack_label || details.id}`,
        forfait: details.id,
        hours_purchased: details.hours,
        payment_date: new Date().toISOString(),
        lesson_unit_minutes: profile.lesson_unit_minutes,
        ...(details.customCourseCount ? { pack_total_courses: details.hours } : {})
    };

    const { data, error } = await supabase
        .from('invoices')
        .insert(invoice)
        .select()
        .single();

    if (!error) return data;
    if (!/lesson_unit_minutes/i.test(error.message || '')) throw error;

    const retryInvoice = { ...invoice };
    delete retryInvoice.lesson_unit_minutes;
    const retry = await supabase
        .from('invoices')
        .insert(retryInvoice)
        .select()
        .single();
    if (retry.error) throw retry.error;
    return retry.data;
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    let accountCreated = false;
    let stage = 'validation';
    const requestId = randomUUID();
    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        await assertSessionActive(session, getSupabaseAdmin());

        const body = parseJsonBody(event);
        if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });

        const studentEmail = email(body.email);
        const password = String(body.password || '');
        if (!isValidEmail(studentEmail) || !text(body.prenom, 100) || !text(body.nom, 100) || !text(body.telephone, 30)) {
            return response(400, { ok: false, error: 'INVALID_STUDENT_DATA' });
        }
        if (password.length < 8 || password.length > 128) {
            return response(400, { ok: false, error: 'INVALID_PASSWORD' });
        }
        const birthDate = text(body.dateNaissance, 20);
        if (birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)
            || !Number.isFinite(Date.parse(birthDate))
            || new Date(birthDate).toISOString().slice(0, 10) !== birthDate
            || birthDate > new Date().toISOString().slice(0, 10))) {
            return response(400, { ok: false, error: 'INVALID_BIRTH_DATE' });
        }
        const codeObtained = String(body.codeObtained || 'non').trim().toLowerCase();
        if (!['oui', 'non'].includes(codeObtained)) {
            return response(400, { ok: false, error: 'CODE_STATUS_REQUIRED' });
        }

        const details = packDetails(body.pack, body.hours_purchased, body.transmission_type);
        if (Object.hasOwn(body, 'custom_course_count')) {
            const count = body.custom_course_count;
            if (!adjustableRegistrationPack.test(details.id) || details.hours <= 0) {
                return response(400, { ok: false, error: 'CUSTOM_COURSES_NOT_AVAILABLE', message: 'Ce forfait ne permet pas un nombre de cours personnalisé.' });
            }
            if (!Number.isSafeInteger(count) || count < 1 || count > 40 || count !== body.hours_purchased || count === details.hours) {
                return response(400, { ok: false, error: 'INVALID_CUSTOM_COURSES', message: 'Indique entre 1 et 40 cours de 45 minutes, avec un volume différent de celui du catalogue.' });
            }
            if (body.keep_catalog_price_confirmed !== true) {
                return response(400, { ok: false, error: 'CUSTOM_COURSES_PRICE_CONFIRMATION_REQUIRED', message: 'Confirme le nombre de cours et le maintien du prix du forfait.' });
            }
            details.hours = count;
            details.customCourseCount = count;
        }
        const completed = Number(body.hours_completed_initial || 0);
        if (!Number.isInteger(completed) || completed < 0 || completed > details.hours) {
            return response(400, { ok: false, error: 'INVALID_COMPLETED_COURSES' });
        }
        const profile = {
            ...normalizeRegistrationDiscovery(body),
            prenom: text(body.prenom, 100),
            nom: text(body.nom, 100),
            email: studentEmail,
            telephone: text(body.telephone, 30),
            date_nais: birthDate || null,
            genre: normalizeGenre(body.genre),
            adresse: text(body.adresse, 300),
            code_postal: text(body.codePostal, 20),
            ville: text(body.ville, 100),
            numero_neph: normalizeRegistrationNeph(body.numeroNeph, codeObtained === 'oui'),
            code_obtained: codeObtained === 'oui',
            pack: details.id,
            pack_label: details.customCourseCount ? `${text(body.pack_label, 170) || details.id} · ${details.hours} cours`
                : text(body.pack_label, 200) || details.id,
            hours_purchased: details.hours,
            hours_completed_initial: completed,
            lesson_unit_minutes: 45,
            transmission_type: details.transmission,
            payment_method: 'admin',
            parent_prenom: text(body.parentPrenom, 100) || null,
            parent_nom: text(body.parentNom, 100) || null,
            is_heberge: ['oui', 'non'].includes(body.heberge) ? body.heberge : null,
            permis_invalide: ['oui', 'non'].includes(body.permisInvalide) ? body.permisInvalide : null,
            notes_admin: text(body.commentaireInscription, 2000) || null,
            documents: sanitizeDocuments(body.documents)
        };
        profile.contract_student_details = assertContractRegistrationDetails(body, {
            required: getEnv('STUDENT_CONTRACT_WORKFLOW_ENABLED') === 'true' && isCategoryBRegistration(details.id)
        });
        const framework = contractFramework(profile);
        const contractReview = isCategoryBRegistration(details.id) && needsContractReview(profile);
        if (details.customCourseCount && (contractReview || framework?.purpose !== 'personal' || !['student', 'relative'].includes(framework?.payer))) {
            return response(400, { ok: false, error: 'CUSTOM_COURSES_NOT_AVAILABLE', message: 'Le volume personnalisé est réservé à l’inscription en permis personnel.' });
        }
        const selfFunded = contractReview && framework.purpose === 'professional' && framework.payer === 'student';
        if (contractReview) {
            const purpose = profile.contract_student_details.professional_purpose;
            if (framework.purpose === 'professional' && (!purpose?.project || !purpose.permit_role)) {
                return response(400, { ok: false, error: 'PROFESSIONAL_PURPOSE_REQUIRED', message: 'Renseigne le projet professionnel et le rôle du permis.' });
            }
            if (framework.payer !== 'student' && !framework.funder_name) {
                return response(400, { ok: false, error: 'FUNDER_NAME_REQUIRED', message: 'Indique qui finance la formation.' });
            }
            if (body.cash_installment != null || completed > 0) {
                return response(409, { ok: false, error: 'CONTRACT_REVIEW_REQUIRED',
                    message: 'Crée d’abord le dossier sans règlement ni reprise de cours. L’agence pourra ensuite vérifier le contrat et les justificatifs.' });
            }
            profile.payment_method = 'contract_review';
            profile.hours_purchased = 0;
        } else {
            require('./_lib/professional-training-contract').assertStandardCheckoutAllowed(profile, { requireFramework: isCategoryBRegistration(details.id) });
        }
        if (contractReview && framework.purpose === 'professional' && isExpressPack(details.id)) {
            return response(409, { ok: false, error: 'EXPRESS_PROFESSIONAL_REVIEW_REQUIRED',
                message: 'Le planning Express doit être vérifié par l’agence avant une inscription en formation professionnelle.' });
        }
        if (selfFunded && body.hours_purchased != null) {
            const hours = Number(body.hours_purchased);
            if (!Number.isInteger(hours) || !getOfficialHours(details.id, { hours }).includes(hours)) {
                return response(400, { ok: false, error: 'INVALID_HOURS', message: 'Vérifie le nombre de cours du forfait choisi.' });
            }
            details.hours = hours;
        }
        const offerAt = new Date();
        const baseAmountCents = selfFunded
            ? getPurchaseBaseAmount(details, details.id, { offerAt })
            : Math.round(packAmountEuros(details.id, details.hours, details.transmission) * 100);
        if (details.customCourseCount && body.expected_amount_cents !== baseAmountCents) {
            return response(409, { ok: false, error: 'REGISTRATION_PRICE_CHANGED', amount_cents: baseAmountCents,
                message: 'Le prix du forfait a changé. Actualise la page et vérifie le montant avant de confirmer.' });
        }
        if (selfFunded) {
            if (!Number.isSafeInteger(baseAmountCents) || baseAmountCents <= 0) {
                return response(400, { ok: false, error: 'INVALID_PACK' });
            }
            if (Object.hasOwn(body, 'expected_amount_cents') && body.expected_amount_cents !== baseAmountCents) {
                return response(409, { ok: false, error: 'REGISTRATION_PRICE_CHANGED', amount_cents: baseAmountCents,
                    message: 'Le prix du forfait a changé. Vérifie le nouveau montant avant de confirmer.' });
            }
            if (!professionalPaymentSchedule({ ...profile,
                pricing: { total_cents: baseAmountCents, professional_payment_schedule_version: PROFESSIONAL_PAYMENT_SCHEDULE_VERSION },
                training: { practical_lessons: details.hours, lesson_unit_minutes: profile.lesson_unit_minutes }
            })) {
                return response(400, { ok: false, error: 'CONTRACT_PAYMENT_SCHEDULE_UNAVAILABLE',
                    message: 'Ce forfait ne peut pas être réparti en trois versements couvrant chacun au moins un cours. Choisis au moins quatre cours.' });
            }
        }
        profile.contract_purchase_snapshot = buildContractPurchaseSnapshot({
            packId: details.id, hours: details.hours, transmission: details.transmission,
            baseAmountCents, totalDueCents: baseAmountCents, quotedAt: offerAt.toISOString()
        });

        if (isExpressPack(details.id) && !isExpressEligible(profile)) {
            return response(400, { ok: false, error: 'EXPRESS_ELIGIBILITY_REQUIRED' });
        }
        const cashInstallment = body.cash_installment == null ? null
            : assertCashRegistrationInput(body.cash_installment, profile.contract_purchase_snapshot.total_due_cents);
        const supabase = getSupabaseAdmin();
        await assertRegistrationDiscoveryStorage(supabase, profile);
        if (cashInstallment) {
            stage = 'cash_installment';
            const paymentMethod = body.payment_method ?? 'cash';
            if (!['cash','cheque','virement'].includes(paymentMethod)) throw Error('INVALID_CASH_INSTALLMENT');
            const reference = paymentMethod === 'cash' ? null : assertAgencyReceiptReference(body.payment_reference);
            const { data, error } = await supabase.rpc('create_agency_cash_installment_registration', {
                p_profile: profile,
                p_password_hash: hashPassword(password),
                p_request_id: cashInstallment.requestId,
                p_first_amount_cents: cashInstallment.firstAmountCents,
                p_first_paid_on: cashInstallment.firstPaidOn,
                p_actor: session.email,
                p_include_code_access: !profile.code_obtained && includesCodeAccess(details.id),
                ...(reference ? { p_payment_method: paymentMethod, p_payment_reference: reference } : {})
            });
            if (error) throw error;
            if (data?.ok !== true || !data.result?.notification_id || !data.invoice?.id) throw Error('INVALID_CASH_INSTALLMENT_RESPONSE');
            const plan = publicCashPlan(data.cash_installment);
            const decisionEmailSent = await sendDecisionEmail(supabase, data.result.notification_id).catch(emailError => {
                console.error('admin-create-registration decision email:', emailError.message);
                return false;
            });
            return response(200, { ok: true, result: data.result, invoice: data.invoice,
                cash_installment: plan, duplicate: data.duplicate === true, decisionEmailSent });
        }
        stage = 'account';
        const { data, error } = await supabase.rpc('create_registration_account', {
            p_data: profile,
            p_password_hash: hashPassword(password),
            p_allow_existing: false
        });
        if (error) throw error;
        accountCreated = true;

        const notificationId = data?.notification_id || data?.[0]?.notification_id;
        stage = 'notification';
        if (contractReview) {
            if (!notificationId) throw Error('REGISTRATION_NOTIFICATION_MISSING');
            const { error: reviewError } = await supabase.from('inscription_notifications')
                .update({
                    ...normalizeRegistrationDiscovery(profile),
                    contract_student_details: profile.contract_student_details,
                    contract_purchase_snapshot: profile.contract_purchase_snapshot,
                    code_obtained: profile.code_obtained
                }).eq('id', notificationId);
            if (reviewError) throw reviewError;
            return response(200, { ok: true, result: data, contract_review_required: true });
        }
        if (notificationId) {
            const { error: approveError } = await supabase
                .from('inscription_notifications')
                .update({
                    ...normalizeRegistrationDiscovery(profile),
                    contract_student_details: profile.contract_student_details,
                    contract_purchase_snapshot: profile.contract_purchase_snapshot,
                    status: 'approved',
                    code_obtained: profile.code_obtained,
                    admin_reviewed_at: new Date().toISOString(),
                    admin_reviewed_by: session.email,
                    decision_at: new Date().toISOString(),
                    decision_by: session.email,
                    rejection_message: null
                })
                .eq('id', notificationId);
            if (approveError && !/decision_/i.test(approveError.message || '')) {
                throw approveError;
            }
            if (approveError) {
                const retry = await supabase
                    .from('inscription_notifications')
                    .update({
                        ...normalizeRegistrationDiscovery(profile),
                        contract_student_details: profile.contract_student_details,
                        contract_purchase_snapshot: profile.contract_purchase_snapshot,
                        status: 'approved',
                        code_obtained: profile.code_obtained,
                        admin_reviewed_at: new Date().toISOString(),
                        admin_reviewed_by: session.email,
                        rejection_message: null
                    })
                    .eq('id', notificationId);
                if (retry.error) throw retry.error;
            }
        }

        stage = 'code_access';
        if (!profile.code_obtained && includesCodeAccess(details.id)) {
            const existingAccess = await supabase.from('student_code_access')
                .select('id').eq('student_email', studentEmail).maybeSingle();
            if (existingAccess.error) throw existingAccess.error;
            if (!existingAccess.data) {
                const now = new Date().toISOString();
                const queued = await supabase.from('student_code_access').insert({
                    student_email: studentEmail,
                    student_name: `${profile.prenom} ${profile.nom}`.trim(),
                    status: 'pending',
                    source: 'manual_cash',
                    source_notification_id: notificationId ? String(notificationId) : null,
                    source_pack: details.id,
                    amount_paid: profile.contract_purchase_snapshot.total_due_cents / 100,
                    payment_verified_at: now,
                    expires_at: oneYearAfter(now),
                    updated_at: now
                });
                if (queued.error && queued.error.code !== '23505') throw queued.error;
            }
        }

        let invoice = null;
        try {
            invoice = await createAdminInvoice(supabase, profile, details);
        } catch (invoiceError) {
            console.error('admin-create-registration invoice:', invoiceError.message);
        }

        let decisionEmailSent = false;
        if (notificationId) {
            decisionEmailSent = await sendDecisionEmail(supabase, notificationId).catch((emailError) => {
                console.error('admin-create-registration decision email:', emailError.message);
                return false;
            });
        }

        return response(200, { ok: true, result: data, invoice, decisionEmailSent });
    } catch (error) {
        const frameworkFailure = require('./_lib/contract-framework-errors').contractFrameworkFailure(error);
        if (frameworkFailure) return response(409, frameworkFailure);
        if (error.code === 'INVALID_NEPH') return response(400, { ok: false, error: error.code, accountCreated: false, message: 'Indique le numéro NEPH à 12 chiffres pour un élève ayant déjà obtenu le code.' });
        if (error.code === 'CONTRACT_REGISTRATION_DETAILS_REQUIRED') return response(400, {
            ok: false, error: error.code, missing: error.missing, accountCreated: false,
            message: 'Complète le lieu de naissance et les coordonnées du représentant légal pour établir le contrat.'
        });
        const discoveryResponse = registrationDiscoveryResponse(error);
        if (discoveryResponse) return discoveryResponse;
        const cashError = cashInstallmentErrorResponse(error);
        if (cashError) return cashError;
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const conflicts = ['ACCOUNT_EXISTS', 'REGISTRATION_ALREADY_PENDING', 'CONTRACT_RECONCILIATION_REQUIRED'];
        const validation = ['INVALID_PACK', 'INVALID_TRANSMISSION', 'INVALID_HOURS'];
        const known = [...conflicts, ...validation].find((code) => error.message === code);
        if (stage === 'cash_installment' && !known) {
            console.error('admin-create-registration:', { requestId, stage, code: error.code || error.message });
            return response(503, { ok: false, error: 'CASH_INSTALLMENT_CONFIRMATION_UNAVAILABLE', requestId });
        }
        const status = authErrors.includes(error.message) ? 401 : accountCreated || conflicts.includes(known) ? 409 : known ? 400 : 500;
        console.error('admin-create-registration:', { requestId, stage, code: error.code || error.message });
        return response(status, {
            ok: false,
            error: authErrors.includes(error.message) ? 'AUTH_REQUIRED' : accountCreated ? 'REGISTRATION_INCOMPLETE' : known || 'REGISTRATION_FAILED',
            accountCreated,
            requestId,
            ...(accountCreated ? { stage } : {})
        });
    }
};

const Stripe = require('stripe');
const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, hashPassword, verifyPassword, verifySession } = require('./_lib/auth');
const { getPurchaseBaseAmount, getInstallmentSchedule, normalizeTransmission, validatePurchase, isExpressPack, isExpressEligible } = require('./_lib/catalog');
const { sanitizeDocuments } = require('./_lib/documents');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { acceptedTerms, termsMetadata } = require('./_lib/legal-acceptance');
const { normalizeRegistrationDiscovery, assertRegistrationDiscoveryStorage, registrationDiscoveryResponse } = require('./_lib/registration-discovery');
const { normalizeReferralCode } = require('./_lib/referral-code');
const { assertContractRegistrationDetails, isCategoryBRegistration, studentRegistrationQualification } = require('./_lib/contract-registration-details');
const { buildContractPurchaseSnapshot } = require('./_lib/contract-purchase-snapshot');
const { normalizeRegistrationNeph } = require('./_lib/registration-neph');
const { hasPartnerMemberEmail } = require('./_lib/registration-email-access');
const { verifyPaidRegistrationEmail } = require('./_lib/paid-registration-email');
const { checkoutRateLimit } = require('./_lib/checkout-rate-limit');

function normalizeEmail(value) {
    return require('./_lib/checkout-email').checkoutEmail(value);
}

function cleanMetadata(value, maxLength = 450) {
    return String(value || '').replace(/[<>]/g, '').slice(0, maxLength);
}

function cleanProfileText(value, maxLength) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, maxLength);
}

function validateRegistration(registration, customerEmail, packId = '', purchaseSnapshot = null) {
    if (!registration || normalizeEmail(registration.email) !== customerEmail) return null;
    const required = ['prenom', 'nom', 'telephone', 'password'];
    if (required.some((key) => !String(registration[key] || '').trim())) return null;
    if (String(registration.password).length < 8 || String(registration.password).length > 128) return null;
    const codeObtained = String(registration.codeObtained || 'non').trim().toLowerCase();
    const isCategoryB = isCategoryBRegistration(packId);
    let contractDetails = assertContractRegistrationDetails(registration, {
        required: getEnv('STUDENT_CONTRACT_WORKFLOW_ENABLED') === 'true' && isCategoryB,
        online: isCategoryB
    });
    if (isCategoryB) contractDetails = studentRegistrationQualification(contractDetails);
    require('./_lib/professional-training-contract').assertStandardCheckoutAllowed(contractDetails, { requireFramework: isCategoryB });
    return {
        ...normalizeRegistrationDiscovery(registration),
        prenom: cleanProfileText(registration.prenom, 100),
        nom: cleanProfileText(registration.nom, 100),
        telephone: cleanProfileText(registration.telephone, 30),
        email: customerEmail,
        date_nais: registration.dateNaissance || null,
        genre: ['homme', 'femme', 'autre'].includes(registration.genre) ? registration.genre : null,
        adresse: cleanProfileText(registration.adresse, 300),
        code_postal: cleanProfileText(registration.codePostal, 20),
        ville: cleanProfileText(registration.ville, 100),
        numero_neph: normalizeRegistrationNeph(registration.numeroNeph, codeObtained === 'oui'),
        code_obtained: codeObtained === 'oui',
        referral_code: normalizeReferralCode(registration.referralCode),
        documents: sanitizeDocuments(registration.documents),
        contract_student_details: require('./_lib/public-form-consent').registrationCommunicationPreferences(contractDetails, registration),
        ...(purchaseSnapshot ? { contract_purchase_snapshot: purchaseSnapshot } : {}),
        lesson_unit_minutes: 45,
        password_hash: hashPassword(registration.password)
    };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { message: 'Méthode non autorisée.' });

    const secret = getEnv('STRIPE_SECRET_KEY');
    if (!secret) return response(503, { message: 'Stripe n’est pas configuré côté serveur.' });
    const origin = event.headers?.origin || event.headers?.Origin || '';
    if (secret.startsWith('sk_live_') && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(origin)) {
        return response(409, { error: 'LOCAL_LIVE_PAYMENT_BLOCKED', message: 'Les paiements réels sont désactivés sur localhost. Configure des clés Stripe de test pour effectuer un essai.' });
    }

    const payload = parseJsonBody(event);
    if (!payload) return response(400, { message: 'Corps de requête invalide.' });

    const requestedAmount = Number(payload.amount);
    const packId = String(payload.packId || '');
    const customerEmail = normalizeEmail(payload.customerEmail);
    const hours = Number(payload.hours || 0);
    const transmission = normalizeTransmission(payload.transmission);
    const source = payload.source === 'registration' ? 'registration' : 'student_pack';
    const pricing = source === 'registration' ? { offerAt: new Date() } : undefined;
    if (isExpressPack(packId) && payload.installments) {
        return response(400, { error: 'EXPRESS_SINGLE_PAYMENT_REQUIRED', message: 'Le Permis Express ne propose pas de paiement fractionné.' });
    }
    if (!validatePurchase(payload, packId, pricing)) {
        return response(400, { message: 'Le montant ne correspond pas au tarif en vigueur. Actualise la page pour vérifier le prix du pack avant de payer.' });
    }
    const installmentSchedule = payload.installments
        ? getInstallmentSchedule(payload, packId, pricing)
        : null;
    if (payload.installments && !installmentSchedule) {
        return response(400, { message: 'L’échéancier demandé est invalide. Le paiement Stripe en plusieurs fois est disponible en 2 fois.' });
    }
    if (installmentSchedule && payload.installmentConsent !== true) {
        return response(400, { message: 'L’autorisation de prélèvement des échéances est requise.' });
    }
    if (!customerEmail) return response(400, { message: 'Adresse e-mail manquante.' });
    const rateFailure = await checkoutRateLimit(event, customerEmail);
    if (rateFailure) return rateFailure;
    if (!acceptedTerms(payload)) return response(400, { error: 'TERMS_ACCEPTANCE_REQUIRED', message: 'Consulte et accepte les CGV avant de payer. Recharge la page si leur version a changé.' });

    if (installmentSchedule && source !== 'registration') {
        return response(400, { message: 'Le paiement fractionné est réservé à l’inscription.' });
    }
    let emailProof = null;
    let registration = null;
    let contractMetadata = {};
    let stripe = null;
    let stripeCustomer = null;
    let paymentIntent = null;
    let previousRegistration = null;
    try {
        if (isExpressPack(packId) && !await require('./_lib/express-approval').checkApproval(getSupabaseAdmin(), payload, packId, customerEmail)) {
            return response(403, { error: 'EXPRESS_APPROVAL_REQUIRED', message: 'Envoyez une demande Express. Le paiement est reserve au lien personnel transmis apres acceptation par l’agence.' });
        }
        stripe = new Stripe(secret);
        if (source === 'registration') {
            const purchaseSnapshot = buildContractPurchaseSnapshot({
                packId, hours, transmission, baseAmountCents: getPurchaseBaseAmount(payload, packId, pricing),
                totalDueCents: requestedAmount, quotedAt: pricing.offerAt.toISOString()
            });
            registration = validateRegistration(payload.registration, customerEmail, packId, purchaseSnapshot);
            if (!registration) return response(400, { message: 'Informations d’inscription incomplètes.' });
            if (isExpressPack(packId) && !isExpressEligible(registration)) {
                return response(400, { error: 'EXPRESS_ELIGIBILITY_REQUIRED', message: 'Le Permis Express est réservé aux adultes de 18 ans et plus ayant déjà obtenu le code.' });
            }
            const supabase = getSupabaseAdmin();
            await assertRegistrationDiscoveryStorage(supabase, registration);
            emailProof = await verifyPaidRegistrationEmail(supabase, event, payload, customerEmail);
            if (emailProof.response) return emailProof.response;
            const verifiedRateFailure = await checkoutRateLimit(event, customerEmail, {verified:true});
            if (verifiedRateFailure) return verifiedRateFailure;
            registration.registration_email_verified_at = emailProof.verifiedAt;
            const { data: existingUser, error: existingUserError } = await supabase
                .from('users')
                .select('id')
                .ilike('email', customerEmail.replace(/[\\%_]/g, '\\$&'))
                .maybeSingle();
            if (existingUserError) throw existingUserError;
            if (existingUser || await hasPartnerMemberEmail(supabase, customerEmail)) {
                return response(409, {
                    error: 'ACCOUNT_EXISTS',
                    message: 'Un compte existe déjà avec cette adresse e-mail. Connecte-toi ou contacte l’auto-école.'
                });
            }

            const { data: activeAttempts, error: previousError } = await supabase
                .from('pending_registrations')
                .select('stripe_payment_intent_id,profile,expires_at')
                .is('superseded_at', null)
                .ilike('user_email', customerEmail.replace(/[\\%_]/g, '\\$&'));
            if (previousError) throw previousError;
            if ((activeAttempts || []).length > 1) return response(409, { error: 'REGISTRATION_ALREADY_STARTED' });
            previousRegistration = activeAttempts?.[0] || null;
            if ((activeAttempts || []).some(previous => !verifyPassword(payload.registration.password, previous.profile?.password_hash))) {
                return response(409, {
                    error: 'REGISTRATION_ALREADY_STARTED',
                    message: 'Une inscription est déjà commencée. Reprends avec le même mot de passe ou contacte l’auto-école.'
                });
            }
            const previousAttempts = await require('./_lib/release-pending-paypal').releasePendingPayPal(supabase, activeAttempts || [],
                payload.registration.password, verifyPassword, require('./_lib/paypal-checkout').request);
            const previousIntents = [];
            for (const previous of previousAttempts || []) {
                if (!/^pi_[a-z0-9_]+$/i.test(previous.stripe_payment_intent_id || '')) {
                    return response(409, { error: 'REGISTRATION_ALREADY_STARTED',
                        message: 'Une inscription PayPal est déjà commencée pour cette adresse e-mail. Termine-la ou contacte l’auto-école.' });
                }
                const previousIntent = await stripe.paymentIntents
                    .retrieve(previous.stripe_payment_intent_id);
                if (previousIntent && ['succeeded', 'processing'].includes(previousIntent.status)) {
                    return response(409, {
                        error: 'PAYMENT_ALREADY_PROCESSING',
                        message: 'Un paiement est déjà validé ou en cours de traitement pour cette adresse e-mail.'
                    });
                }
                previousIntents.push({ previous, previousIntent });
            }
            for (const { previous, previousIntent } of previousIntents) {
                if (previousIntent && previousIntent.status !== 'canceled') {
                    await stripe.paymentIntents.cancel(previousIntent.id);
                }
                const { error: planDeleteError } = await supabase.from('installment_plans')
                    .delete()
                    .eq('initial_payment_intent_id', previous.stripe_payment_intent_id);
                if (planDeleteError) throw planDeleteError;
            }
        } else {
            const session = verifySession(getBearerToken(event), ['student']);
            await assertSessionActive(session, getSupabaseAdmin());
            if (normalizeEmail(session.email) !== customerEmail) return response(403, { message: 'Compte de paiement incorrect.' });
            const verifiedRateFailure = await checkoutRateLimit(event, customerEmail, {verified:true});
            if (verifiedRateFailure) return verifiedRateFailure;
            const topup = packId === 'heures-conduite' || packId.startsWith('heure-conduite');
            if (hours > 0 && !topup) return response(409, { error: 'USE_PACK_RENEWAL', message: 'Pour un nouveau pack, utilise le renouvellement dans ton profil. Ton ancien contrat sera conserve.' });
            const supabase = getSupabaseAdmin();
            await require('./_lib/professional-training-contract').assertStudentStandardCheckoutAllowed(supabase, customerEmail);
            if (topup) contractMetadata = await require('./_lib/payment-contract').getPaymentContract(supabase, customerEmail, transmission);
        }

        const packLabel = cleanMetadata(payload.packLabel || packId, 200);
        if (installmentSchedule) {
            stripeCustomer = await stripe.customers.create({
                email: customerEmail,
                name: registration ? `${registration.prenom} ${registration.nom}` : cleanMetadata(payload.studentName, 180),
                metadata: { source: 'auto_ecole_installment' }
            });
        }

        const chargedAmount = installmentSchedule ? installmentSchedule.amounts[0] : requestedAmount;
        paymentIntent = await stripe.paymentIntents.create({
            amount: chargedAmount,
            currency: 'eur',
            description: cleanMetadata(payload.description || `Auto-Ecole Breteuil - ${packLabel}`, 300),
            receipt_email: customerEmail,
            payment_method_types: ['card'],
            ...(stripeCustomer ? {
                customer: stripeCustomer.id,
                setup_future_usage: 'off_session'
            } : {}),
            metadata: {
                source,
                ...(registration?.referral_code ? { referral_code: registration.referral_code } : {}),
                ...termsMetadata(),
                ...contractMetadata,
                pack_id: packId,
                ...(isExpressPack(packId) ? { express_request_id: String(payload.expressRequest) } : {}),
                pack_label: packLabel,
                hours: String(Number.isFinite(hours) ? hours : 0),
                transmission,
                customer_email: customerEmail,
                student_name: registration ? `${registration.prenom} ${registration.nom}` : cleanMetadata(payload.studentName, 180),
                installments_count: installmentSchedule ? String(installmentSchedule.installmentCount) : '',
                installment_number: installmentSchedule ? '1' : '',
                installment_plan_reference: '',
                total_amount_cents: installmentSchedule ? String(installmentSchedule.totalAmount) : String(requestedAmount)
            }
        });

        if (installmentSchedule) {
            await stripe.paymentIntents.update(paymentIntent.id, {
                metadata: {
                    ...paymentIntent.metadata,
                    installment_plan_reference: paymentIntent.id
                }
            });
        }

        if (registration) {
            const supabase = getSupabaseAdmin();
            await require('./_lib/pending-registration').replacePendingRegistration(supabase, {
                stripe_payment_intent_id: paymentIntent.id,
                user_email: customerEmail,
                profile: { ...registration, legal_acceptance: { ...termsMetadata(), accepted_at: new Date().toISOString() },
                    contract_student_details: { ...registration.contract_student_details,
                        terms_acceptance: require('./_lib/contract-cgv').newTermsAcceptance() } },
                pack: packId,
                pack_label: packLabel,
                hours_purchased: hours,
                lesson_unit_minutes: registration.lesson_unit_minutes,
                transmission_type: transmission,
                amount: requestedAmount / 100,
                expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
            }, previousRegistration);

            if (installmentSchedule) {
                const { error: planError } = await supabase.from('installment_plans').insert({
                    initial_payment_intent_id: paymentIntent.id,
                    user_email: customerEmail,
                    stripe_customer_id: stripeCustomer.id,
                    pack_id: packId,
                    pack_label: packLabel,
                    transmission_type: transmission,
                    hours_purchased: hours,
                    total_amount_cents: installmentSchedule.totalAmount,
                    installment_count: installmentSchedule.installmentCount,
                    installment_amounts_cents: installmentSchedule.amounts,
                    consent_at: new Date().toISOString(),
                    status: 'pending'
                });
                if (planError) {
                    throw planError;
                }
            }
        }

        return response(200, {
            clientSecret: paymentIntent.client_secret,
            ...(emailProof ? { registration_email_authorization: emailProof.authorization } : {}),
            amountCharged: chargedAmount,
            totalAmount: requestedAmount,
            installments: installmentSchedule?.installmentCount || null
        });
    } catch (error) {
        const frameworkFailure = require('./_lib/contract-framework-errors').contractFrameworkFailure(error);
        if (frameworkFailure) return response(409, frameworkFailure);
        if (error.code === 'INVALID_NEPH') return response(400, { ok: false, error: error.code, message: 'Indique ton numéro NEPH à 12 chiffres puisque tu as déjà obtenu le code.' });
        if (error.code === 'CONTRACT_REGISTRATION_DETAILS_REQUIRED') return response(400, {
            ok: false, error: error.code, missing: error.missing,
            message: 'Complète le lieu de naissance et, pour un élève mineur, les coordonnées du représentant légal avant de payer.'
        });
        console.error('create-payment-intent:', error.message);
        const discoveryResponse = registrationDiscoveryResponse(error);
        if (discoveryResponse) return discoveryResponse;
        if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'INSCRIPTION_PENDING', 'INSCRIPTION_REJECTED'].includes(error.message)) {
            return response(401, { error: 'AUTH_REQUIRED', message: 'Reconnecte-toi avant de commencer le paiement.' });
        }
        if (paymentIntent?.id) {
            await stripe?.paymentIntents.cancel(paymentIntent.id).catch(() => {});
            if (registration) {
                try {
                    await getSupabaseAdmin().from('pending_registrations')
                        .delete()
                        .eq('stripe_payment_intent_id', paymentIntent.id);
                } catch (cleanupError) {
                    console.error('pending registration cleanup:', cleanupError.message);
                }
            }
        }
        if (stripeCustomer?.id) await stripe?.customers.del(stripeCustomer.id).catch(() => {});
        if (['REGISTRATION_ALREADY_STARTED', 'PAYMENT_ALREADY_PROCESSING'].includes(error.code))
            return response(409, { error: error.code, message: error.code === 'REGISTRATION_ALREADY_STARTED'
                ? 'Une inscription est déjà commencée. Utilise Mot de passe oublié avec cette adresse pour reprendre ton inscription.'
                : 'Un paiement est déjà validé ou en cours de traitement.' });
        if (error.message === 'EMAIL_ALREADY_USED') return response(409, {
            error: 'ACCOUNT_EXISTS',
            message: 'Un compte existe déjà avec cette adresse e-mail. Connecte-toi ou contacte l’auto-école.'
        });
        return response(500, { message: 'Création du paiement impossible.' });
    }
};

exports.validateRegistration = validateRegistration;
exports._test = { validateRegistration };

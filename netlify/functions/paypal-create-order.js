const { getSupabaseAdmin, verifyPassword } = require('./_lib/auth');
const { getPurchaseBaseAmount, isExpressPack, isExpressEligible, normalizeTransmission, validatePurchase } = require('./_lib/catalog');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { acceptedTerms, termsMetadata } = require('./_lib/legal-acceptance');
const { buildContractPurchaseSnapshot } = require('./_lib/contract-purchase-snapshot');
const { assertRegistrationDiscoveryStorage, registrationDiscoveryResponse } = require('./_lib/registration-discovery');
const { validateRegistration } = require('./create-payment-intent');
const { enabled, request, blocksLocalLivePayment } = require('./_lib/paypal-checkout');
const { hasPartnerMemberEmail } = require('./_lib/registration-email-access');
const { verifyPaidRegistrationEmail } = require('./_lib/paid-registration-email');
const { checkoutRateLimit } = require('./_lib/checkout-rate-limit');

const clean = (value, max = 200) => String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
const email = require('./_lib/checkout-email').checkoutEmail;

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { error: 'METHOD_NOT_ALLOWED' });
    if (!enabled()) return response(503, { error: 'PAYPAL_NOT_CONFIGURED' });
    if (blocksLocalLivePayment(event)) return response(409, { error: 'LOCAL_LIVE_PAYMENT_BLOCKED' });
    const payload = parseJsonBody(event);
    if (!payload || payload.source !== 'registration' || payload.installments) return response(400, { error: 'INVALID_ORDER' });
    if (!acceptedTerms(payload)) return response(400, { error: 'TERMS_ACCEPTANCE_REQUIRED' });
    const packId = clean(payload.packId, 100);
    const customerEmail = email(payload.customerEmail);
    const amount = Number(payload.amount);
    const hours = Number(payload.hours || 0);
    const transmission = normalizeTransmission(payload.transmission);
    const pricing = { offerAt: new Date() };
    if (!customerEmail || !Number.isInteger(amount) || amount <= 0 || !validatePurchase(payload, packId, pricing)) {
        return response(400, { error: 'INVALID_PURCHASE' });
    }

    let emailProof = null;
    const rateFailure = await checkoutRateLimit(event, customerEmail);
    if (rateFailure) return rateFailure;
    try {
        const db = getSupabaseAdmin();
        if (isExpressPack(packId) && !await require('./_lib/express-approval').checkApproval(db, payload, packId, customerEmail)) {
            return response(403, { error: 'EXPRESS_APPROVAL_REQUIRED' });
        }
        const snapshot = buildContractPurchaseSnapshot({
            packId, hours, transmission, baseAmountCents: getPurchaseBaseAmount(payload, packId, pricing),
            totalDueCents: amount, quotedAt: pricing.offerAt.toISOString()
        });
        const registration = validateRegistration(payload.registration, customerEmail, packId, snapshot);
        if (!registration) return response(400, { error: 'REGISTRATION_INCOMPLETE' });
        if (isExpressPack(packId) && !isExpressEligible(registration)) return response(400, { error: 'EXPRESS_ELIGIBILITY_REQUIRED' });
        await assertRegistrationDiscoveryStorage(db, registration);
            emailProof = await verifyPaidRegistrationEmail(db, event, payload, customerEmail);
            if (emailProof.response) return emailProof.response;
            const verifiedRateFailure = await checkoutRateLimit(event, customerEmail, {verified:true});
            if (verifiedRateFailure) return verifiedRateFailure;
            registration.registration_email_verified_at = emailProof.verifiedAt;
        const { data: existingUser, error: userError } = await db.from('users').select('id')
            .ilike('email', customerEmail.replace(/[\\%_]/g, '\\$&')).maybeSingle();
        if (userError) throw userError;
        if (existingUser || await hasPartnerMemberEmail(db, customerEmail)) return response(409, { error: 'ACCOUNT_EXISTS' });
        const { data: attempts, error: attemptsError } = await db.from('pending_registrations')
            .select('stripe_payment_intent_id,profile,pack,amount,expires_at')
            .is('superseded_at', null)
            .ilike('user_email', customerEmail.replace(/[\\%_]/g, '\\$&'));
        if (attemptsError) throw attemptsError;
        if ((attempts || []).length) {
            const same = attempts.length === 1 && attempts[0].pack === packId
                && Math.round(Number(attempts[0].amount) * 100) === amount
                && verifyPassword(payload.registration.password, attempts[0].profile?.password_hash)
                && /^[A-Z0-9]{10,25}$/.test(attempts[0].stripe_payment_intent_id || '')
                && new Date(attempts[0].expires_at).getTime() > Date.now();
            if (!same) {
                const remaining = await require('./_lib/release-pending-paypal').releasePendingPayPal(db, attempts,
                    payload.registration.password, verifyPassword, request);
                if (remaining.length) return response(409, { error: 'REGISTRATION_ALREADY_STARTED' });
            } else {
            const oldOrder = await request(`/v2/checkout/orders/${attempts[0].stripe_payment_intent_id}`);
            if (oldOrder.status === 'COMPLETED') return response(409, { error: 'PAYMENT_ALREADY_PROCESSING' });
            if (['CREATED', 'SAVED', 'APPROVED'].includes(oldOrder.status)) {
                const { error: proofError } = await db.from('pending_registrations')
                    .update({profile:{...attempts[0].profile,registration_email_verified_at:emailProof.verifiedAt}})
                    .eq('stripe_payment_intent_id',oldOrder.id).eq('profile->>password_hash',attempts[0].profile.password_hash).is('superseded_at',null);
                if (proofError) throw proofError;
                return response(200, { orderId: oldOrder.id, registration_email_authorization: emailProof.authorization });
            }
            if (oldOrder.status !== 'VOIDED') return response(409, { error: 'REGISTRATION_ALREADY_STARTED' });
            }
        }
        const packLabel = clean(payload.packLabel || packId);
        const order = await request('/v2/checkout/orders', 'POST', {
            intent: 'CAPTURE',
            purchase_units: [{
                description: clean(payload.description || `Inscription Auto-Ecole Breteuil - ${packLabel}`, 127),
                amount: { currency_code: 'EUR', value: (amount / 100).toFixed(2) }
            }],
            application_context: { brand_name: 'Auto-Ecole Breteuil', locale: 'fr-FR', user_action: 'PAY_NOW' }
        });
        if (!/^[A-Z0-9]{10,25}$/.test(order.id || '')) throw new Error('INVALID_PAYPAL_ORDER');
        await require('./_lib/pending-registration').replacePendingRegistration(db, {
            stripe_payment_intent_id: order.id,
            user_email: customerEmail,
            profile: { ...registration, ...(isExpressPack(packId) ? { express_request_id: String(payload.expressRequest || '') } : {}),
                legal_acceptance: { ...termsMetadata(), accepted_at: new Date().toISOString() },
                contract_student_details: { ...registration.contract_student_details,
                    terms_acceptance: require('./_lib/contract-cgv').newTermsAcceptance() } },
            pack: packId,
            pack_label: packLabel,
            hours_purchased: hours,
            lesson_unit_minutes: registration.lesson_unit_minutes,
            transmission_type: transmission,
            amount: amount / 100,
            expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
        }, attempts?.[0] || null);
        return response(200, { orderId: order.id, registration_email_authorization: emailProof.authorization });
    } catch (error) {
        if (['REGISTRATION_ALREADY_STARTED', 'PAYMENT_ALREADY_PROCESSING'].includes(error.code))
            return response(409, { error: error.code });
        if (error.message === 'EMAIL_ALREADY_USED') return response(409, { error: 'ACCOUNT_EXISTS' });
        const frameworkFailure = require('./_lib/contract-framework-errors').contractFrameworkFailure(error);
        if (frameworkFailure) return response(409, frameworkFailure);
        if (error.code === 'INVALID_NEPH') return response(400, { error: 'INVALID_NEPH' });
        if (error.code === 'CONTRACT_REGISTRATION_DETAILS_REQUIRED') return response(400, { error: error.code });
        const discovery = registrationDiscoveryResponse(error);
        if (discovery) return discovery;
        console.error('paypal-create-order:', error.message);
        return response(500, { error: 'PAYPAL_ORDER_FAILED' });
    }
};

const Stripe = require('stripe');
const { getBearerToken, getEnv, getSupabaseAdmin } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { verifyParentAccess } = require('./_lib/parent-access');
const { processSuccessfulPayment } = require('./_lib/payment-processing');
const { settleCreditCheckout, sendCreditInvoiceIfNeeded } = require('./_lib/driving-credit');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    const checkoutId = String(parseJsonBody(event)?.checkoutSessionId || '');
    if (!/^cs_(test_|live_)?[a-zA-Z0-9_]+$/.test(checkoutId)) return response(400, { ok: false, error: 'INVALID_CHECKOUT_ID' });
    const secret = getEnv('STRIPE_SECRET_KEY');
    if (!secret) return response(503, { ok: false, error: 'STRIPE_NOT_CONFIGURED' });
    try {
        const { access } = await verifyParentAccess(getBearerToken(event), getSupabaseAdmin());
        if (!Array.isArray(access.scopes) || !access.scopes.includes('purchase')) return response(403, { ok: false, error: 'PURCHASE_NOT_AUTHORIZED' });
        const checkout = await new Stripe(secret).checkout.sessions.retrieve(checkoutId);
        const metadata = checkout.metadata || {};
        if (metadata.source === 'driving_credit_topup') {
            const result = await settleCreditCheckout(getSupabaseAdmin(), checkout, { email: access.student_email, parentAccessId: access.id, payerEmail: access.parent_email });
            await sendCreditInvoiceIfNeeded(getSupabaseAdmin(), result);
            return response(200, { ok: true, result });
        }
        const hours = Number(metadata.hours);
        const unitPrice = Number(metadata.unit_price_cents);
        if (checkout.payment_status !== 'paid' || metadata.source !== 'additional_hours' || checkout.currency !== 'eur'
            || !checkout.payment_intent || !Number.isInteger(hours) || hours < 1 || hours > 40
            || !Number.isInteger(unitPrice) || unitPrice <= 0 || checkout.amount_total !== hours * unitPrice) {
            return response(409, { ok: false, error: 'PAYMENT_NOT_COMPLETED' });
        }
        if (metadata.parent_access_id !== access.id || metadata.customer_email?.toLowerCase() !== access.student_email?.toLowerCase()
            || metadata.payer_email?.toLowerCase() !== access.parent_email?.toLowerCase()) {
            return response(403, { ok: false, error: 'PAYMENT_OWNER_MISMATCH' });
        }
        const result = await processSuccessfulPayment({
            eventId: `parent-return:${checkout.id}`, paymentReference: String(checkout.payment_intent || checkout.id),
            email: access.student_email, amount: checkout.amount_total / 100, source: metadata.source,
            contractId: metadata.lesson_contract_id, lessonUnitMinutes: metadata.lesson_unit_minutes,
            packId: metadata.pack_id, packLabel: metadata.pack_label, hours,
            transmission: metadata.transmission, paymentMethod: 'stripe_checkout_parent'
        });
        return response(200, { ok: true, result });
    } catch (error) {
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'PARENT_ACCESS_REVOKED'].includes(error.message);
        console.error('parent-confirm-payment:', error.message);
        const status = auth ? 401 : error.message === 'PAYMENT_OWNER_MISMATCH' ? 403
            : error.message === 'PAYMENT_NOT_COMPLETED' || /^DRIVING_CREDIT_/.test(error.message) ? 409 : 500;
        return response(status, { ok: false, error: auth ? 'AUTH_REQUIRED' : [403, 409].includes(status) ? error.message : 'PAYMENT_CONFIRMATION_FAILED' });
    }
};

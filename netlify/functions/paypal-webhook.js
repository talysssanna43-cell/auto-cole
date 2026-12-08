const { Buffer } = require('node:buffer');
const { getSupabaseAdmin } = require('./_lib/auth');
const { response } = require('./_lib/http');
const { enabled, request, completedCapture } = require('./_lib/paypal-checkout');
const { finalizePayPalRegistration } = require('./_lib/paypal-finalize');
const { findPayPalPackOrder, finalizePayPalPack } = require('./_lib/paypal-pack-purchase');

const { consumeRateLimit } = require('./_lib/rate-limit');

const orderPattern = /^[A-Z0-9]{10,25}$/;

exports.handler = async (event) => {
    if (event.httpMethod !== 'POST') return response(405, { error: 'METHOD_NOT_ALLOWED' });
    if (!enabled() || !process.env.PAYPAL_WEBHOOK_ID) return response(503, { error: 'PAYPAL_WEBHOOK_NOT_CONFIGURED' });
    if (typeof event.body !== 'string' || event.body.length > 350000) return response(413, { error: 'WEBHOOK_TOO_LARGE' });
    const rawBody = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    if (Buffer.byteLength(rawBody, 'utf8') > 262144) return response(413, { error: 'WEBHOOK_TOO_LARGE' });
    const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([key, value]) => [key.toLowerCase(), value]));
    const required = ['paypal-transmission-id', 'paypal-transmission-time', 'paypal-cert-url',
        'paypal-auth-algo', 'paypal-transmission-sig'];
    if (required.some((key) => !headers[key])) return response(400, { error: 'PAYPAL_SIGNATURE_MISSING' });
    if (required.some(key => typeof headers[key] !== 'string' || headers[key].length > 4096))
        return response(400, { error: 'INVALID_PAYPAL_HEADERS' });
    let payload;
    try {
        payload = JSON.parse(rawBody);
    } catch (_) {
        return response(400, { error: 'INVALID_WEBHOOK' });
    }
    try {
        for (const policy of [
            { scope: 'paypal-webhook-ip', limit: 60, windowMs: 60000 },
            { scope: 'paypal-webhook-global', identifier: 'verification', limit: 300, windowMs: 60000 }
        ]) {
            const rate = await consumeRateLimit(event, policy);
            if (!rate.allowed) return response(rate.unavailable ? 503 : 429, { error: 'WEBHOOK_VERIFICATION_BUSY' },
                { 'Retry-After': String(rate.retryAfter || 60) });
        }
        const verificationFields = {
            transmission_id: headers['paypal-transmission-id'],
            transmission_time: headers['paypal-transmission-time'],
            cert_url: headers['paypal-cert-url'],
            auth_algo: headers['paypal-auth-algo'],
            transmission_sig: headers['paypal-transmission-sig'],
            webhook_id: process.env.PAYPAL_WEBHOOK_ID
        };
        // PayPal requires the event's original JSON bytes in the postback request.
        const rawVerification = `${JSON.stringify(verificationFields).slice(0, -1)},"webhook_event":${rawBody}}`;
        const verification = await request('/v1/notifications/verify-webhook-signature', 'POST', null, null, rawVerification);
        if (verification.verification_status !== 'SUCCESS') return response(401, { error: 'INVALID_PAYPAL_SIGNATURE' });
        if (payload.event_type !== 'PAYMENT.CAPTURE.COMPLETED') return response(200, { ok: true, ignored: true });
        const orderId = String(payload.resource?.supplementary_data?.related_ids?.order_id || '');
        if (!orderPattern.test(orderId)) return response(400, { error: 'INVALID_ORDER_ID' });
        const db = getSupabaseAdmin();
        const { data: pending, error: pendingError } = await db.from('pending_registrations')
            .select('stripe_payment_intent_id,user_email,amount,profile,pack,pack_label,hours_purchased,transmission_type,superseded_at')
            .eq('stripe_payment_intent_id', orderId).maybeSingle();
        if (pendingError) throw pendingError;
        if (!pending) {
            const purchase = await findPayPalPackOrder(db, orderId);
            if (!purchase) return response(200, { ok: true, ignored: true });
            const order = await request(`/v2/checkout/orders/${orderId}`);
            const result = await finalizePayPalPack(db, order, purchase, String(payload.resource?.id || 'invalid'));
            return result ? response(200, { ok: true }) : response(409, { error: 'PAYMENT_NOT_VERIFIED' });
        }
        const order = await request(`/v2/checkout/orders/${orderId}`);
        if (!completedCapture(order, pending) || payload.resource?.id !== order.purchase_units[0].payments.captures[0].id) {
            return response(409, { error: 'PAYMENT_NOT_VERIFIED' });
        }
        await finalizePayPalRegistration(order, pending);
        return response(200, { ok: true });
    } catch (error) {
        if (error.code === 'REGISTRATION_SUPERSEDED') return response(200, { ok: true, reviewRequired: true });
        console.error('paypal-webhook:', error.message);
        return response(500, { error: 'PAYPAL_WEBHOOK_FAILED' });
    }
};

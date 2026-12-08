const { getSupabaseAdmin } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { finalizePayPalRegistration } = require('./_lib/paypal-finalize');
const { enabled, request, blocksLocalLivePayment } = require('./_lib/paypal-checkout');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { error: 'METHOD_NOT_ALLOWED' });
    if (!enabled()) return response(503, { error: 'PAYPAL_NOT_CONFIGURED' });
    if (blocksLocalLivePayment(event)) return response(409, { error: 'LOCAL_LIVE_PAYMENT_BLOCKED' });
    const body = parseJsonBody(event);
    const orderId = String(body?.orderId || '');
    if (!/^[A-Z0-9]{10,25}$/.test(orderId)) return response(400, { error: 'INVALID_ORDER_ID' });

    try {
        const db = getSupabaseAdmin();
        const { data: pending, error: pendingError } = await db.from('pending_registrations')
            .select('stripe_payment_intent_id,user_email,amount,profile,pack,pack_label,hours_purchased,transmission_type,superseded_at')
            .eq('stripe_payment_intent_id', orderId)
            .maybeSingle();
        if (pendingError) throw pendingError;
        if (!pending) return response(404, { error: 'ORDER_NOT_FOUND' });
        if (pending.superseded_at) return response(409, { error: 'ORDER_SUPERSEDED' });
        let order = await request(`/v2/checkout/orders/${orderId}`);
        if (order.status === 'APPROVED') {
            try {
                order = await request(`/v2/checkout/orders/${orderId}/capture`, 'POST', {}, `breteuil-${orderId}`);
            } catch (error) {
                // A duplicate browser request may arrive after a successful capture.
                order = await request(`/v2/checkout/orders/${orderId}`);
                if (order.status !== 'COMPLETED') throw error;
            }
        }
        if (!await finalizePayPalRegistration(order, pending)) return response(409, { error: 'PAYMENT_NOT_COMPLETED' });
        return response(200, {
            ok: true,
            orderId,
            amount_eur: Number(pending.amount),
            pack_id: pending.pack,
            pack_label: pending.pack_label
        });
    } catch (error) {
        if (error.code === 'REGISTRATION_SUPERSEDED') return response(409, { error: 'PAYMENT_REQUIRES_REVIEW' });
        console.error('paypal-capture-order:', error.message);
        return response(500, { error: 'PAYPAL_CAPTURE_OR_REGISTRATION_FAILED', orderId });
    }
};

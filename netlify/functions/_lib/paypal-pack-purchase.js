const { completedCapture } = require('./paypal-checkout');
const { recordPackPayment } = require('./pack-purchase');

const orderPattern = /^[A-Z0-9]{10,25}$/;

async function findPayPalPackOrder(db, providerOrderId) {
    const { data, error } = await db.from('pack_purchase_orders')
        .select('id,user_email,pack_id,amount_cents,expires_at,status,provider_order_id,paypal_capture_started_at')
        .eq('provider_order_id', providerOrderId).maybeSingle();
    if (error) throw error;
    return data;
}

function matchesPayPalPack(order, purchase) {
    const units = order?.purchase_units;
    const unit = units?.[0];
    const amount = unit?.amount?.value;
    return order?.id === purchase.provider_order_id && order.intent === 'CAPTURE'
        && units?.length === 1 && unit.custom_id === purchase.id
        && unit.amount?.currency_code === 'EUR'
        && /^\d+(?:\.\d{1,2})?$/.test(amount) && Math.round(Number(amount) * 100) === purchase.amount_cents;
}

async function finalizePayPalPack(db, order, purchase, webhookCaptureId) {
    if (!matchesPayPalPack(order, purchase)) return null;
    const capture = completedCapture(order, {
        stripe_payment_intent_id: purchase.provider_order_id,
        amount: purchase.amount_cents / 100
    });
    if (!orderPattern.test(capture?.id || '') || (webhookCaptureId && webhookCaptureId !== capture.id)) return null;
    return recordPackPayment(db, {
        source: 'pack_purchase', orderId: purchase.id, packId: purchase.pack_id, email: purchase.user_email,
        amount: purchase.amount_cents / 100, currency: 'eur', paymentMethod: 'paypal',
        paymentReference: 'paypal_' + capture.id, eventId: 'paypal:' + capture.id
    });
}

module.exports = { orderPattern, findPayPalPackOrder, matchesPayPalPack, finalizePayPalPack };

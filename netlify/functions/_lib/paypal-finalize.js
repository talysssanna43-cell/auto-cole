const { processSuccessfulPayment } = require('./payment-processing');
const { completedCapture } = require('./paypal-checkout');

async function finalizePayPalRegistration(order, pending) {
    const capture = completedCapture(order, pending);
    if (!capture) return false;
    await processSuccessfulPayment({
        eventId: `paypal:${capture.id}`,
        paymentReference: order.id,
        email: pending.user_email,
        amount: Number(pending.amount),
        source: 'registration',
        packId: pending.pack,
        packLabel: pending.pack_label,
        hours: pending.hours_purchased,
        transmission: pending.transmission_type,
        studentName: `${pending.profile?.prenom || ''} ${pending.profile?.nom || ''}`.trim(),
        paymentMethod: 'paypal',
        expressRequestId: pending.profile?.express_request_id || ''
    });
    return true;
}

module.exports = { finalizePayPalRegistration };

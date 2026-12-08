function conflict(code) { const error = new Error(code); error.code = code; return error; }

// Check the provider before replacement. The old row stays active during the
// network request; replace_pending_registration swaps both rows atomically.
async function releasePendingPayPal(db, attempts, password, verifyPassword, request) {
    for (const previous of attempts) {
        const id = previous.stripe_payment_intent_id || '';
        if (/^pi_[a-z0-9_]+$/i.test(id)) continue;
        if (!/^[A-Z0-9]{10,25}$/.test(id) || !verifyPassword(password, previous.profile?.password_hash))
            throw conflict('REGISTRATION_ALREADY_STARTED');
        let order;
        try { order = await request(`/v2/checkout/orders/${id}`); }
        catch (error) {
            if (error.status !== 404 || error.paypalName !== 'RESOURCE_NOT_FOUND'
                || !(Date.parse(previous.expires_at) <= Date.now())) throw error;
            order = { status: 'VOIDED' };
        }
        if (['APPROVED', 'COMPLETED'].includes(order.status)) throw conflict('PAYMENT_ALREADY_PROCESSING');
        if (!['CREATED', 'SAVED', 'VOIDED'].includes(order.status)) throw conflict('REGISTRATION_ALREADY_STARTED');
    }
    return attempts.filter(previous => /^pi_[a-z0-9_]+$/i.test(previous.stripe_payment_intent_id || ''));
}
module.exports = { releasePendingPayPal };

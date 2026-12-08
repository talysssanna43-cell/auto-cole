async function replacePendingRegistration(db, registration, previous) {
    const { error } = await db.rpc('replace_pending_registration', {
        p_registration: registration,
        p_previous_reference: previous?.stripe_payment_intent_id || null,
        p_previous_password_hash: previous?.profile?.password_hash || null
    });
    if (error) {
        if (/REGISTRATION_ALREADY_STARTED|PAYMENT_ALREADY_PROCESSING/.test(error.message || '')) {
            const conflict = new Error(/PAYMENT_ALREADY_PROCESSING/.test(error.message) ? 'PAYMENT_ALREADY_PROCESSING' : 'REGISTRATION_ALREADY_STARTED');
            conflict.code = conflict.message; throw conflict;
        }
        throw error;
    }
}
module.exports = { replacePendingRegistration };

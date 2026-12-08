'use strict';

const { getEnv } = require('./auth');

async function insuranceInvitationAvailable(db) {
    if (getEnv('AUTO_INSURANCE_EMAILS_ENABLED') !== 'true') return false;
    const { data, error } = await db.from('partner_organizations')
        .select('id').eq('is_active', true).not('auto_insurance_authorized_at', 'is', null).limit(1);
    if (error) throw error;
    return Array.isArray(data) && data.length > 0;
}

async function requestInsuranceInvitation(db, identity) {
    try {
        if (!await insuranceInvitationAvailable(db)) return false;
        const { data, error } = await db.rpc('enqueue_auto_insurance_invitation', identity);
        if (error) throw error;
        return data === true;
    } catch (error) {
        console.error('auto-insurance invitation:', error.code || 'QUEUE_UNAVAILABLE');
        return false;
    }
}

module.exports = { insuranceInvitationAvailable, requestInsuranceInvitation };

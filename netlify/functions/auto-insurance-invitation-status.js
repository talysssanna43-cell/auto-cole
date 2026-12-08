'use strict';

const { getEnv, getSupabaseAdmin } = require('./_lib/auth');
const { insuranceInvitationAvailable } = require('./_lib/auto-insurance-consent');
const { handleOptions, response } = require('./_lib/http');

exports.handler = async event => {
    const preflight = handleOptions(event);
    if (preflight) return preflight;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    if (getEnv('AUTO_INSURANCE_EMAILS_ENABLED') !== 'true') return response(200, { ok: true, enabled: false });
    try {
        return response(200, { ok: true, enabled: await insuranceInvitationAvailable(getSupabaseAdmin()) });
    } catch (error) {
        console.error('auto-insurance availability:', error.code || 'UNAVAILABLE');
        return response(200, { ok: true, enabled: false });
    }
};

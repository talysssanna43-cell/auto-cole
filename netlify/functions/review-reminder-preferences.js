const { getSupabaseAdmin } = require('./_lib/auth');
const { parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { requestInsuranceInvitation } = require('./_lib/auto-insurance-consent');

const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };
const reply = (status, body) => response(status, body, headers);

function createHandler({ getDb = getSupabaseAdmin, requestInvitation = requestInsuranceInvitation } = {}) {
    return async (event) => {
        if (event.httpMethod !== 'POST') return reply(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        const body = parseJsonBody(event);
        const token = String(body?.token || '');
        const action = String(body?.action || '');
        if (!/^[a-f0-9]{32}$/.test(token) || !['completed', 'optout'].includes(action)) {
            return reply(400, { ok: false, error: 'INVALID_REQUEST' });
        }
        const rate = await consumeRateLimit(event, { scope: 'review-reminder-preferences', identifier: token, limit: 5, windowMs: 3600000 });
        if (!rate.allowed) return reply(429, { ok: false, error: 'TOO_MANY_REQUESTS' });
        try {
            const db = getDb();
            const { error } = await db.rpc('review_reminder_preference', { p_token: token, p_action: action });
            if (error) throw error;
            if (action === 'completed' && body.insurance_email_opt_in === true) {
                await requestInvitation(db, { p_review_token: token });
            }
            // The public response must not reveal whether the token was valid or scheduled an email.
            return reply(200, { ok: true });
        } catch (error) {
            console.error('review-reminder-preferences:', error.code || 'REQUEST_FAILED');
            return reply(503, { ok: false, error: 'TEMPORARILY_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

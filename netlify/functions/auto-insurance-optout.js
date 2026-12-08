const { getSupabaseAdmin } = require('./_lib/auth');
const { parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');

const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };
const reply = (status, body) => response(status, body, headers);

function createHandler({ getDb = getSupabaseAdmin } = {}) {
    return async (event) => {
        if (event.httpMethod !== 'POST') return reply(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        const token = parseJsonBody(event)?.token;
        if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) {
            return reply(400, { ok: false, error: 'INVALID_REQUEST' });
        }
        const rate = await consumeRateLimit(event, { scope: 'auto-insurance-optout', limit: 8, windowMs: 60000 });
        if (!rate.allowed) return reply(429, { ok: false, error: 'TOO_MANY_REQUESTS' });
        try {
            const { error } = await getDb().rpc('optout_auto_insurance_invitation', { p_token: token });
            if (error) throw error;
            return reply(200, { ok: true });
        } catch (_) {
            console.error('auto-insurance-optout: REQUEST_FAILED');
            return reply(503, { ok: false, error: 'TEMPORARILY_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

const { getSupabaseAdmin } = require('./_lib/auth');
const { parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');

const SLOTS = new Set([
    'entre 09h00 et 10h00', 'entre 10h00 et 11h00', 'entre 11h00 et 12h00',
    'entre 14h00 et 15h00', 'entre 15h00 et 16h00', 'entre 16h00 et 17h00', 'entre 17h00 et 18h00'
]);
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };
const reply = (status, body) => response(status, body, headers);

function validIsoDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T12:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function createHandler({ getDb = getSupabaseAdmin } = {}) {
    return async event => {
        if (event.httpMethod !== 'POST') return reply(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        const body = parseJsonBody(event);
        const token = String(body?.token || '');
        const action = String(body?.action || '');
        const callbackDate = String(body?.callback_date || '');
        const callbackSlot = String(body?.callback_slot || '');
        if (!/^[a-f0-9]{32}$/.test(token) || !['yes', 'more'].includes(action)
            || (action === 'more' && (!validIsoDate(callbackDate) || !SLOTS.has(callbackSlot)))) {
            return reply(400, { ok: false, error: 'INVALID_REQUEST' });
        }
        const rate = await consumeRateLimit(event, { scope: 'contact-checkin-answer', identifier: token, limit: 8, windowMs: 3600000 });
        if (!rate.allowed) return reply(429, { ok: false, error: 'TOO_MANY_REQUESTS' });
        try {
            const db = getDb();
            const { data, error } = await db.rpc('answer_contact_checkin', {
                p_token: token, p_action: action,
                p_callback_date: action === 'more' ? callbackDate : null,
                p_callback_slot: action === 'more' ? callbackSlot : null
            });
            if (error) throw error;
            if (data === 'invalid_slot') return reply(400, { ok: false, error: 'INVALID_SLOT' });
            if (data === 'invalid') return reply(404, { ok: false, error: 'INVALID_LINK' });
            return reply(200, { ok: true, result: data === 'already_answered' ? 'already_answered' : 'recorded' });
        } catch (error) {
            console.error('contact-checkin-answer:', error.code || 'REQUEST_FAILED');
            return reply(503, { ok: false, error: 'TEMPORARILY_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler, SLOTS, validIsoDate };

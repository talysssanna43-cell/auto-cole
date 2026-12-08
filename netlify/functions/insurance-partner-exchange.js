'use strict';

const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { normalizeLeadPhone } = require('./_lib/lead-phone');
const { email, validEmail, UUID, offers, read } = require('./_lib/partner-portal');

const pageSize = 50;
const responseStatuses = new Map([
    ['AUTH_REQUIRED', 401], ['INVALID_SESSION', 401], ['SESSION_EXPIRED', 401],
    ['ACCOUNT_DISABLED', 403], ['FORBIDDEN', 403], ['INSURER_NOT_AUTHORIZED', 403],
    ['INVALID_REQUEST', 400], ['INVALID_REFERRAL', 400], ['REFERRAL_CONFLICT', 409]
]);

function requestedPage(event) {
    const page = event.queryStringParameters?.page ?? '0';
    if (!/^\d{1,4}$/.test(page) || Number(page) > 1000) throw new Error('INVALID_REQUEST');
    return Number(page);
}

function checkedName(value) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || name.length > 100 || /[\p{Cc}<>]/u.test(name)) throw new Error('INVALID_REFERRAL');
    return name;
}

function referralInput(event, catalog) {
    const body = typeof event.body === 'string' && !event.isBase64Encoded && event.body.length <= 5000 ? parseJsonBody(event) : null;
    if (!body || body.action !== 'refer_client' || body.sharing_consent !== true
        || typeof body.request_id !== 'string' || !UUID.test(body.request_id)) throw new Error('INVALID_REFERRAL');

    const targetPack = catalog.find(pack => pack.id === body.pack_id);
    const address = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const telephone = typeof body.telephone === 'string' ? normalizeLeadPhone(body.telephone) : '';
    if (!targetPack || address.length > 254 || !validEmail(address) || !telephone) throw new Error('INVALID_REFERRAL');

    return {
        p_id: body.request_id.toLowerCase(), p_first_name: checkedName(body.first_name), p_last_name: checkedName(body.last_name),
        p_email: address, p_telephone: telephone, p_pack_id: targetPack.id, p_pack_label: targetPack.label,
        p_transmission: targetPack.transmission, p_consent: body.sharing_consent
    };
}

function createHandler({ getDb = getSupabaseAdmin, authenticate = verifySession, checkSession = assertSessionActive,
    getOffers = offers, limit = consumeRateLimit } = {}) {
    return async event => {
        const options = handleOptions(event);
        if (options) return options;
        const method = event.httpMethod;
        if (method !== 'GET' && method !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        try {
            const session = authenticate(getBearerToken(event), ['partner', 'admin']);
            const db = getDb();
            await checkSession(session, db);
            if (session.app_role === 'admin') {
                if (method !== 'GET') throw new Error('FORBIDDEN');
                const action = event.queryStringParameters?.action;
                if (action !== 'referrals' && action !== 'requests') throw new Error('INVALID_REQUEST');
                const history = await read(db.rpc('list_insurance_partner_exchange_admin', {
                    p_action: action, p_offset: requestedPage(event) * pageSize
                }));
                return response(200, { ok: true, ...history });
            }

            const organization = { p_organization_id: session.profile.id, p_organization_email: email(session.email) };
            if (method === 'GET') {
                const history = await read(db.rpc('list_insurance_partner_referrals', {
                    ...organization, p_offset: requestedPage(event) * pageSize
                }));
                const packOffers = history.authorized ? getOffers().map(({ id, label, price }) => ({ id, label, price })) : [];
                return response(200, { ok: true, ...history, offers: packOffers });
            }

            const rate = await limit(event, { scope: 'insurance-referral', identifier: session.profile.id, limit: 30, windowMs: 60000 });
            if (!rate.allowed) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS' }, { 'Retry-After': String(rate.retryAfter) });
            const input = referralInput(event, getOffers());
            const referral = await read(db.rpc('refer_insurance_partner_prospect', { ...organization, ...input }));
            return response(201, { ok: true, referral });
        } catch (error) {
            const known = responseStatuses.get(error.message);
            if (!known) console.error('insurance-partner-exchange: operation unavailable');
            return response(known || 503, { ok: false, error: known ? error.message : 'TEMPORARILY_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

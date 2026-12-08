'use strict';

const Stripe = require('stripe');
const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { UUID, contractPaymentRpc, createContractCheckout, refreshContractCheckout, paymentView } = require('./_lib/professional-contract-stripe');

const NOT_FOUND = new Set(['CONTRACT_NOT_FOUND', 'CONTRACT_REVIEW_NOT_AVAILABLE', 'CONTRACT_STRIPE_NOT_AVAILABLE']);
const AUTH_ERRORS = new Set(['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'ACCOUNT_NOT_APPROVED']);
const CONFLICT = /^(?:CONTRACT_(?:CHECKOUT|STRIPE|PAYMENT|REVIEW|RECEIPT)_)/;

function checkoutOrigin(event, key) {
    const requestOrigin = event.headers?.origin || event.headers?.Origin || '';
    const local = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(requestOrigin);
    if (local) {
        if (!/^(?:sk|rk)_test_/.test(key)) throw Error('LOCAL_STRIPE_LIVE_DISABLED');
        return requestOrigin;
    }
    const site = new URL(getEnv('URL', ['SITE_URL']) || 'https://autoecolebreteuil.com');
    if (site.protocol !== 'https:' || site.username || site.password) throw Error('CONTRACT_PAYMENT_UNAVAILABLE');
    return site.origin;
}

async function professionalPayment(event, deps = {}) {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    const body = event.httpMethod === 'POST' ? parseJsonBody(event) : event.queryStringParameters;
    const id = String(body?.contract_id || '').toLowerCase();
    if (!UUID.test(id)) return response(400, { ok: false, error: 'INVALID_CONTRACT_ID' });
    try {
        const session = (deps.verifySession || verifySession)(getBearerToken(event), ['student']);
        const db = (deps.getDb || getSupabaseAdmin)();
        await (deps.assertActive || assertSessionActive)(session, db);
        const email = String(session.email || '').trim().toLowerCase();
        const key = (deps.getSecret || (() => getEnv('STRIPE_SECRET_KEY')))();
        const getStripe = deps.getStripe || (secret => new Stripe(secret));
        if (event.httpMethod === 'GET') {
            let status = await contractPaymentRpc(db, id, email, 'status');
            if (status.checkout_session_id && key) {
                status = await refreshContractCheckout(db, getStripe(key), { contractId: id, email, status });
            }
            return response(200, { ok: true, payment: paymentView(status) });
        }
        if (!key) return response(503, { ok: false, error: 'CONTRACT_PAYMENT_UNAVAILABLE' });
        const origin = checkoutOrigin(event, key);
        const result = await createContractCheckout(db, getStripe(key), { contractId: id, email, origin });
        return response(200, { ok: true, ...result });
    } catch (error) {
        if (error.code === 'P0001' && error.message === 'FORBIDDEN') return response(404, { ok: false, error: 'CONTRACT_NOT_FOUND' });
        if (AUTH_ERRORS.has(error.message)) return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        if (NOT_FOUND.has(error.message)) return response(404, { ok: false, error: 'CONTRACT_NOT_FOUND' });
        if (error.message === 'LOCAL_STRIPE_LIVE_DISABLED') return response(409, { ok: false, error: error.message });
        if (CONFLICT.test(error.message) && !['CONTRACT_PAYMENT_UNAVAILABLE', 'CONTRACT_CHECKOUT_MISMATCH'].includes(error.message)) {
            return response(409, { ok: false, error: error.message });
        }
        console.error('student-professional-payment:', error.code || error.type || 'CHECKOUT_UNAVAILABLE');
        return response(503, { ok: false, error: 'CONTRACT_PAYMENT_UNAVAILABLE' });
    }
}

exports.handler = event => professionalPayment(event);
exports._test = { professionalPayment, checkoutOrigin };

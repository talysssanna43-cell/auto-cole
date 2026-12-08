const fetch = require('node-fetch');
const { createHash } = require('node:crypto');
const { withOutboundDeadline } = require('./outbound-deadline');
let oauthCache;
async function oauthToken() {
    const key = createHash('sha256').update([apiBase(),process.env.PAYPAL_CLIENT_ID,process.env.PAYPAL_CLIENT_SECRET].join(':')).digest('hex');
    if (oauthCache?.key === key && (oauthCache.pending || oauthCache.expiresAt > Date.now())) return oauthCache.pending || oauthCache.token;
    const record = { key };
    oauthCache = record;
    record.pending = withOutboundDeadline(async signal => {
        const auth = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`).toString('base64');
        const result = await fetch(`${apiBase()}/v1/oauth2/token`, { method: 'POST', signal,
            headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'grant_type=client_credentials' });
        const token = await result.json();
        if (!result.ok || !token.access_token) throw new Error('PAYPAL_AUTH_FAILED');
        record.token = token.access_token;
        record.expiresAt = Date.now() + Math.max(0, Math.min(Number(token.expires_in) || 0, 28800) - 30) * 1000;
        return record.token;
    });
    try { return await record.pending; }
    catch (error) { if (oauthCache === record) oauthCache = null; throw error; }
    finally { record.pending = null; }
}

function enabled() {
    return process.env.PAYPAL_CHECKOUT_ENABLED === 'true'
        && ['sandbox', 'live'].includes(process.env.PAYPAL_MODE)
        && Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET)
        && (process.env.PAYPAL_MODE !== 'live' || Boolean(process.env.PAYPAL_WEBHOOK_ID));
}

function apiBase() {
    return process.env.PAYPAL_MODE === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

async function request(path, method = 'GET', body, requestId, rawBody) {
    if (!enabled()) throw new Error('PAYPAL_NOT_CONFIGURED');
    const token = await oauthToken();
    const { result, data } = await withOutboundDeadline(async signal => {
        const result = await fetch(`${apiBase()}${path}`, {
            method, signal,
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
                ...(requestId ? { 'PayPal-Request-Id': requestId } : {}) },
            ...(rawBody !== undefined ? { body: rawBody } : body ? { body: JSON.stringify(body) } : {})
        });
        return { result, data: await result.json().catch(() => ({})) };
    });
    if (!result.ok) {
        if (result.status === 401) oauthCache = null;
        const error = new Error('PAYPAL_API_ERROR');
        error.status = result.status;
        error.paypalName = data.name;
        error.paypalIssue = data.details?.[0]?.issue;
        throw error;
    }
    return data;
}

function completedCapture(order, pending) {
    const units = order?.purchase_units || [];
    const captures = units[0]?.payments?.captures || [];
    const capture = captures[0];
    const amount = Number(capture?.amount?.value);
    if (order?.id !== pending?.stripe_payment_intent_id || order?.status !== 'COMPLETED'
        || units.length !== 1 || captures.length !== 1 || capture?.status !== 'COMPLETED'
        || capture?.amount?.currency_code !== 'EUR' || !Number.isFinite(amount)
        || Math.round(amount * 100) !== Math.round(Number(pending.amount) * 100)) return null;
    return capture;
}

function blocksLocalLivePayment(event) {
    const origin = event.headers?.origin || event.headers?.Origin || '';
    const host = event.headers?.host || event.headers?.Host || '';
    return process.env.PAYPAL_MODE === 'live'
        && (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(origin)
            || /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host));
}

module.exports = { enabled, request, completedCapture, blocksLocalLivePayment };

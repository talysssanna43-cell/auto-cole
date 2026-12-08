const fetch = require('node-fetch');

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
    const auth = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`).toString('base64');
    const tokenResponse = await fetch(`${apiBase()}/v1/oauth2/token`, {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials'
    });
    const token = await tokenResponse.json();
    if (!tokenResponse.ok || !token.access_token) throw new Error('PAYPAL_AUTH_FAILED');
    const result = await fetch(`${apiBase()}${path}`, {
        method,
        headers: {
            Authorization: `Bearer ${token.access_token}`,
            'Content-Type': 'application/json',
            ...(requestId ? { 'PayPal-Request-Id': requestId } : {})
        },
        ...(rawBody !== undefined ? { body: rawBody } : body ? { body: JSON.stringify(body) } : {})
    });
    const data = await result.json().catch(() => ({}));
    if (!result.ok) {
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

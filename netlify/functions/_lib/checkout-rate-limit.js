const { consumeRateLimit } = require('./rate-limit');
const { response } = require('./http');

// Both providers share a budget. Apply before password hashing, profile writes
// or provider requests; switching provider must not reset the allowance.
async function checkoutRateLimit(event, email, { verified = false } = {}) {
    const rate = await consumeRateLimit(event, {
        scope: verified ? 'public-checkout' : 'public-checkout-ingress',
        identifier: verified ? String(email || '').trim().toLowerCase() : '',
        limit: verified ? 6 : 30, windowMs: 15 * 60 * 1000
    });
    return rate.allowed ? null : response(rate.unavailable ? 503 : 429, {
        error: rate.unavailable ? 'CHECKOUT_TEMPORARILY_UNAVAILABLE' : 'TOO_MANY_ATTEMPTS',
        message: 'Merci de patienter avant de recommencer le paiement.'
    }, { 'Retry-After': String(rate.retryAfter || 60) });
}

module.exports = { checkoutRateLimit };

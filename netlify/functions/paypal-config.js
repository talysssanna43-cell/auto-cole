const { enabled } = require('./_lib/paypal-checkout');
const { response } = require('./_lib/http');

exports.handler = async (event) => {
    if (event.httpMethod !== 'GET') return response(405, { error: 'METHOD_NOT_ALLOWED' });
    // Only the public client ID may be returned to the browser.
    return response(200, {
        enabled: enabled(),
        clientId: enabled() ? process.env.PAYPAL_CLIENT_ID : null,
        mode: enabled() ? process.env.PAYPAL_MODE : null
    });
};

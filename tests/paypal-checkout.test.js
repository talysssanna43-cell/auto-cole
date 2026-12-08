const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const helper = require('../netlify/functions/_lib/paypal-checkout');
const orderId = '5O190127TN364715T';
const pending = { stripe_payment_intent_id: orderId, user_email: 'student@example.test', amount: 799,
    pack: 'tarif-chill-20', pack_label: 'Chill 20 cours', hours_purchased: 20, transmission_type: 'manual',
    profile: { prenom: 'Test', nom: 'Eleve' } };
const completedOrder = (value = '799.00') => ({ id: orderId, status: 'COMPLETED', purchase_units: [{ payments: { captures: [
    { id: '4E123456789012345', status: 'COMPLETED', amount: { currency_code: 'EUR', value } }
] } }] });

function endpoint(name, options = {}) {
    const file = path.join(__dirname, '../netlify/functions', name + '.js');
    const sourceRequire = createRequire(file);
    const calls = [];
    const db = { from(table) {
        calls.push(['table', table]);
        const query = {};
        for (const method of ['select', 'is', 'eq', 'ilike', 'insert', 'update', 'maybeSingle']) query[method] = (...args) => {
            calls.push([method, ...args]);
            return method === 'maybeSingle' ? Promise.resolve({ data: table === 'users' ? null : options.pending ?? pending, error: null }) : query;
        };
        query.then = (resolve) => Promise.resolve({ data: table === 'partner_organization_members'
            ? options.partnerMembers || [] : options.attempts || [], error: null }).then(resolve);
        return query;
    } };
    db.rpc = async (name, args) => { calls.push(['rpc', name, args]); return { data: true, error: null }; };
    const now = options.now || '2026-07-01T12:00:00Z';
    const RequestDate = class extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return new Date(now).getTime(); }
    };
    const context = vm.createContext({ exports: {}, console: { error() {} }, Date: RequestDate, Number, String, Math, RegExp, process,
        require(id) {
            if (id === './_lib/auth') return { getSupabaseAdmin: () => db, verifyPassword: () => true };
            if (id === './_lib/paid-registration-email') return { verifyPaidRegistrationEmail: async () => ({verifiedAt:'2026-07-01T12:00:00Z',authorization:'synthetic-proof'}) };
            if (id === './_lib/checkout-rate-limit') return { checkoutRateLimit: async () => options.rateDenied ? { statusCode: 429, data: { error: 'TOO_MANY_ATTEMPTS' } } : null };
            if (id === './_lib/http') return { handleOptions: () => null, parseJsonBody: (event) => JSON.parse(event.body),
                response: (statusCode, data) => ({ statusCode, data }) };
            if (id === './_lib/paypal-checkout') return {
                enabled: () => options.enabled !== false, blocksLocalLivePayment: () => Boolean(options.localLive),
                completedCapture: helper.completedCapture,
                request: async (url, method, body, requestId) => {
                    calls.push(['paypal', url, method, body, requestId]);
                    return options.paypalResponse ? options.paypalResponse(url, method, body) : options.order || completedOrder();
                }
            };
            if (id === './_lib/payment-processing') return { processSuccessfulPayment: async (payment) => { calls.push(['processed', payment]); } };
            if (id === './_lib/paypal-finalize') return { finalizePayPalRegistration: async (order, pendingRecord) => {
                const capture = helper.completedCapture(order, pendingRecord);
                if (!capture) return false;
                calls.push(['processed', { paymentReference: order.id, amount: Number(pendingRecord.amount),
                    paymentMethod: 'paypal', source: 'registration' }]);
                return true;
            } };
            if (id === './create-payment-intent' && !options.realRegistrationValidation) return { validateRegistration: (_profile, _email, _pack, snapshot) => ({
                prenom: 'Test', nom: 'Eleve', lesson_unit_minutes: 45, password_hash: 'hashed', contract_purchase_snapshot: snapshot
            }) };
            if (id === './_lib/registration-discovery') return { assertRegistrationDiscoveryStorage: async () => {}, registrationDiscoveryResponse: () => null };
            if (id === './_lib/express-approval') return { checkApproval: async () => true };
            return sourceRequire(id);
        }
    });
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    return { calls, request: (body, headers = {}) => context.exports.handler({ httpMethod: 'POST', body: JSON.stringify(body), headers }) };
}

test('PayPal capture validates one completed EUR capture for the exact pending amount', () => {
    assert.equal(helper.completedCapture(completedOrder(), pending)?.id, '4E123456789012345');
    assert.equal(helper.completedCapture(completedOrder('1.00'), pending), null);
    assert.equal(helper.completedCapture({ ...completedOrder(), id: 'OTHER' }, pending), null);
    assert.equal(helper.completedCapture({ ...completedOrder(), status: 'APPROVED' }, pending), null);
});

test('PayPal rejects an exhausted checkout quota before validation or provider allocation', async () => {
    const api = endpoint('paypal-create-order', { rateDenied: true });
    const result = await api.request({ source: 'registration', customerEmail: 'student@example.test',
        packId: 'tarif-chill-20', amount: 79900, hours: 20, transmission: 'manual',
        cgvAccepted: true, cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION });
    assert.equal(result.statusCode, 429);
    assert.equal(api.calls.length, 0);
});

test('a replaced PayPal order cannot be captured or enrolled from an old browser tab', async () => {
    const api = endpoint('paypal-capture-order', { pending: { ...pending, superseded_at: '2030-01-01' } });
    assert.equal((await api.request({ orderId })).data.error, 'ORDER_SUPERSEDED');
    assert.equal(api.calls.some(call => call[0] === 'paypal' || call[0] === 'processed'), false);
});

test('markup in a registration email is rejected before PayPal creates an order', async () => {
    const api = endpoint('paypal-create-order');
    assert.equal((await api.request({ source: 'registration', customerEmail: '<i>@example.fr',
        packId: 'tarif-chill-20', amount: 79900, hours: 20, transmission: 'manual',
        cgvAccepted: true, cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION })).statusCode, 400);
    assert.equal(api.calls.some(call => call[0] === 'paypal' || call[0] === 'table'), false);
});

test('PayPal finalization passes the verified capture to the shared registration and invoice flow', async () => {
    const file = path.join(__dirname, '../netlify/functions/_lib/paypal-finalize.js');
    const native = createRequire(file);
    const calls = [];
    const context = vm.createContext({ module: { exports: {} }, require(id) {
        if (id === './payment-processing') return { processSuccessfulPayment: async value => { calls.push(value); } };
        return native(id);
    } });
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    assert.equal(await context.module.exports.finalizePayPalRegistration(completedOrder(), pending), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].eventId, 'paypal:4E123456789012345');
    assert.equal(calls[0].paymentMethod, 'paypal');
    assert.equal(calls[0].paymentReference, orderId);
    assert.equal(calls[0].amount, 799);
    assert.equal(calls[0].source, 'registration');
});

test('PayPal Live stays hidden without a configured capture webhook', () => {
    const keys = ['PAYPAL_CHECKOUT_ENABLED', 'PAYPAL_MODE', 'PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_WEBHOOK_ID'];
    const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    try {
        Object.assign(process.env, { PAYPAL_CHECKOUT_ENABLED: 'true', PAYPAL_MODE: 'live',
            PAYPAL_CLIENT_ID: 'public-id', PAYPAL_CLIENT_SECRET: 'server-secret' });
        delete process.env.PAYPAL_WEBHOOK_ID;
        assert.equal(helper.enabled(), false);
        process.env.PAYPAL_WEBHOOK_ID = 'WH-LIVE';
        assert.equal(helper.enabled(), true);
    } finally {
        for (const key of keys) {
            if (original[key] === undefined) delete process.env[key];
            else process.env[key] = original[key];
        }
    }
});

test('PayPal create order refuses the former price before calling PayPal', async () => {
    const api = endpoint('paypal-create-order');
    const result = await api.request({ source: 'registration', cgvAccepted: true, cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION,
        packId: 'tarif-accelere-auto-13', customerEmail: 'student@example.test', amount: 74900, hours: 13,
        transmission: 'auto', registration: { email: 'student@example.test' } });
    assert.equal(result.statusCode, 400);
    assert.equal(api.calls.length, 0);
});

test('PayPal create order uses the server price and never sets the pupil as payee', async () => {
    const api = endpoint('paypal-create-order', { order: { id: orderId, status: 'CREATED' } });
    const result = await api.request({ source: 'registration', cgvAccepted: true, cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION,
        packId: 'tarif-accelere-auto-13', customerEmail: 'student@example.test', amount: 77500, hours: 13,
        transmission: 'auto', registration: { email: 'student@example.test', password: 'safe-password' } });
    assert.equal(result.statusCode, 200);
    const order = api.calls.find((call) => call[0] === 'paypal' && call[1] === '/v2/checkout/orders')[3];
    assert.equal(order.purchase_units[0].amount.value, '775.00');
    assert.equal(order.purchase_units[0].amount.currency_code, 'EUR');
    assert.equal(order.purchase_units[0].payee, undefined);
    assert.ok(api.calls.some((call) => call[0] === 'rpc' && call[1] === 'replace_pending_registration'));
});

test('PayPal rejects an email reserved for partner access before creating an order', async () => {
    const api = endpoint('paypal-create-order', { partnerMembers: [{ status: 'active' }] });
    const result = await api.request({ source: 'registration', cgvAccepted: true, cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION,
        packId: 'tarif-accelere-auto-13', customerEmail: 'student@example.test', amount: 77500, hours: 13,
        transmission: 'auto', registration: { email: 'student@example.test', password: 'safe-password' } });
    assert.equal(result.statusCode, 409);
    assert.equal(result.data.error, 'ACCOUNT_EXISTS');
    assert.ok(!api.calls.some(call => call[0] === 'paypal' || call[0] === 'insert'));
});

test('PayPal does not create an order for a publicly submitted employer-funded registration', async () => {
    const api = endpoint('paypal-create-order', { realRegistrationValidation: true });
    const result = await api.request({ source: 'registration', cgvAccepted: true, cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION,
        packId: 'tarif-chill-20', customerEmail: 'student@example.test', amount: 79900, hours: 20,
        transmission: 'manual', registration: { email: 'student@example.test', password: 'safe-password',
            prenom: 'Test', nom: 'Eleve', telephone: '0600000000', lieuNaissance: 'Marseille', dateNaissance: '2000-05-14',
            contract_framework: { purpose: 'professional', payer: 'employer', funder_name: 'Entreprise fictive' } } });
    assert.equal(result.statusCode, 409);
    assert.equal(result.data.error, 'PUBLIC_REGISTRATION_FUNDER_INQUIRY_REQUIRED');
    assert.deepEqual(api.calls, []);
});

test('PayPal uses the seasonal amount while the offer is active', async () => {
    const api = endpoint('paypal-create-order', { now: '2026-12-26T22:59:59Z', order: { id: orderId, status: 'CREATED' } });
    const result = await api.request({ source: 'registration', cgvAccepted: true, cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION,
        packId: 'tarif-accelere-auto-13', customerEmail: 'student@example.test', amount: 74900, hours: 13,
        transmission: 'auto', registration: { email: 'student@example.test', password: 'safe-password' } });
    assert.equal(result.statusCode, 200);
    const order = api.calls.find(call => call[0] === 'paypal' && call[1] === '/v2/checkout/orders')[3];
    assert.equal(order.purchase_units[0].amount.value, '749.00');
    const snapshot = api.calls.find(call => call[0] === 'rpc' && call[1] === 'replace_pending_registration')[2].p_registration.profile.contract_purchase_snapshot;
    assert.equal(snapshot.base_amount_cents, 74900);
    assert.equal(snapshot.total_due_cents, 74900);
    assert.equal(snapshot.installment_fee_cents, 0);
});

test('PayPal capture never enrolls an uncompleted or mismatched order', async () => {
    for (const order of [{ ...completedOrder(), status: 'APPROVED' }, completedOrder('1.00')]) {
        const api = endpoint('paypal-capture-order', { order });
        const result = await api.request({ orderId });
        assert.equal(result.statusCode, 409);
        assert.equal(api.calls.some((call) => call[0] === 'processed'), false);
    }
});

test('PayPal completed capture enrolls with the verified amount and PayPal method', async () => {
    const api = endpoint('paypal-capture-order');
    const result = await api.request({ orderId });
    assert.equal(result.statusCode, 200);
    const payment = api.calls.find((call) => call[0] === 'processed')[1];
    assert.equal(payment.paymentReference, orderId);
    assert.equal(payment.amount, 799);
    assert.equal(payment.paymentMethod, 'paypal');
    assert.equal(payment.source, 'registration');
});

test('PayPal approved order is captured once with a stable request ID before enrollment', async () => {
    const api = endpoint('paypal-capture-order', { paypalResponse: (url, method) =>
        method === 'POST' && url.endsWith('/capture')
            ? completedOrder()
            : { id: orderId, status: 'APPROVED' } });
    const result = await api.request({ orderId });
    assert.equal(result.statusCode, 200);
    const capture = api.calls.find((call) => call[0] === 'paypal' && call[2] === 'POST');
    assert.equal(capture[1], `/v2/checkout/orders/${orderId}/capture`);
    assert.equal(capture[4], `breteuil-${orderId}`);
    assert.equal(api.calls.filter((call) => call[0] === 'processed').length, 1);
});

test('PayPal webhook rejects an invalid signature before reading an order', async () => {
    const previous = process.env.PAYPAL_WEBHOOK_ID;
    process.env.PAYPAL_WEBHOOK_ID = 'WH-TEST';
    try {
        const api = endpoint('paypal-webhook', { order: { verification_status: 'FAILURE' } });
        const result = await api.request({ event_type: 'PAYMENT.CAPTURE.COMPLETED' }, {
            'paypal-transmission-id': 'id', 'paypal-transmission-time': 'time',
            'paypal-cert-url': 'cert', 'paypal-auth-algo': 'SHA256withRSA', 'paypal-transmission-sig': 'sig'
        });
        assert.equal(result.statusCode, 401);
        assert.equal(api.calls.some((call) => call[0] === 'table'), false);
    } finally {
        if (previous === undefined) delete process.env.PAYPAL_WEBHOOK_ID;
        else process.env.PAYPAL_WEBHOOK_ID = previous;
    }
});

test('PayPal verified capture webhook resumes registration after the browser closes', async () => {
    const previous = process.env.PAYPAL_WEBHOOK_ID;
    process.env.PAYPAL_WEBHOOK_ID = 'WH-TEST';
    try {
        const api = endpoint('paypal-webhook', {
            order: completedOrder(),
            paypalResponse: (url) => url.includes('verify-webhook-signature')
                ? { verification_status: 'SUCCESS' } : completedOrder()
        });
        const result = await api.request({ event_type: 'PAYMENT.CAPTURE.COMPLETED',
            resource: { id: '4E123456789012345', supplementary_data: { related_ids: { order_id: orderId } } } }, {
            'paypal-transmission-id': 'id', 'paypal-transmission-time': 'time',
            'paypal-cert-url': 'cert', 'paypal-auth-algo': 'SHA256withRSA', 'paypal-transmission-sig': 'sig'
        });
        assert.equal(result.statusCode, 200);
        assert.ok(api.calls.some((call) => call[0] === 'processed'));
    } finally {
        if (previous === undefined) delete process.env.PAYPAL_WEBHOOK_ID;
        else process.env.PAYPAL_WEBHOOK_ID = previous;
    }
});

test('PayPal webhook cannot enroll a different capture', async () => {
    const previous = process.env.PAYPAL_WEBHOOK_ID;
    process.env.PAYPAL_WEBHOOK_ID = 'WH-TEST';
    try {
        const api = endpoint('paypal-webhook', { paypalResponse: (url) => url.includes('verify-webhook-signature')
            ? { verification_status: 'SUCCESS' } : completedOrder() });
        const result = await api.request({ event_type: 'PAYMENT.CAPTURE.COMPLETED',
            resource: { id: 'WRONG-CAPTURE', supplementary_data: { related_ids: { order_id: orderId } } } }, {
            'paypal-transmission-id': 'id', 'paypal-transmission-time': 'time',
            'paypal-cert-url': 'cert', 'paypal-auth-algo': 'SHA256withRSA', 'paypal-transmission-sig': 'sig'
        });
        assert.equal(result.statusCode, 409);
        assert.equal(api.calls.some((call) => call[0] === 'processed'), false);
    } finally {
        if (previous === undefined) delete process.env.PAYPAL_WEBHOOK_ID;
        else process.env.PAYPAL_WEBHOOK_ID = previous;
    }
});

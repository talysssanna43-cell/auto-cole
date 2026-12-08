const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

const read = file => fs.readFileSync(require('node:path').join(__dirname, '..', file), 'utf8');
function bundle(name) {
    const { document } = parseHTML(read('inscription.html'));
    return [...document.querySelectorAll('script[src]')].find(el => el.getAttribute('src').endsWith('/' + name))
        .getAttribute('src').replace(/^\//, '');
}
function installRecovery(context) {
    const source = read('assets/js/inscription.js');
    const start = source.indexOf('window.appendRegistrationRecoveryLink =');
    vm.runInContext(source.slice(start, source.indexOf('\n};', start) + 3), context);
}
for (const file of ['assets/js/paypal-registration.js', bundle('paypal-registration.js')]) test('PayPal owner recovery and ordinary failure: ' + file, async () => {
    const { document } = parseHTML('<html><head></head><body><div id="paypalButtonContainer"></div><div id="paypalPaymentFeedback"></div></body></html>');
    let callbacks;
    const context = vm.createContext({ document, URLSearchParams, console: { error() {} }, location: { search: '' },
        getSelectedPurchaseDetails: () => ({ amountCents: 79900 }), getContractRegistrationDetails: () => ({}), getRegistrationDiscoveryData: () => ({}),
        fetch: async url => url.endsWith('paypal-config') ? { ok: true, json: async () => ({ enabled: true, clientId: 'inert', mode: 'sandbox' }) }
            : { ok: false, json: async () => ({ error: 'REGISTRATION_ALREADY_STARTED' }) },
        paypal: { FUNDING: { PAYLATER: 'paylater' }, Buttons(options) { callbacks = options; return { isEligible: () => true, render: async () => {} }; } } });
    context.window = context;
    document.head.appendChild = script => { queueMicrotask(() => script.onload()); return script; };
    installRecovery(context);
    vm.runInContext(read(file), context);
    await context.preparePayPalRegistration({ email: 'owner@example.invalid' }, {}, { amountCents: 79900, packId: 'standard', packLabel: 'Standard' });
    let failure;
    try { await callbacks.createOrder(); } catch (error) { failure = error; }
    assert.equal(failure.code, 'REGISTRATION_ALREADY_STARTED');
    assert.doesNotThrow(() => callbacks.onError(failure));
    assert.equal(document.querySelectorAll('[data-registration-recovery]').length, 1);
    assert.equal(document.querySelector('[data-registration-recovery]').getAttribute('href'), 'reset-password.html');
    callbacks.onError(new Error('Unrelated failure'));
    assert.equal(document.querySelector('[data-registration-recovery]'), null);
});
for (const file of ['assets/js/stripe-installments-payment.js', bundle('stripe-installments-payment.js')]) test('Stripe 2x unpaid owner can recover without a card charge: ' + file, async () => {
    const { document } = parseHTML('<html><body><div id="installmentsPaymentFeedback"></div><button type="submit">Payer</button><label><h3>Standard</h3><input id="pack" name="pack" checked></label><input id="installmentsMandate"><input id="cgv"></body></html>');
    const select = document.querySelector.bind(document);
    document.querySelector = query => query === 'input[name="pack"]:checked' ? document.getElementById('pack') : select(query);
    document.getElementById('installmentsMandate').checked = true;
    const requests = [];
    const context = vm.createContext({ document, console: { error() {} },
        getSelectedPurchaseDetails: () => ({ amountCents: 79900, packId: 'standard', packLabel: 'Standard' }),
        getContractRegistrationDetails: () => ({}), getRegistrationDiscoveryData: () => ({}),
        fetch: async url => { requests.push(url); return { ok: false, json: async () => ({ error: 'REGISTRATION_ALREADY_STARTED', message: 'Reprise nécessaire' }) }; } });
    context.window = context;
    installRecovery(context);
    vm.runInContext(read(file), context);
    assert.equal(await context.processStripeInstallmentsPayment({ email: 'owner@example.invalid' }), null);
    assert.deepEqual(requests, ['/.netlify/functions/create-payment-intent']);
    assert.equal(document.querySelectorAll('[data-registration-recovery]').length, 1);
    assert.equal(document.querySelector('[data-registration-recovery]').getAttribute('href'), 'reset-password.html');
    assert.equal(document.querySelector('button').disabled, false);
});

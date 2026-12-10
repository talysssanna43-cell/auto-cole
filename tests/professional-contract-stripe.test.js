'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    SOURCE, createContractCheckout, refreshContractCheckout, processContractStripeEvent, paymentView
} = require('../netlify/functions/_lib/professional-contract-stripe');
const { professionalPayment } = require('../netlify/functions/student-professional-payment')._test;

const contractId = '00000000-0000-4000-8000-000000000012';
const orderId = '00000000-0000-4000-8000-000000000013';
const email = 'camille@example.invalid';
const createdAt = '2026-11-13T09:00:00Z';
const paidAt = '2026-11-13T09:05:00.000Z';
const start = Date.parse(createdAt);
const meta = { source: SOURCE, contract_id: contractId, order_id: orderId, stage: '1', customer_email: email };
const order = { order_id: orderId, stage: 1, amount_cents: 23970, currency: 'eur',
    created_at: createdAt, expires_at: '2026-11-13T10:00:00Z', checkout_session_id: null };
const checkout = { id: 'cs_test_example', mode: 'payment', currency: 'eur', amount_total: 23970,
    client_reference_id: orderId, metadata: meta, payment_status: 'unpaid', status: 'open',
    url: 'https://checkout.stripe.com/c/pay/cs_test_example' };
const paid = { ...checkout, payment_status: 'paid', status: 'complete', payment_intent: 'pi_example' };
const intent = { id: 'pi_example', metadata: meta, status: 'succeeded', currency: 'eur',
    amount: 23970, amount_received: 23970, latest_charge: 'ch_example' };
const charge = { id: 'ch_example', currency: 'eur', amount_captured: 23970, paid: true, captured: true,
    payment_intent: 'pi_example', created: Date.parse(paidAt) / 1000 };
const stages = [{ stage: 1, amount_cents: 23970, completed_courses: 0, received: false },
    { stage: 2, amount_cents: 27965, completed_courses: 10, received: false },
    { stage: 3, amount_cents: 27965, completed_courses: 20, received: false }];

function mockDb(results = {}) {
    const calls = [];
    return { calls, async rpc(name, args) {
        assert.equal(name, 'manage_contract_installment_checkout');
        assert.equal(args.p_contract_id, contractId);
        assert.equal(args.p_student_email, email);
        calls.push(args);
        return results[args.p_action] || { data: { ok: true } };
    } };
}

test('refunded, partially refunded and disputed charges cannot create a first professional receipt', async () => {
    for (const reversal of [{refunded:true}, {amount_refunded:1}, {disputed:true}]) {
        const db=mockDb();
        const stripe={paymentIntents:{retrieve:async()=>intent},charges:{retrieve:async()=>({...charge,...reversal})}};
        await assert.rejects(processContractStripeEvent(db,stripe,{id:'evt_delayed',type:'checkout.session.completed',data:{object:paid}}),/CONTRACT_PAYMENT_REVERSED/);
        assert.equal(db.calls.length,0);
        await assert.rejects(createContractCheckout(mockDb({reserve:{data:{...order,checkout_session_id:paid.id}}}),
            {...stripe,checkout:{sessions:{retrieve:async()=>paid}}}, {contractId,email,origin:'https://example.invalid',now:start}),/CONTRACT_PAYMENT_REVERSED/);
        await assert.rejects(refreshContractCheckout(db,{...stripe,checkout:{sessions:{retrieve:async()=>paid}}},
            {contractId,email,status:{...order,checkout_session_id:paid.id}}),/CONTRACT_PAYMENT_REVERSED/);
    }
});

test('a delayed intent event refreshes a stale expanded charge before settlement', async () => {
    const db=mockDb();let reads=0;
    const stripe={checkout:{sessions:{list:async()=>({data:[paid]})}},
        paymentIntents:{retrieve:async()=>{reads++;return intent;}},charges:{retrieve:async()=>({...charge,disputed:true})}};
    await assert.rejects(processContractStripeEvent(db,stripe,{id:'evt_old',type:'payment_intent.succeeded',data:{object:{...intent,latest_charge:charge}}}),/CONTRACT_PAYMENT_REVERSED/);
    assert.equal(reads,1);assert.equal(db.calls.length,0);
});

test('only the amount, expiry and stage reserved by PostgreSQL open a reusable card checkout', async () => {
    const db = mockDb({ reserve: { data: order } });
    const requests = [];
    const stripe = { checkout: { sessions: { async create(body, options) {
        requests.push({ body, options });
        return checkout;
    } } } };
    const actual = await createContractCheckout(db, stripe, { contractId, email, origin: 'https://example.invalid', now: start });
    assert.deepEqual(actual, { checkout_url: checkout.url });
    assert.equal(requests[0].body.line_items[0].price_data.unit_amount, 23970);
    assert.equal(requests[0].body.expires_at, Date.parse(order.expires_at) / 1000);
    assert.deepEqual(requests[0].body.payment_intent_data.metadata, meta);
    assert.equal(requests[0].options.idempotencyKey, 'professional-contract:' + orderId);
    assert.deepEqual(db.calls.map(call => call.p_action), ['reserve', 'attach']);
});

test('a previously attached paid session records one provider receipt using the confirmed charge time', async () => {
    const db = mockDb({ reserve: { data: { ...order, checkout_session_id: checkout.id } } });
    const stripe = {
        checkout: { sessions: { async retrieve() { return paid; } } },
        paymentIntents: { async retrieve() { return intent; } },
        charges: { async retrieve() { return charge; } }
    };
    assert.deepEqual(await createContractCheckout(db, stripe, { contractId, email, origin: 'https://example.invalid', now: start }), { confirmed: true });
    assert.deepEqual(db.calls.at(-1).p_checkout, {
        order_id: orderId, checkout_session_id: checkout.id, payment_intent_id: intent.id,
        amount_cents: 23970, currency: 'eur', paid_at: paidAt
    });
});

test('only a matching captured payment reaches the receipt RPC, with its Stripe event reference', async () => {
    const db = mockDb();
    const stripe = {
        checkout: { sessions: { async list() { return { data: [paid] }; } } },
        paymentIntents: { async retrieve() { return intent; } },
        charges: { async retrieve() { return charge; } }
    };
    await processContractStripeEvent(db, stripe, { id: 'evt_1', type: 'payment_intent.succeeded', data: { object: intent } });
    assert.equal(db.calls[0].p_action, 'settle');
    assert.equal(db.calls[0].p_checkout.event_id, 'evt_1');
    for (const candidate of [
        { ...paid, amount_total: 500 },
        { ...paid, metadata: { ...meta, stage: '2' } },
        { ...paid, currency: 'usd' }
    ]) await assert.rejects(processContractStripeEvent(db, stripe, { id: 'evt_2', type: 'checkout.session.completed', data: { object: candidate } }), /MISMATCH/);
    assert.equal(await processContractStripeEvent(db, stripe, { id: 'evt_3', type: 'checkout.session.completed',
        data: { object: { ...paid, payment_status: 'unpaid' } } }), null);
    assert.equal(db.calls.length, 1);
});

test('the authenticated checkout API never reaches Stripe before SQL allows payment', async () => {
    const db = mockDb({ reserve: { error: { message: 'CONTRACT_RECEIPT_WITHDRAWAL_ACTIVE' } } });
    const result = await professionalPayment({ httpMethod: 'POST', headers: {},
        body: JSON.stringify({ contract_id: contractId, amount_cents: 1, email: 'unrelated@example.invalid' }) }, {
        verifySession: () => ({ email }), getDb: () => db, assertActive: async () => {}, getSecret: () => 'sk_test_example',
        getStripe: () => ({ checkout: { sessions: { create() { assert.fail('Checkout created too early'); } } } })
    });
    assert.equal(result.statusCode, 409);
    assert.equal(JSON.parse(result.body).error, 'CONTRACT_RECEIPT_WITHDRAWAL_ACTIVE');
    assert.deepEqual(db.calls[0].p_checkout, {});
});

test('the student sees recorded receipts and course milestones without payment details leaking', () => {
    const declined = paymentView({ state: 'declined', stages: [] });
    assert.equal(declined.state, 'declined');
    assert.equal(declined.due_cents, undefined);
    const pending = paymentView({ state: 'withdrawal', stages, payment_from: '2026-11-27' });
    assert.equal(pending.withdrawal_ends_on, '2026-11-26');
    assert.equal(pending.total_cents, 79900);
    assert.equal(pending.due_cents, undefined);
    const second = paymentView({ state: 'payable', stages: [{ ...stages[0], received: true }, ...stages.slice(1)], completed_courses: 10,
        checkout_session_id: checkout.id });
    assert.equal(second.due_cents, 27965);
    assert.equal(second.paid_cents, 23970);
    assert.equal(second.agency_payment_available, false);
    assert.equal(second.next_completed_courses, 10);
    assert.equal(second.checkout_session_id, undefined);
    const prepaid = paymentView({ state: 'progress_required', paid_courses: 13, available_courses: 7,
        stages: stages.map((stage, index) => ({ ...stage, received: index < 2,
            completed_courses: [0, 6, 13][index], unlocked_courses: [6, 13, 20][index] })) });
    assert.equal(prepaid.state, 'awaiting_progress');
    assert.equal(prepaid.paid_courses, 13);
    assert.equal(prepaid.available_courses, 7);
    assert.equal(prepaid.next_completed_courses, 13);
    assert.equal(prepaid.due_cents, undefined);
    assert.deepEqual(prepaid.stages.map(stage => stage.unlocked_courses), [6, 13, 20]);
    const mixed = paymentView({ state: 'payable', paid_courses: 0, available_courses: 0,
        stages: [{ ...stages[0], received_cents: 10000 }, ...stages.slice(1)],
        manual_entries: [{ reference: 'private-receipt' }] });
    assert.equal(mixed.agency_payment_available, true);
    assert.equal(mixed.due_cents, 13970);
    assert.equal(mixed.paid_cents, 10000);
    assert.equal(mixed.stages[0].received_cents, 10000);
    assert.equal(mixed.available_courses, 0);
    assert.equal(mixed.manual_entries, undefined);
});

test('Stripe signatures are verified before a professional receipt can reach its database RPC', async () => {
    const Stripe = require('stripe');
    const fs = require('node:fs');
    const vm = require('node:vm');
    const { createRequire } = require('node:module');
    const webhookFile = require.resolve('../netlify/functions/stripe-webhook');
    const localRequire = createRequire(webhookFile);
    const fakeWebhookSecret = 'whsec_fictif';
    const db = mockDb();
    class StripeFixture {
        constructor() {
            this.webhooks = new Stripe('sk_test_fictif').webhooks;
            this.paymentIntents = { retrieve: async () => intent };
            this.charges = { retrieve: async () => charge };
        }
    }
    const output = {};
    vm.runInNewContext(fs.readFileSync(webhookFile, 'utf8'), { exports: output, Buffer, console: { error() {} },
        require(name) {
            if (name === 'stripe') return StripeFixture;
            if (name === './_lib/auth') return { getSupabaseAdmin: () => db,
                getEnv: name => name === 'STRIPE_WEBHOOK_SECRET' ? fakeWebhookSecret : 'sk_test_fictif' };
            if (name === './_lib/payment-processing') return { processSuccessfulPayment() { assert.fail('Generic payment handler'); } };
            return localRequire(name);
        }
    });
    const body = JSON.stringify({ id: 'evt_signed', type: 'checkout.session.completed', data: { object: paid } });
    const event = { body, headers: { 'stripe-signature': 'invalid' } };
    assert.equal((await output.handler(event)).statusCode, 400);
    assert.equal(db.calls.length, 0);
    const signature = new Stripe('sk_test_fictif').webhooks.generateTestHeaderString({ payload: body, secret: fakeWebhookSecret });
    assert.equal((await output.handler({ ...event, isBase64Encoded: true, body: Buffer.from(body).toString('base64'),
        headers: { 'Stripe-Signature': signature } })).statusCode, 200);
    assert.equal(db.calls[0].p_action, 'settle');
});

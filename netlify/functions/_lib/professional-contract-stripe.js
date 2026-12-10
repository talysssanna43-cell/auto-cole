'use strict';

const SOURCE = 'professional_contract_installment';
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const SESSION = /^cs_(?:test_|live_)?[a-zA-Z0-9_]+$/;
const INTENT = /^pi_[a-zA-Z0-9]+$/;
const normalizeEmail = email => String(email || '').trim().toLowerCase();
const providerId = value => typeof value === 'string' ? value : value?.id;

async function contractPaymentRpc(db, contractId, email, action, checkout = {}) {
    const { data, error } = await db.rpc('manage_contract_installment_checkout', {
        p_contract_id: contractId, p_student_email: email, p_action: action, p_checkout: checkout
    });
    if (error) throw Object.assign(Error(error.message), { code: error.code });
    return data;
}

function paymentMetadata(object) {
    const meta = object?.metadata;
    if (!meta || meta.source !== SOURCE || !UUID.test(meta.contract_id) || !UUID.test(meta.order_id)
        || !/^[1-3]$/.test(meta.stage) || !normalizeEmail(meta.customer_email)) {
        throw Error('CONTRACT_CHECKOUT_MISMATCH');
    }
    return meta;
}

function matchingMetadata(a, b) {
    return ['source', 'contract_id', 'order_id', 'stage', 'customer_email'].every(key => a[key] === b[key]);
}

function verifyCheckout(session, expected) {
    const metadata = paymentMetadata(session);
    if (!SESSION.test(session.id) || session.mode !== 'payment' || session.currency !== 'eur'
        || !Number.isSafeInteger(session.amount_total) || session.amount_total <= 0
        || session.client_reference_id !== metadata.order_id
        || (expected && !matchingMetadata(metadata, expected))) throw Error('CONTRACT_CHECKOUT_MISMATCH');
    return metadata;
}

async function verifyCapturedIntent(stripe, intent, intentId, amountCents, validateIntent, mismatch) {
    if (intent.id !== intentId) throw Error(mismatch);
    if (!validateIntent(intent) || intent.status !== 'succeeded'
        || intent.currency !== 'eur' || intent.amount_received !== amountCents
        || intent.amount !== amountCents || !intent.latest_charge) {
        throw Error(mismatch);
    }
    const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge
        : await stripe.charges.retrieve(intent.latest_charge);
    if (charge.paid !== true || charge.captured !== true || providerId(charge.payment_intent) !== intentId
        || charge.currency !== 'eur' || charge.amount_captured !== amountCents || !Number.isSafeInteger(charge.created)) {
        throw Error(mismatch);
    }
    return { payment_intent_id: intentId, paid_at: new Date(charge.created * 1000).toISOString(),
        reversed: charge.refunded === true || Number(charge.amount_refunded || 0) > 0 || charge.disputed === true };
}

async function verifyCapturedCheckout(stripe, session, validateIntent, mismatch = 'CONTRACT_CHECKOUT_MISMATCH') {
    if (session.payment_status !== 'paid' || session.status !== 'complete') return null;
    const intentId = providerId(session.payment_intent);
    if (!INTENT.test(intentId)) throw Error(mismatch);
    // Webhook objects describe the event time. Always refresh before first settlement.
    const intent = await stripe.paymentIntents.retrieve(intentId);
    return verifyCapturedIntent(stripe, intent, intentId, session.amount_total, validateIntent, mismatch);
}

async function verifyPriorProfessionalReceipt(stripe, receipt) {
    const mismatch = 'CLASSIC_SWITCH_AUTO_RECONCILIATION_REQUIRED';
    const email = normalizeEmail(receipt?.student_email);
    const intentId = receipt?.payment_intent_id;
    if (!email || !UUID.test(receipt?.contract_id) || !INTENT.test(intentId)) throw Error(mismatch);
    const expected = expectedMetadata({ ...receipt, currency: 'eur' }, receipt.contract_id, email);
    const intent = await stripe.paymentIntents.retrieve(intentId, { expand: ['latest_charge'] });
    const captured = await verifyCapturedIntent(stripe, intent, intentId, receipt.amount_cents,
        value => matchingMetadata(value.metadata || {}, expected), mismatch);
    if (captured.reversed) throw Error(mismatch);
}

async function settleCheckout(db, stripe, session, eventId) {
    const meta = verifyCheckout(session);
    const captured = await verifyCapturedCheckout(stripe, session, intent => matchingMetadata(paymentMetadata(intent), meta));
    if (!captured) return null;
    if (captured.reversed) throw Error('CONTRACT_PAYMENT_REVERSED');
    return contractPaymentRpc(db, meta.contract_id, normalizeEmail(meta.customer_email), 'settle', {
        order_id: meta.order_id, checkout_session_id: session.id, payment_intent_id: captured.payment_intent_id, paid_at: captured.paid_at,
        amount_cents: session.amount_total, currency: session.currency,
        ...(eventId ? { event_id: eventId } : {})
    });
}

async function expireCheckout(db, session) {
    const meta = verifyCheckout(session);
    if (session.status !== 'expired' || session.payment_status !== 'unpaid') throw Error('CONTRACT_CHECKOUT_MISMATCH');
    return contractPaymentRpc(db, meta.contract_id, normalizeEmail(meta.customer_email), 'expire', {
        order_id: meta.order_id, checkout_session_id: session.id
    });
}

async function processContractStripeEvent(db, stripe, event) {
    const object = event.data.object;
    if (event.type === 'checkout.session.expired') return expireCheckout(db, object);
    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
        return settleCheckout(db, stripe, object, event.id);
    }
    if (event.type === 'payment_intent.succeeded') {
        const meta = paymentMetadata(object);
        const { data } = await stripe.checkout.sessions.list({ payment_intent: object.id, limit: 5 });
        const session = data.find(item => matchingMetadata(item.metadata || {}, meta));
        if (!session || session.payment_status !== 'paid' || session.status !== 'complete') {
            // Stripe may deliver the intent event before Checkout finalizes its Session.
            throw Error('CONTRACT_CHECKOUT_CONFIRMATION_PENDING');
        }
        return settleCheckout(db, stripe, session, event.id);
    }
    return null;
}

function expectedMetadata(order, contractId, email) {
    if (!UUID.test(order?.order_id) || !Number.isSafeInteger(order.amount_cents) || order.amount_cents <= 0
        || !Number.isInteger(order.stage) || order.stage < 1 || order.stage > 3 || order.currency !== 'eur') {
        throw Error('CONTRACT_CHECKOUT_MISMATCH');
    }
    return { source: SOURCE, contract_id: contractId, order_id: order.order_id, stage: String(order.stage), customer_email: email };
}

function validatedUrl(session) {
    const url = new URL(session.url || '');
    if (url.protocol !== 'https:' || url.host !== 'checkout.stripe.com' || url.username || url.password) {
        throw Error('CONTRACT_CHECKOUT_MISMATCH');
    }
    return url.href;
}

async function recoverSession(stripe, order, metadata) {
    // An expired local reservation may still represent a real provider payment.
    const created = Math.floor(Date.parse(order.created_at) / 1000);
    const expires = Math.floor(Date.parse(order.expires_at) / 1000);
    if (!Number.isSafeInteger(created) || !Number.isSafeInteger(expires) || expires <= created) {
        throw Error('CONTRACT_CHECKOUT_MISMATCH');
    }
    let match = null;
    for await (const session of stripe.checkout.sessions.list({ created: { gte: created - 60, lte: expires + 60 }, limit: 100 })) {
        if (session.client_reference_id !== order.order_id) continue;
        verifyCheckout(session, metadata);
        if (match) throw Error('CONTRACT_CHECKOUT_MISMATCH');
        match = session;
    }
    return match;
}

async function createContractCheckout(db, stripe, { contractId, email, origin, now = Date.now() }) {
    for (let retry = 0; retry < 2; retry++) {
        const order = await contractPaymentRpc(db, contractId, email, 'reserve');
        const payerEmail = normalizeEmail(order.order_student_email) || email;
        const meta = expectedMetadata(order, contractId, payerEmail);
        const expiry = Date.parse(order.expires_at);
        if (!Number.isFinite(expiry)) throw Error('CONTRACT_CHECKOUT_MISMATCH');
        let session;
        if (order.checkout_session_id) {
            session = await stripe.checkout.sessions.retrieve(order.checkout_session_id);
        } else if (expiry - now <= 35 * 60 * 1000) {
            session = await recoverSession(stripe, order, meta);
            if (!session) {
                if (now <= expiry + 120000) return { processing: true };
                await contractPaymentRpc(db, contractId, email, 'expire_unattached', { order_id: order.order_id });
                continue;
            }
        } else {
            const returnUrl = origin + '/espace-eleve.html?professional_payment=return#mon-parcours-contract';
            session = await stripe.checkout.sessions.create({
                mode: 'payment',
                payment_method_types: ['card'],
                customer_email: payerEmail,
                client_reference_id: order.order_id,
                expires_at: Math.floor(expiry / 1000),
                line_items: [{ quantity: 1, price_data: {
                    currency: 'eur', unit_amount: order.amount_cents,
                    product_data: { name: 'Versement ' + order.stage + ' de ta formation professionnelle' }
                } }],
                success_url: returnUrl,
                cancel_url: origin + '/espace-eleve.html?professional_payment=cancel#mon-parcours-contract',
                metadata: meta,
                payment_intent_data: { metadata: meta }
            }, { idempotencyKey: 'professional-contract:' + order.order_id });
        }
        verifyCheckout(session, meta);
        if (session.amount_total !== order.amount_cents) throw Error('CONTRACT_CHECKOUT_MISMATCH');
        if (session.status === 'expired') {
            await expireCheckout(db, session);
            continue;
        }
        if (session.payment_status === 'paid') {
            const result = await settleCheckout(db, stripe, session);
            return result ? { confirmed: true } : { processing: true };
        }
        if (session.status !== 'open' || session.payment_status !== 'unpaid') return { processing: true };
        const url = validatedUrl(session);
        await contractPaymentRpc(db, contractId, email, 'attach', { order_id: order.order_id, checkout_session_id: session.id });
        return { checkout_url: url };
    }
    return { processing: true };
}

async function refreshContractCheckout(db, stripe, { contractId, email, status }) {
    const session = await stripe.checkout.sessions.retrieve(status.checkout_session_id);
    const meta = verifyCheckout(session);
    const owner = normalizeEmail(status.order_student_email) || email;
    if (meta.contract_id !== contractId || normalizeEmail(meta.customer_email) !== owner
        || meta.order_id !== status.order_id) throw Error('CONTRACT_CHECKOUT_MISMATCH');
    if (session.status === 'expired') {
        await expireCheckout(db, session);
        return contractPaymentRpc(db, contractId, email, 'status');
    }
    if (session.status === 'complete' && session.payment_status === 'paid') {
        await settleCheckout(db, stripe, session);
        return contractPaymentRpc(db, contractId, email, 'status');
    }
    if (session.status === 'complete') return { ...status, state: 'processing' };
    return status;
}

function paymentView(status) {
    const states = {
        awaiting_signatures: 'awaiting_signatures', awaiting_activation: 'awaiting_activation',
        withdrawal: 'withdrawal', progress_required: 'awaiting_progress', payable: 'due',
        checkout_pending: 'due', processing: 'processing', paid: 'paid', declined: 'declined',
        attendance_review_required: 'attendance_review_required', schedule_unavailable: 'schedule_unavailable'
    };
    const state = states[status?.state];
    if (!state) throw Error('CONTRACT_PAYMENT_UNAVAILABLE');
    const entries = (status.stages || []).filter(stage => stage.amount_cents > 0);
    const next = entries.find(stage => !stage.received);
    const stages = entries.map((stage, index) => ({
        label: index === 0 ? 'Premier versement' : index === entries.length - 1 ? 'Dernier versement' : 'Deuxième versement',
        amount_cents: stage.amount_cents,
        received_cents: stage.received ? stage.amount_cents : Number.isSafeInteger(stage.received_cents) ? stage.received_cents : 0,
        completed_courses: stage.completed_courses,
        ...(Number.isSafeInteger(stage.unlocked_courses) ? { unlocked_courses: stage.unlocked_courses } : {}),
        status: stage.received ? 'paid' : stage === next && ['due', 'processing'].includes(state) ? state : 'pending'
    }));
    const payment = {
        state,
        stages,
        agency_payment_available: entries.some(stage => Number.isSafeInteger(stage.received_cents)),
        completed_courses: Number(status.completed_courses) || 0,
        total_cents: stages.reduce((sum, stage) => sum + stage.amount_cents, 0),
        paid_cents: stages.reduce((sum, stage) => sum + stage.received_cents, 0)
    };
    if (Number.isSafeInteger(status.paid_courses) && Number.isSafeInteger(status.available_courses)) {
        payment.paid_courses = status.paid_courses;
        payment.available_courses = status.available_courses;
    }
    if (next) {
        const nextView = stages[entries.indexOf(next)];
        payment.next_completed_courses = next.completed_courses;
        payment.stage_label = nextView.label;
        if (state === 'due') payment.due_cents = nextView.amount_cents - nextView.received_cents;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(status.payment_from)) {
        const end = new Date(status.payment_from + 'T00:00:00Z');
        end.setUTCDate(end.getUTCDate() - 1);
        payment.payment_from = status.payment_from;
        payment.withdrawal_ends_on = end.toISOString().slice(0, 10);
    }
    return payment;
}

module.exports = { SOURCE, UUID, contractPaymentRpc, createContractCheckout, refreshContractCheckout, processContractStripeEvent,
    paymentView, verifyCapturedCheckout, verifyPriorProfessionalReceipt };

const { randomUUID } = require('node:crypto');
const { matchesPayPalPack } = require('./paypal-pack-purchase');

const REPLACEABLE_CONFLICTS = new Set(['PACK_CHECKOUT_ALREADY_OPEN', 'PACK_TERMS_ORDER_CHANGED']);
const PAYMENT_PENDING = 'PACK_PAYMENT_CONFIRMATION_PENDING';

async function rpc(db, name, parameters) {
    const { data, error } = await db.rpc(name, parameters);
    if (error) throw error;
    return data;
}

async function withCheckoutLease(db, email, action) {
    const lease = { p_email: email, p_token: randomUUID() };
    if (await rpc(db, 'manage_pack_checkout_lease', { ...lease, p_acquire: true }) !== true) {
        throw Error('PACK_CHECKOUT_BUSY');
    }
    try {
        return await action(lease);
    } finally {
        try { await rpc(db, 'manage_pack_checkout_lease', { ...lease, p_acquire: false }); }
        catch (error) { console.error('pack checkout lease release:', error.code || error.message); }
    }
}

async function readOrders(db, table, email, fields) {
    const { data, error } = await db.from(table).select(fields).eq('user_email', email).eq('status', 'awaiting_payment')
        .gt('expires_at', new Date().toISOString()).limit(2);
    if (error) throw error;
    return data || [];
}

async function findConflict(db, email) {
    const [purchases, changes] = await Promise.all([
        readOrders(db, 'pack_purchase_orders', email, 'id,user_email,pack_id,payment_method,amount_cents,provider_order_id,paypal_capture_started_at,created_at,expires_at,terms_acceptance,carried_courses'),
        readOrders(db, 'student_pack_change_orders', email, 'id,user_email,quote,amount_cents,created_at,expires_at,terms_acceptance')
    ]);
    if (purchases.some(order => order.paypal_capture_started_at)) throw Error(PAYMENT_PENDING);
    const candidates = [
        ...purchases.map(order => ({ ...order, kind: 'pack_purchase' })),
        ...changes.map(order => ({ ...order, kind: 'pack_change', pack_id: order.quote?.new_pack, payment_method: 'stripe_checkout' }))
    ].filter(order => Date.parse(order.expires_at) > Date.now());
    if (candidates.length > 1) throw Error(PAYMENT_PENDING);
    return candidates[0];
}

async function findStripeSession(stripe, order) {
    if (!stripe) throw Error('PACK_CHECKOUT_STATUS_UNAVAILABLE');
    const start = Math.floor(Date.parse(order.created_at) / 1000) - 10;
    const end = Math.ceil(Date.parse(order.expires_at) / 1000);
    const matches = [];
    for await (const session of stripe.checkout.sessions.list({ created: { gte: start, lte: end }, limit: 100 })) {
        const meta = session.metadata;
        if (meta?.pack_order_id === order.id && meta.source === order.kind && meta.customer_email === order.user_email) matches.push(session);
    }
    if (matches.length !== 1) throw Error('PACK_CHECKOUT_STATUS_UNAVAILABLE');
    return matches[0];
}

function sameSelection(order, selection) {
    return order.kind === selection.kind && order.pack_id === selection.packId
        && order.payment_method === selection.paymentMethod && order.amount_cents === selection.amountCents
        && order.terms_acceptance?.sha256 === selection.termsSha256
        && (order.kind !== 'pack_change' || selection.matchesQuote(order.quote));
}

async function stopOrResumeStripe(stripe, order, resume) {
    let session = await findStripeSession(stripe, order);
    if (session.status === 'open' && session.payment_status === 'unpaid') {
        if (resume && session.url) return { url: session.url };
        try { session = await stripe.checkout.sessions.expire(session.id); }
        catch (_) { session = await stripe.checkout.sessions.retrieve(session.id); }
    }
    if (session.status !== 'expired' || session.payment_status !== 'unpaid') throw Error(PAYMENT_PENDING);
    if (session.payment_intent) {
        const intent = await stripe.paymentIntents.retrieve(session.payment_intent);
        if (intent.status !== 'canceled' || intent.amount_received !== 0) throw Error(PAYMENT_PENDING);
    }
    return null;
}

async function stopOrResumePayPal(request, purchase, resume) {
    if (!purchase.provider_order_id) return null;
    if (!request) throw Error('PACK_CHECKOUT_STATUS_UNAVAILABLE');
    const order = await request('/v2/checkout/orders/' + purchase.provider_order_id);
    if (!matchesPayPalPack(order, purchase)) throw Error('PACK_CHECKOUT_STATUS_UNAVAILABLE');
    if (!['CREATED', 'PAYER_ACTION_REQUIRED', 'APPROVED', 'VOIDED'].includes(order.status)
        || order.purchase_units[0].payments?.captures?.length) throw Error(PAYMENT_PENDING);
    return resume && order.status !== 'VOIDED' ? { orderId: purchase.provider_order_id } : null;
}

async function prepareReplaceableCheckout(db, email, selection, prepare, open, providers) {
    return withCheckoutLease(db, email, async lease => {
        // A failed or timed-out capture can outlive the original checkout expiry.
        const pendingCapture = await rpc(db, 'pack_paypal_capture_pending', { p_email: email });
        if (pendingCapture) throw Error(PAYMENT_PENDING);
        let prepared = await prepare();
        if (!REPLACEABLE_CONFLICTS.has(prepared.error?.message)) {
            if (prepared.error) throw prepared.error;
            return open(prepared.data);
        }
        const order = await findConflict(db, email);
        if (order) {
            const resume = sameSelection(order, selection);
            const reopened = order.payment_method === 'paypal'
                ? await stopOrResumePayPal(providers.paypalRequest, order, resume)
                : await stopOrResumeStripe(providers.stripe, order, resume);
            if (reopened) return { ok: true, ...reopened, change: {
                to_pack: order.pack_id, amount_due: order.amount_cents / 100,
                ...(order.kind === 'pack_purchase' ? { carried_courses: Number(order.carried_courses || 0) }
                    : { previous_paid: Number(order.quote?.prior_paid_cents || 0) / 100 })
            } };
            const released = await rpc(db, 'release_unpaid_pack_checkout', { ...lease, p_order_id: order.id, p_kind: order.kind });
            if (released !== true) throw Error(PAYMENT_PENDING);
        }
        prepared = await prepare();
        if (REPLACEABLE_CONFLICTS.has(prepared.error?.message)) throw Error(PAYMENT_PENDING);
        if (prepared.error) throw prepared.error;
        return open(prepared.data);
    });
}

const messages = {
    PACK_CHECKOUT_BUSY: 'La préparation de ton paiement est en cours. Réessaie dans quelques secondes.',
    PACK_PAYMENT_CONFIRMATION_PENDING: 'Un paiement est en cours de confirmation. Vérifie son résultat avant de recommencer.',
    PAID_PACK_AWAITING_REVIEW: 'Un paiement a déjà été reçu pour ton dossier. Attends sa confirmation avant de recommencer.',
    PACK_CHECKOUT_STATUS_UNAVAILABLE: 'Le paiement précédent ne peut pas être vérifié pour le moment. Réessaie ou reprends le paiement déjà ouvert.'
};

module.exports = { prepareReplaceableCheckout, withCheckoutLease, checkoutReplacementMessage: code => messages[code] };

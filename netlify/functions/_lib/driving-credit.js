const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const norm = value => String(value || '').trim().toLowerCase();
const missing = error => ['42883', 'PGRST202'].includes(error?.code);
async function rpc(db, name, args) {
    const result = await db.rpc(name, args);
    if (result.error) throw result.error;
    return result.data;
}
async function getDrivingCreditBalance(db, email) {
    if (typeof db.rpc !== 'function') return { available: false, balance_cents: 0, reserved_cents: 0, available_cents: 0 };
    const result = await db.rpc('student_driving_credit_balance', { p_email: norm(email) });
    if (result.error) {
        if (missing(result.error)) return { available: false, balance_cents: 0, reserved_cents: 0, available_cents: 0 };
        throw result.error;
    }
    const balance = result.data;
    if (!balance || !['balance_cents', 'reserved_cents', 'available_cents'].every(key => Number.isSafeInteger(Number(balance[key])) && Number(balance[key]) >= 0)
        || Number(balance.balance_cents) !== Number(balance.reserved_cents) + Number(balance.available_cents)) throw new Error('DRIVING_CREDIT_BALANCE_MISMATCH');
    return { available: true, ...Object.fromEntries(['balance_cents', 'reserved_cents', 'available_cents'].map(key => [key, Number(balance[key])])) };
}
async function getOrder(db, id) {
    if (!UUID.test(String(id || ''))) throw new Error('INVALID_DRIVING_CREDIT_ORDER');
    const result = await db.from('student_driving_credit_topup_orders').select('*').eq('id', id).maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) throw new Error('DRIVING_CREDIT_ORDER_NOT_FOUND');
    return result.data;
}
function metadataFor(order) {
    return { ...order.terms_metadata, source: 'driving_credit_topup', driving_credit_order_id: order.id,
        customer_email: order.user_email, payer_email: order.payer_email,
        ...(order.parent_access_id ? { parent_access_id: order.parent_access_id } : {}),
        hours: String(order.quantity), unit_price_cents: String(order.unit_amount_cents),
        credit_used_cents: String(order.credit_cents), total_cents: String(order.total_cents), amount_due_cents: String(order.amount_due_cents),
        transmission: order.transmission, pack_id: 'heures-conduite', pack_label: order.pack_label,
        lesson_contract_id: order.contract_id || 'legacy', lesson_unit_minutes: String(order.lesson_unit_minutes) };
}
function verifyMetadata(order, metadata) {
    const expected = metadataFor(order);
    for (const key of ['source', 'driving_credit_order_id', 'customer_email', 'payer_email', 'parent_access_id', 'hours', 'unit_price_cents',
        'credit_used_cents', 'total_cents', 'amount_due_cents', 'transmission', 'pack_id', 'lesson_contract_id', 'lesson_unit_minutes']) {
        if (String(metadata?.[key] || '') !== String(expected[key] || '')) throw new Error('DRIVING_CREDIT_PAYMENT_MISMATCH');
    }
}
async function settleVerifiedCreditPayment(db, input) {
    const order = await getOrder(db, input.orderId);
    verifyMetadata(order, input.metadata);
    if (norm(input.email) !== order.user_email || input.currency !== 'eur' || !Number.isSafeInteger(input.amountCents)
        || input.amountCents !== order.amount_due_cents || !/^pi_[a-zA-Z0-9]+$/.test(String(input.paymentReference || ''))
        || (order.payment_reference && order.payment_reference !== input.paymentReference)
        || (input.checkoutId && order.checkout_session_id && order.checkout_session_id !== input.checkoutId)) throw new Error('DRIVING_CREDIT_PAYMENT_MISMATCH');
    if (input.checkoutId && !order.checkout_session_id) await rpc(db, 'attach_driving_credit_checkout', { p_order_id: order.id,
        p_checkout_session_id: input.checkoutId, p_expires_at: new Date(input.checkoutExpiresAt * 1000).toISOString() });
    return rpc(db, 'settle_driving_credit_topup', { p_order_id: order.id, p_payment_reference: input.paymentReference,
        p_amount_cents: input.amountCents, p_currency: input.currency, p_event_id: input.eventId });
}
async function settleCreditCheckout(db, session, { email, parentAccessId, payerEmail } = {}) {
    if (session.payment_status !== 'paid' || !session.payment_intent || session.metadata?.source !== 'driving_credit_topup') throw new Error('PAYMENT_NOT_COMPLETED');
    const metadata = session.metadata;
    if (email && norm(metadata.customer_email) !== norm(email)) throw new Error('PAYMENT_OWNER_MISMATCH');
    if (parentAccessId && (metadata.parent_access_id !== parentAccessId || norm(metadata.payer_email) !== norm(payerEmail))) throw new Error('PAYMENT_OWNER_MISMATCH');
    return settleVerifiedCreditPayment(db, { orderId: metadata.driving_credit_order_id, metadata, email: metadata.customer_email,
        currency: session.currency, amountCents: session.amount_total, paymentReference: typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent.id,
        checkoutId: session.id, checkoutExpiresAt: session.expires_at, eventId: `confirm:${session.id}` });
}
async function releaseExpiredCreditCheckout(db, session) {
    if (session.status !== 'expired' || session.payment_status === 'paid' || session.metadata?.source !== 'driving_credit_topup') throw new Error('DRIVING_CREDIT_CHECKOUT_MISMATCH');
    const order = await getOrder(db, session.metadata.driving_credit_order_id);
    verifyMetadata(order, session.metadata);
    if (['settled', 'pending_review'].includes(order.status)) throw new Error('DRIVING_CREDIT_ORDER_ALREADY_PAID');
    if ((order.checkout_session_id && order.checkout_session_id !== session.id) || session.amount_total !== order.amount_due_cents || session.currency !== 'eur') throw new Error('DRIVING_CREDIT_CHECKOUT_MISMATCH');
    if (!order.checkout_session_id) await rpc(db, 'attach_driving_credit_checkout', { p_order_id: order.id, p_checkout_session_id: session.id,
        p_expires_at: new Date(session.expires_at * 1000).toISOString() });
    return rpc(db, 'release_driving_credit_topup', { p_order_id: order.id, p_checkout_session_id: session.id, p_creation_failed: false });
}
async function sendCreditInvoiceIfNeeded(db, result) {
    if (!UUID.test(String(result?.invoice_id || ''))) return;
    const reference = Number(result.amount_paid_cents) > 0 ? result.payment_reference : null;
    if (reference && !/^pi_[a-zA-Z0-9]+$/.test(String(reference))) return;
    try {
        await require('./payment-processing').sendInvoiceIfNeeded(db, reference, Number(result.hours_available), { invoiceId: result.invoice_id });
    } catch (error) {
        // Delivery is secondary; the committed payment and courses stay valid.
        console.error('driving credit invoice email:', error.message);
    }
}
async function findCreditCheckoutSession(stripe, order) {
    let cursor;
    for (let page = 0; page < 10; page++) {
        const listed = await stripe.checkout.sessions.list({ limit: 100, created: { gte: Math.floor(new Date(order.created_at).getTime() / 1000) - 60,
            lte: Math.floor(new Date(order.created_at).getTime() / 1000) + 3600 }, ...(cursor ? { starting_after: cursor } : {}) });
        const match = listed.data.find(item => item.client_reference_id === order.id && item.metadata?.driving_credit_order_id === order.id);
        if (match) return stripe.checkout.sessions.retrieve(match.id);
        if (!listed.has_more || !listed.data.length) break;
        cursor = listed.data[listed.data.length - 1].id;
    }
    throw new Error('DRIVING_CREDIT_REQUIRES_REVIEW');
}
async function reconcileDrivingCreditOrder(db, stripe, order) {
    if (['settled', 'pending_review'].includes(order.status)) return { completed: true, result: order.result };
    if (!['creating', 'checkout'].includes(order.status)) throw new Error('DRIVING_CREDIT_ORDER_CLOSED');
    if (order.amount_due_cents === 0) {
        try {
            return { completed: true, result: await rpc(db, 'settle_driving_credit_topup', { p_order_id: order.id,
                p_payment_reference: 'credit:' + order.id, p_amount_cents: 0, p_currency: 'eur', p_event_id: 'credit:' + order.id }) };
        } catch (error) {
            if (error.message === 'CONTRACT_RECONCILIATION_REQUIRED') await rpc(db, 'release_driving_credit_topup', { p_order_id: order.id, p_checkout_session_id: null, p_creation_failed: true });
            throw error;
        }
    }
    // The server persists the exact payload before its first Stripe request.
    // With no payload and no attached session, no provider request was sent.
    if (!order.checkout_session_id && !order.checkout_payload) {
        if (order.checkout_protocol_version !== 1) throw new Error('DRIVING_CREDIT_REQUIRES_REVIEW');
        await rpc(db, 'release_driving_credit_topup', { p_order_id: order.id, p_checkout_session_id: null, p_creation_failed: true });
        return { released: true };
    }
    const session = order.checkout_session_id ? await stripe.checkout.sessions.retrieve(order.checkout_session_id) : await findCreditCheckoutSession(stripe, order);
    verifyMetadata(order, session.metadata);
    if ((order.checkout_session_id && session.id !== order.checkout_session_id) || session.amount_total !== order.amount_due_cents || session.currency !== 'eur') throw new Error('DRIVING_CREDIT_CHECKOUT_MISMATCH');
    if (!order.checkout_session_id) await rpc(db, 'attach_driving_credit_checkout', { p_order_id: order.id, p_checkout_session_id: session.id, p_expires_at: new Date(session.expires_at * 1000).toISOString() });
    if (session.payment_status === 'paid') return { completed: true, result: await settleCreditCheckout(db, session, { email: order.user_email }) };
    if (session.status === 'expired') { await releaseExpiredCreditCheckout(db, session); return { released: true }; }
    if (!session.url) throw new Error('DRIVING_CREDIT_REQUIRES_REVIEW');
    return { url: session.url, checkout_session_id: session.id };
}
async function createDrivingCreditCheckout({ db, stripe, input, origin, parent = false }) {
    const balance = await getDrivingCreditBalance(db, input.email);
    if (!balance.available) return null;
    // An already settled request still exists after the last cent of credit is
    // spent. Replaying it must not create a second full-price checkout.
    let previous = null;
    if (UUID.test(String(input.request_id || ''))) {
        const lookup = await db.from('student_driving_credit_topup_orders').select('*').eq('id', input.request_id).maybeSingle();
        if (lookup.error) throw lookup.error;
        previous = lookup.data;
        if (previous && (previous.user_email !== norm(input.email) || previous.quantity !== input.quantity || previous.unit_amount_cents !== input.unit_amount_cents
            || previous.payer_email !== norm(input.payer_email) || previous.parent_access_id !== (input.parent_access_id || null))) throw new Error('DRIVING_CREDIT_REQUEST_REUSED');
        if (previous && ['settled', 'pending_review'].includes(previous.status)) return { ok: true, completed: true, result: previous.result,
            credit_used_cents: previous.credit_cents, amount_due_cents: previous.amount_due_cents, total_cents: previous.total_cents };
    }
    if (!previous && balance.balance_cents === 0) return null;
    if (!UUID.test(String(input.request_id || ''))) throw new Error('DRIVING_CREDIT_REQUEST_REQUIRED');
    const order = await rpc(db, 'reserve_driving_credit_topup', { p_order: input });
    const output = { ok: true, credit_used_cents: order.credit_cents, amount_due_cents: order.amount_due_cents, total_cents: order.total_cents };
    if (order.status === 'settled' || order.status === 'pending_review') return { ...output, completed: true, result: order.result };
    if (['expired', 'failed'].includes(order.status)) throw new Error('DRIVING_CREDIT_ORDER_CLOSED');
    if (order.amount_due_cents === 0) {
        try {
            const result = await rpc(db, 'settle_driving_credit_topup', { p_order_id: order.id, p_payment_reference: 'credit:' + order.id,
                p_amount_cents: 0, p_currency: 'eur', p_event_id: 'credit:' + order.id });
            return { ...output, completed: true, result };
        } catch (error) {
            if (error.message === 'CONTRACT_RECONCILIATION_REQUIRED') await rpc(db, 'release_driving_credit_topup', { p_order_id: order.id, p_checkout_session_id: null, p_creation_failed: true });
            throw error;
        }
    }
    if (order.checkout_session_id) {
        const session = await stripe.checkout.sessions.retrieve(order.checkout_session_id);
        if (session.payment_status === 'paid') return { ...output, completed: true, result: await settleCreditCheckout(db, session, { email: input.email }) };
        if (session.status === 'expired') { await releaseExpiredCreditCheckout(db, session); throw new Error('DRIVING_CREDIT_ORDER_CLOSED'); }
        verifyMetadata(order, session.metadata);
        if (session.amount_total !== order.amount_due_cents || session.currency !== 'eur' || !session.url) throw new Error('DRIVING_CREDIT_CHECKOUT_MISMATCH');
        return { ...output, url: session.url, checkout_session_id: session.id };
    }
    const metadata = metadataFor(order);
    const checkoutPayload = await rpc(db, 'prepare_driving_credit_checkout', { p_order_id: order.id, p_payload: { payment_method_types: ['card'],
        line_items: [{ price_data: { currency: 'eur', product_data: { name: 'Cours de conduite - complément après utilisation de ton avoir',
            description: `${order.pack_label}. Avoir utilisé : ${(order.credit_cents / 100).toFixed(2)} EUR.` }, unit_amount: order.amount_due_cents }, quantity: 1 }],
        mode: 'payment', expires_at: Math.floor(new Date(order.created_at).getTime() / 1000) + 3600,
        success_url: parent ? `${origin}/espace-parent.html?parent_payment=success&session_id={CHECKOUT_SESSION_ID}` : `${origin}/espace-eleve.html?payment_success=true&session_id={CHECKOUT_SESSION_ID}&purchase=hours#tab-profile`,
        cancel_url: parent ? `${origin}/espace-parent.html?parent_payment=cancelled` : `${origin}/espace-eleve.html?payment_success=false&purchase=hours#tab-profile`,
        customer_email: order.payer_email, client_reference_id: order.id, metadata, payment_intent_data: { metadata }
    } });
    if (Date.now() - new Date(order.created_at).getTime() >= 30 * 60000) {
        // Stripe only guarantees a key for at least24h. Recover the actual
        // session instead of creating a new one for an old ambiguous request.
        const recovered = await reconcileDrivingCreditOrder(db, stripe, { ...order, checkout_payload: checkoutPayload });
        if (recovered.released) throw new Error('DRIVING_CREDIT_ORDER_CLOSED');
        return { ...output, ...recovered };
    }
    let session;
    try {
        session = await stripe.checkout.sessions.create(checkoutPayload, { idempotencyKey: 'driving-credit-topup:' + order.id });
    } catch (error) {
        // A timeout can hide a successfully created Stripe session. Keep its hold
        // and immutable request for retry; release only a definite validation refusal.
        if (error.type === 'StripeInvalidRequestError' && error.statusCode === 400 && !String(error.code || '').startsWith('idempotency')) {
            await rpc(db, 'release_driving_credit_topup', { p_order_id: order.id, p_checkout_session_id: null, p_creation_failed: true });
        }
        throw error;
    }
    await rpc(db, 'attach_driving_credit_checkout', { p_order_id: order.id, p_checkout_session_id: session.id, p_expires_at: new Date(session.expires_at * 1000).toISOString() });
    return { ...output, url: session.url, checkout_session_id: session.id };
}
module.exports = { getDrivingCreditBalance, createDrivingCreditCheckout, settleCreditCheckout, settleVerifiedCreditPayment, releaseExpiredCreditCheckout, sendCreditInvoiceIfNeeded, reconcileDrivingCreditOrder,
    _test: { metadataFor, verifyMetadata } };

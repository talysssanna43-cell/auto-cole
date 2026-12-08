'use strict';

const { getEnv } = require('./auth');
const { response } = require('./http');
const { UUID, verifyCapturedCheckout, verifyPriorProfessionalReceipt } = require('./professional-contract-stripe');

const SOURCE = 'classic_contract_switch_balance';
const MISMATCH = 'CLASSIC_SWITCH_CHECKOUT_MISMATCH';
const SESSION = /^cs_(?:test_|live_)?[a-zA-Z0-9_]+$/;
const METADATA_KEYS = ['source', 'switch_id', 'order_id', 'contract_id', 'customer_email'];
const AUTH_ERRORS = new Set(['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'ACCOUNT_NOT_APPROVED']);
const MESSAGES = {
    CLASSIC_SWITCH_NOT_ELIGIBLE: 'Ce dossier doit être vérifié par l’agence avant de changer de contrat.',
    CLASSIC_SWITCH_CHANGED: 'Les paiements ou le contrat ont changé. Vérifie le dossier avant de poursuivre.',
    CLASSIC_SWITCH_CONTRACT_CHANGED: 'Les informations du nouveau contrat ne correspondent plus au dossier. Vérifie le forfait et les encaissements.',
    CLASSIC_SWITCH_NOT_READY: 'Le nouveau contrat doit être préparé et signé avant le règlement.',
    CLASSIC_SWITCH_NOT_SIGNED: 'Signe le nouveau contrat pour pouvoir régler le solde.',
    CLASSIC_SWITCH_PAYMENT_PENDING: 'Un paiement est en cours de vérification. Vérifie son état avant de poursuivre.',
    CLASSIC_SWITCH_INVOICE_TAX_UNAVAILABLE: 'L’agence doit vérifier la TVA de ce forfait avant que tu puisses régler le solde.',
    CLASSIC_SWITCH_AUTO_POLICY_UNAVAILABLE: 'Le changement ne peut pas être validé automatiquement pour le moment.',
    CLASSIC_SWITCH_PERSONAL_CHOICE_REQUIRED: 'Précise pourquoi tu poursuis la formation à titre personnel.',
    CLASSIC_SWITCH_AUTO_RECONCILIATION_REQUIRED: 'Les versements précédents nécessitent une vérification avant le changement de contrat.',
    CLASSIC_SWITCH_PROVIDER_UNAVAILABLE: 'La vérification du règlement est temporairement indisponible. Réessaie dans un instant.',
    CLASSIC_SWITCH_ALREADY_OPEN: 'Une demande est déjà en cours pour ce dossier.',
    CLASSIC_SWITCH_APPROVER_REQUIRED: 'Ce changement doit être validé par la personne habilitée à signer pour l’auto-école.',
    VALIDATED_EVALUATION_REQUIRED: 'Vérifie l’évaluation de départ enregistrée pour la boîte de vitesses du forfait.',
    CONTRACT_FIELDS_INCOMPLETE: 'Complète les informations du dossier avant de préparer le nouveau contrat.',
    LEGAL_REPRESENTATIVE_REQUIRED: 'Complète les coordonnées du représentant légal avant de préparer le contrat.'
};

function normalizedEmail(email) {
    return String(email || '').trim().toLowerCase();
}

async function switchRpc(db, action, actorEmail, id = null, details = {}) {
    const { data, error } = await db.rpc('manage_classic_contract_switch', {
        p_action: action, p_actor_email: normalizedEmail(actorEmail), p_switch_id: id, p_data: details
    });
    if (error) throw Object.assign(Error(error.message), { code: error.code });
    if (!data || data.ok === false) throw Error(data?.error || 'CLASSIC_SWITCH_UNAVAILABLE');
    return data;
}

function switchError(error) {
    if (AUTH_ERRORS.has(error.message)) return response(401, { ok: false, error: 'AUTH_REQUIRED' });
    if (error.message === 'CLASSIC_SWITCH_NOT_FOUND') return response(404, { ok: false, error: error.message });
    if (MESSAGES[error.message]) return response(409, { ok: false, error: error.message, message: MESSAGES[error.message] });
    if (error.message?.startsWith('CLASSIC_SWITCH_') && error.code === 'P0001') {
        return response(409, { ok: false, error: error.message, message: 'Vérifie le dossier du changement de contrat avant de poursuivre.' });
    }
    console.error('classic-contract-switch:', error.code || error.type || error.message);
    return response(503, { ok: false, error: 'CLASSIC_SWITCH_UNAVAILABLE', message: 'Le changement de contrat est temporairement indisponible.' });
}

function reasonText(reason) {
    return typeof reason === 'string' ? reason.replace(/[\u0000-\u001f]/g, ' ').trim() : '';
}

async function verifyPreviousReceipts(db, stripe, id, email) {
    const snapshot = await switchRpc(db, 'auto_check', email, id);
    const receipts = snapshot.receipts;
    if (!Array.isArray(receipts) || receipts.length > 3) throw Error('CLASSIC_SWITCH_AUTO_RECONCILIATION_REQUIRED');
    if (receipts.length > 0 && !stripe) throw Error('CLASSIC_SWITCH_PROVIDER_UNAVAILABLE');
    try {
        await Promise.all(receipts.map(receipt => verifyPriorProfessionalReceipt(stripe, receipt)));
    } catch (error) {
        if (error.code === 'resource_missing' || [MISMATCH, 'CONTRACT_CHECKOUT_MISMATCH', 'CLASSIC_SWITCH_AUTO_RECONCILIATION_REQUIRED'].includes(error.message)) {
            throw Error('CLASSIC_SWITCH_AUTO_RECONCILIATION_REQUIRED');
        }
        throw error;
    }
    return receipts;
}

async function verifyAndPrepareSwitch(db, stripe, email, status, prepareDocument) {
    let change = status.switch;
    if (change?.state === 'pending' && change.personal_choice) {
        const receipts = await verifyPreviousReceipts(db, stripe, change.id, email);
        change = await switchRpc(db, 'auto_approve', email, change.id, { receipts });
    }
    if (change?.state === 'approved' && change.approval_source === 'automatic' && !change.new_contract_id) {
        const contract = await prepareDocument(db, change);
        await switchRpc(db, 'attach_document', email, change.id, { new_contract_id: contract.id });
    }
    return switchRpc(db, 'status', email);
}

function verificationFeedback(error) {
    const messages = new Set(['CLASSIC_SWITCH_PAYMENT_PENDING', 'CLASSIC_SWITCH_AUTO_POLICY_UNAVAILABLE',
        'CLASSIC_SWITCH_AUTO_RECONCILIATION_REQUIRED', 'CLASSIC_SWITCH_PERSONAL_CHOICE_REQUIRED',
        'CLASSIC_SWITCH_CHANGED', 'VALIDATED_EVALUATION_REQUIRED', 'CONTRACT_FIELDS_INCOMPLETE', 'LEGAL_REPRESENTATIVE_REQUIRED']);
    if (messages.has(error.message)) return { message: MESSAGES[error.message], retryable: error.message === 'CLASSIC_SWITCH_PAYMENT_PENDING' };
    console.error('classic contract automatic verification:', error.code || error.type || error.message);
    return { message: MESSAGES.CLASSIC_SWITCH_PROVIDER_UNAVAILABLE, retryable: true };
}

function checkoutOrigin(event, stripeKey) {
    const requestOrigin = event.headers?.origin || event.headers?.Origin || '';
    if (/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(requestOrigin)) {
        if (!/^(?:sk|rk)_test_/.test(stripeKey)) throw Error('CLASSIC_SWITCH_UNAVAILABLE');
        return requestOrigin;
    }
    const url = new URL(getEnv('URL', ['SITE_URL']) || 'https://autoecolebreteuil.com');
    if (url.protocol !== 'https:' || url.username || url.password) throw Error('CLASSIC_SWITCH_UNAVAILABLE');
    return url.origin;
}

function sameMetadata(actual, expected) {
    return METADATA_KEYS.every(key => actual?.[key] === expected[key]);
}

function paymentMetadata(object) {
    const meta = object?.metadata;
    if (meta?.source !== SOURCE || !UUID.test(meta.switch_id) || !UUID.test(meta.order_id) || !UUID.test(meta.contract_id)
        || !normalizedEmail(meta.customer_email)) throw Error(MISMATCH);
    return meta;
}

function verifySession(session, expected) {
    const meta = paymentMetadata(session);
    if (!SESSION.test(session.id) || session.mode !== 'payment' || session.currency !== 'eur'
        || !Number.isSafeInteger(session.amount_total) || session.amount_total <= 0
        || session.client_reference_id !== meta.order_id || (expected && !sameMetadata(meta, expected))) throw Error(MISMATCH);
    return meta;
}

async function settleSession(db, stripe, session, eventId, intent) {
    const meta = verifySession(session);
    const capture = await verifyCapturedCheckout(stripe, session, value => sameMetadata(paymentMetadata(value), meta), intent, MISMATCH);
    if (!capture) return null;
    if (capture.reversed) throw Error(MISMATCH);
    let current;
    let requireReview = false;
    let priorReceipts;
    try {
        current = (await switchRpc(db, 'status', meta.customer_email, meta.switch_id)).switch;
    } catch (error) {
        // A disabled or renamed account cannot read its status. The settlement
        // RPC still binds the captured receipt to the original checkout and owner.
        if (!['FORBIDDEN', 'CLASSIC_SWITCH_NOT_FOUND'].includes(error.message)) throw error;
        requireReview = true;
    }
    if (current?.state === 'approved' && current.approval_source === 'automatic') {
        try {
            priorReceipts = await verifyPreviousReceipts(db, stripe, meta.switch_id, meta.customer_email);
        } catch (error) {
            if (!['CLASSIC_SWITCH_AUTO_RECONCILIATION_REQUIRED', 'CLASSIC_SWITCH_CHANGED', 'CLASSIC_SWITCH_PAYMENT_PENDING',
                'CLASSIC_SWITCH_AUTO_POLICY_UNAVAILABLE', 'CLASSIC_SWITCH_NOT_READY', 'CLASSIC_SWITCH_NOT_FOUND', 'FORBIDDEN'].includes(error.message)) throw error;
            requireReview = true;
        }
    }
    return switchRpc(db, 'settle', meta.customer_email, meta.switch_id, {
        order_id: meta.order_id, checkout_session_id: session.id, payment_intent_id: capture.payment_intent_id,
        amount_cents: session.amount_total, currency: session.currency, paid_at: capture.paid_at,
        ...(eventId ? { event_id: eventId } : {}), ...(requireReview ? { prior_receipts_require_review: true } : {}),
        ...(priorReceipts ? { receipts: priorReceipts } : {})
    });
}

async function expireSession(db, session) {
    const meta = verifySession(session);
    if (session.status !== 'expired' || session.payment_status !== 'unpaid') throw Error(MISMATCH);
    return switchRpc(db, 'expire', meta.customer_email, meta.switch_id, { order_id: meta.order_id, checkout_session_id: session.id });
}

async function handleStripeEvent(db, stripe, event) {
    const object = event.data.object;
    if (event.type === 'checkout.session.expired') return expireSession(db, object);
    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
        return settleSession(db, stripe, object, event.id);
    }
    if (event.type === 'payment_intent.succeeded') {
        const meta = paymentMetadata(object);
        const { data } = await stripe.checkout.sessions.list({ payment_intent: object.id, limit: 5 });
        const session = data.find(item => sameMetadata(item.metadata, meta));
        if (!session || session.status !== 'complete' || session.payment_status !== 'paid') throw Error('CLASSIC_SWITCH_CONFIRMATION_PENDING');
        return settleSession(db, stripe, session, event.id, object);
    }
    return null;
}

function checkoutDetails(order, email, id) {
    const meta = { source: SOURCE, switch_id: id, order_id: order.order_id, contract_id: order.new_contract_id, customer_email: normalizedEmail(order.email) };
    const created = Math.floor(Date.parse(order.created_at) / 1000);
    const expires = Math.floor(Date.parse(order.expires_at) / 1000);
    if (order.id !== id || !UUID.test(meta.order_id) || !UUID.test(meta.contract_id) || meta.customer_email !== email
        || !Number.isSafeInteger(order.remaining_cents) || order.remaining_cents <= 0
        || !Number.isSafeInteger(created) || !Number.isSafeInteger(expires) || expires <= created) throw Error(MISMATCH);
    return { meta, created, expires };
}

async function findUnattachedSession(stripe, meta, created, expires) {
    let match = null;
    for await (const session of stripe.checkout.sessions.list({ created: { gte: created - 60, lte: expires + 60 }, limit: 100 })) {
        if (session.client_reference_id !== meta.order_id) continue;
        verifySession(session, meta);
        if (match) throw Error(MISMATCH);
        match = session;
    }
    return match;
}

async function createCheckout(db, stripe, { id, email, origin, receipts, now = Date.now() }) {
    email = normalizedEmail(email);
    for (let retry = 0; retry < 2; retry++) {
        const order = await switchRpc(db, 'reserve', email, id, receipts ? { receipts } : {});
        if (order.state === 'activated') return { confirmed: true };
        const { meta, created, expires } = checkoutDetails(order, email, id);
        let session;
        if (order.checkout_session_id) {
            session = await stripe.checkout.sessions.retrieve(order.checkout_session_id);
        } else if (expires * 1000 - now <= 35 * 60 * 1000) {
            session = await findUnattachedSession(stripe, meta, created, expires);
            if (!session) {
                if (now <= expires * 1000 + 120000) return { processing: true };
                await switchRpc(db, 'expire_unattached', email, id, { order_id: meta.order_id });
                continue;
            }
        } else {
            const contractUrl = `${origin}/espace-eleve.html`;
            session = await stripe.checkout.sessions.create({
                mode: 'payment', payment_method_types: ['card'], customer_email: email,
                client_reference_id: meta.order_id, expires_at: expires,
                line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: order.remaining_cents,
                    product_data: { name: 'Solde de ta formation à la conduite' } } }],
                success_url: `${contractUrl}?classic_switch=return#mon-parcours-contract`,
                cancel_url: `${contractUrl}?classic_switch=cancel#mon-parcours-contract`,
                metadata: meta, payment_intent_data: { metadata: meta }
            }, { idempotencyKey: `classic-contract-switch:${meta.order_id}` });
        }
        verifySession(session, meta);
        if (session.amount_total !== order.remaining_cents) throw Error(MISMATCH);
        if (session.status === 'expired') {
            await expireSession(db, session);
            continue;
        }
        if (session.status === 'complete' && session.payment_status === 'paid') {
            const settlement = await settleSession(db, stripe, session);
            return settlement?.state === 'activated' ? { confirmed: true } : { processing: true };
        }
        if (session.status !== 'open' || session.payment_status !== 'unpaid') return { processing: true };
        const url = new URL(session.url || '');
        if (url.protocol !== 'https:' || url.host !== 'checkout.stripe.com' || url.username || url.password) throw Error(MISMATCH);
        await switchRpc(db, 'attach', email, id, { order_id: meta.order_id, checkout_session_id: session.id });
        return { url: url.href };
    }
    return { processing: true };
}

async function refreshCheckout(db, stripe, current, email) {
    const { meta } = checkoutDetails(current, normalizedEmail(current.email), current.id);
    const session = await stripe.checkout.sessions.retrieve(current.checkout_session_id);
    verifySession(session, meta);
    if (session.amount_total !== current.remaining_cents) throw Error(MISMATCH);
    if (session.status === 'expired') await expireSession(db, session);
    if (session.status === 'complete' && session.payment_status === 'paid') await settleSession(db, stripe, session);
    return switchRpc(db, 'status', email);
}

module.exports = { SOURCE, switchRpc, switchError, reasonText, checkoutOrigin, createCheckout, refreshCheckout, handleStripeEvent,
    verifyPreviousReceipts, verifyAndPrepareSwitch, verificationFeedback };

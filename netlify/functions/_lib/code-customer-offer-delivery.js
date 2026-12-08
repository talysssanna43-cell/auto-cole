const { randomUUID } = require('node:crypto');
const { getEnv } = require('./auth');
const { sendResendEmail } = require('./exam-email');
const { buildProspectOfferEmail } = require('./prospect-offer-email');

const PREFERENCES_URL = 'https://autoecolebreteuil.com/.netlify/functions/prospect-email-preferences';

function buildCodeCustomerOffer(customer, now = new Date()) {
    const unsubscribeUrl = PREFERENCES_URL + '?scope=client-code&token=' + encodeURIComponent(customer.unsubscribe_token);
    const offer = buildProspectOfferEmail({
        firstName: customer.prenom,
        source: 'code-customer',
        category: customer.offer_category,
        courseCount: customer.offer_course_count,
        now,
        unsubscribeUrl
    });
    // A code customer already has an account: use the existing pack selector,
    // rather than sending them through creation of a duplicate registration.
    const accountLinks = content => content
        .replace(/https:\/\/autoecolebreteuil\.com\/inscription\.html\?pack=([a-z0-9-]+)/g,
            'https://autoecolebreteuil.com/espace-eleve.html?recommendedPack=$1#tab-profile')
        .replaceAll('Je m’inscris →', 'Choisir ce pack →');
    return { ...offer, html: accountLinks(offer.html), text: accountLinks(offer.text) };
}

function remainingBudget(deadlineAt) {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) throw Error('CODE_CUSTOMER_OFFER_TIMEOUT');
    return Math.min(remaining, 5000);
}

async function rpc(db, name, args, deadlineAt) {
    const { data, error } = await db.rpc(name, args).abortSignal(AbortSignal.timeout(remainingBudget(deadlineAt)));
    if (error) throw error;
    return data;
}

async function deliverCodeCustomerOffer(db, customer, {
    now = new Date(), deadlineAt = Date.now() + 20000, send = sendResendEmail
} = {}) {
    const from = getEnv('RESEND_FROM_EMAIL');
    if (!from) throw Error('EMAIL_NOT_CONFIGURED');
    const draft = buildCodeCustomerOffer(customer, now);
    const token = randomUUID();
    const claimKey = { p_id: customer.id, p_token: token };
    const claim = await rpc(db, 'claim_code_customer_offer', {
        ...claimKey,
        p_payload: JSON.stringify({ from, to: customer.email, subject: draft.subject, html: draft.html, text: draft.text,
            reply_to: getEnv('ADMIN_EMAIL') || 'breteuilautoecole@gmail.com' })
    }, deadlineAt);
    if (!claim?.payload) return false;

    const finish = (result, provider = null) => rpc(db, 'finish_code_customer_offer', {
        ...claimKey, p_result: result, p_provider: provider
    }, deadlineAt);
    try {
        if (!Number.isSafeInteger(claim.send_number) || claim.send_number < 1) {
            throw Error('INVALID_CODE_CUSTOMER_SEND_NUMBER');
        }
        if (!await rpc(db, 'check_code_customer_offer', claimKey, deadlineAt)) {
            await finish('cancelled');
            return false;
        }
        const sent = await send({
            bodyText: claim.payload,
            idempotencyKey: `code-customer-offer/${customer.id}/${claim.send_number}`,
            timeoutMs: remainingBudget(deadlineAt)
        });
        if (!sent?.id || !await finish('sent', String(sent.id))) throw Error('CODE_CUSTOMER_OFFER_ACK_MISSING');
        return true;
    } catch (error) {
        try { await finish('pending'); } catch (_) { /* The database keeps the frozen attempt until its claim expires. */ }
        throw error;
    }
}

module.exports = { buildCodeCustomerOffer, deliverCodeCustomerOffer };

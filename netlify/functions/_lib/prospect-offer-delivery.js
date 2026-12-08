const { createHash, randomUUID } = require('node:crypto');
const { getEnv } = require('./auth');
const { sendResendEmail } = require('./exam-email');
const { buildProspectOfferEmail } = require('./prospect-offer-email');

const PREFERENCES_URL = 'https://autoecolebreteuil.com/.netlify/functions/prospect-email-preferences';

function renderProspectOffer(prospect, now, unsubscribeUrl, legacyCategoryLayout) {
    return buildProspectOfferEmail({
        firstName: prospect.prenom,
        source: prospect.source,
        category: prospect.offer_category,
        courseCount: prospect.offer_course_count,
        now,
        unsubscribeUrl,
        legacyCategoryLayout,
    });
}

function previewProspectOffer(prospect, now, { legacyCategoryLayout = false } = {}) {
    const draft = renderProspectOffer(prospect, now, undefined, legacyCategoryLayout);
    const approvedContent = [prospect.prenom, prospect.nom, prospect.email, draft.subject, draft.html, draft.text];
    if (prospect.offer_category) approvedContent.push(prospect.offer_category);
    if (prospect.offer_course_count != null) approvedContent.push(prospect.offer_course_count);
    const approval = createHash('sha256').update(JSON.stringify(approvedContent)).digest('hex');
    return { ...draft, approval };
}

function budget(deadlineAt) {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) throw Error('OFFER_DELIVERY_TIMEOUT');
    return Math.min(remaining, 5000);
}

async function rpc(db, name, args, deadlineAt) {
    const { data, error } = await db.rpc(name, args).abortSignal(AbortSignal.timeout(budget(deadlineAt)));
    if (error) throw error;
    return data;
}

async function deliverProspectOffer(db, prospect, { now = new Date(), deadlineAt = Date.now() + 20000, send = sendResendEmail } = {}) {
    const from = getEnv('RESEND_FROM_EMAIL');
    if (!from) throw Error('EMAIL_NOT_CONFIGURED');
    let draft = previewProspectOffer(prospect, now);
    let legacyCategoryLayout = false;
    if (prospect.offer_category && prospect.approval_hash && prospect.approval_hash !== draft.approval) {
        const previousDraft = previewProspectOffer(prospect, now, { legacyCategoryLayout: true });
        if (previousDraft.approval === prospect.approval_hash) {
            draft = previousDraft;
            legacyCategoryLayout = true;
        }
    }
    const unsubscribeUrl = PREFERENCES_URL + '?scope=offre&token=' + encodeURIComponent(prospect.unsubscribe_token);
    const { subject, html, text } = renderProspectOffer(prospect, now, unsubscribeUrl, legacyCategoryLayout);
    const token = randomUUID();
    const claim = await rpc(db, 'claim_prospect_offer', {
        p_id: prospect.id, p_token: token, p_approval: draft.approval,
        p_payload: JSON.stringify({ from, to: prospect.email, subject, html, text,
            reply_to: getEnv('ADMIN_EMAIL') || 'breteuilautoecole@gmail.com' })
    }, deadlineAt);
    if (!claim?.payload) return false;

    const claimKey = { p_id: prospect.id, p_token: token };
    const finish = (result, provider = null) => rpc(db, 'finish_prospect_offer', {
        ...claimKey, p_result: result, p_provider: provider
    }, deadlineAt);
    try {
        if (!await rpc(db, 'check_prospect_offer', claimKey, deadlineAt)) {
            await finish('cancelled');
            return false;
        }
        const sent = await send({ bodyText: claim.payload, idempotencyKey: `prospect-offer/${prospect.id}`, timeoutMs: budget(deadlineAt) });
        if (!sent?.id || !await finish('sent', String(sent.id))) throw Error('OFFER_ACKNOWLEDGEMENT_MISSING');
        return true;
    } catch (error) {
        try { await finish('pending'); } catch (_) { /* the claim expires if the provider or database is unreachable */ }
        throw error;
    }
}

module.exports = { previewProspectOffer, deliverProspectOffer };

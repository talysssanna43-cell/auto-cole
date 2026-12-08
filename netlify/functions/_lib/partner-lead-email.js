'use strict';

const { randomUUID } = require('node:crypto');
const { getEnv } = require('./auth');
const { sendResendEmail } = require('./exam-email');
const { TARIF_PACK_PRICES_CENTS, getPurchaseBaseAmount } = require('./catalog');
const { buildProspectOfferEmail } = require('./prospect-offer-email');

const SITE = 'https://autoecolebreteuil.com';
const PACK_FAMILIES = { chill: 'Chill', premium: 'Premium', accelere: 'Accéléré' };
const SOURCE_LABELS = { pagesjaunes: 'PagesJaunes', permifast: 'PermiFast' };

function recommendPartnerPack(transmission, now = new Date()) {
    if (!['auto', 'manual'].includes(transmission)) return null;
    const suffix = transmission === 'auto' ? '-auto' : '';
    // These are the entry points available in the initial Permis B checkout.
    // Express, driving credits, accompanied/supervised driving and legacy aliases
    // have independent eligibility or address a different need.
    const packs = Object.entries(PACK_FAMILIES).flatMap(([family, name]) =>
        Object.keys(TARIF_PACK_PRICES_CENTS[family + suffix] || {}).map(value => {
            const id = `tarif-${family}${suffix}-${value}`;
            return { id, name, courses: Number(value), cents: getPurchaseBaseAmount({}, id, { offerAt: now }) };
        }));
    return packs.filter(pack => Number.isSafeInteger(pack.cents) && pack.cents > 0)
        .sort((a, b) => a.cents - b.cents || a.courses - b.courses || a.id.localeCompare(b.id))[0] || null;
}

function buildPartnerLeadEmail(prospect, now = new Date()) {
    if (!Object.hasOwn(SOURCE_LABELS, prospect.source)
        || ![0, 3, 7].includes(prospect.step)
        || !/^[a-f0-9]{32}$/.test(prospect.unsubscribe_token || '')) throw Error('INVALID_PARTNER_EMAIL');

    const pack = recommendPartnerPack(prospect.transmission, now);
    const source = SOURCE_LABELS[prospect.source];
    const requestedQuote = prospect.requested_quote === true;
    const subject = {
        0: requestedQuote ? 'La réponse à ta demande de tarif permis B' : 'Découvre les packs permis B de l’Auto-École Breteuil',
        3: 'Des questions sur ta formation au permis B ?',
        7: 'Ton projet de permis B avec Breteuil'
    }[prospect.step];
    const message = {
        0: requestedQuote
            ? `Tu nous as demandé nos tarifs sur ${source}.`
            : `Suite à ton accord sur ${source}, voici nos formules pour préparer ton permis B.`,
        3: 'Si tu hésites sur le nombre de cours, réponds à ce mail. On t’aide à choisir la formule adaptée à ton niveau.',
        7: 'Si ton projet est toujours d’actualité, retrouve les tarifs et les étapes de l’inscription.'
    }[prospect.step];
    const draft = buildProspectOfferEmail({
        firstName: prospect.prenom,
        packId: pack?.id,
        now,
        unsubscribeUrl: `${SITE}/.netlify/functions/prospect-email-preferences?scope=partenaire&token=${prospect.unsubscribe_token}`,
        partner: { subject, message },
    });
    return { ...draft, pack };
}

async function deliverPartnerLeadEmail(db, prospect, { now = new Date(), deadlineAt = Date.now() + 20000, send = sendResendEmail, readEnv = getEnv } = {}) {
    const from = readEnv('RESEND_FROM_EMAIL');
    if (!from || !readEnv('RESEND_API_KEY')) throw Error('EMAIL_NOT_CONFIGURED');
    const { subject, html, text } = buildPartnerLeadEmail(prospect, now);
    const budget = () => {
        const remaining = deadlineAt - Date.now();
        if (remaining <= 0) throw Error('PARTNER_EMAIL_TIMEOUT');
        return Math.min(5000, remaining);
    };
    const rpc = async (procedure, args, timeoutMs = budget()) => {
        const { data, error } = await db.rpc(procedure, args).abortSignal(AbortSignal.timeout(timeoutMs));
        if (error) throw error;
        return data;
    };
    const claimKey = { p_id: prospect.id, p_token: randomUUID() };
    const payload = JSON.stringify({ from, to: prospect.email, subject, html, text,
        reply_to: readEnv('ADMIN_EMAIL') || 'breteuilautoecole@gmail.com', attachments: [] });
    const claim = await rpc('claim_partner_lead_email', { ...claimKey, p_payload: payload });
    if (!claim?.payload) return false;
    const finish = (result, provider = null) => rpc('finish_partner_lead_email', { ...claimKey, p_result: result, p_provider_id: provider }, 5000);
    try {
        if (!await rpc('check_partner_lead_email', claimKey)) {
            await finish('release');
            return false;
        }
        const receipt = await send({ bodyText: claim.payload, idempotencyKey: `partner-lead/${prospect.id}`, timeoutMs: budget() });
        if (!receipt?.id || !await finish('sent', String(receipt.id))) throw Error('PARTNER_EMAIL_ACK_MISSING');
        return true;
    } catch (error) {
        const rejection = [400, 401, 403, 404, 422].includes(error.providerStatus);
        try { await finish(rejection ? 'review' : 'retry'); } catch (_) { /* The lease expires on its own. */ }
        throw error;
    }
}

module.exports = { recommendPartnerPack, buildPartnerLeadEmail, deliverPartnerLeadEmail };

const { createHash, timingSafeEqual } = require('node:crypto');
const { getEnv, getSupabaseAdmin } = require('./_lib/auth');
const { parseJsonBody, response } = require('./_lib/http');
const { normalizeLeadPhone } = require('./_lib/lead-phone');
const { parseIsoDate, parseParisLocal } = require('./_lib/booking-date');

const SECRET_NAME = {
    pagesjaunes: 'SOLOCAL_LEAD_IMPORT_TOKEN',
    permifast: 'PERMIFAST_LEAD_IMPORT_TOKEN'
};
const digest = text => createHash('sha256').update(text).digest();
const clean = value => typeof value === 'string' ? value.trim() : '';
const LEAD_REFERENCE = /^[a-z0-9][a-z0-9._:-]{0,159}$/i;

function normalizeTransmission(value) {
    const label = clean(value).toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
        .replace(/[-_\s]+/g, ' ');
    if (['manual', 'manuelle', 'bm', 'boite manuelle', 'permis b boite manuelle', 'permis b manuelle'].includes(label)) return 'manual';
    if (['auto', 'automatique', 'automatic', 'ba', 'boite auto', 'boite automatique', 'permis b boite automatique', 'permis b automatique', 'b78', 'b 78'].includes(label)) return 'auto';
    return null;
}

function requestTimestamp(value) {
    return parseIsoDate(clean(value).replace(/(T\d\d:\d\d)(Z|[+-]\d\d:\d\d)$/, '$1:00$2'));
}

function normalizeRequest(source, body, now) {
    const ref = clean(body?.reference);
    const first = clean(body?.firstName);
    const last = clean(body?.lastName);
    const email = clean(body?.email).toLowerCase();
    const telephone = normalizeLeadPhone(body?.phone);
    const receivedAt = clean(body?.receivedAt);
    const requestDate = requestTimestamp(receivedAt)
        || (!receivedAt ? parseParisLocal(clean(body?.receivedDay), '00:00') : null);
    const message = clean(body?.message);
    if (!LEAD_REFERENCE.test(ref) ||
        !['quote', 'appointment', 'contact'].includes(body?.kind) ||
        (!first && !last) || first.length > 100 || last.length > 100 ||
        (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || /\.local$/.test(email))) ||
        (!email && !telephone) || (clean(body?.phone) && !telephone) ||
        !requestDate || requestDate > now || message.length > 4000) return null;

    // Preserve the lead when its partner does not provide proof. A generic yes,
    // newsletter flag or request for a quote is not consent to commercial email.
    const consent = body.emailConsent;
    const consentAt = consent?.granted === true ? requestTimestamp(consent.capturedAt) : null;
    const consentRef = clean(consent?.reference);
    const hasProvenConsent = Boolean(email && consentAt && consentAt >= requestDate && consentAt <= now
        && LEAD_REFERENCE.test(consentRef));
    return {
        lead_source: source,
        lead_source_ref: ref,
        lead_transmission: normalizeTransmission(body.transmission),
        lead_request_kind: body.kind,
        lead_reply_requested: Boolean(body.kind === 'quote' && body.replyRequested === true && email),
        lead_email_consent_at: hasProvenConsent ? consentAt.toISOString() : null,
        lead_email_consent_ref: hasProvenConsent ? consentRef : null,
        prenom: first,
        nom: last,
        email,
        telephone: telephone || null,
        sujet: body.kind === 'quote' ? 'tarifs' : body.kind === 'appointment' ? 'planning' : 'inscription',
        message: message || 'Demande de contact transmise par le partenaire.',
        status: 'nouveau',
        created_at: requestDate.toISOString(),
        newsletter: false,
        checkin_eligible: false,
        prospect_followup_consent: false,
        prospect_offer_consent: false
    };
}

function authorizedImport(source, authorization, readEnv) {
    if (!Object.hasOwn(SECRET_NAME, source) || typeof authorization !== 'string') return false;
    const key = SECRET_NAME[source];
    const configuredDigest = readEnv(key + '_SHA256');
    if (configuredDigest) {
        if (!/^[a-f0-9]{64}$/i.test(configuredDigest)) return false;
        return timingSafeEqual(digest(authorization), Buffer.from(configuredDigest, 'hex'));
    }
    const secret = readEnv(key);
    return Boolean(secret && timingSafeEqual(digest(authorization), digest('Bearer ' + secret)));
}

function createHandler({ getDb = getSupabaseAdmin, readEnv = getEnv, now = () => new Date() } = {}) {
    return async event => {
        if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        const source = event.queryStringParameters?.source;
        const authorization = event.headers?.authorization || event.headers?.Authorization || '';
        if (!authorizedImport(source, authorization, readEnv)) {
            return response(401, { ok: false, error: 'IMPORT_UNAUTHORIZED' });
        }
        if (typeof event.body !== 'string' || event.isBase64Encoded || event.body.length > 12000) {
            return response(400, { ok: false, error: 'INVALID_REQUEST' });
        }
        const item = normalizeRequest(source, parseJsonBody(event), now());
        if (!item) return response(400, { ok: false, error: 'INVALID_LEAD' });
        try {
            const { data, error } = await storePartnerLeads(getDb(), [item]);
            if (error) throw error;
            const imported = Boolean(data?.length);
            return response(imported ? 201 : 200, { ok: true, status: imported ? 'imported' : 'duplicate' });
        } catch (error) {
            console.error('import-partner-lead:', error.code || 'IMPORT_FAILED');
            return response(503, { ok: false, error: 'IMPORT_UNAVAILABLE' });
        }
    };
}

function storePartnerLeads(db, items) {
    return db.from('contact_requests')
        .upsert(items, { onConflict: 'lead_source,lead_source_ref', ignoreDuplicates: true })
        .select('id').abortSignal(AbortSignal.timeout(5000));
}

exports.handler = createHandler();
exports.normalizeRequest = normalizeRequest;
exports.storePartnerLeads = storePartnerLeads;
exports._test = { createHandler };

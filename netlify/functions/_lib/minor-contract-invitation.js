const { createHmac, timingSafeEqual } = require('node:crypto');
const { getEnv } = require('./auth');
const { escapeHtml, sendResendEmail } = require('./exam-email');

const CANONICAL_ORIGIN = 'https://autoecolebreteuil.com';
const TRUSTED_ORIGINS = new Set([CANONICAL_ORIGIN, 'https://www.autoecolebreteuil.com']);
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const INVITATION_TOKEN = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.(?:v2|[1-9]\d{0,11})\.[A-Za-z0-9_-]{43}$/;
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const DELIVERY_RETRY_LIMIT_MS = 23 * 60 * 60 * 1000;
const MAX_BATCH = 10;
const configuredUrl = () => getEnv('URL') || getEnv('SITE_URL') || CANONICAL_ORIGIN;

function tokenVersion(row) {
    return row?.expires_at == null ? 'v2' : String(Math.floor(Date.parse(row.expires_at) / 1000));
}

function makeInvitationToken(row) {
    const version = tokenVersion(row);
    const permanent = version === 'v2';
    if (!UUID.test(row?.id || '') || !SHA256.test(row?.document_sha256 || '')
        || !EMAIL.test(row?.representative_email || '') || (permanent ? !UUID.test(row?.contract_id || '') : !/^[1-9]\d{0,11}$/.test(version))) {
        throw Error('INVALID_MINOR_INVITATION');
    }
    const secret = (getEnv('SUPABASE_JWT_SECRET') || getEnv('APP_SESSION_SECRET'));
    if (secret.length < 32) throw Error('SESSION_SECRET_NOT_CONFIGURED');
    const key = createHmac('sha256', secret).update(`autoecole-breteuil:minor-contract-invitation:${permanent ? 'v2' : 'v1'}`).digest();
    // Retain the exact encoding of the links already in recipients' inboxes.
    const message = JSON.stringify(permanent ? [row.id, row.contract_id, row.document_sha256, row.representative_email]
        : [row.id, row.document_sha256, Number(version), row.representative_email]);
    const mac = createHmac('sha256', key).update(message).digest('base64url');
    return `${row.id}.${version}.${mac}`;
}

function matchesInvitationToken(row, token) {
    if (typeof token !== 'string' || !INVITATION_TOKEN.test(token)) return false;
    try {
        const expected = makeInvitationToken(row);
        return token.length === expected.length && timingSafeEqual(Buffer.from(token), Buffer.from(expected));
    } catch {
        return false;
    }
}

function verifyInvitationOrigin(baseUrl) {
    const origin = new URL(baseUrl);
    if (!TRUSTED_ORIGINS.has(origin.origin) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
        throw Error('MINOR_INVITATION_ORIGIN_INVALID');
    }
}

function minorInvitationEmail(row, { from = getEnv('RESEND_FROM_EMAIL'), baseUrl = configuredUrl() } = {}) {
    if (!from) throw Error('EMAIL_NOT_CONFIGURED');
    verifyInvitationOrigin(baseUrl);
    const target = new URL('/signer-contrat-representant.html', CANONICAL_ORIGIN);
    target.hash = makeInvitationToken(row);
    // Old attempts must keep identical bytes within the provider's deduplication window.
    const linkNotice = row.expires_at == null ? 'Ce lien vous est personnel. Conservez-le pour consulter le contrat.' : 'Ce lien personnel est temporaire.';
    return {
        from,
        to: row.representative_email,
        subject: 'Contrat à signer par le représentant légal · Auto-École Breteuil',
        text: `Bonjour,\n\nL’Auto-École Breteuil vous invite à lire et signer un contrat de formation en qualité de représentant légal.\n\nLire et signer : ${target.href}\n\n${linkNotice} Si cette demande ne vous concerne pas, contactez l’auto-école.`,
        html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#202032;line-height:1.6">
            <p style="font-weight:bold;color:#d90068">Auto-École Breteuil</p>
            <h1 style="font-size:24px">Votre signature est attendue</h1>
            <p>Bonjour,</p>
            <p>L’Auto-École Breteuil vous invite à lire et signer un contrat de formation en qualité de représentant légal.</p>
            <p style="margin:24px 0"><a href="${escapeHtml(target.href)}" style="display:inline-block;background:#d90068;color:#fff;font-weight:bold;padding:12px 20px;border-radius:20px;text-decoration:none">Lire et signer</a></p>
            <p>${linkNotice} Si cette demande ne vous concerne pas, contactez l’auto-école.</p>
        </div>`
    };
}

async function rpc(db, name, params, deadlineAt) {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) throw Error('MINOR_INVITATION_TIME_LIMIT');
    let query = db.rpc(name, params);
    if (query && typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.min(4000, remaining)));
    const { data, error } = await query;
    if (error) throw error;
    return data;
}

async function deliverInvitation(db, row, { deadlineAt, sendNow, now, from, baseUrl }) {
    const finish = sent => rpc(db, 'finish_minor_signature_email', {
        p_request_id: row.id, p_locked_at: row.email_locked_at, p_sent: sent
    }, deadlineAt);
    if (!UUID.test(row?.id || '') || !Number.isFinite(Date.parse(row?.email_locked_at))) return 'uncertain';
    const firstAttempt = Date.parse(row.email_first_attempt_at);
    if (!Number.isFinite(firstAttempt) || firstAttempt > now + 60_000 || now - firstAttempt >= DELIVERY_RETRY_LIMIT_MS) return 'uncertain';

    try {
        const remaining = deadlineAt - Date.now();
        if (remaining <= 1500) throw Error('MINOR_INVITATION_NOT_DELIVERABLE');
        const bodyText = JSON.stringify(minorInvitationEmail(row, { from, baseUrl }));
        const idempotencyKey = `minor-contract-invitation/${row.id}/${tokenVersion(row)}`;
        const receipt = await sendNow({ bodyText, idempotencyKey, timeoutMs: Math.min(6500, remaining - 1000) });
        if (!receipt?.id) throw Error('MINOR_INVITATION_ACK_MISSING');
    } catch {
        // A provider timeout is retried with identical invitation identifiers
        // while the provider still recognizes the idempotency key.
        try { return await finish(false) === true ? 'retry' : 'uncertain'; }
        catch { return 'uncertain'; }
    }
    try { return await finish(true) === true ? 'sent' : 'uncertain'; }
    catch { return 'uncertain'; }
}

async function sendMinorSignatureInvitation(db, {
    requestId = null, deadlineAt = Date.now() + 20000, limit = MAX_BATCH, sendNow = sendResendEmail,
    now = Date.now, from = getEnv('RESEND_FROM_EMAIL'), baseUrl = configuredUrl()
} = {}) {
    if (requestId && !UUID.test(requestId)) throw Error('INVALID_MINOR_INVITATION');
    if (sendNow === sendResendEmail && (!from || !getEnv('RESEND_API_KEY'))) throw Error('EMAIL_NOT_CONFIGURED');
    if ((getEnv('SUPABASE_JWT_SECRET') || getEnv('APP_SESSION_SECRET')).length < 32) throw Error('SESSION_SECRET_NOT_CONFIGURED');
    verifyInvitationOrigin(baseUrl);
    const summary = { claimed: 0, sent: 0, failed: 0, pending: 0, results: [] };
    const maximum = requestId ? 1 : Math.max(1, Math.min(MAX_BATCH, Number.isInteger(limit) ? limit : MAX_BATCH));
    while (summary.claimed < maximum && deadlineAt - Date.now() > 1500) {
        const rows = await rpc(db, 'claim_minor_signature_emails', { p_limit: 1, p_request_id: requestId }, deadlineAt);
        if (!Array.isArray(rows) || rows.length > 1) throw Error('INVALID_MINOR_INVITATION_QUEUE');
        const row = rows[0];
        if (!row) break;
        if (requestId && row.id !== requestId) throw Error('INVALID_MINOR_INVITATION_QUEUE');
        const status = await deliverInvitation(db, row, { deadlineAt, sendNow, now: Number(now()), from, baseUrl });
        summary.claimed++;
        if (status === 'sent') summary.sent++;
        if (status === 'retry') summary.failed++;
        if (status !== 'sent') summary.pending++;
        summary.results.push({ requestId: row.id, status });
    }
    return summary;
}

module.exports = { INVITATION_TOKEN, makeInvitationToken, matchesInvitationToken, sendMinorSignatureInvitation, _test: { minorInvitationEmail } };

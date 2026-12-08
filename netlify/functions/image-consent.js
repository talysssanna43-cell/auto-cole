const { getSupabaseAdmin } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const consent = require('./_lib/image-consent');

function createHandler({ getDb = getSupabaseAdmin, now = () => new Date(), limit = consumeRateLimit } = {}) {
    return async event => {
        const options = handleOptions(event); if (options) return options;
        if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        if ((event.body || '').length > 4000) return response(413, { ok: false, error: 'REQUEST_TOO_LARGE' });
        const body = parseJsonBody(event);
        if (!body || !consent.TOKEN.test(String(body.token || '')) || !['view', 'accept', 'decline', 'revoke'].includes(body.action)) return response(400, { ok: false, error: 'INVALID_REQUEST' });
        const allowed = await limit(event, { scope: 'image-consent', identifier: consent.hash(body.token).slice(0, 16), limit: 40, windowMs: 60000 });
        if (!allowed.allowed) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS' }, { 'Retry-After': String(allowed.retryAfter) });
        try {
            const db = getDb();
            let found = await consent.resolveRecipient(db, body.token, now());
            if (body.action !== 'view') {
                if (!consent.HASH.test(String(body.document_sha256 || '')) || typeof body.document_version !== 'string'
                    || !body.document_version || body.document_version.length > 100) return response(400, { ok: false, error: 'DOCUMENT_VERSION_REQUIRED' });
                const decision = await consent.rpc(db, 'image_consent_decide', { p_consent_id: found.row.id, p_signer_id: found.recipient.id,
                    p_action: body.action, p_document_version: body.document_version, p_document_sha256: body.document_sha256,
                    p_identity_confirmed: body.identity_confirmed === true, p_consent: body.consent === true,
                    p_evidence: { method: 'personal_link_explicit_choice', role: found.recipient.role,
                        user_agent: consent.clean(event.headers?.['user-agent'], 300) } });
                if (decision !== 'recorded') return response(decision === 'expired' ? 410 : 409, { ok: false, error: String(decision).toUpperCase() });
                found = await consent.resolveRecipient(db, body.token, now());
            }
            return response(200, { ok: true, consent: consent.publicConsent(found.row, found.signers, found.recipient, { now: now() }), document: consent.documentContent(found.row.snapshot) }, { 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' });
        } catch (error) {
            if (error.message === 'IMAGE_CONSENT_NOT_FOUND') return response(404, { ok: false, error: 'IMAGE_CONSENT_NOT_FOUND' });
            if (error.message === 'IMAGE_CONSENT_EXPIRED') return response(410, { ok: false, error: 'IMAGE_CONSENT_EXPIRED' });
            console.error('image-consent:', error.code || 'REQUEST_FAILED');
            return response(503, { ok: false, error: 'IMAGE_CONSENT_UNAVAILABLE' });
        }
    };
}
exports.handler = createHandler();
exports._test = { createHandler };

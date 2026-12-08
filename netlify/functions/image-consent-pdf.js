const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const consent = require('./_lib/image-consent');

function createHandler({ getDb = getSupabaseAdmin, verify = verifySession, active = assertSessionActive, render, now = () => new Date(), limit = consumeRateLimit } = {}) {
    return async event => {
        const options = handleOptions(event); if (options) return options;
        if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        try {
            let found;
            if (event.httpMethod === 'GET') {
                const session = verify(getBearerToken(event), ['admin']);
                const db = getDb(); await active(session, db);
                const id = event.queryStringParameters?.id;
                if (!consent.UUID.test(id || '')) return response(400, { ok: false, error: 'INVALID_REQUEST' });
                found = await consent.readConsent(db, id);
            } else {
                if ((event.body || '').length > 2000) return response(413, { ok: false, error: 'REQUEST_TOO_LARGE' });
                const body = parseJsonBody(event);
                if (!consent.TOKEN.test(String(body?.token || ''))) return response(400, { ok: false, error: 'INVALID_REQUEST' });
                const allowed = await limit(event, { scope: 'image-consent-pdf', identifier: consent.hash(body.token).slice(0, 16), limit: 15, windowMs: 60000 });
                if (!allowed.allowed) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS' });
                found = await consent.resolveRecipient(getDb(), body.token, now());
            }
            const renderer = render || require('./_lib/image-consent-pdf').renderImageConsentPdf;
            const pdf = await renderer({ ...found.row, signers: found.signers });
            return { statusCode: 200, isBase64Encoded: true, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Autorisation_image_Breteuil_${found.row.id}.pdf"`,
                'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' }, body: pdf.toString('base64') };
        } catch (error) {
            if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message)) return response(401, { ok: false, error: 'AUTH_REQUIRED' });
            if (error.message === 'IMAGE_CONSENT_NOT_FOUND') return response(404, { ok: false, error: 'IMAGE_CONSENT_NOT_FOUND' });
            if (error.message === 'IMAGE_CONSENT_EXPIRED') return response(410, { ok: false, error: 'IMAGE_CONSENT_EXPIRED' });
            console.error('image-consent-pdf:', error.code || 'REQUEST_FAILED');
            return response(503, { ok: false, error: 'IMAGE_CONSENT_UNAVAILABLE' });
        }
    };
}
exports.handler = createHandler();
exports._test = { createHandler };

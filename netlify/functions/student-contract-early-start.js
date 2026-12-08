const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { recordRequest, requestFailure } = require('./_lib/post-signature-early-start');

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    if ((event.body?.length || 0) > 4096) return response(400, { ok: false, error: 'INVALID_EARLY_START_CONSENT' });
    try {
        const session = verifySession(getBearerToken(event), ['student']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const body = parseJsonBody(event);
        return response(200, await recordRequest(db, session.email, body, 'student'));
    } catch (error) {
        if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED',
            'INSCRIPTION_PENDING', 'INSCRIPTION_REJECTED', 'ACCOUNT_NOT_APPROVED'].includes(error?.message)) {
            return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        }
        return response(...requestFailure(error));
    }
};

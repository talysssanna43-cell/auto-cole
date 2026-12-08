const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { verifyParentAccess } = require('./_lib/parent-access');
const { getDrivingCreditBalance } = require('./_lib/driving-credit');
const { handleOptions, response } = require('./_lib/http');

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const token = getBearerToken(event);
        const session = verifySession(token, ['student', 'admin', 'parent']);
        const db = getSupabaseAdmin();
        let email;
        if (session.app_role === 'parent') {
            const { access } = await verifyParentAccess(token, db);
            if (!Array.isArray(access.scopes) || !access.scopes.includes('purchase')) return response(403, { ok: false, error: 'PURCHASE_NOT_AUTHORIZED' });
            email = access.student_email;
        } else {
            await assertSessionActive(session, db);
            email = session.app_role === 'admin' ? event.queryStringParameters?.email : session.email;
        }
        email = String(email || '').trim().toLowerCase();
        if (!email) return response(400, { ok: false, error: 'EMAIL_REQUIRED' });
        return response(200, { ok: true, ...await getDrivingCreditBalance(db, email) });
    } catch (error) {
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'PARENT_ACCESS_REVOKED'].includes(error.message);
        console.error('student-driving-credit:', error.message);
        return response(auth ? 401 : 503, { ok: false, error: auth ? 'AUTH_REQUIRED' : 'DRIVING_CREDIT_UNAVAILABLE' });
    }
};

const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { targetEmail, listInvoices } = require('./_lib/invoice-access');
exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['student', 'admin']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const email = targetEmail(session, event.queryStringParameters || {});
        // Reads never create receipts or assume that the catalog price was paid.
        return response(200, { ok: true, ...await listInvoices(db, email) });
    } catch (error) {
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message);
        console.error('student-invoices:', error.message);
        return response(auth ? 401 : error.message === 'EMAIL_REQUIRED' ? 400 : 500,
            { ok: false, error: auth ? 'AUTH_REQUIRED' : error.message === 'EMAIL_REQUIRED' ? 'EMAIL_REQUIRED' : 'INVOICES_UNAVAILABLE' });
    }
};

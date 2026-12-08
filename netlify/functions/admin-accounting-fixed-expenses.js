const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const {
    loadFixedExpenseVersions, fixedChargesForMonth, validFixedExpenseMonth, saveFixedExpense
} = require('./_lib/accounting-fixed-expenses');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) {
        return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    }

    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        if (event.httpMethod === 'GET') {
            const month = event.queryStringParameters?.month;
            if (!validFixedExpenseMonth(month)) return response(400, { ok: false, error: 'INVALID_FIXED_EXPENSE_MONTH' });
            const { versions, writable } = await loadFixedExpenseVersions(supabase);
            return response(200, { ok: true, charges: fixedChargesForMonth(versions, month), writable });
        }

        await saveFixedExpense(supabase, parseJsonBody(event), session.email);
        return response(200, { ok: true });
    } catch (error) {
        if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message)) {
            return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        }
        if ([400, 404, 409, 424].includes(error.statusCode)) {
            return response(error.statusCode, { ok: false, error: error.message });
        }
        console.error('admin-accounting-fixed-expenses:', error.code || error.message);
        return response(500, { ok: false, error: 'ACCOUNTING_FIXED_EXPENSES_FAILED' });
    }
};

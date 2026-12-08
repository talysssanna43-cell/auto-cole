const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const {
    CODE_PLATFORM_URL,
    enforceCodeAccessExpiry,
    isMissingCodeAccessStorage,
    normalizeEmail,
    queueVerifiedPaymentAccesses
} = require('./_lib/code-access');
const { handleOptions, response } = require('./_lib/http');

async function findAccess(supabase, email) {
    return supabase.from('student_code_access').select('*').eq('student_email', normalizeEmail(email)).maybeSingle();
}

async function queueCurrentStudent(supabase, email) {
    const registrations = await supabase.from('inscription_notifications')
        .select('*')
        .ilike('user_email', email.replace(/[\\%_]/g, '\\$&'))
        .order('created_at', { ascending: false })
        .limit(50);
    if (registrations.error) throw registrations.error;
    await queueVerifiedPaymentAccesses(supabase, registrations.data || []);
}

function safeAccess(row, now = Date.now()) {
    const expiresAt = row?.expires_at || null;
    const expiryTime = new Date(expiresAt || '').getTime();
    const active = row?.status === 'active' && Number.isFinite(expiryTime) && expiryTime > Number(now);
    return {
        status: row?.status === 'active' && !active ? 'expired' : row?.status || 'unavailable',
        platform_url: active ? CODE_PLATFORM_URL : '',
        activated_at: row?.activated_at || null,
        expires_at: expiresAt
    };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student']), supabase);
        let result = await findAccess(supabase, session.email);
        if (result.error && isMissingCodeAccessStorage(result.error)) {
            return response(200, { ok: true, storage_ready: false, access: safeAccess(null) });
        }
        if (result.error) throw result.error;
        if (!result.data) {
            await queueCurrentStudent(supabase, session.email);
            result = await findAccess(supabase, session.email);
            if (result.error) throw result.error;
        }

        const access = await enforceCodeAccessExpiry(supabase, result.data);
        return response(200, { ok: true, storage_ready: true, access: safeAccess(access) });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('student-code-access:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'CODE_ACCESS_FAILED' });
    }
};

exports._test = { safeAccess };

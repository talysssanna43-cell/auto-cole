const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');

function validStudentId(id) {
    return typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;
}

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

async function findStudent(db, id, adminEmail) {
    const { data, error } = await db.from('users').select('id,email,is_admin,account_deleted_at').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!data || data.account_deleted_at) return false;
    const email = normalizeEmail(data.email);
    if (!email || data.is_admin === true || email === adminEmail) return false;

    // Check staff aliases as well as the account flag, including inactive staff.
    const pattern = email.replace(/[\\%_]/g, '\\$&');
    const staffChecks = await Promise.all(['staff_accounts', 'instructors'].map(table =>
        db.from(table).select('id').ilike('email', pattern).limit(1)));
    for (const check of staffChecks) {
        if (check.error) throw check.error;
        if (check.data?.length) return false;
    }
    return true;
}

async function archiveStatus(db, id) {
    const { data, error } = await db.from('student_account_archives')
        .select('archived_at').eq('user_id', id).maybeSingle();
    if (error) throw error;
    return { archived: Boolean(data), archivedAt: data?.archived_at ?? null };
}

exports.handler = async event => {
    const preflight = handleOptions(event);
    if (preflight) return preflight;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const adminEmail = normalizeEmail(session.email);
        const params = event.queryStringParameters || {};
        if (event.httpMethod === 'GET' && params.view === 'recipients') {
            const { data, error } = await db.rpc('student_general_message_recipients', { p_excluded_admin: adminEmail });
            if (error) throw error;
            return response(200, { ok: true, recipients: data });
        }

        const isWrite = event.httpMethod === 'POST';
        const body = isWrite ? parseJsonBody(event) : null;
        const id = isWrite ? body?.studentId : params.student_id;
        if (!validStudentId(id) || (isWrite && typeof body?.archived !== 'boolean')) {
            return response(400, { ok: false, error: 'INVALID_ARCHIVE_REQUEST' });
        }
        if (!await findStudent(db, id, adminEmail)) return response(404, { ok: false, error: 'STUDENT_NOT_FOUND' });

        if (isWrite) {
            const archives = db.from('student_account_archives');
            const { error } = await (body.archived
                ? archives.upsert({ user_id: id }, { onConflict: 'user_id', ignoreDuplicates: true })
                : archives.delete().eq('user_id', id));
            if (error) throw error;
        }
        return response(200, { ok: true, ...await archiveStatus(db, id) });
    } catch (error) {
        if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message)) {
            return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        }
        if (['PGRST205', '42P01', 'PGRST202', '42883'].includes(error.code)) {
            return response(424, { ok: false, error: 'STUDENT_ARCHIVE_MIGRATION_REQUIRED' });
        }
        console.error('admin-student-archive:', error.code || 'FAILED');
        return response(500, { ok: false, error: 'STUDENT_ARCHIVE_FAILED' });
    }
};

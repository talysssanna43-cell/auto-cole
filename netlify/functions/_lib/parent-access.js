const { assertSessionActive, getSupabaseAdmin, verifySession } = require('./auth');

function missingStorage(error) {
    return ['42P01', 'PGRST205'].includes(error?.code)
        || /does not exist|schema cache|could not find the table/i.test(String(error?.message || error?.details || ''));
}

async function verifyParentAccess(token, supabase = getSupabaseAdmin()) {
    const session = verifySession(token, ['parent']);
    const { data, error } = await supabase
        .from('student_parent_access')
        .select('id,student_email,parent_email,parent_name,status,scopes,revoked_at')
        .eq('id', session.profile?.id)
        .ilike('parent_email', session.email.replace(/[\\%_]/g, '\\$&'))
        .maybeSingle();
    if (error) throw error;
    if (!data || data.status !== 'active' || data.revoked_at) throw new Error('PARENT_ACCESS_REVOKED');
    const student = await supabase.from('users').select('id,account_deleted_at')
        .ilike('email', String(data.student_email || '').replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (student.error) throw student.error;
    if (!student.data || student.data.account_deleted_at) throw new Error('PARENT_ACCESS_REVOKED');
    return { session, access: data };
}

async function verifyPortalSession(token, supabase = getSupabaseAdmin()) {
    const session = verifySession(token, ['student', 'parent']);
    if (session.app_role === 'student') {
        await assertSessionActive(session, supabase);
        return { session, studentEmail: String(session.email || '').toLowerCase(), access: null };
    }
    const verified = await verifyParentAccess(token, supabase);
    return { ...verified, studentEmail: String(verified.access.student_email || '').toLowerCase() };
}

module.exports = { missingStorage, verifyParentAccess, verifyPortalSession };

const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { instructorStudentAccess } = require('./_lib/instructor-student-access');

function cleanTerm(value) {
    return String(value || '')
        .trim()
        .replace(/[,%]/g, ' ')
        .replace(/\s+/g, ' ')
        .slice(0, 80);
}

function studentName(student) {
    return `${student.prenom || ''} ${student.nom || ''}`.trim() || student.email;
}

async function searchUsers(supabase, pattern, includePhone = true, emails = null) {
    const fields = includePhone ? 'email,prenom,nom,telephone' : 'email,prenom,nom';
    const allowed = emails ? new Set(emails.map(value => String(value).trim().toLowerCase())) : null;
    const rows = [];
    for (let from = 0; from < 10000; from += 100) {
        const query = columns => {
            const request = supabase.from('users').select(columns + ',account_deleted_at')
                .or(`nom.ilike.${pattern},prenom.ilike.${pattern},email.ilike.${pattern}`)
                .order('nom', { ascending: true }).order('email', { ascending: true });
            return allowed ? request.range(from, from + 99) : request.limit(10);
        };
        let result = await query(fields + ',genre');
        if (result.error && /genre/i.test(result.error.message || '')) result = await query(fields);
        if (result.error) return result;
        // Authorization precedes the result limit and uses the same canonical
        // email comparison as login. A case-sensitive IN filter loses older
        // mixed-case profiles; all matching pages remain server-side.
        rows.push(...(result.data || []).filter(row => !allowed ||
            (!row.account_deleted_at && allowed.has(String(row.email || '').trim().toLowerCase()))));
        if (!allowed || rows.length >= 10 || !result.data || result.data.length < 100)
            return { data: rows.slice(0, 10), error: null };
    }
    throw new Error('STUDENT_SEARCH_TOO_LARGE');
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['admin', 'instructor']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const term = cleanTerm(event.queryStringParameters?.q);
        if (term.length < 2) return response(200, { ok: true, students: [] });

        const pattern = `%${term}%`;
        let emails = null;
        if (session.app_role === 'instructor') {
            emails = (await instructorStudentAccess(supabase, session)).emails;
            if (!emails.length) return response(200, { ok: true, students: [] });
        }
        const { data, error } = await searchUsers(supabase, pattern, session.app_role === 'admin', emails);

        if (error) throw error;

        const students = (data || [])
            .filter((student) => student.email && !student.account_deleted_at)
            .map((student) => ({
                email: String(student.email).toLowerCase(),
                prenom: student.prenom || '',
                nom: student.nom || '',
                ...(session.app_role === 'admin' ? {telephone:student.telephone || ''} : {}),
                genre: student.genre || '',
                name: studentName(student)
            }));

        return response(200, { ok: true, students });
    } catch (error) {
        console.error('search-students:', error.message);
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        return response(authErrors.includes(error.message) ? 401 : 500, {
            ok: false,
            error: authErrors.includes(error.message) ? 'AUTH_REQUIRED' : 'STUDENT_SEARCH_FAILED'
        });
    }
};

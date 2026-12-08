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
    const batches = emails ? Array.from({ length: Math.ceil(emails.length / 200) }, (_, i) => emails.slice(i * 200, i * 200 + 200)) : [null];
    const rows = [];
    for (const batch of batches) {
        const query = columns => {
            let request = supabase.from('users').select(columns + ',account_deleted_at');
            if (batch) request = request.in('email', batch);
            return request.or(`nom.ilike.${pattern},prenom.ilike.${pattern},email.ilike.${pattern}`)
                .order('nom', { ascending: true }).limit(10);
        };
        let result = await query(fields + ',genre');
        if (result.error && /genre/i.test(result.error.message || '')) result = await query(fields);
        if (result.error) return result;
        rows.push(...(result.data || []));
    }
    rows.sort((a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr'));
    return { data: rows.slice(0, 10), error: null };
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

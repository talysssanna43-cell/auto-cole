const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { normalizeInstructorName, isRetiredInstructor, activeInstructorNames } = require('./_lib/instructor-visibility');

async function readPages(query) {
    const rows = [];
    for (let start = 0; ; start += 200) {
        const { data, error } = await query().range(start, start + 199);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 200) return rows;
    }
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const db = getSupabaseAdmin();
        await assertSessionActive(verifySession(getBearerToken(event), ['admin']), db);
        if (event.httpMethod === 'POST') {
            const body = parseJsonBody(event) || {};
            if (body.action !== 'mark-paid' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(body.id || ''))) {
                return response(400, { ok: false, error: 'INVALID_REQUEST' });
            }
            // Records an existing distribution; never performs a bank payment.
            const { data, error } = await db.from('instructor_bonuses').update({ status: 'paid' })
                .eq('id', body.id).eq('status', 'completed').select('id,status').maybeSingle();
            if (error) throw error;
            if (!data) return response(409, { ok: false, error: 'BONUS_NOT_COMPLETED' });
            return response(200, { ok: true, bonus: data });
        }
        const params = event.queryStringParameters || {};
        const instructor = String(params.instructor || '').trim().slice(0, 120);
        let query;
        if (params.type === 'active') {
            query = () => db.from('instructor_bonuses')
                .select('id,instructor,success_rate,total_students,final_score,average_rating,bonus_amount')
                .eq('status', 'active').order('instructor').order('id');
        } else if (params.type === 'history' && instructor) {
            query = () => db.from('instructor_bonuses')
                .select('id,instructor,status,period_start,period_end,total_students,passed_students,success_rate,final_score,bonus_amount')
                .eq('instructor', instructor).in('status', ['completed', 'paid'])
                .order('period_end', { ascending: false }).order('id');
        } else if (params.type === 'results' && instructor) {
            query = () => db.from('exam_results')
                .select('id,student_name,exam_date,result,rating,appreciation')
                .eq('instructor', instructor).order('exam_date', { ascending: false }).order('id');
        } else return response(400, { ok: false, error: 'INVALID_TYPE' });
        if (params.type === 'active') {
            const [rows, profiles] = await Promise.all([
                readPages(query),
                readPages(() => db.from('instructors').select('prenom,nom,is_active').order('id'))
            ]);
            const activeNames = activeInstructorNames(profiles);
            return response(200, { ok: true, rows: rows.filter(row => !isRetiredInstructor(row.instructor)
                && activeNames.has(normalizeInstructorName(row.instructor))) });
        }
        return response(200, { ok: true, rows: await readPages(query) });
    } catch (error) {
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message);
        console.error('admin-instructor-success-data:', error.code || error.message);
        return response(auth ? 401 : 503, { ok: false, error: auth ? 'AUTH_REQUIRED' : 'INSTRUCTOR_STATS_UNAVAILABLE' });
    }
};

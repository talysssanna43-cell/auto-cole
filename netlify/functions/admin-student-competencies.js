const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { curriculumFor, loadLessonReports, summarizeCompetencies } = require('./_lib/student-journey');

const STUDENT_ID = /^(?:\d{1,20}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeAssessment(assessments, student) {
    if (!assessments || typeof assessments !== 'object' || Array.isArray(assessments)) return null;
    const allowed = new Set(curriculumFor(student).filter(group => group.id !== 'c4')
        .flatMap(group => group.objectives.map(objective => objective.id)));
    const entries = Object.entries(assessments);
    if (!entries.length || entries.some(([id, level]) => !allowed.has(id) || ![1, 3].includes(level))) return null;
    return Object.fromEntries(entries);
}

async function loadStudent(db, id, email) {
    const query = db.from('users').select('id,email,forfait,transmission_type,is_admin,is_moniteur,account_deleted_at');
    const { data, error } = await (id ? query.eq('id', id) : query.ilike('email', email.replace(/[\\%_]/g, '\\$&'))).maybeSingle();
    if (error) throw error;
    return data && !data.is_admin && !data.is_moniteur && !data.account_deleted_at ? data : null;
}

async function view(db, student) {
    const { data, error } = await db.from('lesson_reports').select('assessment_revision')
        .eq('assessment_subject_id', String(student.id)).eq('assessment_source', 'standalone_admin')
        .order('assessment_revision', { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    const reports = await loadLessonReports(db, student.email, false, student.id);
    const groups = summarizeCompetencies(reports, student).items.filter(group => group.id !== 'c4')
        .map(group => ({ id: group.id, title: group.title,
            objectives: group.objectives.map(({ id, title, level }) => ({ id, title, level })) }));
    return response(200, { ok: true, student_id: String(student.id), revision: data?.assessment_revision || 0, groups });
}

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const db = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['admin']), db);
        const write = event.httpMethod === 'POST';
        const input = write ? parseJsonBody(event) : event.queryStringParameters;
        const id = String(input?.student_id || '').trim();
        const email = String(input?.email || '').trim().toLowerCase();
        if (id ? !STUDENT_ID.test(id) : write || !EMAIL.test(email)) {
            return response(400, { ok: false, error: 'STUDENT_REQUIRED' });
        }
        const student = await loadStudent(db, id, email);
        if (!student) return response(404, { ok: false, error: 'STUDENT_NOT_FOUND' });
        if (!write) return await view(db, student);

        const assessments = normalizeAssessment(input.assessments, student);
        const expectedVersion = input.expected_version;
        if (!assessments || !Number.isInteger(expectedVersion) || expectedVersion < 0 || expectedVersion >= 2147483647) {
            return response(400, { ok: false, error: 'COMPETENCY_ASSESSMENT_INVALID' });
        }
        const saved = await db.rpc('record_standalone_admin_competencies', {
            p_student_id: String(student.id), p_actor_email: session.email,
            p_expected_version: expectedVersion, p_assessments: assessments
        });
        if (saved.error) throw saved.error;
        // The write is confirmed even if a secondary read fails.
        try { return await view(db, student); }
        catch { return response(200, { ok: true, student_id: String(student.id), revision: saved.data }); }
    } catch (error) {
        const code = error.message;
        if (code === 'COMPETENCY_REVIEW_CHANGED' || error.code === '23505') return response(409, { ok: false, error: 'COMPETENCY_REVIEW_CHANGED' });
        if (code === 'STUDENT_NOT_FOUND') return response(404, { ok: false, error: code });
        if (code === 'COMPETENCY_ASSESSMENT_INVALID') return response(400, { ok: false, error: code });
        if (code === 'FORBIDDEN') return response(403, { ok: false, error: code });
        if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'ACCOUNT_DISABLED'].includes(code)) {
            return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        }
        console.error('admin-student-competencies:', error.code || 'UNAVAILABLE');
        return response(503, { ok: false, error: 'COMPETENCY_REVIEW_NOT_AVAILABLE' });
    }
};

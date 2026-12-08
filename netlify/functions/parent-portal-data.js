const { getBearerToken, getSupabaseAdmin } = require('./_lib/auth');
const { getHourlyPriceCents } = require('./_lib/catalog');
const { handleOptions, response } = require('./_lib/http');
const { getPaymentContract } = require('./_lib/payment-contract');
const { TERMS_VERSION } = require('./_lib/legal-acceptance');
const { verifyParentAccess } = require('./_lib/parent-access');
const { documentSummary, loadLessonReports, summarizeCompetencies } = require('./_lib/student-journey');
const { expectedDocumentKeys, parseDocuments,loadDocumentProfile } = require('./student-documents');
const { prefixFor, readProgress } = require('./code-b-learning')._test;
const codeCore = require('../../assets/js/code-b-core');

const CODE_BUCKET = 'breteuil-code-progress';
function escapedEmail(value) { return String(value || '').toLowerCase().replace(/[\\%_]/g, '\\$&'); }
function slotDate(item, field) { return Date.parse(item?.slots?.[field] || ''); }
function lessonUnits(item, minutes) {
    const duration = (slotDate(item, 'end_at') - slotDate(item, 'start_at')) / 3600000;
    return Number.isFinite(duration) && duration > 0 ? Math.max(1, Math.round(duration / (minutes === 45 ? 0.75 : 1))) : 0;
}
function lessonItem(item) {
    return { id: item.id, start_at: item.slots.start_at, end_at: item.slots.end_at, instructor: item.slots.instructor || '' };
}
function visibleLessons(items, now = Date.now()) {
    const valid = (items || []).filter((item) => item.slots?.start_at && item.slots?.end_at && !/cancel|annul|reject|refus/i.test(item.status || ''));
    const past = valid.filter((item) => ['done', 'completed'].includes(item.status)
        || (['upcoming', 'booked', 'pending'].includes(item.status) && slotDate(item, 'end_at') <= now));
    const upcoming = valid.filter((item) => ['upcoming', 'booked', 'pending'].includes(item.status) && slotDate(item, 'start_at') >= now);
    return { past: past.sort((a, b) => slotDate(b, 'start_at') - slotDate(a, 'start_at')),
        upcoming: upcoming.sort((a, b) => slotDate(a, 'start_at') - slotDate(b, 'start_at')) };
}
function scopedDocuments(user) {
    const summary = documentSummary(expectedDocumentKeys(user), parseDocuments(user.documents));
    return { total: summary.total, validated: summary.valid, missing: summary.missing, pending: summary.pending,
        rejected: summary.rejected, items: summary.items.map(({ key, status }) => ({ key, status })) };
}
function scopedSkills(reports, user) {
    const summary = summarizeCompetencies(reports, user);
    return { mastered: summary.mastered, total: summary.items.length, items: summary.items.map((group) => ({
        id: group.id, title: group.short, validated: group.validated,
        objectives: group.objectives.map(({ id, title, level }) => ({ id, title, level, validated: level === 3 }))
    })) };
}
async function scopedCode(supabase, email) {
    const storage = await supabase.storage.getBucket(CODE_BUCKET);
    if (storage.error && /not found|does not exist/i.test(String(storage.error.message))) return { available: false };
    if (storage.error) throw storage.error;
    if (storage.data?.public) throw new Error('PROGRESS_STORAGE_NOT_PRIVATE');
    const { records, courses } = await readProgress(supabase.storage.from(CODE_BUCKET), prefixFor(email));
    const progress = codeCore.progress(records, courses);
    return { available: true, questions_seen: progress.seen, questions_total: progress.total,
        courses_completed: progress.courses.length, exams_completed: progress.exams,
        exams_passed: progress.passedExams, exam_average: progress.examAverage,
        themes: progress.themes.map(({ id, title, attempted, total }) => ({ id, title, attempted, total })) };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const { access } = await verifyParentAccess(getBearerToken(event), supabase);
        const studentEmail = String(access.student_email || '').toLowerCase();
        const scopes = Array.isArray(access.scopes) ? access.scopes : [];
        const userResult = await supabase.from('users')
            .select('id,prenom,nom,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,transmission_type,active_lesson_contract_id,documents,date_nais')
            .ilike('email', escapedEmail(studentEmail)).maybeSingle();
        if (userResult.error) throw userResult.error;
        if (!userResult.data) return response(404, { ok: false, error: 'STUDENT_NOT_FOUND' });
        const user = userResult.data;
        const payload = { ok: true, student: { prenom: user.prenom || '', initial: String(user.nom || '').slice(0, 1) }, scopes };

        if (scopes.some((scope) => ['progress', 'schedule', 'lesson_history'].includes(scope))) {
            const { data, error } = await supabase.from('reservations')
                .select('id,status,lesson_contract_id,slots(start_at,end_at,instructor)')
                .ilike('email', escapedEmail(studentEmail));
            if (error) throw error;
            const lessons = visibleLessons(data);
            if (scopes.includes('schedule')) payload.upcoming = lessons.upcoming.map(lessonItem);
            if (scopes.includes('lesson_history')) payload.past = lessons.past.map(lessonItem);
            if (scopes.includes('progress')) {
                const minutes = Number(user.lesson_unit_minutes) === 45 ? 45 : 120;
                const current = lessons.past.filter((item) => (item.lesson_contract_id || null) === (user.active_lesson_contract_id || null));
                payload.progress = {
                    completed_courses: Number(user.hours_completed_initial || 0) + current.reduce((sum, item) => sum + lessonUnits(item, minutes), 0),
                    goal_courses: Number(user.hours_goal || 0)
                };
            }
        }
        if (scopes.includes('documents') || scopes.includes('document_details')) {
            Object.assign(user,await loadDocumentProfile(supabase,studentEmail,user));
            const documents = scopedDocuments(user);
            payload.documents = scopes.includes('document_details') ? documents : { total: documents.total, validated: documents.validated };
        }
        if (scopes.includes('skills')) payload.skills = scopedSkills(await loadLessonReports(supabase, studentEmail, true, user.id), user);
        if (scopes.includes('code')) payload.code = await scopedCode(supabase, studentEmail);
        if (scopes.includes('purchase')) {
            const transmission = user.transmission_type;
            try {
                await getPaymentContract(supabase, studentEmail, transmission);
                payload.purchase = { available: true, transmission, unit_price_eur: getHourlyPriceCents(transmission) / 100, max_courses: 40, terms_version: TERMS_VERSION };
            } catch (error) {
                if (!['STUDENT_NOT_FOUND', 'CONTRACT_RECONCILIATION_REQUIRED'].includes(error.message)) throw error;
                payload.purchase = { available: false };
            }
        }
        return response(200, payload);
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'PARENT_ACCESS_REVOKED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('parent-portal-data:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'PARENT_DATA_FAILED' });
    }
};

exports._test = { lessonUnits, visibleLessons, scopedDocuments, scopedSkills };

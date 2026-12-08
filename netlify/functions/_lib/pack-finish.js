const { getPackDefinition } = require('./catalog');
const { annotateLessonAttendance, isAbsent } = require('./lesson-attendance');

const CRITERIA = Object.freeze([
    { id: 'installation', label: "Savoir s’installer et assurer la sécurité à bord", max: 2 },
    { id: 'checks', label: 'Effectuer des vérifications du véhicule', max: 3 },
    { id: 'controls', label: 'Connaître et utiliser les commandes', max: 3 },
    { id: 'information', label: "Prendre l’information", max: 3, eliminatory: true },
    { id: 'pace', label: 'Adapter son allure aux circonstances', max: 3, eliminatory: true },
    { id: 'regulations', label: 'Appliquer la réglementation', max: 3, eliminatory: true },
    { id: 'communication', label: 'Communiquer avec les autres usagers', max: 3 },
    { id: 'road_sharing', label: 'Partager la chaussée', max: 3, eliminatory: true },
    { id: 'safety_spaces', label: 'Maintenir des espaces de sécurité', max: 3, eliminatory: true }
]);
const AUTONOMY_CRITERIA = Object.freeze([
    { id: 'analysis', label: 'Analyse des situations', max: 1 },
    { id: 'adaptation', label: 'Adaptation aux situations', max: 1 },
    { id: 'independent', label: 'Conduite autonome', max: 1 }
]);
const norm = value => String(value || '').trim().toLowerCase();
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const error = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const emailPattern = value => norm(value).replace(/[\\%_]/g, '\\$&');
const ACTIVE_RESERVATION_STATUSES = ['upcoming', 'booked', 'pending', 'done', 'completed'];

function normalizeMockExamReport(input, requireComplete = false) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw error('INVALID_MOCK_REPORT');
    const report = { scores: {}, autonomy: {}, observations: '', centre: '', not_completed: false };
    const groups = [['scores', CRITERIA], ['autonomy', AUTONOMY_CRITERIA]];
    for (const [name, definitions] of groups) {
        const values = input[name] || {};
        if (typeof values !== 'object' || Array.isArray(values) || Object.keys(values).some(key => !definitions.some(item => item.id === key))) throw error('INVALID_MOCK_SCORE');
        for (const definition of definitions) {
            const value = values[definition.id];
            if (value == null || value === '') continue;
            const valid = name === 'scores' ? value === 'E' && definition.eliminatory || Number.isInteger(value) && value >= 0 && value <= definition.max
                : typeof value === 'number' && [0, 0.5, 1].includes(value);
            if (!valid) throw error('INVALID_MOCK_SCORE');
            report[name][definition.id] = value;
        }
    }
    for (const key of ['courtesy', 'eco_driving']) {
        if (input[key] == null || input[key] === '') continue;
        if (![0, 1].includes(input[key])) throw error('INVALID_MOCK_SCORE');
        report[key] = input[key];
    }
    for (const [key, max] of [['centre', 200], ['observations', 2000]]) {
        if (input[key] != null && typeof input[key] !== 'string') throw error('INVALID_MOCK_REPORT');
        if ((input[key] || '').length > max) throw error('INVALID_MOCK_REPORT');
        report[key] = String(input[key] || '').trim();
    }
    if (input.not_completed != null && typeof input.not_completed !== 'boolean') throw error('INVALID_MOCK_REPORT');
    report.not_completed = input.not_completed === true;
    if (requireComplete && !report.not_completed && !computeMockExamScore(report).complete) throw error('MOCK_REPORT_INCOMPLETE');
    return report;
}

function computeMockExamScore(report) {
    const scores = report?.scores || {}, autonomy = report?.autonomy || {};
    const eliminatory = CRITERIA.some(item => scores[item.id] === 'E');
    const complete = CRITERIA.every(item => Object.hasOwn(scores, item.id))
        && AUTONOMY_CRITERIA.every(item => Object.hasOwn(autonomy, item.id))
        && ['courtesy', 'eco_driving'].every(key => Object.hasOwn(report || {}, key));
    const total = CRITERIA.reduce((sum, item) => sum + (typeof scores[item.id] === 'number' ? scores[item.id] : 0), 0)
        + AUTONOMY_CRITERIA.reduce((sum, item) => sum + (typeof autonomy[item.id] === 'number' ? autonomy[item.id] : 0), 0)
        + Number(report?.courtesy || 0) + Number(report?.eco_driving || 0);
    return { total, max: 31, complete, eliminatory,
        result: report?.not_completed ? 'insufficient' : !complete ? 'incomplete' : !eliminatory && total >= 20 ? 'favourable' : 'insufficient' };
}

function finishPack(student) {
    const pack = String(student?.forfait || '').startsWith('tarif-') ? getPackDefinition(student.forfait) : null;
    const transmission = pack?.transmissions?.[0], courses = pack?.hours;
    if (!pack || Number(student.lesson_unit_minutes) !== 45
        || !(transmission === 'manual' && courses === 20 || transmission === 'auto' && courses === 13)) return null;
    return { id: pack.id, courses, transmission,
        contract_id: student.active_lesson_contract_id || null,
        cycle_key: student.active_lesson_contract_id || `initial:${norm(student.email)}:${pack.id}`,
        last_course_numbers: [courses - 1, courses] };
}

async function getPackFinishContext(db, email, profile) {
    profile = profile?.student || profile;
    const user = profile ? { data: { ...profile, email: profile.email || norm(email) }, error: null }
        : await db.from('users').select('id,email,prenom,nom,forfait,lesson_unit_minutes,transmission_type,active_lesson_contract_id,hours_completed_initial')
            .ilike('email', emailPattern(email)).maybeSingle();
    if (user.error) throw user.error;
    if (!user.data) throw error('STUDENT_NOT_FOUND', 404);
    const pack = finishPack(user.data);
    let choice = null;
    if (pack) {
        const result = await db.from('student_pack_finish_choices').select('choice,updated_at').eq('student_email', norm(user.data.email)).eq('cycle_key', pack.cycle_key).maybeSingle();
        if (result.error) throw result.error;
        choice = result.data?.choice || null;
    }
    return { student: user.data, eligible: Boolean(pack), pack, choice };
}

async function mockExamAttendanceBlocked(db, email, slotIds) {
    const bookings = await db.from('reservations').select('id,slot_id')
        .ilike('email', emailPattern(email)).in('slot_id', slotIds)
        .in('status', ACTIVE_RESERVATION_STATUSES);
    if (bookings.error) throw bookings.error;
    return (await annotateLessonAttendance(db, bookings.data || [])).some(isAbsent);
}

async function loadMockExamReport(db, email, cycleKey) {
    const saved = await db.from('student_mock_exam_reports').select('*').eq('student_email', norm(email)).eq('cycle_key', cycleKey).maybeSingle();
    if (saved.error) throw saved.error;
    return saved.data;
}

async function getLessonMockExamContext(db, email, slotId, { availabilityOnly = false } = {}) {
    if (!UUID.test(slotId || '')) throw error('SLOT_REQUIRED');
    const result = await db.rpc('lesson_mock_exam_context', { p_email: norm(email), p_slot: slotId });
    if (result.error) throw result.error;
    const lesson = result.data;
    if (!lesson || lesson.recordable !== true || typeof lesson.attendance_blocked !== 'boolean') return null;

    const attendanceBlocked = lesson.attendance_blocked;
    if (availabilityOnly) return { attendance_blocked: attendanceBlocked };

    const report = await loadMockExamReport(db, email, lesson.cycle_key);
    const canEdit = Boolean(!attendanceBlocked && lesson.started && report?.status !== 'transferred');
    return { ...lesson, in_final_pair: true, mode: 'lesson', report, attendance_blocked: attendanceBlocked,
        ...(attendanceBlocked ? { recording_block_reason: 'LESSON_MARKED_ABSENT' } : {}),
        can_edit: canEdit, can_transfer: Boolean(canEdit && lesson.all_sessions_completed) };
}

async function getLessonFinishContext(db, context, slotId) {
    if (!UUID.test(slotId || '')) throw error('SLOT_REQUIRED');
    const result = await db.rpc('pack_finish_lesson_context', { p_email: norm(context.student.email), p_slot: slotId });
    if (result.error) throw result.error;
    const lesson = result.data || {};
    let attendanceBlocked = false;
    if (lesson.in_final_pair && Array.isArray(lesson.slot_ids) && lesson.slot_ids.length) {
        attendanceBlocked = await mockExamAttendanceBlocked(db, context.student.email, lesson.slot_ids);
    }
    let report = null;
    if (context.pack && lesson.in_final_pair) {
        report = await loadMockExamReport(db, context.student.email, context.pack.cycle_key);
    }
    // A valid final pair can take place on separate dates. The database keeps
    // the distinction between a recordable pair and a consecutive session.
    // Older schemas retain their stricter original rule.
    const recordable = lesson.recordable ?? lesson.mock_ready;
    const canEdit = Boolean(!attendanceBlocked && lesson.in_final_pair && recordable && lesson.started
        && context.choice === 'mock_exam' && report?.status !== 'transferred');
    const allCompleted = typeof lesson.all_sessions_completed === 'boolean' ? lesson.all_sessions_completed
        : Number.isFinite(new Date(lesson.end_at).getTime()) && new Date(lesson.end_at).getTime() <= Date.now();
    return { ...lesson, report, attendance_blocked: attendanceBlocked,
        ...(attendanceBlocked ? { recording_block_reason: 'LESSON_MARKED_ABSENT' } : {}),
        can_edit: canEdit, can_transfer: Boolean(canEdit && allCompleted) };
}

function migrationMissing(error) { return ['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error?.code); }
module.exports = { CRITERIA, AUTONOMY_CRITERIA, UUID, norm, finishPack, normalizeMockExamReport, computeMockExamScore,
    getPackFinishContext, getLessonFinishContext, getLessonMockExamContext, migrationMissing };

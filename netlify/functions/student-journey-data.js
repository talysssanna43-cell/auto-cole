const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { isCurrentContract, drivingLessonUnits, precedingDrivingBookings } = require('./_lib/lesson-contracts');
const { annotateLessonAttendance, isAbsent } = require('./_lib/lesson-attendance');
const { deriveJourneyStage, deriveNextAction, documentSummary, summarizeCompetencies, summarizePedagogicalPlan, applyPackFinishRecommendation } = require('./_lib/student-journey');
const { annotateLessonReports, loadLessonReports } = require('./_lib/student-journey');
const { isComplete, loadTransferredMockSlotIds } = require('./_lib/pending-lesson-reports');
const { finishPack, getPackFinishContext, getLessonFinishContext, migrationMissing } = require('./_lib/pack-finish');
const {loadWindow}=require('./_lib/exam-window');
const { expectedDocumentKeys,loadDocumentProfile } = require('./student-documents');
const { refreshSupplementalPlan, attachSupplementalPlan } = require('./_lib/supplemental-lesson-integration');

function email(value) { return String(value || '').trim().toLowerCase(); }
function journeyUserPayload(user, lessonMinutes) {
    return { prenom:user.prenom,nom:user.nom,code_obtained:user.code_obtained===true,numero_neph:user.numero_neph || null,
        forfait:user.forfait,transmission_type:user.transmission_type,lesson_unit_minutes:lessonMinutes };
}
function missingStorage(error) { return ['42P01', 'PGRST205'].includes(error?.code) || /does not exist|schema cache|could not find the table/i.test(String(error?.message || error?.details || '')); }
function parseObject(value) {
    if (!value) return {};
    if (typeof value === 'string') { try { return JSON.parse(value) || {}; } catch { return {}; } }
    return typeof value === 'object' && !Array.isArray(value) ? value : {};
}
async function maybeSingle(query) {
    const result = await query.maybeSingle();
    if (result.error && !missingStorage(result.error)) throw result.error;
    return result.error ? null : result.data;
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student', 'admin']), supabase);
        const requested = email(event.queryStringParameters?.email);
        const studentEmail = session.app_role === 'admin' && requested ? requested : email(session.email);

        let userResult = await supabase.from('users')
            .select('id,prenom,nom,email,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,transmission_type,documents,date_nais,numero_neph,active_lesson_contract_id')
            .ilike('email', studentEmail.replace(/[\\%_]/g, '\\$&')).maybeSingle();
        if (userResult.error && /is_heberge|permis_invalide|lesson_unit_minutes|schema cache|column/i.test(String(userResult.error.message || userResult.error.details || ''))) {
            userResult = await supabase.from('users')
                .select('id,prenom,nom,email,forfait,hours_goal,hours_completed_initial,transmission_type,documents,date_nais,numero_neph')
                .ilike('email', studentEmail.replace(/[\\%_]/g, '\\$&')).maybeSingle();
        }
        if (userResult.error) throw userResult.error;
        if (!userResult.data) return response(404, { ok: false, error: 'STUDENT_NOT_FOUND' });
        const user = userResult.data;
        Object.assign(user,await loadDocumentProfile(supabase,studentEmail,user));
        user.lesson_format_needs_review = String(user.forfait || '').startsWith('tarif-')
            && ![45, 120].includes(Number(user.lesson_unit_minutes));
        const lessonMinutes = Number(user.lesson_unit_minutes || 0) || (String(user.forfait || '').startsWith('tarif-') ? 45 : 120);

        const reservationsResult = await supabase.from('reservations')
            .select('id,status,slot_id,lesson_contract_id,slots(start_at,end_at,instructor)')
            .ilike('email', studentEmail.replace(/[\\%_]/g, '\\$&'));
        if (reservationsResult.error) throw reservationsResult.error;
        const now = Date.now();
        const markedReservations = await annotateLessonAttendance(supabase,reservationsResult.data || []);
        const sessions = markedReservations.filter((item) => isCurrentContract(user, item) && item.slots?.start_at && item.slots?.end_at);
        const completed = sessions.filter((item) => ['done', 'completed'].includes(item.status) || (['upcoming','booked','pending'].includes(item.status) && new Date(item.slots.end_at).getTime() <= now));
        const reserved = sessions.filter((item) => ['upcoming','booked','pending'].includes(item.status) && new Date(item.slots.end_at).getTime() > now);
        const upcoming = reserved.filter((item) => !isAbsent(item) && new Date(item.slots.start_at).getTime() >= now).sort((a, b) => new Date(a.slots.start_at) - new Date(b.slots.start_at));
        const completedUnits = completed.reduce((sum, item) => sum + drivingLessonUnits(item.slots, lessonMinutes), 0);
        const reservedUnits = reserved.reduce((sum, item) => sum + drivingLessonUnits(item.slots, lessonMinutes), 0);
        const initialUnits = Math.max(0, Number(user.hours_completed_initial || 0));
        const attendedUnits = completed.filter(item => !isAbsent(item)).reduce((sum, item) => sum + drivingLessonUnits(item.slots, lessonMinutes), 0);
        const goal = Math.max(0, Number(user.hours_goal || 0));
        const totals = {
            hours_goal: goal,
            hours_completed_initial: initialUnits,
            completed_hours: completedUnits,
            absent_units: sessions.filter(isAbsent).reduce((sum, item) => sum + drivingLessonUnits(item.slots, lessonMinutes), 0),
            attended_completed_units: attendedUnits,
            reserved_hours: reservedUnits,
            remaining_hours: Math.max(0, goal - initialUnits - completedUnits - reservedUnits)
        };

        let storageReady = true;
        let rawReports = [];
        try { rawReports = await loadLessonReports(supabase, studentEmail, session.app_role !== 'admin', user.id); }
        catch (error) { if (!missingStorage(error)) throw error; storageReady = false; }
        const timeline = session.app_role === 'admin' ? rawReports : rawReports.map(report => {
            if (report.assessment_source !== 'standalone_admin') return report;
            const { instructor_email, assessment_subject_id, ...visible } = report;
            return visible;
        });
        const reports = annotateLessonReports(timeline).reverse();

        const [examRequest, examDate, examResult] = await Promise.all([
            maybeSingle(supabase.from('exam_requests').select('id,status,instructor,comment,created_at,deadline_at,scheduled_exam_id').ilike('student_email', studentEmail.replace(/[\\%_]/g, '\\$&')).order('created_at', { ascending: false }).limit(1)),
            maybeSingle(supabase.from('driving_exam_dates').select('id,exam_date,location,instructor,result,result_submitted_at,created_at').ilike('student_email', studentEmail.replace(/[\\%_]/g, '\\$&')).order('exam_date', { ascending: false }).limit(1)),
            maybeSingle(supabase.from('exam_results').select('id,result,exam_date,instructor,created_at').ilike('student_email', studentEmail.replace(/[\\%_]/g, '\\$&')).order('exam_date', { ascending: false }).limit(1))
        ]);

        const documents = documentSummary(expectedDocumentKeys(user), parseObject(user.documents));
        const competencies = summarizeCompetencies(reports, user);
        const currentIds = new Set(sessions.map((row) => String(row.id)));
        const currentReports = reports.filter((report) => currentIds.has(String(report.reservation_id)));
        let packFinish = { eligible: Boolean(finishPack(user)), pack: finishPack(user), choice: null, reports: [], storage_ready: true };
        let transferredMockSlots = new Set();
        try {
            const [finish, transferred, mockHistory] = await Promise.all([
                getPackFinishContext(supabase, studentEmail, { student: user }),
                loadTransferredMockSlotIds(supabase, completed.map(row => ({ slot: { ...row.slots, id: row.slot_id }, reservation: { email: studentEmail } }))),
                supabase.from('student_mock_exam_reports').select('id,status,version,pack_id,transferred_at,updated_at,score_summary,snapshot')
                    .eq('student_email', studentEmail).eq('status', 'transferred').order('transferred_at', { ascending: false })
            ]);
            if (mockHistory.error) throw mockHistory.error;
            const finishMeta = finish.eligible ? await supabase.rpc('pack_finish_lesson_context', { p_email: studentEmail, p_slot: null }) : { data: {} };
            if (finishMeta.error) throw finishMeta.error;
            const finishLesson = finish.eligible && upcoming[0]?.slot_id ? await getLessonFinishContext(supabase, finish, upcoming[0].slot_id) : null;
            packFinish = { eligible: finish.eligible, pack: finish.pack, choice: finish.choice, reports: mockHistory.data || [], storage_ready: true,
                choice_locked: finishMeta.data?.choice_locked === true, can_choose: finish.eligible && finishMeta.data?.choice_locked !== true,
                ...(finishLesson ? { lesson: finishLesson } : {}) };
            transferredMockSlots = transferred;
        } catch (error) {
            if (!migrationMissing(error)) throw error;
            packFinish.storage_ready = false;
        }
        const pendingReports = completed.filter((row) => !isAbsent(row) && !transferredMockSlots.has(String(row.slot_id))
            && !currentReports.some((report) => String(report.reservation_id) === String(row.id) && isComplete(report)));
        const missingReports = pendingReports.length;
        const nextBooking = upcoming[0];
        const preceding = nextBooking ? precedingDrivingBookings(sessions, nextBooking.id, nextBooking.slots) : [];
        const pedagogical = summarizePedagogicalPlan(currentReports, user, {
            completedLessons: attendedUnits + initialUnits,
            missingReports,
            historyReports: reports,
            ...(nextBooking ? {
                reservationId: nextBooking.id,
                courseNumber: Math.floor(preceding.reduce((sum, item) => sum + drivingLessonUnits(item.slots, lessonMinutes), initialUnits)) + 1,
                courseCount: drivingLessonUnits(nextBooking.slots, lessonMinutes)
            } : {})
        });
        if (packFinish.storage_ready && packFinish.lesson) applyPackFinishRecommendation(pedagogical, {
            ...packFinish.lesson, choice: packFinish.choice, pack: packFinish.pack
        });
        const supplemental = await refreshSupplementalPlan(supabase, studentEmail, {
            planOptions: { missingReports, transferredMockSlotIds: [...transferredMockSlots] }
        });
        attachSupplementalPlan(pedagogical, supplemental, upcoming[0]?.id);
        if(pedagogical.atPackEnd) pedagogical.examWindow = await loadWindow(supabase,studentEmail);
        const context = { documents, totals, upcomingSession: upcoming[0] || null, examRequest, examDate, examResult };

        return response(200, {
            ok: true,
            storage_ready: storageReady,
            user: journeyUserPayload(user,lessonMinutes),
            totals,
            documents,
            competencies,
            pack_finish: packFinish,
            pedagogical,
            reports,
            pending_reports: pendingReports.map(row => ({ lesson_date: row.slots.start_at, instructor: row.slots.instructor || 'Moniteur' })),
            upcoming_session: upcoming[0] ? { id: upcoming[0].id, start_at: upcoming[0].slots.start_at, end_at: upcoming[0].slots.end_at, instructor: upcoming[0].slots.instructor } : null,
            exam: { request: examRequest, date: examDate, result: examResult },
            stage: deriveJourneyStage(context),
            next_action: deriveNextAction(context)
        });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'INSCRIPTION_PENDING', 'INSCRIPTION_REJECTED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('student-journey-data:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'STUDENT_JOURNEY_FAILED' });
    }
};
exports._test = { journeyUserPayload };

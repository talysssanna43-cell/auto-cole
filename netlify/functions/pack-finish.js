const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { evaluationStudentEmail } = require('./_lib/evaluation-access');
const finish = require('./_lib/pack-finish');

const CONFLICTS = new Set(['PACK_FINISH_NOT_ELIGIBLE','PACK_FINISH_USAGE_REQUIRES_REVIEW','FINISH_CHOICE_LOCKED',
    'MOCK_EXAM_PAIR_REQUIRED','MOCK_EXAM_NOT_FINISHED','LESSON_NOT_STARTED','REPORT_ALREADY_TRANSFERRED','MOCK_REPORT_STALE','LESSON_MARKED_ABSENT']);
const AUTH_ERRORS = new Set(['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','ACCOUNT_DISABLED','INSCRIPTION_PENDING','INSCRIPTION_REJECTED']);

function reportView(report) {
    return { id: report.id, status: report.status, version: report.version, pack_id: report.pack_id,
        slot_ids: report.slot_ids, transferred_at: report.transferred_at, updated_at: report.updated_at,
        score_summary: report.score_summary, snapshot: report.snapshot };
}

async function authorizeInstructorReport(db, session, email, report, requestedSlot, authorizeSlot) {
    const reportSlots = (Array.isArray(report.slot_ids) ? report.slot_ids : [])
        .filter(slot => finish.UUID.test(slot)).map(slot => slot.toLowerCase());
    if (requestedSlot && !reportSlots.includes(requestedSlot)) throw new Error('FORBIDDEN');
    for (const slot of requestedSlot ? [requestedSlot] : reportSlots) {
        try {
            await authorizeSlot(db, session, { student: email, slot_id: slot });
            return slot;
        } catch (error) {
            if (error.message !== 'FORBIDDEN') throw error;
        }
    }
    throw new Error('FORBIDDEN');
}

function createHandler(dependencies = {}) {
    const deps = { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession, evaluationStudentEmail,
        ...finish, buildMockExamPdf: async snapshot => require('./_lib/mock-exam-pdf').buildMockExamPdf(snapshot), ...dependencies };
    return async event => {
        const options = handleOptions(event);
        if (options) return options;
        if (!['GET','POST'].includes(event.httpMethod)) return response(405, { ok:false,error:'METHOD_NOT_ALLOWED' });
        try {
            const session = deps.verifySession(deps.getBearerToken(event), ['student','admin','instructor']);
            const db = deps.getSupabaseAdmin();
            await deps.assertSessionActive(session, db);
            if (String(event.body || '').length > 20000) return response(413, { ok:false,error:'INVALID_BODY' });
            const query = event.httpMethod === 'POST' ? parseJsonBody(event) : event.queryStringParameters || {};
            if (!query || typeof query !== 'object' || Array.isArray(query)) return response(400, { ok:false,error:'INVALID_BODY' });
            const slotId = String(query.slot_id || '').toLowerCase();
            if (slotId && !finish.UUID.test(slotId)) return response(400, { ok:false,error:'SLOT_REQUIRED' });
            const lessonMode = query.mode === 'lesson';
            if (query.mode && !lessonMode) return response(400, { ok:false,error:'INVALID_MODE' });
            if (lessonMode && session.app_role === 'student') return response(403, { ok:false,error:'FORBIDDEN' });
            if (lessonMode && !slotId) return response(400, { ok:false,error:'SLOT_REQUIRED' });
            let email = session.app_role === 'student' ? finish.norm(session.email) : finish.norm(query.email);
            let loadedReport = null;
            if (query.report_id) {
                if (!finish.UUID.test(query.report_id)) return response(400, { ok:false,error:'INVALID_REPORT_ID' });
                const result = await db.from('student_mock_exam_reports').select('*').eq('id', query.report_id).maybeSingle();
                if (result.error) throw result.error;
                loadedReport = result.data;
                if (!loadedReport) return response(404, { ok:false,error:'REPORT_NOT_FOUND' });
                if (session.app_role === 'student' && (finish.norm(loadedReport.student_email)!==email || loadedReport.status!=='transferred'))
                    return response(403, { ok:false,error:'FORBIDDEN' });
                if (session.app_role !== 'student') email = finish.norm(loadedReport.student_email);
            }
            if (!email && slotId) {
                const result = await db.from('reservations').select('email,status').eq('slot_id', slotId)
                    .in('status',['upcoming','booked','pending','done','completed']);
                if (result.error) throw result.error;
                if (result.data?.length !== 1) return response(404, { ok:false,error:'LESSON_NOT_FOUND' });
                email = finish.norm(result.data[0].email);
            }
            if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return response(400, { ok:false,error:'EMAIL_REQUIRED' });
            const isInstructor = session.app_role === 'instructor';
            let authorizedSlot = slotId;
            if (isInstructor) {
                if (loadedReport) {
                    authorizedSlot = await authorizeInstructorReport(db, session, email, loadedReport, slotId, deps.evaluationStudentEmail);
                } else {
                    await deps.evaluationStudentEmail(db, session, { student:email,slot_id:slotId });
                }
            }
            if (query.pdf==='1') {
                if (!loadedReport || loadedReport.status!=='transferred') return response(403, { ok:false,error:'REPORT_NOT_TRANSFERRED' });
                const pdf = await deps.buildMockExamPdf(loadedReport.snapshot);
                return { statusCode:200,isBase64Encoded:true,headers:{ 'Content-Type':'application/pdf',
                    'Content-Disposition':'attachment; filename="examen-blanc.pdf"','Cache-Control':'private, no-store' },body:pdf.toString('base64') };
            }
            const context = lessonMode ? null : await deps.getPackFinishContext(db, email);
            if (event.httpMethod === 'POST') {
                if (!lessonMode && query.action==='choose') {
                    if (!['student','admin'].includes(session.app_role)) return response(403,{ok:false,error:'FORBIDDEN'});
                    if (!['mock_exam','refinement'].includes(query.choice)) return response(400,{ok:false,error:'INVALID_FINISH_CHOICE'});
                    const result = await db.rpc('choose_pack_finish',{p_email:email,p_choice:query.choice,p_actor:session.email,p_role:session.app_role});
                    if (result.error) throw result.error;
                    return response(200,{ok:true,eligible:context.eligible,pack:context.pack,choice:result.data.choice});
                }
                if (!['save_report','transfer_report'].includes(query.action)) return response(400,{ok:false,error:'INVALID_ACTION'});
                if (!['admin','instructor'].includes(session.app_role)) return response(403,{ok:false,error:'FORBIDDEN'});
                if (!slotId) return response(400,{ok:false,error:'SLOT_REQUIRED'});
                if (!Number.isInteger(query.expected_version) || query.expected_version<0) return response(400,{ok:false,error:'INVALID_REPORT_VERSION'});
                const lesson = lessonMode ? await deps.getLessonMockExamContext(db, email, slotId, { availabilityOnly: true })
                    : await deps.getLessonFinishContext(db, context, slotId);
                if (!lesson) return response(404, { ok:false,error:'LESSON_NOT_FOUND' });
                if (lesson.attendance_blocked) return response(409,{ok:false,error:'LESSON_MARKED_ABSENT'});
                const report = deps.normalizeMockExamReport(query.report,query.action==='transfer_report');
                const result = await db.rpc(lessonMode ? 'save_lesson_mock_exam_report' : 'save_mock_exam_report', {
                    p_email:email,p_slot:slotId,p_actor:session.email,p_role:session.app_role,
                    p_report:report,p_expected_version:query.expected_version,p_transfer:query.action==='transfer_report',
                    ...(lessonMode ? { p_score: deps.computeMockExamScore(report) } : {})
                });
                if (result.error) throw result.error;
                return response(200,{ok:true,report:result.data});
            }
            let lesson = lessonMode ? await deps.getLessonMockExamContext(db, email, slotId)
                : slotId && session.app_role!=='student' ? await deps.getLessonFinishContext(db, context, slotId) : null;
            if (lessonMode && !lesson) return response(404, { ok:false,error:'LESSON_NOT_FOUND' });
            if (lesson && !lessonMode) {
                let available = null;
                if (!lesson.in_final_pair || context.choice !== 'mock_exam') {
                    try {
                        available = await deps.getLessonMockExamContext(db, email, slotId, { availabilityOnly: true });
                    } catch (error) {
                        if (!finish.migrationMissing(error)) throw error;
                    }
                }
                lesson = { ...lesson, mock_exam_available: Boolean(available && !available.attendance_blocked) };
            }
            let historyQuery = db.from('student_mock_exam_reports').select('id,status,version,pack_id,slot_ids,transferred_at,updated_at,score_summary,snapshot')
                .eq('student_email', email).eq('status','transferred');
            if (isInstructor) historyQuery = historyQuery.contains('slot_ids', [authorizedSlot]);
            const history = await historyQuery.order('transferred_at', { ascending: false });
            if (history.error) throw history.error;
            if (isInstructor && lesson?.report?.status === 'transferred' && !lesson.report.slot_ids?.includes(authorizedSlot)) {
                lesson = { ...lesson, report: null };
            }
            if (lessonMode) {
                const pack = { id: lesson.pack_id || lesson.report?.pack_id || null, transmission: lesson.snapshot?.transmission };
                return response(200, { ok:true,mode:'lesson',eligible:true,pack,choice:'mock_exam',can_choose:false,choice_locked:true,
                    lesson,reports:(history.data || []).map(reportView),criteria:finish.CRITERIA,autonomy_criteria:finish.AUTONOMY_CRITERIA });
            }
            let choiceLocked = Boolean(lesson?.choice_locked);
            if (!lesson && context.eligible) {
                const lock = await db.rpc('pack_finish_lesson_context',{p_email:email,p_slot:null});
                if (lock.error) throw lock.error;
                choiceLocked = Boolean(lock.data?.choice_locked);
            }
            return response(200,{ok:true,eligible:context.eligible,pack:context.pack,choice:context.choice,
                can_choose:context.eligible && !choiceLocked && ['student','admin'].includes(session.app_role),choice_locked:choiceLocked,
                reports:(history.data || []).map(reportView),...(lesson?{lesson}:{}),
                criteria:finish.CRITERIA,autonomy_criteria:finish.AUTONOMY_CRITERIA});
        } catch (error) {
            if (finish.migrationMissing(error)) return response(503,{ok:false,error:'PACK_FINISH_MIGRATION_REQUIRED'});
            const status = error.statusCode || (error.message==='FORBIDDEN'?403:AUTH_ERRORS.has(error.message)?401:
                CONFLICTS.has(error.message)?409:['STUDENT_NOT_FOUND','LESSON_NOT_FOUND'].includes(error.message)?404:
                    ['INVALID_MOCK_SCORE','INVALID_MOCK_REPORT','MOCK_REPORT_INCOMPLETE','INVALID_FINISH_CHOICE'].includes(error.message)?400:500);
            if (status===500) console.error('pack-finish:',error.message);
            return response(status,{ok:false,error:status===500?'PACK_FINISH_FAILED':status===401?'AUTH_REQUIRED':error.message});
        }
    };
}
module.exports = { handler:createHandler(),createHandler,_test:{reportView} };

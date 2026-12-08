const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { evaluationStudentEmail } = require('./_lib/evaluation-access');
const QUESTIONS = require('../../assets/js/permit-questions-data');

const TABLE_NAME = 'driving_prep_progress';
const TOTAL_SESSIONS = 7;

function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function cleanText(value, maxLength = 180) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, maxLength);
}

function isMissingTable(error) {
    const message = String(error?.message || error?.details || '');
    return error?.code === '42P01' || error?.code === 'PGRST205' || /schema cache|does not exist|driving_prep_progress/i.test(message);
}

function isDrivingPack(user) {
    const pack = String(user?.forfait || user?.pack || '').toLowerCase();
    const goal = Number(user?.hours_goal || user?.hours_purchased || 0);
    if (goal > 0) return true;
    if (!pack) return false;
    if (pack.includes('code') || pack.includes('carte-rdv') || pack.includes('carte-evaluation') || pack.includes('accompagnement')) return false;
    return [
        'tarif-',
        'chill',
        'zen',
        'premium',
        'accelere',
        'boite-auto',
        'aac',
        'supervisee',
        'second-chance',
        'am',
        'heure-conduite',
        'heures-conduite'
    ].some((prefix) => pack.startsWith(prefix) || pack === prefix);
}

async function loadStudent(supabase, email) {
    let { data, error } = await supabase
        .from('users')
        .select('id,email,prenom,nom,forfait,hours_goal,lesson_unit_minutes')
        .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
        .maybeSingle();
    if (error) {
        const message = String(error?.message || error?.details || '');
        const missingLessonUnit = error?.code === '42703' || error?.code === 'PGRST204' || /lesson_unit_minutes|schema cache|column/i.test(message);
        if (missingLessonUnit) {
            const fallback = await supabase
                .from('users')
                .select('id,email,prenom,nom,forfait,hours_goal')
                .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
                .maybeSingle();
            data = fallback.data;
            error = fallback.error;
        }
    }
    if (error) throw error;
    return data;
}

function summarize(items) {
    const rows = Array.isArray(items) ? items : [];
    const started = rows.length;
    const validated = rows.filter((item) => Number(item.best_percent || 0) >= 70).length;
    const toReview = rows.filter((item) => Number(item.attempts || 0) > 0 && Number(item.best_percent || 0) < 70).length;
    const bestAverage = started
        ? Math.round(rows.reduce((sum, item) => sum + Number(item.best_percent || 0), 0) / started)
        : 0;
    return {
        total_sessions: TOTAL_SESSIONS,
        started_sessions: started,
        validated_sessions: validated,
        to_review_sessions: toReview,
        missing_sessions: Math.max(TOTAL_SESSIONS - started, 0),
        best_average: bestAverage
    };
}

const SUMMARY_COLUMNS = 'id,session_id,session_title,best_score,total_questions,best_percent,attempts,status,first_reviewed_at,last_reviewed_at,updated_at';
async function listProgress(supabase, email, detailed = false) {
    const { data, error } = await supabase
        .from(TABLE_NAME)
        .select(detailed ? '*' : SUMMARY_COLUMNS)
        .ilike('student_email', email.replace(/[\\%_]/g, '\\$&'))
        .order('session_id', { ascending: true });
    if (error) throw error;
    return data || [];
}

async function upsertProgress(supabase, email, body) {
    const sessionId = Number(body.session_id || body.sessionId);
    const totalQuestions = Math.max(1, Math.min(300, Number(body.total_questions || body.total || 0) || 1));
    let bestScore = Math.max(0, Math.min(totalQuestions, Number(body.best_score ?? body.score ?? 0) || 0));

    if (!Number.isInteger(sessionId) || !QUESTIONS.some(session => session.id === sessionId)) {
        const error = new Error('INVALID_SESSION_ID');
        error.statusCode = 400;
        throw error;
    }

    const session = QUESTIONS.find(item => item.id === sessionId);
    const raw = body.question_answers || {};
    const invalid = () => Object.assign(new Error('INVALID_PERMIT_ANSWER'), { statusCode: 400 });
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > session.questions.length) throw invalid();
    const answers = {};
    for (const [id, answer] of Object.entries(raw)) {
        const question = session.questions.find(item => item.id === id);
        const date = new Date(answer?.answered_at);
        if (!question || !Number.isInteger(answer?.answer_index) || ![0,1,2,3].includes(answer.answer_index)
            || !Number.isFinite(date.getTime()) || date.getTime() > Date.now() + 300000
            || date.getTime() < Date.now() - 366 * 86400000) throw invalid();
        answers[id] = { answer_index: answer.answer_index, correct: answer.answer_index === question.correct, answered_at: date.toISOString() };
    }
    const completed = Object.hasOwn(body, 'best_score') || Object.hasOwn(body, 'score');
    if (!completed && !Object.keys(answers).length) throw invalid();
    const attemptKey = String(body.attempt_key || `legacy:${Date.now()}:${Math.random().toString(36).slice(2)}`).trim();
    const completedAnswers={};
    if (completed && (!Number.isInteger(Number(body.best_score ?? body.score)) || totalQuestions !== session.questions.length
        || Number(body.best_score ?? body.score) < 0 || Number(body.best_score ?? body.score) > totalQuestions
        || !attemptKey || attemptKey.length > 120)) throw Object.assign(new Error('INVALID_PERMIT_COMPLETION'), { statusCode: 400 });
    if (completed && Object.hasOwn(body,'attempt_answers')) {
        const submitted=body.attempt_answers;
        if (!submitted || typeof submitted!=='object' || Array.isArray(submitted) || Object.keys(submitted).length>session.questions.length) throw invalid();
        bestScore=0;
        for (const [id,answer] of Object.entries(submitted)) {
            const question=session.questions.find(q=>q.id===id);
            if (!question || !Number.isInteger(answer) || ![0,1,2,3].includes(answer)) throw invalid();
            if (answer===question.correct) bestScore++;
            completedAnswers[id]={answer_index:answer,correct:answer===question.correct};
        }
    }
    const { data, error } = await supabase.rpc('record_permit_question_progress', {
        p_student_email: email, p_session_id: sessionId, p_session_title: session.title,
        p_questions: answers, p_completion: completed ? { score: bestScore, total: totalQuestions, attempt_key: attemptKey,
            details_available:Object.hasOwn(body,'attempt_answers'), answers:completedAnswers } : null
    });
    if (error) throw error;
    return data;
}

function questionDetails(items) {
    const map = new Map((items || []).map(item => [Number(item.session_id), item]));
    const sessions = QUESTIONS.map(session => {
        const progress = map.get(session.id);
        const questions = session.questions.map(question => {
            const saved = progress?.question_progress?.[question.id];
            const known = Number.isInteger(saved?.answer_index) && question.choices[saved.answer_index] !== undefined
                && (saved.answered_at===null || Number.isFinite(Date.parse(saved.answered_at)));
            const status = known ? saved.answer_index === question.correct ? 'correct' : 'to_review'
                : progress && progress.question_history_unknown !== false ? 'not_recorded' : 'not_reviewed';
            return { id: question.id, question: question.q, status,
                answered_at: known ? saved.answered_at : null,
                student_answer: known ? question.choices[saved.answer_index] : null,
                expected_answer: question.choices[question.correct] };
        });
        return { id: session.id, title: session.title, attempts: Number(progress?.attempts || 0),
            best_score: progress ? Number(progress.best_score || 0) : null,
            quiz_total_questions: Number(progress?.total_questions || session.questions.length),
            total_questions: session.questions.length, last_reviewed_at: progress?.last_reviewed_at || null, questions };
    });
    const all = sessions.flatMap(session => session.questions);
    return { total_questions: all.length, revised_questions: all.filter(q => ['correct','to_review'].includes(q.status)).length,
        not_reviewed_questions: all.filter(q => q.status === 'not_reviewed').length,
        unknown_questions: all.filter(q => q.status === 'not_recorded').length, sessions };
}

function createHandler(dependencies = {}) {
const deps = { verifySession, getBearerToken, getSupabaseAdmin, assertSessionActive, evaluationStudentEmail, ...dependencies };

return async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) {
        return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    }

    try {
        const session = deps.verifySession(deps.getBearerToken(event), ['student', 'admin', 'instructor']);
        const supabase = deps.getSupabaseAdmin();
        await deps.assertSessionActive(session, supabase);
        if (event.httpMethod === 'POST' && session.app_role !== 'student') return response(403, { ok: false, error: 'FORBIDDEN' });

        const requestedEmail = normalizeEmail(event.queryStringParameters?.email);
        const email = session.app_role === 'instructor'
            ? await deps.evaluationStudentEmail(supabase, session, { ...event.queryStringParameters, student: requestedEmail })
            : session.app_role === 'admin' && requestedEmail ? requestedEmail : normalizeEmail(session.email);
        if (!email) return response(400, { ok: false, error: 'EMAIL_REQUIRED' });

        const student = await loadStudent(supabase, email);
        if (!student) return response(404, { ok: false, error: 'STUDENT_NOT_FOUND' });
        if (!isDrivingPack(student)) {
            return response(403, { ok: false, error: 'NO_DRIVING_PACK' });
        }

        if (event.httpMethod === 'POST') {
            const body = parseJsonBody(event);
            if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });
            try {
                const saved = await upsertProgress(supabase, email, body);
                const items = await listProgress(supabase, email);
                const item = Object.fromEntries(SUMMARY_COLUMNS.split(',').map(key => [key, saved?.[key] ?? null]));
                return response(200, { ok: true, storage_ready: true, item, items, summary: summarize(items) });
            } catch (error) {
                if (isMissingTable(error) || error.code === 'PGRST202' || error.code === '42883')
                    return response(503, { ok: false, error: 'PERMIT_PROGRESS_MIGRATION_REQUIRED' });
                throw error;
            }
        }

        try {
            const detailed = event.queryStringParameters?.details === '1';
            const items = await listProgress(supabase, email, detailed);
            const lightItems = items.map(item => Object.fromEntries(SUMMARY_COLUMNS.split(',').map(key => [key, item[key] ?? null])));
            return response(200, { ok: true, storage_ready: true, student, items: lightItems, summary: summarize(items),
                ...(detailed ? { details: questionDetails(items) } : {}) });
        } catch (error) {
            if (!isMissingTable(error)) throw error;
            return response(200, {
                ok: true,
                storage_ready: false,
                student,
                items: [],
                summary: summarize([]),
                warning: 'DRIVING_PREP_PROGRESS_TABLE_MISSING'
            });
        }
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'INSCRIPTION_PENDING', 'INSCRIPTION_REJECTED'];
        const status = error.statusCode || (error.message === 'FORBIDDEN' ? 403 : ['INVALID_STUDENT','SLOT_REQUIRED'].includes(error.message) ? 400 : authErrors.includes(error.message) ? 401 : 500);
        console.error('driving-prep-progress:', error.message);
        return response(status, {
            ok: false,
            error: status === 401 ? 'AUTH_REQUIRED' : (error.message || 'DRIVING_PREP_PROGRESS_FAILED')
        });
    }
};
}
exports.handler = createHandler();
exports.createHandler = createHandler;
exports._test = { questionDetails, summarize, upsertProgress };

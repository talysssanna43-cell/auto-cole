const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { validateAnswers, isMissingSatisfactionStorage } = require('./_lib/satisfaction');
const { consumeRateLimit } = require('./_lib/rate-limit');
const reply = (status, body) => response(status, body, { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return reply(405, { ok: false });
    try {
        const session = verifySession(getBearerToken(event), ['student']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);
        const email = session.email.trim().toLowerCase();
        const { data: survey, error } = await supabase.from('satisfaction_surveys')
            .select('id,exam_date,expires_at,answered_at,exam_results!inner(result,student_email,exam_date)')
            .eq('student_email', email).eq('exam_results.result', 'passed')
            .order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (error) throw error;
        if (!survey || survey.exam_results?.student_email?.trim().toLowerCase() !== email
            || survey.exam_results.exam_date !== survey.exam_date) {
            return reply(404, { ok: false, error: 'NOT_ELIGIBLE' });
        }
        if (event.httpMethod === 'GET') return reply(200, { ok: true, survey: {
            id: survey.id, exam_date: survey.exam_date, answered: Boolean(survey.answered_at),
            expired: new Date(survey.expires_at) <= new Date()
        } });
        const rate = await consumeRateLimit(event, { scope: 'satisfaction', identifier: email, limit: 10, windowMs: 3600000 });
        if (!rate.allowed) return reply(429, { ok: false, error: 'TOO_MANY_REQUESTS' });
        const body = parseJsonBody(event);
        const answers = validateAnswers(body?.answers);
        if (body?.id !== survey.id || !answers) return reply(400, { ok: false, error: 'INVALID_ANSWERS' });
        if (survey.answered_at) return reply(200, { ok: true, alreadyAnswered: true });
        if (new Date(survey.expires_at) <= new Date()) return reply(410, { ok: false, error: 'EXPIRED' });
        const now = new Date().toISOString();
        const { data: saved, error: saveError } = await supabase.from('satisfaction_surveys')
            .update({ answers, answered_at: now }).eq('id', survey.id).eq('student_email', email)
            .is('answered_at', null).gt('expires_at', now).select('id').maybeSingle();
        if (saveError) throw saveError;
        return reply(saved ? 200 : 409, { ok: Boolean(saved) });
    } catch (error) {
        if (isMissingSatisfactionStorage(error)) return reply(503, { ok: false, error: 'SURVEY_NOT_AVAILABLE', storage_ready: false });
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message);
        console.error('student-satisfaction failed', error.code || 'REQUEST_FAILED');
        return reply(auth ? 401 : 503, { ok: false, error: auth ? 'AUTH_REQUIRED' : 'TEMPORARILY_UNAVAILABLE' });
    }
};

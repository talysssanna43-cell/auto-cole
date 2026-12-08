const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { evaluationStudentEmail } = require('./_lib/evaluation-access');

const FIELDS = ['visionFar', 'visionNear', 'hearing', 'comprehension', 'leftRight', 'mobility', 'enclosedSpaces'];
const VALUES = ['yes', 'no', 'prefer-not-to-say'];

function validate(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const answers = {};
    for (const field of FIELDS) {
        if (!VALUES.includes(input[field])) return null;
        answers[field] = input[field];
    }
    return answers;
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST', 'DELETE'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student', 'admin', 'instructor']), supabase);
        const admin = session.app_role === 'admin';
        const instructor = session.app_role === 'instructor';
        if ((admin || instructor) && event.httpMethod !== 'GET') return response(403, { ok: false, error: 'FORBIDDEN' });
        const email = await evaluationStudentEmail(supabase, session, event.queryStringParameters || {});
        if (event.httpMethod === 'GET') {
            const result = await supabase.from('student_evaluation_needs').select('answers,consented_at,expires_at')
                .eq('student_email', email).gt('expires_at', new Date().toISOString()).maybeSingle();
            if (result.error) throw result.error;
            return response(200, { ok: true, needs: result.data || null });
        }
        if (event.httpMethod === 'DELETE') {
            const result = await supabase.from('student_evaluation_needs').delete().eq('student_email', email);
            if (result.error) throw result.error;
            return response(200, { ok: true });
        }
        const body = parseJsonBody(event);
        const answers = validate(body?.answers);
        if (!answers || body?.explicitConsent !== true) return response(400, { ok: false, error: 'CONSENT_OR_ANSWERS_REQUIRED' });
        const result = await supabase.from('student_evaluation_needs').upsert({
            student_email: email, answers, consented_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
        }, { onConflict: 'student_email' }).select('answers,consented_at,expires_at').single();
        if (result.error) throw result.error;
        return response(200, { ok: true, needs: result.data });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = error.message === 'FORBIDDEN' ? 403 : ['INVALID_STUDENT', 'SLOT_REQUIRED'].includes(error.message) ? 400 : authErrors.includes(error.message) ? 401 : 500;
        console.error('student-evaluation-needs:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : status === 403 ? 'FORBIDDEN' : status === 400 ? error.message : 'NEEDS_UNAVAILABLE' });
    }
};

exports._test = { validate, FIELDS };

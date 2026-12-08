const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { evaluationStudentEmail } = require('./_lib/evaluation-access');
const { latestEvaluation, readInitialEvaluationPdf } = require('./_lib/initial-questionnaire-evaluation');
const { buildTeacherEvaluationPdf } = require('./_lib/teacher-evaluation-pdf');
exports.handler = async event => {
    const options = handleOptions(event); if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const db = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student', 'admin', 'instructor']), db);
        const email = await evaluationStudentEmail(db, session, event.queryStringParameters || {});
        const record = await latestEvaluation(db, email);
        let bytes;
        if (['student_questionnaire', 'digital_assessment'].includes(record?.source)) {
            bytes = await readInitialEvaluationPdf(db, record);
        } else {
            const profile = await db.from('users').select('email,prenom,nom,account_deleted_at')
                .ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
            if (profile.error) throw profile.error;
            if (!profile.data || profile.data.account_deleted_at) throw new Error('EVALUATION_PDF_UNAVAILABLE');
            bytes = await buildTeacherEvaluationPdf(record, profile.data);
        }
        return { statusCode: 200, isBase64Encoded: true, headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store',
            'Content-Disposition': 'attachment; filename="Evaluation_initiale_Breteuil.pdf"', 'X-Content-Type-Options': 'nosniff' }, body: bytes.toString('base64') };
    } catch (error) {
        const status = error.message === 'FORBIDDEN' ? 403 : ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'ACCOUNT_DISABLED'].includes(error.message) ? 401
            : ['INVALID_STUDENT', 'SLOT_REQUIRED'].includes(error.message) ? 400 : error.message === 'EVALUATION_PDF_UNAVAILABLE' ? 404 : 500;
        console.error('student-evaluation-pdf:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : status < 500 ? error.message : 'EVALUATION_PDF_UNAVAILABLE' });
    }
};

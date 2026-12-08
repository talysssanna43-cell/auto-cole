const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { resultReceivedHtml, reviewTokenForResult, sendResendEmail } = require('./_lib/exam-email');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');

function clean(value, max = 500) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

function validExamDate(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const body = parseJsonBody(event);
        if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });

        const studentEmail = clean(body.student_email, 180).toLowerCase();
        const studentName = clean(body.student_name, 180);
        const result = clean(body.result, 20);
        const examDate = clean(body.exam_date, 10);
        const instructor = clean(body.instructor, 120);
        const rating = Number(body.rating);

        if (!studentEmail || !studentEmail.includes('@') || !studentName || !instructor) {
            return response(400, { ok: false, error: 'MISSING_FIELDS' });
        }
        if (!['passed', 'failed'].includes(result) || !validExamDate(examDate)) {
            return response(400, { ok: false, error: 'INVALID_EXAM_RESULT' });
        }
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
            return response(400, { ok: false, error: 'INVALID_RATING' });
        }

        const { data: existing, error: existingError } = await supabase.from('exam_results')
            .select('id')
            .ilike('student_email', studentEmail.replace(/[\\%_]/g, '\\$&'))
            .eq('exam_date', examDate)
            .limit(1);
        if (existingError) throw existingError;
        if (existing?.length) return response(409, { ok: false, error: 'EXAM_RESULT_ALREADY_SUBMITTED' });

        const examResultData = {
            student_email: studentEmail,
            student_name: studentName,
            result,
            exam_date: examDate,
            instructor,
            rating,
            appreciation: clean(body.appreciation, 2000) || null,
            submitted_at: new Date().toISOString(),
            submitted_by_admin: true
        };

        const { data: insertedResult, error: insertError } = await supabase
            .from('exam_results')
            .insert(examResultData).select('id').single();
        if (insertError) throw insertError;
        if (result === 'passed') {
            await require('./_lib/weekly-availability').disablePassedAvailability(supabase, studentEmail)
                .catch((error) => console.error('Passed availability cleanup:', error.message));
        }

        await supabase
            .from('driving_exam_dates')
            .update({
                result,
                rating,
                appreciation: examResultData.appreciation,
                result_submitted_at: new Date().toISOString()
            })
            .ilike('student_email', studentEmail.replace(/[\\%_]/g, '\\$&'))
            .eq('exam_date', examDate);

        if (result === 'passed') {
            let reviewToken = '';
            try {
                reviewToken = await reviewTokenForResult(supabase, insertedResult.id);
            } catch (error) {
                console.error('admin review reminder token unavailable:', error.code || 'LOOKUP_FAILED');
            }
            try {
                await sendResendEmail({
                    to: studentEmail,
                    subject: 'Bravo pour ton permis - Auto-Ecole Breteuil',
                    html: resultReceivedHtml({ ...examResultData, review_token: reviewToken }),
                    replyTo: getEnv('ADMIN_EMAIL') || 'breteuilautoecole@gmail.com',
                    idempotencyKey: `exam-result-received-${insertedResult.id}`
                });
            } catch (error) {
                console.error('admin exam result received email:', error.code || 'EMAIL_SEND_FAILED');
            }
        }

        return response(200, { ok: true, instructor });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('admin-submit-exam-result:', error);
        return response(status, {
            ok: false,
            error: status === 401 ? 'AUTH_REQUIRED' : 'EXAM_RESULT_FAILED'
        });
    }
};

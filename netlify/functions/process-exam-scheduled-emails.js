const { getSupabaseAdmin } = require('./_lib/auth');
const { sendExamScheduledEmail } = require('./_lib/exam-email');
const { requireScheduledInvocation } = require('./_lib/scheduled');

exports.handler = async (event) => {
    const blocked = requireScheduledInvocation(event);
    if (blocked) return blocked;

    const supabase = getSupabaseAdmin();
    const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
    const { data: exams, error } = await supabase
        .from('driving_exam_dates')
        .select('*')
        .gte('exam_date', today)
        .is('scheduled_email_sent_at', null)
        .order('created_at', { ascending: true })
        .limit(30);
    if (error) throw error;

    const results = [];
    for (const exam of exams || []) {
        try {
            await sendExamScheduledEmail(supabase, exam);
            results.push({ id: exam.id, ok: true });
        } catch (emailError) {
            console.error('exam scheduled email retry:', exam.id, emailError.message);
            results.push({ id: exam.id, ok: false });
        }
    }
    return { statusCode: 200, body: JSON.stringify({ processed: results.length, results }) };
};

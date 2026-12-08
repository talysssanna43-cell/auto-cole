const { getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { response } = require('./_lib/http');
const { deliverExamQuestionReminder, parisDaytime } = require('./_lib/exam-question-reminder');

function createHandler({ getDb = getSupabaseAdmin, deliver = deliverExamQuestionReminder, now = () => new Date() } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event); if (denied) return denied;
        const current = now();
        if (!parisDaytime(current)) return response(200, { ok: true, checked: 0, sent: 0, failed: 0, skipped: 0 });
        const deadlineAt = Date.now() + 20000;
        try {
            const db = getDb();
            const { data: queue, error } = await db.from('exam_question_reminder_emails')
                .select('id,exam_id').in('status', ['pending', 'sending']).lte('next_attempt_at', current.toISOString())
                .order('next_attempt_at', { ascending: true }).order('created_at', { ascending: true })
                .limit(5).abortSignal(AbortSignal.timeout(5000));
            if (error) throw error;
            let sent = 0, failed = 0, skipped = 0, checked = 0;
            for (const row of queue || []) {
                if (deadlineAt - Date.now() < 6000) break;
                checked++;
                const { data: exam, error: loadError } = await db.from('driving_exam_dates')
                    .select('id,student_name,student_email,exam_date').eq('id', row.exam_id)
                    .maybeSingle().abortSignal(AbortSignal.timeout(4000));
                if (loadError) { failed++; continue; }
                if (!exam) { skipped++; continue; }
                try {
                    const result = await deliver(db, row, exam, { deadlineAt });
                    if (result.sent) sent++; else skipped++;
                } catch (_) { failed++; }
            }
            return response(200, { ok: true, checked, sent, failed, skipped });
        } catch (_) {
            console.error('exam-question-reminders: DELIVERY_QUEUE_FAILED');
            return response(500, { ok: false, error: 'REMINDER_QUEUE_FAILED' });
        }
    };
}
exports.handler = createHandler();
exports._test = { createHandler };

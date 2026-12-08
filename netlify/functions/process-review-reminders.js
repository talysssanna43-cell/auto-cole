const { getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { response } = require('./_lib/http');
const { deliverReviewReminder, parisDaytime } = require('./_lib/review-reminder');

function createHandler({ getDb = getSupabaseAdmin, deliver = deliverReviewReminder, now = () => new Date() } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        const current = now();
        if (!parisDaytime(current)) return response(200, { ok: true, skipped: 'outside_daytime' });
        const deadlineAt = Date.now() + 20000;
        try {
            const db = getDb();
            const { data: queue, error } = await db.from('review_reminder_campaigns')
                .select('id,student_email,student_name,token,send_count')
                .in('status', ['pending', 'sending'])
                .lte('next_attempt_at', current.toISOString())
                .order('next_due_at', { ascending: true })
                .limit(5)
                .abortSignal(AbortSignal.timeout(5000));
            if (error) throw error;
            let sent = 0, failed = 0, skipped = 0;
            for (const campaign of queue || []) {
                if (deadlineAt - Date.now() < 6000) break;
                try { const result = await deliver(db, campaign, { deadlineAt }); if (result.sent) sent++; else skipped++; }
                catch (_) { failed++; }
            }
            if (deadlineAt - Date.now() > 3000) {
                try {
                    let purge = db.rpc('purge_review_reminder_campaigns', {});
                    if (typeof purge.abortSignal === 'function') purge = purge.abortSignal(AbortSignal.timeout(3000));
                    const { error: purgeError } = await purge;
                    if (purgeError) throw purgeError;
                } catch (_) {
                    console.error('review-reminders: PURGE_FAILED');
                }
            }
            return response(200, { ok: true, checked: queue?.length || 0, sent, failed, skipped });
        } catch (_) {
            console.error('review-reminders: DELIVERY_QUEUE_FAILED');
            return response(500, { ok: false, error: 'REMINDER_QUEUE_FAILED' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

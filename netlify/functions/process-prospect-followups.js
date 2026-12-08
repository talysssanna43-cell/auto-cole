const { getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { response } = require('./_lib/http');
const { deliverProspectFollowup, parisDaytime } = require('./_lib/prospect-followup');

function createHandler({ getDb = getSupabaseAdmin, deliver = deliverProspectFollowup, now = () => new Date() } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event); if (denied) return denied;
        const current = now();
        if (!parisDaytime(current)) return response(200, { ok: true, skipped: 'outside_daytime' });
        const deadlineAt = Date.now() + 20000;
        try {
            const db = getDb();
            const { data: queue, error } = await db.from('prospect_followup_emails')
                .select('id,prenom,email,unsubscribe_token').in('status', ['pending', 'sending'])
                .lte('next_attempt_at', current.toISOString()).order('created_at', { ascending: true }).limit(5)
                .abortSignal(AbortSignal.timeout(5000));
            if (error) throw error;
            let sent = 0, failed = 0, skipped = 0;
            for (const prospect of queue || []) {
                if (deadlineAt - Date.now() < 6000) break;
                try { const result = await deliver(db, prospect, { deadlineAt }); if (result.sent) sent++; else skipped++; }
                catch (_) { failed++; }
            }
            return response(200, { ok: true, checked: queue?.length || 0, sent, failed, skipped });
        } catch (_) {
            console.error('prospect-followups: DELIVERY_QUEUE_FAILED');
            return response(500, { ok: false, error: 'FOLLOWUP_QUEUE_FAILED' });
        }
    };
}
exports.handler = createHandler();
exports._test = { createHandler };

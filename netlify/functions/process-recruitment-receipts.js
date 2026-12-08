const { getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { response } = require('./_lib/http');
const { deliverRecruitmentReceipt } = require('./_lib/recruitment-receipt');

function createHandler({ getDb = getSupabaseAdmin, deliver = deliverRecruitmentReceipt } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event); if (denied) return denied;
        const deadlineAt = Date.now() + 20000;
        try {
            const db = getDb();
            const { data: queue, error } = await db.from('recruitment_receipt_emails').select('application_id')
                .in('status', ['pending', 'sending']).lte('next_attempt_at', new Date().toISOString())
                .order('created_at', { ascending: true }).limit(5).abortSignal(AbortSignal.timeout(5000));
            if (error) throw error;
            let sent = 0, failed = 0, skipped = 0;
            for (const row of queue || []) {
                if (deadlineAt - Date.now() < 6000) break;
                const { data: application, error: loadError } = await db.from('candidatures').select('id,prenom,poste,email')
                    .eq('id', row.application_id).maybeSingle().abortSignal(AbortSignal.timeout(4000));
                if (loadError) { failed++; continue; }
                if (!application) { skipped++; continue; }
                try {
                    const result = await deliver(db, application, { deadlineAt });
                    if (result.sent) sent++; else skipped++;
                } catch (_) { failed++; }
            }
            return response(200, { ok: true, checked: queue?.length || 0, sent, failed, skipped });
        } catch (_) {
            console.error('recruitment-receipts: DELIVERY_QUEUE_FAILED');
            return response(500, { ok: false, error: 'RECEIPT_QUEUE_FAILED' });
        }
    };
}
exports.handler = createHandler();
exports._test = { createHandler };

const { getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { response } = require('./_lib/http');
const { deliverProspectOffer } = require('./_lib/prospect-offer-delivery');

function createHandler({ getDb = getSupabaseAdmin, deliver = deliverProspectOffer, now = () => new Date() } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        const deadlineAt = Date.now() + 20000;
        try {
            const db = getDb();
            const { data: queue, error } = await db.from('prospect_offer_emails')
                .select('id,prenom,nom,email,source,offer_category,offer_course_count,approval_hash,unsubscribe_token')
                .in('status', ['pending', 'sending'])
                .lte('next_attempt_at', now().toISOString()).order('next_attempt_at').limit(5)
                .abortSignal(AbortSignal.timeout(5000));
            if (error) throw error;
            let sent = 0, failed = 0, skipped = 0;
            for (const prospect of queue || []) {
                if (deadlineAt - Date.now() < 6000) break;
                try {
                    if (await deliver(db, prospect, { now: now(), deadlineAt })) sent++;
                    else skipped++;
                } catch (_) { failed++; }
            }
            return response(200, { ok: true, sent, failed, skipped });
        } catch (_) {
            console.error('prospect-offers: DELIVERY_QUEUE_FAILED');
            return response(503, { ok: false, error: 'OFFER_QUEUE_FAILED' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

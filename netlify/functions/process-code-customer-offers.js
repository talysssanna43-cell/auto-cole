const { getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { response } = require('./_lib/http');
const { parisDaytime } = require('./_lib/prospect-followup');
const { deliverCodeCustomerOffer } = require('./_lib/code-customer-offer-delivery');

function createHandler({ getDb = getSupabaseAdmin, deliver = deliverCodeCustomerOffer, now = () => new Date() } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        const asOf = now();
        if (!parisDaytime(asOf)) return response(200, { ok: true, skipped: 'outside_daytime' });
        const deadlineAt = Date.now() + 20000;
        try {
            const db = getDb();
            const sync = await db.rpc('sync_code_customer_offers', {}).abortSignal(AbortSignal.timeout(5000));
            if (sync.error) throw sync.error;
            const { data: queue, error } = await db.from('code_customer_offer_emails')
                .select('id,prenom,nom,email,offer_category,offer_course_count,unsubscribe_token,send_number')
                .in('status', ['pending', 'sending'])
                .lte('next_attempt_at', asOf.toISOString()).order('next_attempt_at').limit(5)
                .abortSignal(AbortSignal.timeout(5000));
            if (error) throw error;
            let sent = 0, failed = 0, skipped = 0;
            for (const customer of queue || []) {
                if (deadlineAt - Date.now() < 6000) break;
                try {
                    if (await deliver(db, customer, { now: asOf, deadlineAt })) sent++;
                    else skipped++;
                } catch (_) { failed++; }
            }
            return response(200, { ok: true, sent, failed, skipped });
        } catch (_) {
            console.error('code-customer-offers: DELIVERY_QUEUE_FAILED');
            return response(503, { ok: false, error: 'CODE_CUSTOMER_OFFER_QUEUE_FAILED' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

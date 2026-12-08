'use strict';

const { getEnv, getSupabaseAdmin } = require('./_lib/auth');
const { response } = require('./_lib/http');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { parisDaytime } = require('./_lib/prospect-followup');
const { deliverPartnerLeadEmail } = require('./_lib/partner-lead-email');

function createHandler({ readEnv = getEnv, getDb = getSupabaseAdmin, deliver = deliverPartnerLeadEmail, now = () => new Date() } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        if (readEnv('PARTNER_LEAD_EMAILS_ENABLED') !== 'true') return response(200, { ok: true, skipped: 'disabled' });
        const current = now();
        if (!parisDaytime(current)) return response(200, { ok: true, skipped: 'outside_daytime' });
        const deadlineAt = Date.now() + 20000;
        try {
            const db = getDb();
            const { data: queue, error } = await db.from('partner_lead_emails')
                .select('id,step,prenom,email,source,transmission,requested_quote,unsubscribe_token')
                .in('status', ['pending', 'sending']).lte('next_attempt_at', current.toISOString())
                .order('next_attempt_at').limit(5).abortSignal(AbortSignal.timeout(5000));
            if (error) throw error;
            let sent = 0, failed = 0, skipped = 0;
            for (const prospect of queue || []) {
                if (deadlineAt - Date.now() < 6000) break;
                try {
                    if (await deliver(db, prospect, { now: current, deadlineAt, readEnv })) sent++;
                    else skipped++;
                } catch (_) { failed++; }
            }
            return response(200, { ok: true, sent, failed, skipped });
        } catch (_) {
            console.error('partner-lead-emails: DELIVERY_QUEUE_FAILED');
            return response(503, { ok: false, error: 'PARTNER_EMAIL_QUEUE_FAILED' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

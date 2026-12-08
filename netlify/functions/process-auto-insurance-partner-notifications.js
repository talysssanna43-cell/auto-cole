const { randomUUID } = require('node:crypto');
const { getEnv, getSupabaseAdmin } = require('./_lib/auth');
const { sendResendEmail } = require('./_lib/exam-email');
const { response } = require('./_lib/http');
const { requireScheduledInvocation } = require('./_lib/scheduled');

const partnerPortalUrl = 'https://autoecolebreteuil.com/espace-partenaire.html#insurancePartnerPanel';

function notificationEmail({ to, from }) {
    return {
        from,
        to,
        subject: 'Nouvelle demande d’assurance auto · Auto-École Breteuil',
        html: `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Nouvelle demande d’assurance auto</title></head>
<body style="margin:0;background:#f5f5f7;font:16px/1.55 Arial,sans-serif;color:#18192d">
<table role="presentation" style="width:100%;border-spacing:0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" style="width:100%;max-width:600px;border-spacing:0;background:#fff;border-radius:18px"><tr><td style="padding:28px 24px;border-top:5px solid #f00078">
<p style="margin-top:0;font-size:19px;font-weight:bold">Auto-École <span style="color:#f00078">Breteuil</span></p>
<h1 style="font-size:26px;line-height:1.2">Nouvelle demande d’assurance auto</h1>
<p>Bonjour,</p>
<p>Vous avez reçu une demande de devis d’assurance auto. Connectez-vous à votre espace professionnel pour la consulter et contacter le demandeur.</p>
<p style="margin:24px 0"><a href="${partnerPortalUrl}" style="display:inline-block;background:#f00078;color:#fff;text-decoration:none;border-radius:28px;padding:12px 22px;font-size:19px;font-weight:bold">Voir la demande</a></p>
<p>L’équipe Breteuil</p>
</td></tr></table></td></tr></table></body></html>`,
        attachments: []
    };
}

async function rpc(db, name, args, deadlineAt) {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) throw new Error('NOTIFICATION_BUDGET_EXHAUSTED');
    let query = db.rpc(name, args);
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.min(5000, remaining)));
    const { data, error } = await query;
    if (error) throw error;
    return data;
}

async function deliver(db, job, { send, from, deadlineAt }) {
    const claim = { p_id: job.id, p_claim_token: randomUUID() };
    const bodyText = await rpc(db, 'claim_auto_insurance_partner_notification', {
        ...claim, p_payload: JSON.stringify(notificationEmail({ to: job.recipient_email, from }))
    }, deadlineAt);
    if (typeof bodyText !== 'string') return false;

    const finish = result => rpc(db, 'finish_auto_insurance_partner_notification', { ...claim, ...result }, deadlineAt);
    try {
        if (!await rpc(db, 'check_auto_insurance_partner_notification', claim, deadlineAt)) {
            await finish({ p_error_code: 'ELIGIBILITY_RECHECK' });
            return false;
        }
        const remaining = deadlineAt - Date.now();
        if (remaining <= 1000) throw new Error('NOTIFICATION_BUDGET_EXHAUSTED');
        const confirmation = await send({ bodyText,
            idempotencyKey: `auto-insurance-partner/${job.id}`, timeoutMs: Math.min(4500, remaining - 1000) });
        if (typeof confirmation?.id !== 'string' || !confirmation.id.trim()) throw new Error('PROVIDER_ACK_MISSING');
        if (!await finish({ p_provider_id: confirmation.id })) throw new Error('DELIVERY_ACK_LOST');
        return true;
    } catch (error) {
        try { await finish({ p_error_code: 'EMAIL_SEND_OR_ACK_FAILED' }); } catch (_) { /* stale lease becomes claimable */ }
        throw error;
    }
}

function createHandler({ env = getEnv, getDb = getSupabaseAdmin, now = () => new Date(), send = sendResendEmail } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        if (env('AUTO_INSURANCE_PARTNER_EMAILS_ENABLED') !== 'true') return response(200, { ok: true, skipped: 'disabled' });
        const from = env('RESEND_FROM_EMAIL');
        if (!from || !env('RESEND_API_KEY')) return response(503, { ok: false, error: 'EMAIL_NOT_CONFIGURED' });

        const deadlineAt = Date.now() + 20000;
        try {
            const db = getDb();
            const { data, error } = await db.from('auto_insurance_partner_notifications').select('id,recipient_email')
                .in('status', ['pending', 'sending']).lte('next_attempt_at', now().toISOString())
                .order('next_attempt_at').order('id').limit(8).abortSignal(AbortSignal.timeout(5000));
            if (error) throw error;
            const counts = { sent: 0, skipped: 0, failed: 0 };
            for (const job of data || []) {
                if (deadlineAt - Date.now() < 6000) break;
                try { counts[await deliver(db, job, { send, from, deadlineAt }) ? 'sent' : 'skipped']++; }
                catch (_) {
                    counts.failed++;
                    console.error('auto-insurance-partner-notifications: DELIVERY_FAILED');
                }
            }
            return response(200, { ok: true, ...counts });
        } catch (_) {
            console.error('auto-insurance-partner-notifications: QUEUE_FAILED');
            return response(503, { ok: false, error: 'NOTIFICATION_QUEUE_FAILED' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler, notificationEmail };

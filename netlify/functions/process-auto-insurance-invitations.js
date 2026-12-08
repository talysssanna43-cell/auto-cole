const { randomUUID } = require('node:crypto');
const { getEnv, getSupabaseAdmin } = require('./_lib/auth');
const { escapeHtml, sendResendEmail, siteUrl } = require('./_lib/exam-email');
const { response } = require('./_lib/http');
const { parisDaytime } = require('./_lib/review-reminder');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const parisHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' });

function invitationEmail(invitation, env) {
    const quoteUrl = `${siteUrl()}/assurance-auto.html`;
    const preferences = `${siteUrl()}/assurance-auto-desinscription.html#token=${encodeURIComponent(invitation.optout_token)}`;
    return {
        from: env('RESEND_FROM_EMAIL'),
        to: invitation.recipient_email,
        reply_to: env('ADMIN_EMAIL') || 'breteuilautoecole@gmail.com',
        subject: 'Besoin d’assurer ta voiture ? · Auto-École Breteuil',
        html: `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Assurance auto · Breteuil</title></head>
<body style="margin:0;background:#f5f5f7;font:16px/1.55 Arial,sans-serif;color:#18192d">
<table role="presentation" style="width:100%;border-spacing:0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" style="width:100%;max-width:600px;border-spacing:0;background:#fff;border-radius:18px">
<tr><td style="padding:28px 24px;border-top:5px solid #f00078">
<p style="margin-top:0;font-size:19px;font-weight:bold">Auto-École <span style="color:#f00078">Breteuil</span></p>
<h1 style="font-size:28px;line-height:1.14">Ton permis en poche. Et l’assurance ?</h1>
<p>Bravo pour ton permis ! Si tu cherches à assurer une voiture, nous travaillons avec des assureurs partenaires qui peuvent te proposer un devis.</p>
<p>Renseigne une seule fois les informations sur ta voiture. Avec ton accord, Breteuil transmet ta demande à tous les assureurs partenaires affichés sur le formulaire. Ils pourront te contacter directement pour te présenter leurs devis.</p>
<p style="margin:24px 0"><a href="${escapeHtml(quoteUrl)}" style="display:inline-block;background:#f00078;color:#fff;text-decoration:none;border-radius:28px;padding:12px 22px;font-size:19px;font-weight:bold">Recevoir des devis</a></p>
<p>À bientôt sur la route,<br>L’équipe Breteuil</p>
</td></tr><tr><td style="padding:15px 24px;font-size:13px;color:#4a5062;border-top:1px solid #e9e9ed">
Tu reçois ce message parce que tu as demandé le lien après ton permis. <a href="${escapeHtml(preferences)}" style="color:#18192d">Ne plus recevoir ces e-mails</a>.<br>Auto-École Breteuil · 1A rue Édouard Delanglade, 13006 Marseille
</td></tr></table></td></tr></table></body></html>`,
        attachments: []
    };
}

async function rpc(db, name, args, deadline) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('INVITATION_BUDGET_EXHAUSTED');
    let query = db.rpc(name, args);
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.min(5000, remaining)));
    const { data, error } = await query;
    if (error) throw error;
    return data;
}

async function deliver(db, invitation, { send, env, deadline }) {
    const scope = { p_id: invitation.id, p_claim_token: randomUUID() };
    const bodyText = await rpc(db, 'claim_auto_insurance_invitation', {
        ...scope, p_payload: JSON.stringify(invitationEmail(invitation, env))
    }, deadline);
    if (typeof bodyText !== 'string') return false;

    const finish = (details) => rpc(db, 'finish_auto_insurance_invitation', { ...scope, ...details }, deadline);
    try {
        if (!await rpc(db, 'check_auto_insurance_invitation', scope, deadline)) {
            await finish({ p_error_code: 'ELIGIBILITY_RECHECK' });
            return false;
        }
        const remaining = deadline - Date.now();
        if (remaining <= 1000) throw new Error('INVITATION_BUDGET_EXHAUSTED');
        const result = await send({ bodyText, idempotencyKey: `auto-insurance/${invitation.id}`, timeoutMs: Math.min(4500, remaining - 1000) });
        if (typeof result?.id !== 'string' || !result.id) throw new Error('PROVIDER_ACK_MISSING');
        if (!await finish({ p_provider_id: result.id })) throw new Error('DELIVERY_ACK_LOST');
        return true;
    } catch (error) {
        // The same frozen bytes and idempotency key are reused while provider delivery is uncertain.
        try { await finish({ p_error_code: 'EMAIL_SEND_OR_ACK_FAILED' }); } catch (_) { /* stale lease becomes claimable */ }
        throw error;
    }
}

function createHandler({ env = getEnv, getDb = getSupabaseAdmin, now = () => new Date(), send = sendResendEmail } = {}) {
    return async (event) => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        const current = now();
        if (!parisDaytime(current)) return response(200, { ok: true, skipped: 'outside_hours' });
        const deadline = Date.now() + 20000;
        let db;
        if (parisHour.format(current) === '09') {
            try {
                db = getDb();
                await rpc(db, 'purge_auto_insurance_requests', { p_limit: 80 }, Math.min(deadline, Date.now() + 3000));
            } catch (error) {
                if (!['PGRST202', '42883'].includes(error?.code)) console.error('auto-insurance-invitations: PURGE_FAILED');
            }
        }
        if (env('AUTO_INSURANCE_EMAILS_ENABLED') !== 'true') return response(200, { ok: true, skipped: 'disabled' });
        if (!env('RESEND_API_KEY') || !env('RESEND_FROM_EMAIL')) return response(503, { ok: false, error: 'EMAIL_NOT_CONFIGURED' });

        try {
            db ||= getDb();
            const { data, error } = await db.from('auto_insurance_invitations').select('id,recipient_email,optout_token')
                .in('status', ['pending', 'sending']).lte('next_attempt_at', current.toISOString())
                .order('next_attempt_at').limit(5).abortSignal(AbortSignal.timeout(5000));
            if (error) throw error;
            const counts = { sent: 0, skipped: 0, failed: 0 };
            for (const invitation of data || []) {
                if (deadline - Date.now() < 6000) break;
                try {
                    const delivered = await deliver(db, invitation, { send, env, deadline });
                    counts[delivered ? 'sent' : 'skipped']++;
                } catch (_) {
                    counts.failed++;
                    console.error('auto-insurance-invitations: DELIVERY_FAILED');
                }
            }
            return response(200, { ok: true, ...counts });
        } catch (_) {
            console.error('auto-insurance-invitations: QUEUE_FAILED');
            return response(503, { ok: false, error: 'INVITATION_QUEUE_FAILED' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler, invitationEmail };

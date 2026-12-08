const { randomUUID } = require('node:crypto');
const { getEnv } = require('./auth');
const { escapeHtml, sendResendEmail, siteUrl, GOOGLE_REVIEW_URL, VROOM_REVIEW_URL, TRUSTPILOT_REVIEW_URL } = require('./exam-email');

function reviewReminderEmail(campaign) {
    const name = escapeHtml(String(campaign.student_name || '').replace(/[\r\n]/g, ' ').trim().slice(0, 180));
    const preferenceUrl = `${siteUrl()}/avis-relances.html#token=${encodeURIComponent(campaign.token || '')}`;
    return {
        from: getEnv('RESEND_FROM_EMAIL'),
        to: String(campaign.student_email || '').trim().toLowerCase(),
        reply_to: getEnv('ADMIN_EMAIL') || 'breteuilautoecole@gmail.com',
        subject: 'Ton expérience à l’Auto-École Breteuil',
        html: `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ton expérience à Breteuil</title></head>
<body style="margin:0;background:#f5f5f7;font-family:Arial,sans-serif;color:#19192e;line-height:1.6">
<table role="presentation" style="width:100%;border-spacing:0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" style="width:100%;max-width:620px;border-spacing:0;background:#fff;border-radius:18px"><tr><td style="padding:28px 24px">
<p style="font-size:19px;font-weight:bold">AUTO-ÉCOLE <span style="color:#ec1680">BRETEUIL</span></p>
<h1 style="font-size:26px;line-height:1.3">Encore bravo pour ton permis !</h1>
<p>Bonjour ${name || 'à toi'},</p>
<p>Si tu peux partager ton expérience sur chacune des trois plateformes ci-dessous, tu nous donnerais un vrai coup de pouce pour faire connaître l’Auto-École Breteuil et aider les futurs élèves à faire leur choix.</p>
<p>Ton retour reste libre, qu’il soit positif ou qu’il propose des améliorations.</p>
<p style="margin:20px 0"><a href="${escapeHtml(GOOGLE_REVIEW_URL)}" style="display:inline-block;background:#ec1680;color:#fff;text-decoration:none;border-radius:24px;padding:12px 20px;font-weight:bold">Donner mon avis sur Google</a></p>
<p style="margin:20px 0"><a href="${escapeHtml(VROOM_REVIEW_URL)}" style="display:inline-block;background:#19192e;color:#fff;text-decoration:none;border-radius:24px;padding:12px 20px;font-weight:bold">Donner mon avis sur Vroom Vroom</a></p>
<p style="margin:20px 0"><a href="${escapeHtml(TRUSTPILOT_REVIEW_URL)}" style="display:inline-block;background:#146c48;color:#fff;text-decoration:none;border-radius:24px;padding:12px 20px;font-weight:bold">Donner mon avis sur Trustpilot</a></p>
<p>Bien sûr, il n’y a aucune obligation de publier un avis.</p>
<p>Si tu l’as déjà fait, <a href="${escapeHtml(preferenceUrl)}">indique-le-nous ici</a> pour arrêter les rappels. Tu peux aussi <a href="${escapeHtml(preferenceUrl)}">ne plus recevoir ces demandes</a> à tout moment, ou simplement répondre à ce message.</p>
<p>Merci pour ta confiance,<br>L’équipe Breteuil</p>
</td></tr><tr><td style="padding:16px 24px;font-size:12px;color:#64748b;border-top:1px solid #ececf2">1A rue Édouard Delanglade, 13006 Marseille · 04 91 53 36 98</td></tr></table>
</td></tr></table></body></html>`,
        attachments: []
    };
}

async function rpc(db, name, args, deadlineAt) {
    const remaining = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
    if (remaining <= 0) throw Error('REMINDER_BUDGET_EXHAUSTED');
    let query = db.rpc(name, args);
    if (typeof query.abortSignal === 'function') {
        query = query.abortSignal(AbortSignal.timeout(Math.max(1, Math.min(5000, remaining))));
    }
    const { data, error } = await query;
    if (error) throw error;
    return data;
}

async function deliverReviewReminder(db, campaign, { send = sendResendEmail, deadlineAt } = {}) {
    const payload = reviewReminderEmail(campaign);
    if (!payload.from || !getEnv('RESEND_API_KEY')) throw Error('EMAIL_NOT_CONFIGURED');
    const token = randomUUID();
    const claim = await rpc(db, 'claim_review_reminder', {
        p_id: campaign.id, p_claim_token: token, p_payload: JSON.stringify(payload)
    }, deadlineAt);
    if (!claim?.claimed) return { sent: false, skipped: claim?.reason || 'in_progress' };
    const occurrence = Number(claim.occurrence);
    if (!Number.isInteger(occurrence) || occurrence < 1 || occurrence > 3) throw Error('INVALID_REMINDER_OCCURRENCE');
    const finish = (result, providerId = null, errorCode = null) => rpc(db, 'finish_review_reminder', {
        p_id: campaign.id, p_claim_token: token, p_result: result, p_provider_id: providerId, p_error_code: errorCode
    });
    try {
        if (!await rpc(db, 'check_review_reminder', { p_id: campaign.id, p_claim_token: token }, deadlineAt)) {
            // The eligibility check can also fail when the 20:00 Paris cutoff arrives
            // between claim and send. Keep that unsent occurrence eligible tomorrow.
            await finish('retry', null, 'ELIGIBILITY_RECHECK');
            return { sent: false, skipped: 'no_longer_eligible' };
        }
        const remaining = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
        if (remaining <= 0) throw Error('REMINDER_BUDGET_EXHAUSTED');
        const result = await send({ bodyText: claim.payload,
            idempotencyKey: `review-reminder/${campaign.id}/${occurrence}`,
            timeoutMs: Math.max(1, Math.min(5000, remaining)) });
        if (!result?.id) throw Error('EMAIL_PROVIDER_ACK_MISSING');
        if (!await finish('sent', String(result.id))) throw Error('EMAIL_ACKNOWLEDGEMENT_LOST');
        return { sent: true, occurrence };
    } catch (error) {
        const code = String(error.code || error.message || 'EMAIL_SEND_FAILED').split(':')[0].slice(0, 100);
        try { await finish('retry', null, code); } catch (_) { /* bounded lease allows a later retry */ }
        throw error;
    }
}

function parisDaytime(now = new Date()) {
    const hour = Number(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23'
    }).format(now));
    return hour >= 9 && hour < 20;
}

module.exports = { reviewReminderEmail, deliverReviewReminder, parisDaytime,
    VROOM_REVIEW_URL, GOOGLE_REVIEW_URL, TRUSTPILOT_REVIEW_URL };

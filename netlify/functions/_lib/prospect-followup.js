const { randomUUID } = require('node:crypto');
const { getEnv } = require('./auth');
const { escapeHtml, sendResendEmail } = require('./exam-email');

const SITE_URL = 'https://autoecolebreteuil.com';
const ADVICE_URL = SITE_URL + '/conseils-permis.html';

function followupEmail(prospect) {
    const firstName = String(prospect.prenom || '').replace(/[\r\n]/g, ' ').trim().slice(0, 100);
    const name = escapeHtml(firstName);
    const preferencesUrl = SITE_URL + '/.netlify/functions/prospect-email-preferences?token=' + encodeURIComponent(prospect.unsubscribe_token || '');
    const benefits = [
        '<strong>Préparer tes leçons</strong> avec les contenus disponibles dans ton espace élève.',
        '<strong>Comprendre tes progrès</strong> grâce aux bilans de ton moniteur et aux compétences à travailler.',
        '<strong>Organiser ta formation</strong> depuis ton espace en ligne, avec une équipe à Marseille pour échanger avec toi.'
    ];
    return {
        from: getEnv('RESEND_FROM_EMAIL'), to: String(prospect.email || '').trim().toLowerCase(),
        reply_to: getEnv('ADMIN_EMAIL') || 'breteuilautoecole@gmail.com',
        subject: `${firstName}, un premier pas vers ton permis 🚗`,
        html: `<!doctype html><html lang="fr"><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>Un premier pas vers ton permis</title></head>
<body style="margin:0;background:#f5f5f7;font-family:Arial,sans-serif;color:#1a1a2e;line-height:1.65">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">Des conseils et une équipe pour préparer ton projet sereinement.</div>
<table role="presentation" style="width:100%;border-spacing:0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" style="width:100%;max-width:620px;border-spacing:0;background:#fff;border-radius:20px"><tr><td style="padding:28px 24px 12px">
<img src="${SITE_URL}/assets/logo.png" width="103" height="80" alt="Auto-École Breteuil" style="display:block;max-width:100%;height:auto">
<h1 style="font-size:28px;line-height:1.25;margin:24px 0;color:#ed267d">Un premier pas vers ton permis</h1>
<p>Hey ${name},</p>
<p>Passer le permis ouvre de nouvelles possibilités : aller travailler, rejoindre ses proches, organiser ses déplacements plus librement…</p>
<p>Mais avant les premiers kilomètres, c’est normal d’avoir des questions sur la formation, les cours ou le choix de la boîte de vitesses.</p>
<p>À l’<strong>Auto-École Breteuil</strong>, notre équipe est là pour t’aider à trouver tes repères et comprendre comment avancer.</p>
<p><strong>Voici comment nous t’accompagnons :</strong></p>
<table role="presentation" style="width:100%;border-spacing:0">${benefits.map(benefit => `<tr><td style="width:24px;vertical-align:top;padding:6px 0;color:#ed267d;font-weight:bold" aria-hidden="true">✓</td><td style="padding:6px 0">${benefit}</td></tr>`).join('')}</table>
<p>Pour commencer tranquillement, découvre nos articles et nos conseils pratiques :</p>
<p style="margin:24px 0"><a href="${ADVICE_URL}" style="display:inline-block;background:#ed267d;border-radius:28px;color:#fff;text-decoration:none;font-weight:bold;padding:14px 22px;text-align:center">Découvrir nos conseils pour le permis</a></p>
<p>Une question en parcourant le site ? Notre chatbot peut t’apporter de premiers renseignements, et notre équipe reste disponible pour t’accompagner dans ton choix.</p>
<p><strong>Chaque projet commence par un premier pas. On sera heureux de t’accompagner dans le tien.</strong></p>
<p>À bientôt,<br><strong>L’équipe de l’Auto-École Breteuil</strong></p>
</td></tr><tr><td style="padding:16px 24px 24px;font-size:12px;color:#64748b;border-top:1px solid #ececf2">
<p>1A rue Édouard Delanglade, 13006 Marseille · 04 91 53 36 98</p>
<p>Tu reçois ce conseil à la suite de ta demande de contact et de ton accord. <a href="${preferencesUrl}" style="color:#64748b">Ne plus recevoir ces conseils</a></p>
</td></tr></table></td></tr></table></body></html>`,
        attachments: []
    };
}

async function rpc(db, name, args, deadlineAt) {
    const remaining = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
    if (remaining <= 0) throw Error('FOLLOWUP_BUDGET_EXHAUSTED');
    let query = db.rpc(name, args);
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.max(1, Math.min(5000, remaining))));
    const { data, error } = await query;
    if (error) throw error;
    return data;
}

async function deliverProspectFollowup(db, prospect, { send = sendResendEmail, deadlineAt } = {}) {
    const payload = followupEmail(prospect);
    if (!payload.from || !getEnv('RESEND_API_KEY')) throw Error('EMAIL_NOT_CONFIGURED');
    const token = randomUUID();
    const claim = await rpc(db, 'claim_prospect_followup', {
        p_id: prospect.id, p_claim_token: token, p_payload: JSON.stringify(payload)
    }, deadlineAt);
    if (!claim?.claimed) return { sent: false, skipped: claim?.reason || 'in_progress' };
    const finish = (result, providerId = null, errorCode = null) => rpc(db, 'finish_prospect_followup', {
        p_id: prospect.id, p_claim_token: token, p_result: result, p_provider_id: providerId, p_error_code: errorCode
    });
    try {
        if (!await rpc(db, 'check_prospect_followup', { p_id: prospect.id, p_claim_token: token }, deadlineAt)) {
            await finish('cancelled');
            return { sent: false, skipped: 'prospect_no_longer_eligible' };
        }
        const budget = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
        if (budget <= 0) throw Error('FOLLOWUP_BUDGET_EXHAUSTED');
        const result = await send({ bodyText: claim.payload, idempotencyKey: `prospect-followup/${prospect.id}`, timeoutMs: Math.max(1, Math.min(5000, budget)) });
        if (!result?.id) throw Error('EMAIL_PROVIDER_ACK_MISSING');
        if (!await finish('sent', String(result.id))) throw Error('EMAIL_ACKNOWLEDGEMENT_LOST');
        return { sent: true };
    } catch (error) {
        const code = String(error.code || error.message || 'EMAIL_SEND_FAILED').split(':')[0].slice(0, 100);
        try { await finish('retry', null, code); } catch (_) { /* bounded lease allows a later retry */ }
        throw error;
    }
}

function parisDaytime(now = new Date()) {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(now));
    return hour >= 9 && hour < 20;
}

module.exports = { followupEmail, deliverProspectFollowup, parisDaytime, ADVICE_URL };

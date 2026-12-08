const { randomUUID } = require('node:crypto');
const { getEnv } = require('./auth');
const { escapeHtml, sendResendEmail } = require('./exam-email');
const { parisDaytime } = require('./prospect-followup');

function contactCheckinEmail(row) {
    const firstName = String(row.prenom || '').replace(/[\r\n]/g, ' ').trim().slice(0, 100);
    const name = escapeHtml(firstName);
    const token = String(row.response_token || '');
    if (!/^[a-f0-9]{32}$/.test(token)) throw Error('INVALID_CHECKIN_TOKEN');
    const site = String(getEnv('URL') || getEnv('SITE_URL') || 'https://autoecolebreteuil.com').replace(/\/$/, '');
    const answerUrl = action => `${site}/contact-suivi.html#token=${encodeURIComponent(token)}&amp;action=${action}`;
    return {
        from: getEnv('RESEND_FROM_EMAIL'),
        to: String(row.email || '').trim().toLowerCase(),
        reply_to: getEnv('ADMIN_EMAIL') || 'breteuilautoecole@gmail.com',
        subject: firstName ? `${firstName}, avons-nous répondu à toutes tes questions ?` : 'Avons-nous répondu à toutes tes questions ?',
        html: `<!doctype html><html lang="fr"><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>Avons-nous répondu à toutes tes questions ?</title></head>
<body style="margin:0;background:#f5f5f7;font-family:Arial,sans-serif;color:#1a1a2e;line-height:1.65">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">Dis-nous si notre équipe a bien répondu à ta demande.</div>
<table role="presentation" style="width:100%;border-spacing:0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" style="width:100%;max-width:620px;border-spacing:0;background:#fff;border-radius:20px"><tr><td style="padding:28px 24px">
<img src="${site}/assets/logo.png" width="103" height="80" alt="Auto-École Breteuil" style="display:block;max-width:100%;height:auto">
<h1 style="font-size:28px;line-height:1.25;margin:24px 0;color:#ed267d">Avons-nous répondu à toutes tes questions ?</h1>
<p>Hey ${name},</p>
<p>Tu nous as contactés récemment et nous aimerions nous assurer que notre équipe a bien répondu à ta demande.</p>
<p>As-tu toutes les informations dont tu as besoin ?</p>
<p style="margin:24px 0"><a href="${answerUrl('yes')}" style="display:inline-block;background:#ed267d;border-radius:26px;color:#fff;text-decoration:none;font-weight:bold;padding:13px 20px;margin:0 8px 10px 0">Oui, j’ai toutes les informations</a></p>
<p style="margin:0 0 24px"><a href="${answerUrl('more')}" style="display:inline-block;border:2px solid #ed267d;border-radius:26px;color:#b91061;text-decoration:none;font-weight:bold;padding:11px 18px">J’ai besoin d’autres informations</a></p>
<p>Si tu as encore des questions, choisis une date et un créneau qui te conviennent : notre équipe reviendra vers toi.</p>
<p>Pour une première réponse rapide, notre chatbot est aussi disponible sur <a href="${site}/" style="color:#b91061">notre site</a> 24 h/24, 7 j/7.</p>
<p>À bientôt, ${name} !<br><strong>L’équipe de l’Auto-École Breteuil</strong></p>
</td></tr><tr><td style="padding:16px 24px;font-size:12px;color:#64748b;border-top:1px solid #ececf2">Tu reçois ce message pour vérifier le suivi de ta demande de contact.</td></tr></table>
</td></tr></table></body></html>`,
        attachments: []
    };
}

async function rpc(db, name, args, deadlineAt) {
    const remaining = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
    if (remaining <= 0) throw Error('CHECKIN_BUDGET_EXHAUSTED');
    let query = db.rpc(name, args);
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.max(1, Math.min(5000, remaining))));
    const { data, error } = await query;
    if (error) throw error;
    return data;
}

async function deliverContactCheckin(db, row, { send = sendResendEmail, deadlineAt } = {}) {
    const payload = contactCheckinEmail(row);
    if (!payload.from || !getEnv('RESEND_API_KEY')) throw Error('EMAIL_NOT_CONFIGURED');
    const claimToken = randomUUID();
    const claim = await rpc(db, 'claim_contact_checkin', {
        p_id: row.id, p_claim_token: claimToken, p_payload: JSON.stringify(payload)
    }, deadlineAt);
    if (!claim?.claimed) return { sent: false, skipped: claim?.reason || 'in_progress' };
    const finish = (result, providerId = null, errorCode = null) => rpc(db, 'finish_contact_checkin', {
        p_id: row.id, p_claim_token: claimToken, p_result: result, p_provider_id: providerId, p_error_code: errorCode
    });
    try {
        if (!await rpc(db, 'check_contact_checkin', { p_id: row.id, p_claim_token: claimToken }, deadlineAt)) {
            await finish('cancelled');
            return { sent: false, skipped: 'no_longer_eligible' };
        }
        const budget = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
        if (budget <= 0) throw Error('CHECKIN_BUDGET_EXHAUSTED');
        const result = await send({ bodyText: claim.payload, idempotencyKey: `contact-checkin/${row.id}`,
            timeoutMs: Math.max(1, Math.min(5000, budget)) });
        if (!result?.id) throw Error('EMAIL_PROVIDER_ACK_MISSING');
        if (!await finish('sent', String(result.id))) throw Error('EMAIL_ACKNOWLEDGEMENT_LOST');
        return { sent: true };
    } catch (error) {
        const code = String(error.code || error.message || 'EMAIL_SEND_FAILED').split(':')[0].slice(0, 100);
        try { await finish('retry', null, code); } catch (_) { /* lease expires for a bounded retry */ }
        throw error;
    }
}

module.exports = { contactCheckinEmail, deliverContactCheckin, parisDaytime };

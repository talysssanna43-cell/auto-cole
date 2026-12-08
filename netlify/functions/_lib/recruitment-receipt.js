const { randomUUID } = require('crypto');
const { getEnv } = require('./auth');
const { escapeHtml, sendResendEmail } = require('./exam-email');

function receiptEmail(application) {
    return { from: getEnv('RESEND_FROM_EMAIL'), to: String(application.email || '').trim().toLowerCase(),
        subject: 'Votre candidature a bien été reçue — Auto-École Breteuil',
        html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#1a1a2e;line-height:1.6">
            <h1 style="font-size:24px;color:#ed267d">Merci pour votre candidature</h1>
            <p>Bonjour ${escapeHtml(application.prenom)},</p>
            <p>Merci pour votre candidature au poste de ${escapeHtml(application.poste)}. Nous avons bien reçu votre dossier et allons l’étudier avec attention.</p>
            <p>Si votre profil correspond à nos besoins, nous vous contacterons pour échanger avec vous.</p>
            <p>À bientôt,<br><strong>L’équipe de l’Auto-École Breteuil</strong></p>
        </div>`, attachments: [] };
}
async function rpc(db, name, args, deadlineAt) {
    const remaining = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
    if (remaining <= 0) throw Error('RECEIPT_BUDGET_EXHAUSTED');
    let query = db.rpc(name, args);
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.min(5000, remaining)));
    const { data, error } = await query;
    if (error) throw error;
    return data;
}
async function deliverRecruitmentReceipt(db, application, { send = sendResendEmail, deadlineAt } = {}) {
    const body = receiptEmail(application);
    if (!body.from || !getEnv('RESEND_API_KEY')) throw Error('EMAIL_NOT_CONFIGURED');
    const token = randomUUID();
    const claimed = await rpc(db, 'claim_recruitment_receipt', {
        p_application_id: application.id, p_claim_token: token, p_payload: JSON.stringify(body)
    }, deadlineAt);
    if (!claimed?.claimed) return { sent: false, skipped: claimed?.reason || 'in_progress' };
    const finish = (result, providerId, errorCode) => rpc(db, 'finish_recruitment_receipt', {
        p_application_id: application.id, p_claim_token: token, p_result: result,
        p_provider_id: providerId || null, p_error_code: errorCode || null
    });
    try {
        const budget = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
        if (budget <= 0) throw Error('RECEIPT_BUDGET_EXHAUSTED');
        const result = await send({ bodyText: claimed.payload, idempotencyKey: `recruitment-receipt/${application.id}`,
            timeoutMs: Math.max(1, Math.min(5000, budget)) });
        if (!result?.id) throw Error('EMAIL_PROVIDER_ACK_MISSING');
        if (!await finish('sent', result.id)) throw Error('EMAIL_ACKNOWLEDGEMENT_LOST');
        return { sent: true };
    } catch (error) {
        const code = String(error.code || error.message || 'EMAIL_SEND_FAILED').split(':')[0].slice(0, 100);
        try { await finish('retry', null, code); } catch (_) { /* the lease expires and permits a later retry */ }
        throw error;
    }
}
module.exports = { receiptEmail, deliverRecruitmentReceipt };

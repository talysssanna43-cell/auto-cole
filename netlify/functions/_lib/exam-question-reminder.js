const { randomUUID } = require('node:crypto');
const { getEnv } = require('./auth');
const { escapeHtml, sendResendEmail } = require('./exam-email');

// Link directly to the same public video shown in the student's revision page.
const QUESTIONS_URL = 'https://youtu.be/JSRctG-efQQ?si=cS-Os5bxdfEs9doq';

function reminderEmail(exam) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(exam?.exam_date || '')
        ? new Date(exam.exam_date + 'T12:00:00Z').toLocaleDateString('fr-FR', {
            timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long'
        }) : '';
    return { from: getEnv('RESEND_FROM_EMAIL'), to: String(exam?.student_email || '').trim().toLowerCase(),
        subject: 'Ton examen approche : pense aux questions du permis',
        html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#1a1a2e;line-height:1.6">
            <h1 style="font-size:24px;color:#ed267d">La dernière ligne droite !</h1>
            <p>Bonjour ${escapeHtml(exam?.student_name || '')},</p>
            <p>Ton examen de conduite est prévu le <strong>${escapeHtml(date)}</strong>.</p>
            <p>Pense à réviser les 100 questions du permis avec cette vidéo : vérifications du véhicule, sécurité routière et premiers secours. Un peu chaque jour, c’est plus facile !</p>
            <p style="margin:24px 0"><a href="${QUESTIONS_URL}" style="display:inline-block;background:#ed267d;color:#fff;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:24px">Les 100 questions du permis</a></p>
            <p>Si une question te pose problème, parles-en à ton moniteur.</p>
            <p>Toute l’équipe est avec toi. Tu peux le faire !<br><strong>L’Auto-École Breteuil</strong></p>
        </div>`, attachments: [] };
}

async function rpc(db, name, args, deadlineAt) {
    const remaining = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
    if (remaining <= 0) throw Error('REMINDER_BUDGET_EXHAUSTED');
    let query = db.rpc(name, args);
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.max(1, Math.min(5000, remaining))));
    const { data, error } = await query;
    if (error) throw error;
    return data;
}

async function deliverExamQuestionReminder(db, reminder, exam, { send = sendResendEmail, deadlineAt } = {}) {
    const body = reminderEmail(exam);
    if (!body.from || !getEnv('RESEND_API_KEY')) throw Error('EMAIL_NOT_CONFIGURED');
    const token = randomUUID();
    const claimed = await rpc(db, 'claim_exam_question_reminder', {
        p_reminder_id: reminder.id, p_claim_token: token, p_payload: JSON.stringify(body)
    }, deadlineAt);
    if (!claimed?.claimed) return { sent: false, skipped: claimed?.reason || 'in_progress' };
    const finish = (result, providerId = null, errorCode = null) => rpc(db, 'finish_exam_question_reminder', {
        p_reminder_id: reminder.id, p_claim_token: token, p_result: result,
        p_provider_id: providerId, p_error_code: errorCode
    });
    try {
        // Cancellation, result entry or a changed appointment invalidates the frozen event.
        if (!await rpc(db, 'check_exam_question_reminder', {
            p_reminder_id: reminder.id, p_claim_token: token
        }, deadlineAt)) {
            await finish('cancelled');
            return { sent: false, skipped: 'exam_changed' };
        }
        const budget = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
        if (budget <= 0) throw Error('REMINDER_BUDGET_EXHAUSTED');
        const result = await send({ bodyText: claimed.payload, idempotencyKey: `exam-question-reminder/${reminder.id}`,
            timeoutMs: Math.max(1, Math.min(5000, budget)) });
        if (!result?.id) throw Error('EMAIL_PROVIDER_ACK_MISSING');
        if (!await finish('sent', String(result.id))) throw Error('EMAIL_ACKNOWLEDGEMENT_LOST');
        return { sent: true };
    } catch (error) {
        const code = String(error.code || error.message || 'EMAIL_SEND_FAILED').split(':')[0].slice(0, 100);
        try { await finish('retry', null, code); } catch (_) { /* the lease expires and permits a retry */ }
        throw error;
    }
}

function parisDaytime(now = new Date()) {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(now));
    return hour >= 9 && hour < 20;
}

module.exports = { QUESTIONS_URL, reminderEmail, deliverExamQuestionReminder, parisDaytime };

const { randomUUID } = require('crypto');
const { getEnv } = require('./auth');
const { sendResendEmail } = require('./exam-email');

const KINDS = new Set(['first_lesson', 'midpack_referral']);
const MISSING_CODES = new Set(['42P01', '42883', 'PGRST202', 'PGRST205']);

function isMissingMigration(error) {
    return MISSING_CODES.has(error?.code);
}

async function getMilestoneActivation(db) {
    let query = db.from('student_milestone_email_config').select('enabled_at').eq('singleton', true).maybeSingle();
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(5000));
    const { data, error } = await query;
    if (error) {
        if (isMissingMigration(error)) return null;
        throw error;
    }
    const value = data?.enabled_at;
    return value && Number.isFinite(Date.parse(value)) && Date.parse(value) <= Date.now() ? value : null;
}

async function listPendingMilestoneEmails(db, { kind, limit = 10, deadlineAt } = {}) {
    if (!KINDS.has(kind)) throw new Error('INVALID_MILESTONE_KIND');
    let query = db.from('student_milestone_emails')
        .select('id,kind,event_key,student_email,event_at,context,status')
        .eq('kind', kind).in('status', ['pending', 'sending'])
        .order('created_at', { ascending: true }).limit(Math.max(1, Math.min(30, Number(limit) || 10)));
    if (Number.isFinite(deadlineAt)) {
        if (deadlineAt <= Date.now()) return [];
        query = query.abortSignal(AbortSignal.timeout(Math.max(1, Math.min(5000, deadlineAt - Date.now()))));
    }
    const { data, error } = await query;
    if (error) {
        if (isMissingMigration(error)) return [];
        throw error;
    }
    return data || [];
}

async function rpc(db, name, args, deadlineAt) {
    const remaining = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
    if (remaining <= 0) throw new Error('MILESTONE_BUDGET_EXHAUSTED');
    let query = db.rpc(name, args);
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.max(1, Math.min(5000, remaining))));
    const { data, error } = await query;
    if (error) throw error;
    return data;
}

async function cancelMilestoneEmail(db, { kind, eventKey, studentEmail, deadlineAt }) {
    if (!KINDS.has(kind) || !eventKey || !studentEmail) throw new Error('INVALID_MILESTONE_EMAIL');
    try {
        return await rpc(db, 'cancel_student_milestone_email', {
            p_kind: kind, p_event_key: String(eventKey), p_student_email: String(studentEmail).trim().toLowerCase()
        }, deadlineAt);
    } catch (error) {
        if (isMissingMigration(error)) return false;
        throw error;
    }
}

async function deliverMilestoneEmail(db, options) {
    const { kind, eventKey, eventAt, subject, html, context = {}, validate, deadlineAt } = options || {};
    const studentEmail = String(options?.studentEmail || '').trim().toLowerCase();
    if (!KINDS.has(kind) || !eventKey || String(eventKey).length > 400 || !studentEmail
        || !Number.isFinite(Date.parse(eventAt)) || typeof validate !== 'function') {
        throw new Error('INVALID_MILESTONE_EMAIL');
    }
    // A live recheck is required before freezing and again immediately before delivery.
    if (!await validate()) {
        await cancelMilestoneEmail(db, { kind, eventKey, studentEmail, deadlineAt });
        return { sent: false, skipped: 'no_longer_eligible' };
    }
    const from = getEnv('RESEND_FROM_EMAIL');
    if (!from || !getEnv('RESEND_API_KEY')) throw new Error('EMAIL_NOT_CONFIGURED');
    const payload = JSON.stringify({ from, to: studentEmail, subject, html, attachments: [] });
    let frozen;
    try {
        frozen = await rpc(db, 'freeze_student_milestone_email', {
            p_kind: kind, p_event_key: String(eventKey), p_student_email: studentEmail,
            p_event_at: eventAt, p_context: context, p_payload: payload
        }, deadlineAt);
    } catch (error) {
        if (isMissingMigration(error)) return { sent: false, skipped: 'disabled' };
        throw error;
    }
    if (!frozen || frozen.disabled) return { sent: false, skipped: 'disabled' };
    if (frozen.skipped) return { sent: false, skipped: frozen.skipped };
    if (frozen.status === 'sent') return { sent: false, skipped: 'already_sent' };
    const claimToken = randomUUID();
    const claimed = await rpc(db, 'claim_student_milestone_email', { p_email_id: frozen.id, p_claim_token: claimToken }, deadlineAt);
    if (!claimed?.claimed) return { sent: false, skipped: claimed?.reason || 'in_progress' };
    const finish = (result, providerId = null, errorCode = null) => rpc(db, 'finish_student_milestone_email', {
        p_email_id: frozen.id, p_claim_token: claimToken, p_result: result,
        p_provider_id: providerId, p_error_code: errorCode
    });
    try {
        if (!await validate()) {
            await finish('cancelled');
            return { sent: false, skipped: 'no_longer_eligible' };
        }
        const sendBudget = Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
        if (sendBudget <= 0) throw new Error('MILESTONE_BUDGET_EXHAUSTED');
        const result = await sendResendEmail({
            bodyText: claimed.payload,
            idempotencyKey: `student-milestone-${frozen.id}`,
            timeoutMs: Math.max(1, Math.min(5000, sendBudget))
        });
        if (!await finish('sent', result?.id || null)) throw new Error('EMAIL_ACKNOWLEDGEMENT_LOST');
        return { sent: true };
    } catch (error) {
        // The frozen provider body and key survive both a provider timeout and a
        // successful delivery followed by a failed database acknowledgement.
        const code = String(error?.code || error?.message || 'EMAIL_SEND_FAILED').split(':')[0].slice(0, 100);
        try { await finish('retry', null, code); } catch (_) { /* lease expiry permits a retry */ }
        throw error;
    }
}

module.exports = { getMilestoneActivation, listPendingMilestoneEmails, deliverMilestoneEmail, cancelMilestoneEmail };

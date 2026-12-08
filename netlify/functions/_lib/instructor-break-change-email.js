const { getEnv } = require('./auth');
const { escapeHtml, sendResendEmail, siteUrl } = require('./exam-email');

const RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;
const CLAIM_LIMIT = 10;
const SUBJECT = 'Des horaires de cours ont changé – Auto-École Breteuil';
const REPLY_TO = 'breteuilautoecole@gmail.com';
const date = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
});
const time = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
const normalizeEmail = value => String(value || '').trim().toLowerCase();
const terminal = code => Object.assign(new Error(code), { retryable: false });

function describeChanges(changes) {
    if (!Array.isArray(changes) || !changes.length) throw terminal('BREAK_EMAIL_CHANGES_INVALID');
    return changes.map(change => {
        const oldStart = Date.parse(change?.old_start);
        const oldEnd = Date.parse(change?.old_end);
        const newStart = Date.parse(change?.new_start);
        const newEnd = Date.parse(change?.new_end);
        if (![oldStart, oldEnd, newStart, newEnd].every(Number.isFinite) || oldEnd <= oldStart || newEnd <= newStart
            || (oldStart === newStart && oldEnd === newEnd)) throw terminal('BREAK_EMAIL_CHANGE_INVALID');
        const before = `${date.format(oldStart)}, ${time.format(oldStart)} – ${time.format(oldEnd)}`;
        const after = `${date.format(newStart)}, ${time.format(newStart)} – ${time.format(newEnd)}`;
        return `Avant ${before}. Nouvel horaire ${after}.`;
    });
}

function instructorBreakChangeEmail(job, { from = getEnv('RESEND_FROM_EMAIL'), baseUrl = siteUrl() } = {}) {
    const to = normalizeEmail(job?.recipient_email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw terminal('BREAK_EMAIL_RECIPIENT_INVALID');
    if (!['student', 'instructor'].includes(job.recipient_role)) throw terminal('BREAK_EMAIL_ROLE_INVALID');
    if (!from) throw Error('EMAIL_NOT_CONFIGURED');
    const student = job.recipient_role === 'student';
    const portal = new URL(student ? '/espace-eleve.html#conduite-planifier' : '/espace-moniteur.html#tab-planning', baseUrl);
    if (portal.protocol !== 'https:' || portal.username || portal.password) throw terminal('BREAK_EMAIL_PORTAL_URL_INVALID');
    const changes = describeChanges(job.changes);
    const intro = 'L’auto-école a mis à jour les horaires des cours ci-dessous. Les nouveaux horaires sont visibles dans ton planning.';
    const closing = 'L’équipe de l’Auto-École Breteuil';
    return {
        from, to, subject: SUBJECT, reply_to: REPLY_TO,
        text: ['Bonjour,', intro, changes.map(change => `• ${change}`).join('\n'), `Voir mon planning ${portal}`, closing].join('\n\n'),
        html: `<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#191919;line-height:1.6">
            <p>Bonjour,</p>
            <p>${intro}</p>
            <ul>${changes.map(change => `<li>${escapeHtml(change)}</li>`).join('')}</ul>
            <p><a href="${escapeHtml(portal.toString())}">Voir mon planning</a></p>
            <p>${closing}</p>
        </div>`
    };
}

function timeoutFor(deadlineAt, maximum) {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) throw Error('BREAK_EMAIL_TIME_LIMIT');
    return Math.min(maximum, remaining);
}

async function rpc(db, name, args, deadlineAt) {
    let query = db.rpc(name, args);
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(timeoutFor(deadlineAt, 4000)));
    const { data, error } = await query;
    if (error) throw error;
    return data;
}

async function processJob(db, job, { sendNow, now, deadlineAt, from, baseUrl }) {
    const lease = { p_id: job.id, p_claim_token: job.claim_token };
    let status = 'sent';
    let providerId = null;
    let errorCode = null;
    try {
        if (job.first_attempt_at) {
            const firstAttempt = Date.parse(job.first_attempt_at);
            const elapsed = now() - firstAttempt;
            if (!Number.isFinite(elapsed) || elapsed >= RETRY_WINDOW_MS || elapsed < -60000) {
                throw terminal('BREAK_EMAIL_DELIVERY_UNCERTAIN');
            }
        }
        // Resend retries must use the exact same request bytes and idempotency key.
        const payload = job.frozen_payload ?? JSON.stringify(instructorBreakChangeEmail(job, { from, baseUrl }));
        const prepared = await rpc(db, 'prepare_instructor_break_change_email', { ...lease, p_payload: payload }, deadlineAt);
        if (['skipped', 'retry', 'lease_lost', 'needs_review'].includes(prepared?.status)) return prepared.status;
        if (prepared?.status !== 'ready' || prepared.payload !== payload) throw terminal('BREAK_EMAIL_PAYLOAD_INVALID');
        const sent = await sendNow({ bodyText: payload, idempotencyKey: `instructor-break-change/${job.id}`,
            timeoutMs: timeoutFor(deadlineAt - 1000, 5000) });
        if (typeof sent?.id !== 'string' || !sent.id.trim()) throw Error('EMAIL_PROVIDER_ACK_MISSING');
        providerId = sent.id.slice(0, 200);
    } catch (error) {
        status = error?.retryable === false ? 'needs_review' : 'retry';
        errorCode = String(error?.code || error?.message || 'BREAK_EMAIL_FAILED').split(':')[0]
            .replace(/[^a-z0-9_]/gi, '_').toUpperCase().slice(0, 100);
    }
    try {
        const updated = await rpc(db, 'finish_instructor_break_change_email', {
            ...lease, p_status: status, p_provider_id: providerId, p_error: errorCode
        }, deadlineAt);
        return updated === true ? status : 'lease_lost';
    } catch {
        // A claim expires if acknowledgement fails. Its frozen payload still fences retries.
        console.error('instructor-break-change-email: ACK_FAILED');
        return 'retry';
    }
}

async function processInstructorBreakChangeEmails(db, {
    sendNow = sendResendEmail, now = Date.now, deadlineAt = Date.now() + 20000,
    limit = CLAIM_LIMIT, from = getEnv('RESEND_FROM_EMAIL'), baseUrl = siteUrl()
} = {}) {
    if (sendNow === sendResendEmail && (!getEnv('RESEND_API_KEY') || !from)) throw Error('EMAIL_NOT_CONFIGURED');
    const results = { checked: 0, sent: 0, failed: 0, skipped: 0, needs_review: 0 };
    const maximum = Math.min(CLAIM_LIMIT, Number.isInteger(limit) && limit > 0 ? limit : CLAIM_LIMIT);
    while (results.checked < maximum && deadlineAt - Date.now() > 3000) {
        const jobs = await rpc(db, 'claim_instructor_break_change_emails', { p_limit: 1 }, deadlineAt);
        if (!Array.isArray(jobs)) throw Error('BREAK_EMAIL_CLAIM_INVALID');
        if (!jobs.length) break;
        results.checked++;
        const status = await processJob(db, jobs[0], { sendNow, now, deadlineAt, from, baseUrl });
        if (status === 'sent' || status === 'needs_review') results[status]++;
        else if (status === 'retry') results.failed++;
        else results.skipped++;
    }
    return results;
}

module.exports = { instructorBreakChangeEmail, processInstructorBreakChangeEmails };

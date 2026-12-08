const { getEnv } = require('./auth');
const { escapeHtml, sendResendEmail, siteUrl } = require('./exam-email');

const RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;
const CLAIM_LIMIT = 10;
const SUBJECT = 'Ton deuxième règlement reste à vérifier – Auto-École Breteuil';
const REPLY_TO = 'breteuilautoecole@gmail.com';
const methodLabels = { cash: 'en espèces', cheque: 'par chèque', virement: 'par virement' };
const money = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const normalizeEmail = value => String(value || '').trim().toLowerCase();
const terminal = code => Object.assign(new Error(code), { retryable: false });

function agencyInstallmentNotReceivedEmail(job, { from = getEnv('RESEND_FROM_EMAIL'), baseUrl = siteUrl() } = {}) {
    const to = normalizeEmail(job.student_email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw terminal('AGENCY_EMAIL_RECIPIENT_INVALID');
    if (!from) throw Error('EMAIL_NOT_CONFIGURED');
    if (!Object.hasOwn(methodLabels, job.payment_method)
        || !Number.isSafeInteger(job.second_amount_cents) || job.second_amount_cents <= 0) {
        throw terminal('AGENCY_EMAIL_INSTALLMENT_INVALID');
    }
    const method = methodLabels[job.payment_method];
    const portal = new URL('/espace-eleve.html#conduite-planifier', baseUrl);
    if (portal.protocol !== 'https:' || portal.username || portal.password) throw terminal('AGENCY_EMAIL_PORTAL_URL_INVALID');
    const name = String(job.student_name || '').trim();
    const amount = money.format(job.second_amount_cents / 100);
    const firstLine = job.payment_method === 'cash'
        ? `L’échéance de ton deuxième règlement ${method} de ${amount} est passée et le paiement n’a pas été enregistré.`
        : `L’auto-école a indiqué que ton deuxième règlement ${method} de ${amount} n’a pas été reçu.`;
    const paymentAction = job.payment_method === 'cash' ? 'Règle le solde à l’agence pour reprendre ta formation.'
        : 'Règle le solde auprès de l’auto-école.';
    const action = `${paymentAction} Si tu as déjà payé, contacte-nous au 04 91 53 36 98 ou réponds à cet e-mail pour que nous puissions vérifier ton règlement.`;
    const warning = job.payment_method === 'virement'
        ? 'Si ton virement reste non confirmé 24 h avant une séance, son créneau sera libéré automatiquement.' : '';
    const closing = 'L’équipe de l’Auto-École Breteuil';
    return {
        from, to, subject: SUBJECT, reply_to: REPLY_TO,
        text: [`Bonjour${name ? ' ' + name : ''},`, firstLine, action, warning,
            `Consulte tes séances dans ton espace élève. ${portal}`, closing].filter(Boolean).join('\n\n'),
        html: `<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#191919;line-height:1.65">
            <p style="font-size:18px;font-weight:700">Auto-École <span style="color:#e50077">Breteuil</span></p>
            <h1 style="font-size:25px;color:#e50077">Ton deuxième règlement reste à vérifier</h1>
            <p>Bonjour${name ? ' ' + escapeHtml(name) : ''},</p>
            <p>${escapeHtml(firstLine)}</p>
            <p>${escapeHtml(action)}</p>
            ${warning ? `<p><strong>${escapeHtml(warning)}</strong></p>` : ''}
            <p style="margin:26px 0"><a href="${escapeHtml(portal.toString())}" style="display:inline-block;background:#e50077;color:#fff;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:25px">Voir mes séances</a></p>
            <p><strong>${closing}</strong></p>
        </div>`
    };
}

function timeoutFor(deadlineAt, maximum) {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) throw Error('AGENCY_EMAIL_TIME_LIMIT');
    return Math.min(maximum, remaining);
}

async function rpc(db, name, args, deadlineAt) {
    const timeout = timeoutFor(deadlineAt, 4000);
    let query = db.rpc(name, args);
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(timeout));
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
            if (!Number.isFinite(firstAttempt) || now() - firstAttempt >= RETRY_WINDOW_MS || firstAttempt > now() + 60000) {
                throw terminal('AGENCY_EMAIL_DELIVERY_UNCERTAIN');
            }
        }
        // Preserve the original request bytes through an ambiguous provider response or a lost DB acknowledgement.
        const payload = job.frozen_payload ?? JSON.stringify(agencyInstallmentNotReceivedEmail(job, { from, baseUrl }));
        const prepared = await rpc(db, 'prepare_agency_installment_not_received_email', { ...lease, p_payload: payload }, deadlineAt);
        if (['skipped', 'needs_review', 'retry', 'lease_lost'].includes(prepared?.status)) return prepared.status;
        if (prepared?.status !== 'ready' || prepared.payload !== payload) throw terminal('AGENCY_EMAIL_PREPARED_PAYLOAD_INVALID');
        const result = await sendNow({ bodyText: prepared.payload, idempotencyKey: `agency-installment-not-received/${job.id}`,
            timeoutMs: timeoutFor(deadlineAt - 1000, 5000) });
        if (typeof result?.id !== 'string' || !result.id.trim()) throw Error('EMAIL_PROVIDER_ACK_MISSING');
        providerId = result.id.slice(0, 200);
    } catch (error) {
        status = error?.retryable === false ? 'needs_review' : 'retry';
        errorCode = String(error?.code || error?.message || 'AGENCY_EMAIL_FAILED').split(':')[0]
            .replace(/[^a-z0-9_]/gi, '_').toUpperCase().slice(0, 100);
    }
    try {
        const updated = await rpc(db, 'finish_agency_installment_not_received_email', {
            ...lease, p_status: status, p_provider_id: providerId, p_error: errorCode
        }, deadlineAt);
        return updated === true ? status : 'lease_lost';
    } catch {
        console.error('agency-installment-not-received-email: ACK_FAILED');
        return 'retry';
    }
}

async function processAgencyInstallmentNotReceivedEmails(db, {
    sendNow = sendResendEmail, now = Date.now, deadlineAt = Date.now() + 20000,
    limit = CLAIM_LIMIT, from = getEnv('RESEND_FROM_EMAIL'), baseUrl = siteUrl()
} = {}) {
    if (sendNow === sendResendEmail && (!getEnv('RESEND_API_KEY') || !from)) throw Error('EMAIL_NOT_CONFIGURED');
    const cashEnqueued = await rpc(db, 'enqueue_overdue_cash_installment_emails', {}, deadlineAt);
    if (!Number.isSafeInteger(cashEnqueued) || cashEnqueued < 0) throw Error('AGENCY_EMAIL_ENQUEUE_INVALID');
    const results = { cash_enqueued: cashEnqueued, checked: 0, sent: 0, failed: 0, skipped: 0, needs_review: 0 };
    const maximum = Math.min(CLAIM_LIMIT, Number.isInteger(limit) && limit > 0 ? limit : CLAIM_LIMIT);
    while (results.checked < maximum && deadlineAt - Date.now() > 3000) {
        const jobs = await rpc(db, 'claim_agency_installment_not_received_emails', { p_limit: 1 }, deadlineAt);
        if (!Array.isArray(jobs)) throw Error('AGENCY_EMAIL_CLAIM_INVALID');
        if (!jobs.length) break;
        results.checked++;
        const status = await processJob(db, jobs[0], { sendNow, now, deadlineAt, from, baseUrl });
        if (status === 'sent' || status === 'needs_review') results[status]++;
        else if (status === 'retry') results.failed++;
        else results.skipped++;
    }
    return results;
}

module.exports = { agencyInstallmentNotReceivedEmail, processAgencyInstallmentNotReceivedEmails };

const { escapeHtml, sendResendEmail } = require('./exam-email');
const { getEnv } = require('./auth');
const { normalizedEmail, preparationError, read, readPdf, sha256 } = require('./contract-workflow-common');
const { contractCgvAttachment } = require('./contract-cgv');

const TABLE = 'signed_contract_deliveries';
const FINAL_METHODS = new Set(['personal_school_approval', 'delegated_school_approval']);
const RETRY_WINDOW = 23 * 60 * 60 * 1000;
const FINAL_PROVIDER_EVENTS = new Set(['delivered', 'bounced', 'failed', 'canceled', 'suppressed', 'complained']);

function buildMessage(job, pdf, terms) {
    const reference = String(job.contract_reference);
    const safeName = reference.replace(/[^a-z0-9_-]/gi, '-').slice(0, 100);
    return JSON.stringify({
        from: job.sender,
        to: job.recipient_email,
        subject: `Votre contrat signé Auto-École Breteuil · ${safeName}`,
        html: `<p>Bonjour,</p><p>Vous trouverez en pièces jointes le contrat signé ${escapeHtml(reference)} et les conditions générales de vente applicables à ce contrat, avec le formulaire de rétractation.</p><p>Vous pouvez enregistrer ces documents et les conserver.</p><p>Auto-École Breteuil</p>`,
        attachments: [
            { filename: `Contrat-Breteuil-${safeName}.pdf`, content: pdf.toString('base64') },
            terms
        ],
        reply_to: 'breteuilautoecole@gmail.com'
    });
}

async function patchClaim(db, job, values) {
    const rows = await read(db.from(TABLE).update(values).eq('id', job.id)
        .eq('status', 'pending').eq('lease_token', job.lease_token).select('id'));
    return rows.length === 1;
}

async function processDelivery(db, job, { sendNow = sendResendEmail, deadlineAt, now = Date.now } = {}) {
    try {
        const contract = await read(db.from('student_contracts')
            .select('student_email,school_signed_at,school_signed_pdf_path,school_signed_pdf_sha256,school_signature_evidence')
            .eq('id', job.contract_id).maybeSingle());
        if (!contract?.school_signed_at || !FINAL_METHODS.has(contract.school_signature_evidence?.signature_method)
            || contract.school_signed_pdf_path !== job.pdf_path || contract.school_signed_pdf_sha256 !== job.pdf_sha256
            || (job.recipient_role === 'student' && normalizedEmail(contract.student_email) !== job.recipient_email)) {
            throw preparationError('CONTRACT_OR_RECIPIENT_CHANGED');
        }
        let terms;
        try {
            terms = contractCgvAttachment(job.terms_acceptance);
        } catch {
            throw preparationError('CGV_ARCHIVE_UNAVAILABLE');
        }
        if (!terms) throw preparationError('CGV_ARCHIVE_UNAVAILABLE');

        const bodyText = buildMessage(job, await readPdf(db, job.pdf_path, job.pdf_sha256), terms);
        const digest = sha256(bodyText);
        if (job.payload_sha256 && job.payload_sha256 !== digest) throw preparationError('DELIVERY_PAYLOAD_CHANGED');
        if (!await patchClaim(db, job, { payload_sha256: digest })) return 'skipped';

        const time = now();
        const budget = Math.min(5000, (deadlineAt || time + 5000) - time);
        if (time - Date.parse(job.first_attempt_at) >= RETRY_WINDOW) throw preparationError('DELIVERY_RETRY_LIMIT');
        if (budget <= 0) throw Error('DELIVERY_WORKER_TIMEOUT');
        const accepted = await sendNow({ bodyText, idempotencyKey: `signed-contract/${job.id}`, timeoutMs: budget });
        if (typeof accepted?.id !== 'string' || !/^[a-z0-9_-]{1,120}$/i.test(accepted.id)) throw Error('DELIVERY_ACK_UNAVAILABLE');
        const saved = await patchClaim(db, job, {
            status: 'sent', sent_at: new Date(now()).toISOString(), provider_message_id: accepted.id,
            last_error: null, lease_token: null, locked_at: null
        });
        return saved ? 'sent' : 'skipped';
    } catch (error) {
        const time = now();
        const needsReview = error.retryable === false || job.attempts >= 6
            || time - Date.parse(job.first_attempt_at) >= RETRY_WINDOW;
        const saved = await patchClaim(db, job, {
            status: needsReview ? 'needs_review' : 'pending',
            last_error: error.retryable === false ? error.code : needsReview ? 'DELIVERY_RETRY_LIMIT' : 'DELIVERY_RETRY_REQUIRED',
            next_attempt_at: new Date(time + 5 * 60 * 1000 * job.attempts).toISOString(),
            lease_token: null,
            locked_at: null
        });
        if (!saved) return 'skipped';
        return needsReview ? 'needs_review' : 'pending';
    }
}

async function readProviderEvent(id, timeoutMs) {
    const response = await fetch('https://api.resend.com/emails/' + encodeURIComponent(id), {
        headers: { Authorization: 'Bearer ' + getEnv('RESEND_API_KEY') },
        signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) return null;
    const record = await response.json();
    return record.id === id && FINAL_PROVIDER_EVENTS.has(record.last_event) ? record.last_event : null;
}

async function checkProviderStatus(db, { providerEvent = readProviderEvent, deadlineAt = Date.now() + 5000, now = Date.now } = {}) {
    const instant = now();
    if (deadlineAt - instant < 2500) return;
    const since = new Date(instant - 3 * 24 * 60 * 60 * 1000).toISOString();
    const due = new Date(instant - 30 * 60 * 1000).toISOString();
    const jobs = await read(db.from(TABLE).select('id,provider_message_id').eq('status', 'sent').is('provider_event', null)
        .gte('sent_at', since).or('provider_checked_at.is.null,provider_checked_at.lt.' + due).order('sent_at').limit(2));
    for (const job of jobs || []) {
        const budget = Math.min(2500, deadlineAt - now());
        if (budget <= 0) return;
        let event = null;
        try {
            event = await providerEvent(job.provider_message_id, budget);
        } catch {
            // A provider lookup outage must never resend an acknowledged email.
        }
        await read(db.from(TABLE).update({
            provider_checked_at: new Date(now()).toISOString(),
            provider_event: FINAL_PROVIDER_EVENTS.has(event) ? event : null
        }).eq('id', job.id).eq('provider_message_id', job.provider_message_id).is('provider_event', null));
    }
}

async function processSignedContractDeliveries(db, {
    sender = getEnv('RESEND_FROM_EMAIL'), sendNow = sendResendEmail, deadlineAt
} = {}) {
    const counts = { checked: 0, sent: 0, pending: 0, needs_review: 0, skipped: 0 };
    if (!sender || (sendNow === sendResendEmail && !getEnv('RESEND_API_KEY'))) return { ...counts, active: false };
    const jobs = await read(db.rpc('claim_signed_contract_deliveries', { p_sender: sender, p_limit: 3 }));
    for (const job of jobs || []) {
        counts.checked += 1;
        counts[await processDelivery(db, job, { sendNow, deadlineAt })] += 1;
    }
    if (sendNow === sendResendEmail) await checkProviderStatus(db, { deadlineAt });
    return { ...counts, active: true };
}

module.exports = { processSignedContractDeliveries, processDelivery, checkProviderStatus };

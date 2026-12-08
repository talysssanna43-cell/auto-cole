const { getEnv } = require('./auth');
const { escapeHtml, sendResendEmail, siteUrl } = require('./exam-email');

const RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 8;
const SIGNATURE_PATH = '/espace-eleve.html#mon-parcours-contract';

function email(value) { return String(value || '').trim().toLowerCase(); }
function preparationError(code, missing = []) {
    return Object.assign(new Error(code), { code, retryable: false, missing });
}
function codeOf(error) {
    return String(error?.code || error?.message || 'CONTRACT_SIGNATURE_EMAIL_FAILED')
        .split(':')[0].replace(/[^a-z0-9_]/gi, '_').slice(0, 100);
}
function errorSummary(error) {
    const missing = Array.isArray(error?.missing)
        ? error.missing.map(value => String(value).replace(/[\r\n]/g, ' ').slice(0, 160)).slice(0, 30) : [];
    return (codeOf(error) + (missing.length ? ':' + missing.join(', ') : '')).slice(0, 2000);
}
function remaining(deadlineAt) {
    return Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 5000;
}
async function read(query, deadlineAt) {
    const budget = remaining(deadlineAt);
    if (budget <= 0) throw Error('CONTRACT_EMAIL_BUDGET_EXHAUSTED');
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.min(4000, budget)));
    const { data, error } = await query;
    if (error) throw error;
    return data;
}

// The database claim supplies a lease. Every transition is fenced against a
// newer claim so that a timed-out invocation cannot overwrite its successor.
async function patchJob(db, job, changes, { deadlineAt, now = () => new Date() } = {}) {
    if (!job?.id || !job.locked_at || !['processing', 'ready', 'sending'].includes(job.status)) {
        throw Error('CONTRACT_EMAIL_LEASE_LOST');
    }
    const patch = { ...changes, updated_at: now().toISOString() };
    const data = await read(db.from('contract_signature_jobs').update(patch)
        .eq('id', job.id).eq('locked_at', job.locked_at).eq('status', job.status)
        .select('id').maybeSingle(), deadlineAt);
    if (!data) throw Error('CONTRACT_EMAIL_LEASE_LOST');
    Object.assign(job, patch);
}

function signatureInvitationEmail(job, prepared, { from = getEnv('RESEND_FROM_EMAIL'), baseUrl = siteUrl() } = {}) {
    const to = email(job?.student_email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw preparationError('CONTRACT_EMAIL_ADDRESS_INVALID');
    if (!from) throw Error('EMAIL_NOT_CONFIGURED');
    const target = new URL(SIGNATURE_PATH, baseUrl);
    if (target.protocol !== 'https:') throw preparationError('CONTRACT_PORTAL_URL_INVALID');
    const name = String(prepared?.student_name || '').trim();
    const reference = String(prepared?.reference || '').trim();
    const packChange = prepared?.pack_change === true;
    const introduction = packChange ? 'Le contrat de ton nouveau forfait' : 'Ton évaluation initiale a été validée. Ton contrat individuel de formation';
    return {
        from, to, subject: 'Ton contrat est prêt à signer - Auto-École Breteuil',
        html: `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#1a1a2e;line-height:1.65">
            <h1 style="font-size:25px;color:#ed267d">Ton contrat est prêt à signer</h1>
            <p>Bonjour${name ? ' ' + escapeHtml(name) : ''},</p>
            <p>${introduction}${reference ? ' <strong>' + escapeHtml(reference) + '</strong>' : ''} est maintenant disponible dans ton espace élève, avec ta fiche d’évaluation.</p>
            <p>Prends le temps de le lire, puis signe-le depuis la rubrique <strong>Mon parcours → Mon contrat</strong>.</p>
            <p><strong>Le contrat doit être signé par les deux parties avant ${packChange ? 'de réserver les cours de ton nouveau forfait' : 'ton premier cours de conduite'}.</strong> Après ta signature, l’auto-école le contre-signera.</p>
            <p>Si tu es mineur(e), signe d’abord dans ton espace élève. Ton représentant légal recevra ensuite son propre lien par e-mail pour lire et signer le contrat.</p>
            <p style="margin:26px 0"><a href="${escapeHtml(target.toString())}" style="display:inline-block;background:#ed267d;color:#fff;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:24px">Consulter et signer mon contrat</a></p>
            <p>Si tu as une question sur le contrat ou sur l’évaluation, contacte-nous avant de signer.</p>
            <p><strong>L’Auto-École Breteuil</strong></p>
        </div>`, attachments: []
    };
}

async function prepareDefault(db, job, options) {
    // Loaded only when needed: importing the scheduled worker never creates a
    // document or connects to Supabase.
    return require('./evaluation-contract-workflow').ensureEvaluationContract(db, job, options);
}

async function contractState(db, job, contractId, deadlineAt) {
    const row = await read(db.from('student_contracts')
        .select('id,student_email,status,signed_at,school_signed_at,email_sent_at,storage_path,contract_data')
        .eq('id', contractId).maybeSingle(), deadlineAt);
    if (!row) throw preparationError('CONTRACT_NOT_FOUND');
    if (email(row.student_email) !== email(job.student_email)) throw preparationError('CONTRACT_STUDENT_MISMATCH');
    const decision = await read(db.from('student_contract_decisions').select('decision')
        .eq('contract_id', contractId).maybeSingle(), deadlineAt);
    if (decision?.decision === 'accepted' || row.signed_at
        || ['signed_copy', 'fully_signed', 'signed', 'accepted_online'].includes(row.status)) {
        return { row, skip: 'already_signed', status: 'cancelled' };
    }
    if (decision?.decision === 'declined') return { row, skip: 'already_declined', status: 'cancelled' };
    if (row.email_sent_at) return { row, skip: 'already_sent', status: 'sent' };
    if (row.status !== 'available') throw preparationError('CONTRACT_NOT_ELIGIBLE');
    // The school counter-signs after the student. school_signed_at alone is not
    // a reason to delay or suppress the invitation.
    return { row };
}

function frozenEnvelope(job, contractId) {
    const frozen = job.frozen_payload;
    if (!frozen) return null;
    let body;
    try { body = JSON.parse(frozen.body_text); } catch (_) { throw preparationError('CONTRACT_EMAIL_FROZEN_PAYLOAD_INVALID'); }
    if (frozen.version !== 1 || frozen.contract_id !== contractId
        || frozen.idempotency_key !== `contract-signature/${contractId}`
        || email(body.to) !== email(job.student_email) || !body.from || !body.subject || !body.html
        || typeof frozen.body_text !== 'string' || Buffer.byteLength(frozen.body_text) > 100000
        || (frozen.first_attempt_at && !Number.isFinite(new Date(frozen.first_attempt_at).getTime()))) {
        throw preparationError('CONTRACT_EMAIL_FROZEN_PAYLOAD_INVALID');
    }
    return frozen;
}

async function finishSkipped(db, job, state, options) {
    await patchJob(db, job, {
        status: state.status, locked_at: null, last_error: null,
        ...(state.status === 'sent' ? { email_sent_at: state.row.email_sent_at } : {})
    }, options);
    return { sent: false, skipped: state.skip };
}

async function processContractSignatureJob(db, claimedJob, {
    prepare = prepareDefault, sendNow = sendResendEmail, now = () => new Date(), deadlineAt, prepareOnly = false
} = {}) {
    const job = { ...claimedJob };
    const options = { now, deadlineAt };
    if (job.status === 'sent' || job.email_sent_at) return { sent: false, skipped: 'already_sent' };
    if (['cancelled', 'needs_review'].includes(job.status)) return { sent: false, skipped: job.status };
    try {
        if (!job.evaluation_id) throw preparationError('VALIDATED_EVALUATION_REQUIRED');
        if (job.contract_id) {
            const existing = await contractState(db, job, job.contract_id, deadlineAt);
            if (existing.skip) return await finishSkipped(db, job, existing, options);
        }
        const prepared = await prepare(db, job, { deadlineAt });
        if (prepared?.ready !== true || !prepared.contract_id) throw preparationError('CONTRACT_NOT_READY');
        if (job.contract_id && prepared.contract_id !== job.contract_id) throw preparationError('CONTRACT_ID_CHANGED');
        const contractId = prepared.contract_id;
        if (prepared.internal_funding_draft || prepared.signature_channel === 'verified_copy') {
            await patchJob(db, job, { contract_id: contractId, status: 'cancelled', locked_at: null, last_error: null }, options);
            return { sent: false, skipped: 'signature_outside_portal' };
        }
        const state = await contractState(db, job, contractId, deadlineAt);
        if (state.skip) {
            await patchJob(db, job, { contract_id: contractId }, options);
            return await finishSkipped(db, job, state, options);
        }
        if (!state.row.storage_path || !state.row.contract_data) throw preparationError('CONTRACT_DOCUMENT_NOT_READY');
        if (prepareOnly) {
            await patchJob(db, job, { contract_id: contractId, status: 'ready', locked_at: null, last_error: null }, options);
            return { sent: false, skipped: 'prepared_in_portal' };
        }
        let frozen = frozenEnvelope(job, contractId);
        if (!frozen) {
            frozen = {
                version: 1, contract_id: contractId,
                body_text: JSON.stringify(signatureInvitationEmail(job, prepared)),
                idempotency_key: `contract-signature/${contractId}`, first_attempt_at: null
            };
        }
        await patchJob(db, job, {
            contract_id: contractId, status: 'ready',
            ...(!job.frozen_payload ? { frozen_payload: frozen } : {})
        }, options);
        // Resend retains a key for 24 hours. An ambiguous delivery is reviewed
        // before that boundary instead of creating a second invitation.
        const firstAttempt = frozen.first_attempt_at ? new Date(frozen.first_attempt_at).getTime() : null;
        if (firstAttempt !== null && (now().getTime() - firstAttempt >= RETRY_WINDOW_MS || firstAttempt > now().getTime() + 60000)) {
            throw preparationError('EMAIL_DELIVERY_UNCERTAIN');
        }
        // Recheck after PDF preparation and payload persistence, including on a
        // retry: the student may have signed while this invocation was running.
        const latest = await contractState(db, job, contractId, deadlineAt);
        if (latest.skip) return await finishSkipped(db, job, latest, options);
        if (remaining(deadlineAt) <= 1000) throw Error('CONTRACT_EMAIL_BUDGET_EXHAUSTED');
        if (sendNow === sendResendEmail && !getEnv('RESEND_API_KEY')) throw Error('EMAIL_NOT_CONFIGURED');
        if (!frozen.first_attempt_at) frozen = { ...frozen, first_attempt_at: now().toISOString() };
        await patchJob(db, job, {
            status: 'sending', ...(!job.frozen_payload.first_attempt_at ? { frozen_payload: frozen } : {})
        }, options);
        const budget = remaining(deadlineAt);
        if (budget <= 1000) throw Error('CONTRACT_EMAIL_BUDGET_EXHAUSTED');
        const result = await sendNow({
            bodyText: frozen.body_text, idempotencyKey: frozen.idempotency_key,
            timeoutMs: Math.max(1, Math.min(5000, budget - 1000))
        });
        if (!result?.id) throw Error('EMAIL_PROVIDER_ACK_MISSING');
        const sentAt = now().toISOString();
        // A durable contract acknowledgement also prevents the manual path
        // from treating this invitation as unsent after a lost job update.
        await read(db.from('student_contracts').update({ email_sent_at: sentAt, updated_at: sentAt })
            .eq('id', contractId).is('email_sent_at', null), deadlineAt);
        await patchJob(db, job, { status: 'sent', email_sent_at: sentAt, locked_at: null, last_error: null }, options);
        return { sent: true };
    } catch (error) {
        if (codeOf(error) === 'CONTRACT_EMAIL_LEASE_LOST') return { sent: false, skipped: 'lease_lost' };
        const needsReview = error.retryable === false || Number(job.attempts || 0) >= MAX_ATTEMPTS;
        const nextAttempt = new Date(now().getTime() + Math.min(6 * 60 * 60 * 1000,
            5 * 60 * 1000 * 2 ** Math.max(0, Number(job.attempts || 1) - 1))).toISOString();
        try {
            await patchJob(db, job, {
                status: needsReview ? 'needs_review' : 'failed', locked_at: null, last_error: errorSummary(error),
                ...(!needsReview ? { next_attempt_at: nextAttempt } : {})
            }, { now });
        } catch (_) { /* The lease expires; its frozen request survives. */ }
        if (needsReview) return { sent: false, needs_review: true, error: codeOf(error) };
        throw error;
    }
}

async function processContractSignatureJobs(db, {
    prepare = prepareDefault, sendNow = sendResendEmail, processJob = processContractSignatureJob,
    now = () => new Date(), deadlineAt = Date.now() + 20000, limit = 3, prepareOnly = false
} = {}) {
    const boundedLimit = Math.max(1, Math.min(5, Number(limit) || 3));
    let jobs;
    try {
        const args = { p_limit: boundedLimit, p_prepare_only: prepareOnly };
        try {
            jobs = await read(db.rpc('claim_initial_contract_jobs_with_pack_contract', args), deadlineAt);
        } catch (error) {
            const missingPackClaim = ['PGRST202', '42883'].includes(error?.code)
                && /\bclaim_initial_contract_jobs_with_pack_contract\b/.test(String(error.message || error.details || ''));
            if (!missingPackClaim) throw error;
            jobs = await read(db.rpc('claim_initial_contract_jobs', args), deadlineAt);
        }
    } catch (error) {
        const missingIntakeClaim = error?.code === 'PGRST202'
            && /\bclaim_initial_contract_jobs\b/.test(String(error.message || error.details || ''));
        if (prepareOnly || !missingIntakeClaim) throw error;
        jobs = await read(db.rpc('claim_contract_signature_jobs', { p_limit: boundedLimit }), deadlineAt);
    }
    const counts = { checked: 0, sent: 0, failed: 0, skipped: 0, needs_review: 0 };
    for (const job of jobs || []) {
        if (remaining(deadlineAt) < 7000) {
            try {
                await patchJob(db, job, {
                    status: job.frozen_payload ? 'failed' : 'pending', locked_at: null,
                    attempts: Math.max(0, Number(job.attempts || 1) - 1), next_attempt_at: now().toISOString()
                }, { now });
            } catch (_) { /* An unprocessed lease remains recoverable. */ }
            continue;
        }
        counts.checked++;
        try {
            const result = await processJob(db, job, { prepare, sendNow, now, deadlineAt, prepareOnly });
            if (result.sent) counts.sent++;
            else if (result.needs_review) counts.needs_review++;
            else counts.skipped++;
        } catch (_) { counts.failed++; }
    }
    return counts;
}

module.exports = {
    MAX_ATTEMPTS, RETRY_WINDOW_MS, SIGNATURE_PATH, processContractSignatureJob,
    processContractSignatureJobs, signatureInvitationEmail
};

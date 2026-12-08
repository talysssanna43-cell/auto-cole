const { getEnv } = require('./auth');
const { escapeHtml, sendResendEmail, siteUrl } = require('./exam-email');

const RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;
const CLAIM_LIMIT = 10;
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
const email = value => String(value || '').trim().toLowerCase();
const fault = code => Object.assign(new Error(code), { code, retryable:false });
const codeOf = error => String(error?.code || error?.message || 'CHAT_EMAIL_FAILED').split(':')[0].replace(/[^a-z0-9_]/gi,'_').slice(0,100);
const budget = deadlineAt => Number.isFinite(deadlineAt) ? deadlineAt - Date.now() : 7000;

function chatNotificationEmail(job, { from = getEnv('RESEND_FROM_EMAIL'), baseUrl = siteUrl() } = {}) {
    const to = email(job?.recipient_email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw fault('CHAT_EMAIL_RECIPIENT_INVALID');
    if (!['student','instructor'].includes(job?.recipient_role) || !['student','instructor'].includes(job?.sender_role)
        || job.recipient_role === job.sender_role || !uuid(job?.conversation_id)) throw fault('CHAT_EMAIL_CONTEXT_INVALID');
    if (!from) throw Error('EMAIL_NOT_CONFIGURED');
    const student = job.recipient_role === 'student';
    const target = new URL(student ? '/espace-eleve.html' : '/espace-moniteur.html', baseUrl);
    if (target.protocol !== 'https:' || target.username || target.password) throw fault('CHAT_EMAIL_PORTAL_URL_INVALID');
    target.searchParams.set('conversation', job.conversation_id);
    target.hash = student ? 'mon-parcours-messages' : 'messages';
    const name = String(job.recipient_name || '').trim();
    const sender = String(job.sender_name || '').trim() || (student ? 'Ton moniteur' : 'Un élève');
    return { from, to, subject:'Nouveau message dans ton espace — Auto-École Breteuil',
        html:`<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#191919;line-height:1.65">
            <p style="font-size:18px;font-weight:700">Auto-École <span style="color:#e50077">Breteuil</span></p>
            <h1 style="font-size:25px;color:#e50077">Tu as un nouveau message</h1>
            <p>Bonjour${name ? ' ' + escapeHtml(name) : ''},</p>
            <p><strong>${escapeHtml(sender)}</strong> t’a envoyé un message dans ta messagerie Breteuil.</p>
            <p>Connecte-toi à ton espace pour le lire et répondre.</p>
            <p style="margin:26px 0"><a href="${escapeHtml(target.toString())}" style="display:inline-block;min-height:20px;background:#e50077;color:#fff;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:25px">Lire et répondre</a></p>
            <p style="font-size:14px;color:#666">Pour conserver l’échange dans ta messagerie, réponds depuis le site plutôt que par retour de mail.</p>
            <p>À bientôt,<br><strong>L’équipe de l’Auto-École Breteuil</strong></p>
        </div>`, attachments:[] };
}

async function rpc(db, name, args, deadlineAt) {
    const remaining = budget(deadlineAt);
    if (remaining <= 0) throw Error('CHAT_EMAIL_BUDGET_EXHAUSTED');
    let query = db.rpc(name,args);
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.min(4000,remaining)));
    const result = await query;
    if (result.error) throw result.error;
    return result.data;
}

function frozenEnvelope(job) {
    const frozen = job.frozen_payload;
    if (!frozen) return null;
    let body;
    try { body = JSON.parse(frozen.body_text); } catch { throw fault('CHAT_EMAIL_FROZEN_PAYLOAD_INVALID'); }
    if (frozen.version !== 1 || String(frozen.message_id) !== String(job.message_id)
        || frozen.conversation_id !== job.conversation_id || frozen.idempotency_key !== `lesson-chat/${job.message_id}`
        || email(body.to) !== email(job.recipient_email) || !body.from || !body.subject || !body.html
        || typeof frozen.body_text !== 'string' || Buffer.byteLength(frozen.body_text) > 12000) {
        throw fault('CHAT_EMAIL_FROZEN_PAYLOAD_INVALID');
    }
    return frozen;
}

async function finishJob(db, job, status, {providerId = null,error = null,retryAt = null,deadlineAt} = {}) {
    const result = await rpc(db,'finish_chat_email_job',{
        p_message_id:job.message_id,p_locked_at:job.locked_at,p_status:status,
        p_provider_id:providerId,p_error:error,p_retry_at:retryAt
    },deadlineAt);
    if (!result) throw Error('CHAT_EMAIL_LEASE_LOST');
    return result;
}

async function processChatEmailJob(db, claimedJob, {
    sendNow = sendResendEmail, now = () => new Date(), deadlineAt
} = {}) {
    let job = {...claimedJob};
    if (job.status === 'sent' || job.sent_at) return {sent:false,skipped:'already_sent'};
    if (job.status === 'needs_review') return {sent:false,needs_review:true};
    if (job.status === 'skipped') return {sent:false,skipped:'skipped'};
    if (!job.message_id || !job.locked_at || job.status !== 'sending') return {sent:false,skipped:'lease_lost'};
    try {
        if (sendNow === sendResendEmail && (!getEnv('RESEND_API_KEY') || !getEnv('RESEND_FROM_EMAIL'))) throw Error('EMAIL_NOT_CONFIGURED');
        let frozen = frozenEnvelope(job);
        if (!frozen) frozen = {version:1,message_id:String(job.message_id),conversation_id:job.conversation_id,
            idempotency_key:`lesson-chat/${job.message_id}`,body_text:JSON.stringify(chatNotificationEmail(job))};
        const previousAttempt = job.first_attempt_at ? new Date(job.first_attempt_at).getTime() : null;
        if (previousAttempt !== null && (!Number.isFinite(previousAttempt) || now().getTime()-previousAttempt>=RETRY_WINDOW_MS || previousAttempt>now().getTime()+60000)) {
            throw fault('CHAT_EMAIL_DELIVERY_UNCERTAIN');
        }
        if (budget(deadlineAt) <= 1500) throw Error('CHAT_EMAIL_BUDGET_EXHAUSTED');
        // The database freezes one envelope before the provider call. A retry
        // uses exactly the same bytes and idempotency key, including after an
        // ambiguous network response or a failed acknowledgement write.
        const prepared = await rpc(db,'prepare_chat_email_job',{
            p_message_id:job.message_id,p_locked_at:job.locked_at,p_payload:frozen
        },deadlineAt);
        if (!prepared || prepared.status !== 'sending' || !prepared.message_id
            || new Date(prepared.locked_at).getTime() !== new Date(job.locked_at).getTime()) throw Error('CHAT_EMAIL_LEASE_LOST');
        job = {...job,...prepared};
        frozen = frozenEnvelope(job);
        if (!frozen || !job.first_attempt_at) throw fault('CHAT_EMAIL_FROZEN_PAYLOAD_INVALID');
        const firstAttempt = new Date(job.first_attempt_at).getTime();
        if (!Number.isFinite(firstAttempt) || now().getTime()-firstAttempt>=RETRY_WINDOW_MS || firstAttempt>now().getTime()+60000) throw fault('CHAT_EMAIL_DELIVERY_UNCERTAIN');
        if (budget(deadlineAt) <= 1000) throw Error('CHAT_EMAIL_BUDGET_EXHAUSTED');
        const sent = await sendNow({bodyText:frozen.body_text,idempotencyKey:frozen.idempotency_key,
            timeoutMs:Math.max(1,Math.min(6500,budget(deadlineAt)-500))});
        if (!sent?.id) throw Error('EMAIL_PROVIDER_ACK_MISSING');
        await finishJob(db,job,'sent',{providerId:String(sent.id).slice(0,200),deadlineAt});
        return {sent:true};
    } catch (error) {
        const code = codeOf(error);
        if (code === 'CHAT_EMAIL_LEASE_LOST') return {sent:false,skipped:'lease_lost'};
        const needsReview = error?.retryable === false;
        const delay = Math.min(60,Math.pow(2,Math.max(0,Number(job.attempts || 1)-1)));
        try {
            await finishJob(db,job,needsReview?'needs_review':'failed',{
                error:code,retryAt:needsReview?null:new Date(now().getTime()+delay*60000).toISOString(),deadlineAt
            });
        } catch (failure) {
            // Lease fencing prevents this worker from overwriting a successor.
            // If no transition succeeded, the claim expires and is retried.
            console.error('chat-message-email: ACK_FAILED');
            return {sent:false,failed:true,error:codeOf(failure)};
        }
        return {sent:false,failed:!needsReview,needs_review:needsReview,error:code};
    }
}

async function processChatEmailJobs(db, {limit = CLAIM_LIMIT,deadlineAt = Date.now()+20000,...options} = {}) {
    const maximum = Math.min(CLAIM_LIMIT,Math.max(1,Number.isInteger(limit)?limit:CLAIM_LIMIT));
    const result = {checked:0,sent:0,failed:0,skipped:0,needs_review:0};
    // Claim one at a time: reaching the invocation budget never strands an
    // untouched batch behind a lease while other workers could deliver it.
    while (result.checked < maximum && budget(deadlineAt)>1500) {
        const jobs = await rpc(db,'claim_chat_email_jobs',{p_limit:1},deadlineAt);
        if (!Array.isArray(jobs)) throw Error('CHAT_EMAIL_CLAIM_INVALID');
        if (!jobs.length) break;
        const job = jobs[0];
        result.checked++;
        const delivered = await processChatEmailJob(db,job,{...options,deadlineAt});
        if (delivered.sent) result.sent++;
        else if (delivered.needs_review) result.needs_review++;
        else if (delivered.failed) result.failed++;
        else result.skipped++;
    }
    return result;
}

module.exports = {RETRY_WINDOW_MS,CLAIM_LIMIT,chatNotificationEmail,processChatEmailJob,processChatEmailJobs};

const { getEnv, getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { response } = require('./_lib/http');
const { processContractSignatureJobs } = require('./_lib/contract-signature-email');
const { latestEvaluation } = require('./_lib/initial-questionnaire-evaluation');
const { questionnaireReady } = require('./_lib/questionnaire-contract-evaluation');
const { questionnaireContractCandidate, completeSavedQuestionnaireAssessment, digitalEvaluationReady } = require('./_lib/digital-starting-evaluation');
const { prepareDigitalContract } = require('./_lib/evaluation-contract-workflow');
const { confirmedTeacherEvaluation } = require('./_lib/teacher-evaluation-pdf');

const RECOVERY_CLAIM = 'claim_saved_questionnaire_contract_recoveries';
const RECOVERY_FINISH = 'finish_saved_questionnaire_contract_recovery';
const PACK_RECOVERY_CLAIM = 'claim_pack_questionnaire_contract_recoveries';
const PACK_RECOVERY_FINISH = 'finish_pack_questionnaire_contract_recovery';
const MINIMUM_PREPARATION_MS = 6500;
const REVIEW_ERRORS = new Set([
    'EVALUATION_PDF_UNAVAILABLE', 'EVALUATION_PDF_CHANGED', 'INVALID_SUBMISSION_DATE',
    'SAVED_QUESTIONNAIRE_CHANGED', 'INVALID_DIGITAL_ASSESSMENT'
]);

function missingRecoveryRpc(error, name) {
    return ['PGRST202', '42883'].includes(error?.code) && String(error.message || error.details || '').includes(name);
}

async function recoveryRpc(db, name, args, deadlineAt) {
    const budget = deadlineAt - Date.now();
    if (budget <= 0) throw Error('SAVED_QUESTIONNAIRE_RECOVERY_BUDGET');
    let query = db.rpc(name, args);
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.min(4000, budget)));
    return query;
}

async function loadClaimedPackEvaluation(db, email, row, deadlineAt) {
    const budget = deadlineAt - Date.now();
    if (budget <= 0) throw Error('SAVED_QUESTIONNAIRE_RECOVERY_BUDGET');
    const evaluationId = row.evaluation_id || row.questionnaire_id;
    if (!evaluationId) return null;
    const emailPattern = email.replace(/[\\%_]/g, '\\$&');
    let query = db.from('student_evaluations').select('*').ilike('student_email', emailPattern)
        .eq('id', evaluationId).maybeSingle();
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.min(4000, budget)));
    const result = await query;
    if (result.error) throw result.error;
    return result.data;
}

async function queueRecoveredPack(db, row, deadlineAt) {
    const result = await recoveryRpc(db, 'queue_recovered_paid_pack_contract', {
        p_pack_requirement_id: row.pack_requirement_id, p_email: row.student_email
    }, deadlineAt);
    if (result.error) throw result.error;
    return { ready: result.data === true, pending: result.data !== true };
}

async function runRecovery(db, { deadlineAt = Date.now() + 13000, load = latestEvaluation, candidateFor = questionnaireContractCandidate,
    complete = completeSavedQuestionnaireAssessment, prepare = prepareDigitalContract,
    pack = false, loadPack = loadClaimedPackEvaluation, queuePack = queueRecoveredPack } = {}) {
    const counts = { prepared: 0, skipped: 0, retry: 0, needs_review: 0 };
    const claim = pack ? PACK_RECOVERY_CLAIM : RECOVERY_CLAIM;
    const finish = pack ? PACK_RECOVERY_FINISH : RECOVERY_FINISH;
    // Claim one row at a time. If generating a PDF takes the full budget,
    // no other dossier loses its turn or waits for a stale lease to expire.
    for (let index = 0; index < 3 && deadlineAt - Date.now() >= MINIMUM_PREPARATION_MS; index++) {
        const claimed = await recoveryRpc(db, claim, { p_limit: 1 }, deadlineAt);
        if (missingRecoveryRpc(claimed.error, claim)) return { ...counts, installed: false };
        if (claimed.error) throw claimed.error;
        const [row] = claimed.data || [];
        if (!row) break;
        let outcome = 'skipped', reason = null;
        try {
            let assessment = pack ? await loadPack(db, row.student_email, row, deadlineAt) : await load(db, row.student_email);
            if (assessment?.source === 'student_questionnaire' && assessment.id === row.questionnaire_id) {
                if (!questionnaireReady(assessment)) {
                    outcome = 'needs_review';
                    reason = 'INVALID_SAVED_QUESTIONNAIRE';
                } else {
                    const candidate = await candidateFor(db, assessment);
                    // A concurrent student request can have completed the
                    // questionnaire between the two reads.
                    const sameCandidate = pack ? candidate?.pack_requirement_id === row.pack_requirement_id : !candidate?.pack_requirement_id;
                    assessment = candidate && sameCandidate
                        ? await complete(db, assessment, candidate) : await load(db, row.student_email);
                }
            }
            const matchesDigital = assessment?.source === 'digital_assessment'
                && (row.evaluation_id ? assessment.id === row.evaluation_id
                    : assessment.questionnaire_data?.questionnaire_id === row.questionnaire_id)
                && (pack || assessment.questionnaire_data?.questionnaire_id === row.questionnaire_id);
            const matchesTeacher = pack && row.evaluation_id && assessment?.id === row.evaluation_id
                && assessment.source === 'teacher_assessment';
            if (matchesDigital || matchesTeacher) {
                if (!(matchesDigital ? digitalEvaluationReady(assessment) : confirmedTeacherEvaluation(assessment))) {
                    outcome = 'needs_review';
                    reason = matchesDigital ? 'INVALID_DIGITAL_ASSESSMENT' : 'VALIDATED_EVALUATION_REQUIRED';
                } else if (deadlineAt - Date.now() >= MINIMUM_PREPARATION_MS) {
                    const result = pack ? await queuePack(db, row, deadlineAt - 1000)
                        : await prepare(db, assessment, { deadlineAt: deadlineAt - 1000 });
                    outcome = result.ready ? 'prepared' : result.needs_review ? 'needs_review' : result.pending ? 'retry' : 'skipped';
                    reason = result.needs_review ? 'MISSING_CONTRACT_DATA' : result.pending ? 'TEMPORARILY_UNAVAILABLE' : null;
                } else {
                    outcome = 'retry';
                    reason = 'PREPARATION_BUDGET';
                }
            }
        } catch (error) {
            reason = [error?.message, error?.code].find(value => REVIEW_ERRORS.has(value)) || 'TEMPORARILY_UNAVAILABLE';
            outcome = REVIEW_ERRORS.has(reason) ? 'needs_review' : 'retry';
        }
        const identity = pack ? { p_pack_requirement_id: row.pack_requirement_id } : { p_questionnaire_id: row.questionnaire_id };
        const finished = await recoveryRpc(db, finish, {
            ...identity, p_lease_token: row.lease_token,
            p_status: outcome, p_error: reason
        }, deadlineAt + 1000);
        if (finished.error) throw finished.error;
        if (finished.data === true) counts[outcome]++;
    }
    return { ...counts, installed: true };
}

function createHandler({
    getDb = getSupabaseAdmin, processQueue = processContractSignatureJobs,
    enabled = () => getEnv('CONTRACT_SIGNATURE_EMAILS_ENABLED') === 'true', prepareWhenDisabled = false,
    recover = null, recoverPack = null
} = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        const mailEnabled = enabled();
        if (!mailEnabled && !prepareWhenDisabled) return response(200, {
            ok: true, active: false, checked: 0, sent: 0, failed: 0, skipped: 0, needs_review: 0
        });
        try {
            const db = getDb();
            const deadlineAt = Date.now() + 20000;
            const startRecovery = (run, errorCode) => run && Promise.resolve().then(() => run(db, { deadlineAt: deadlineAt - 7000 }))
                .catch(error => {
                    console.error('contract-signature-emails:', errorCode, error?.code || '');
                    return { failed: true };
                });
            const recoveryTask = startRecovery(recover, 'SAVED_QUESTIONNAIRE_RECOVERY_FAILED');
            const packRecoveryTask = startRecovery(recoverPack, 'PACK_QUESTIONNAIRE_RECOVERY_FAILED');
            const deliveryTask = Promise.resolve().then(() => processQueue(db, {
                deadlineAt, ...(!mailEnabled ? { prepareOnly: true } : {})
            }));
            const [delivery, recovered, recoveredPack] = await Promise.allSettled([deliveryTask, recoveryTask, packRecoveryTask]);
            if (delivery.status === 'rejected') throw delivery.reason;
            const result = delivery.value;
            const recovery = recovered.value;
            const packRecovery = recoveredPack.value;
            return response(200, { ok: true, active: mailEnabled, ...result, ...(recovery && { recovery }),
                ...(packRecovery && { pack_recovery: packRecovery }) });
        } catch (error) {
            if (!mailEnabled && error?.code === 'PGRST202') return response(200, { ok: true, active: false, checked: 0 });
            console.error('contract-signature-emails: DELIVERY_QUEUE_FAILED');
            return response(500, { ok: false, error: 'CONTRACT_SIGNATURE_QUEUE_FAILED' });
        }
    };
}

exports.handler = createHandler({ prepareWhenDisabled: true, recover: runRecovery,
    recoverPack: (db, options) => runRecovery(db, { ...options, pack: true }) });
exports.config = { schedule: '*/5 * * * *' };
exports._test = { createHandler, runRecovery };

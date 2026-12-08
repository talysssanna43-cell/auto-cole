const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { evaluationStudentEmail } = require('./_lib/evaluation-access');
const initial = require('../../assets/js/evaluation-initial');
const { completeQuestionnaire, evaluationReceipt, latestEvaluation } = require('./_lib/initial-questionnaire-evaluation');
const { digitalEvaluationReady, digitalReceipt, questionnaireContractCandidate, completeSavedQuestionnaireAssessment } = require('./_lib/digital-starting-evaluation');
const { digitalContractStatus, prepareDigitalContract } = require('./_lib/evaluation-contract-workflow');

const { OPTIONS, validateAnswers } = require('./_lib/evaluation-general-answers');

function missingTable(error) { return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error?.code); }

function receipt(record) { return digitalReceipt(record) || evaluationReceipt(record); }

async function priorEvaluation(supabase, email) {
    const official = await latestEvaluation(supabase, email);
    if (official) return official;
    const contract = await supabase.from('student_contracts').select('contract_data')
        .eq('student_email', email).order('created_at', { ascending: false }).limit(20);
    if (contract.error && !missingTable(contract.error)) throw contract.error;
    const prior = (contract.data || []).map((row) => row.contract_data?.evaluation).find((item) =>
        item?.sheet_attached === true && item.date && item.evaluator_name && Number(item.estimated_hours) > 0);
    return prior ? { evaluated_at: prior.date, evaluator_name: prior.evaluator_name,
        method: prior.method || 'Fiche annexée au contrat', recommended_hours: Number(prior.estimated_hours),
        authorization_number: prior.authorization_number || '', authorization_date: prior.authorization_date || '',
        notes: prior.notes || '', answers: Array.isArray(prior.answers) ? prior.answers : [],
        score_total: prior.score_total, score_max: prior.score_max } : null;
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student', 'admin', 'instructor']), supabase);
        const body = event.httpMethod === 'POST' ? parseJsonBody(event) : null;
        if (event.httpMethod === 'POST' && session.app_role !== 'student'
            && !(session.app_role === 'admin' && body?.action === 'prepare_existing')) return response(403, { ok: false, error: 'FORBIDDEN' });
        const email = await evaluationStudentEmail(supabase, session, event.queryStringParameters || {});
        const reference = `evaluation-depart:${email}`;
        if (event.httpMethod === 'GET') {
            const [intake, prior] = await Promise.all([
                supabase.from('support_tickets').select('created_at,metadata').eq('source_reference', reference).eq('user_email', email).maybeSingle(),
                priorEvaluation(supabase, email)
            ]);
            if (intake.error) throw intake.error;
            // GET stays strictly read-only. A separate authenticated POST can
            // prepare a legacy submitted sheet without asking for reentry.
            const official = prior;
            const answers = validateAnswers(intake.data?.metadata?.evaluation_answers);
            const digital = digitalEvaluationReady(official);
            const canPrepareContract = !digital && session.app_role === 'student' && Boolean(await questionnaireContractCandidate(supabase, official));
            return response(200, { ok: true, evaluation: receipt(official) || (!official && intake.data ? {
                submittedAt: intake.data.created_at, answers: intake.data.metadata?.evaluation_answers || {},
                initialEstimate: initial.calculate(intake.data.metadata?.evaluation_answers), pdfReady: false
            } : null), officialEvaluation: official, needsPdfPreparation: !official && Boolean(answers), canPrepareContract,
                ...(digital ? { contractPreparation: await readDigitalContractStatus(supabase, official) } : {}) });
        }
        const existing = await priorEvaluation(supabase, email);
        if (body?.action === 'prepare_contract' || digitalEvaluationReady(existing)) {
            if (!existing) return response(409, { ok: false, error: 'DIGITAL_EVALUATION_REQUIRED' });
            return respondDigital(supabase, existing, 200);
        }
        if (existing) {
            if (session.app_role === 'student') return respondDigital(supabase, existing, 200);
            return response(200, { ok: true, evaluation: receipt(existing), officialEvaluation: existing });
        }
        const intake = await supabase.from('support_tickets').select('created_at,metadata').eq('source_reference', reference).eq('user_email', email).maybeSingle();
        if (intake.error) throw intake.error;
        if ((session.app_role === 'admin' || body?.action === 'prepare_existing') && !validateAnswers(intake.data?.metadata?.evaluation_answers)) return response(403, { ok: false, error: 'EXISTING_QUESTIONNAIRE_REQUIRED' });
        const answers = validateAnswers(intake.data?.metadata?.evaluation_answers || body?.answers);
        if (!answers) return response(400, { ok: false, error: 'INVALID_ANSWERS' });
        const official = await completeQuestionnaire(supabase, email, answers,
            intake.data ? { submittedAt: intake.data.created_at } : {});
        if (session.app_role === 'student') return respondDigital(supabase, official, 201);
        return response(201, { ok: true, evaluation: receipt(official), officialEvaluation: official });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const invalid = ['INVALID_STUDENT', 'SLOT_REQUIRED', 'INVALID_ANSWERS'];
        const status = error.message === 'FORBIDDEN' ? 403 : invalid.includes(error.message) ? 400 : authErrors.includes(error.message) ? 401 : 500;
        console.error('student-evaluation-intake:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : status === 403 ? 'FORBIDDEN' : status === 400 ? error.message : 'EVALUATION_SAVE_FAILED' });
    }
};

async function readDigitalContractStatus(db, record) {
    try {
        return await digitalContractStatus(db, record);
    } catch (error) {
        console.error('digital contract status:', error.code || error.message);
        return { ready: false, pending: true, reason: 'temporarily_unavailable' };
    }
}

async function respondDigital(db, record, status) {
    const deadlineAt = Date.now() + 12000;
    let contractPreparation;
    try {
        const candidate = await questionnaireContractCandidate(db, record);
        if (candidate) record = await completeSavedQuestionnaireAssessment(db, record, candidate);
        contractPreparation = digitalEvaluationReady(record)
            ? await prepareDigitalContract(db, record, { deadlineAt })
            : { ready: false, pending: false, reason: 'not_eligible' };
    } catch (error) {
        console.error('preparing contract from saved questionnaire:', error.code || error.message);
        contractPreparation = { ready: false, pending: true, reason: 'temporarily_unavailable' };
    }
    return response(status, { ok: true, evaluation: receipt(record), officialEvaluation: record, contractPreparation });
}

exports._test = { validateAnswers, OPTIONS, priorEvaluation };

const crypto = require('node:crypto');
const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { buildContractPdf, validateContractData } = require('./_lib/contract-pdf');
const { isClassicContractSwitch } = require('./_lib/classic-contract-switch-document');

function enabled() { return getEnv('CONTRACT_ONLINE_ACCEPTANCE_ENABLED') === 'true' || getEnv('STUDENT_CONTRACT_WORKFLOW_ENABLED') === 'true'; }
function email(value) { return String(value || '').trim().toLowerCase(); }
function normalizedName(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}
function sameEvaluationAnswers(left, right) {
    const normalize = (answers) => Array.isArray(answers) ? answers.map((answer) => ({
        category: String(answer.category || '').trim(),
        question: String(answer.question || '').trim(),
        score: answer.score === null ? null : Number(answer.score)
    })) : [];
    return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}
function isAdult(birthDate, today) {
    const birth = new Date(`${String(birthDate || '').slice(0, 10)}T12:00:00Z`);
    const date = new Date(`${today}T12:00:00Z`);
    if (Number.isNaN(birth.getTime())) return false;
    let years = date.getUTCFullYear() - birth.getUTCFullYear();
    if (date.getUTCMonth() < birth.getUTCMonth()
        || (date.getUTCMonth() === birth.getUTCMonth() && date.getUTCDate() < birth.getUTCDate())) years -= 1;
    return years >= 18;
}
function parisDate(instant) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant));
    const part = (type) => parts.find((item) => item.type === type)?.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
}
function addMonths(date, count) {
    const value = new Date(`${date}T12:00:00Z`);
    const originalDay = value.getUTCDate();
    value.setUTCDate(1);
    value.setUTCMonth(value.getUTCMonth() + Number(count));
    const lastDay = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
    value.setUTCDate(Math.min(originalDay, lastDay));
    return value.toISOString().slice(0, 10);
}

async function decide(supabase, session, body, now = new Date().toISOString(), enforceSettings = false) {
    const id = String(body?.contract_id || '');
    const decision = String(body?.decision || '');
    if (!/^[a-f0-9-]{36}$/i.test(id) || !['accepted', 'declined'].includes(decision) || body.confirmed !== true) {
        return response(400, { ok: false, error: 'INVALID_DECISION' });
    }
    const result = await supabase.from('student_contracts').select('*').eq('id', id)
        .ilike('student_email', email(session.email).replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (result.error) throw result.error;
    const row = result.data;
    if (!row) return response(404, { ok: false, error: 'CONTRACT_NOT_FOUND' });
    if (enforceSettings && row.contract_data?.document?.manually_attributed !== true && row.contract_data?.document?.student_registration !== true
        && !require('./_lib/digital-starting-evaluation').isDigitalAssessmentContract(row.contract_data)
        && !isClassicContractSwitch(row) && !enabled()) {
        const settings = await supabase.from('contract_workflow_settings').select('enabled').eq('id','main').maybeSingle();
        if (settings.error || settings.data?.enabled !== true) return response(503, { ok: false, error: 'CONTRACT_ACCEPTANCE_NOT_ACTIVE' });
    }
    if (row.evaluation_id) return require('./_lib/managed-contract-signature').signManagedContract(supabase, session, body, row, now);
    // Automatic sealing requires the immutable managed PDF and its explicit school-stamp target.
    // A historical layout is never regenerated and silently presented as the same signed document.
    if (decision === 'accepted' && await require('./_lib/contract-school-stamp-policy').loadSchoolStampPolicy(supabase, now)) {
        return response(409, { ok: false, error: 'CONTRACT_REISSUE_REQUIRED' });
    }
    if (row.status !== 'available' || !row.storage_path || !row.contract_data) {
        return response(409, { ok: false, error: 'CONTRACT_NOT_ELIGIBLE' });
    }
    const data = row.contract_data;
    if (email(data.student?.email) !== email(session.email)
        || data.document?.remote_contract !== true
        || !Array.isArray(data.evaluation?.answers) || !data.evaluation.answers.length
        || validateContractData(data).length) {
        return response(409, { ok: false, error: 'CONTRACT_NOT_READY' });
    }
    const evaluation = await supabase.from('student_evaluations').select('evaluated_at,answers')
        .ilike('student_email', email(session.email).replace(/[\\%_]/g, '\\$&'))
        .eq('evaluated_at', data.evaluation.date).limit(1).maybeSingle();
    if (evaluation.error) throw evaluation.error;
    if (!Array.isArray(evaluation.data?.answers) || !evaluation.data.answers.length
        || !sameEvaluationAnswers(data.evaluation.answers, evaluation.data.answers)) {
        return response(409, { ok: false, error: 'EVALUATION_REQUIRED' });
    }
    const file = await supabase.storage.from('student-contracts').download(row.storage_path);
    if (file.error || !file.data) throw file.error || new Error('CONTRACT_PDF_UNAVAILABLE');
    const originalPdf = Buffer.from(await file.data.arrayBuffer());
    const hash = crypto.createHash('sha256').update(originalPdf).digest('hex');
    const today = parisDate(now);
    const fullName = `${data.student.first_name} ${data.student.last_name}`.trim();
    if (decision === 'accepted') {
        if (!isAdult(data.student.birth_date, today)) return response(409, { ok: false, error: 'LEGAL_REPRESENTATIVE_REQUIRED' });
        if (normalizedName(body.full_name) !== normalizedName(fullName)) return response(400, { ok: false, error: 'NAME_MISMATCH' });
    }

    let signedPdfPath = null;
    if (decision === 'accepted') {
        const finalized = structuredClone(data);
        finalized.document.signing_date = today;
        finalized.document.online_acceptance = { full_name: fullName, decided_at: now, original_pdf_sha256: hash };
        finalized.training.start_date = today;
        finalized.training.end_date = addMonths(today, finalized.training.duration_months);
        if (validateContractData(finalized).length) return response(409, { ok: false, error: 'CONTRACT_NOT_READY' });
        const signedPdf = await buildContractPdf(finalized, { draft: false });
        signedPdfPath = row.storage_path.replace(/\.pdf$/i, '-accepted.pdf');
        const uploaded = await supabase.storage.from('student-contracts').upload(signedPdfPath, signedPdf, {
            contentType: 'application/pdf', upsert: false
        });
        if (uploaded.error) throw uploaded.error;
    }
    const record = {
        contract_id: row.id, student_email: email(session.email), decision,
        full_name: decision === 'accepted' ? fullName : null, pdf_sha256: hash,
        signed_pdf_path: signedPdfPath, decided_at: now,
        evidence: {
            account_email: email(session.email), contract_reference: row.contract_reference,
            evaluation_date: data.evaluation.date, confirmation_version: 1,
            user_agent: String(body.user_agent || '').slice(0, 255)
        }
    };
    const inserted = await supabase.from('student_contract_decisions').insert(record).select('id').single();
    if (inserted.error) {
        if (signedPdfPath) await supabase.storage.from('student-contracts').remove([signedPdfPath]);
        if (inserted.error.code === '23505') return response(409, { ok: false, error: 'ALREADY_DECIDED' });
        throw inserted.error;
    }
    return response(201, { ok: true, decision, decided_at: now, refund_review_requested: decision === 'declined' });
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student']), supabase);
        const body = parseJsonBody(event);
        return await decide(supabase, session, body && {
            ...body, user_agent: event.headers?.['user-agent'] || event.headers?.['User-Agent'] || ''
        }, undefined, true);
    } catch (error) {
        if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message)) {
            return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        }
        console.error('student-contract-decision:', error.code || error.message);
        return response(500, { ok: false, error: 'CONTRACT_DECISION_FAILED' });
    }
};

exports._test = { addMonths, decide, isAdult, normalizedName, parisDate };

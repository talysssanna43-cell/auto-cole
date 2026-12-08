const crypto = require('node:crypto');
const initial = require('../../../assets/js/evaluation-initial');
const { validateAnswers } = require('./evaluation-general-answers');
const { buildInitialEvaluationPdf } = require('./initial-evaluation-pdf');
const BUCKET = 'student-initial-evaluations';
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function missingTable(error) { return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error?.code); }
async function latestEvaluation(db, email) {
    const emailPattern = email.replace(/[\\%_]/g, '\\$&');
    const result = await db.from('student_evaluations').select('*').ilike('student_email', emailPattern)
        .order('evaluated_at', { ascending: false }).order('created_at', { ascending: false })
        .order('id', { ascending: false }).limit(1).maybeSingle();
    if (result.error && !missingTable(result.error)) throw result.error;
    return result.data || null;
}
function buildSnapshot(answers, submittedAt, studentName) {
    const validated = validateAnswers(answers);
    if (!validated || !Number.isFinite(Date.parse(submittedAt))) throw new Error('INVALID_ANSWERS');
    const estimate = initial.calculate(validated);
    const details = initial.details(validated);
    if (details.reduce((sum, row) => sum + row.score, 0) !== estimate.score) throw new Error('EVALUATION_SCORE_MISMATCH');
    return { version: initial.version, rubric_version: estimate.version, submitted_at: submittedAt,
        student_name: String(studentName || '').trim(), answers: validated, estimate, details };
}
function evaluationReceipt(record) {
    if (record?.source !== 'student_questionnaire') return null;
    return { provisional: true, submittedAt: record.questionnaire_data.submitted_at, answers: record.questionnaire_data.answers,
        initialEstimate: record.questionnaire_data.estimate, pdfReady: Boolean(record.pdf_ready_at && record.pdf_storage_path && record.pdf_sha256) };
}
async function completeQuestionnaire(db, email, answers, { submittedAt = new Date().toISOString() } = {}) {
    const existing = await latestEvaluation(db, email);
    if (existing) return existing;
    const profile = await db.from('users').select('id,prenom,nom,email').ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (profile.error) throw profile.error;
    if (!profile.data) throw new Error('STUDENT_NOT_FOUND');
    const snapshot = buildSnapshot(answers, submittedAt, [profile.data.prenom, profile.data.nom].filter(Boolean).join(' '));
    const id = crypto.randomUUID();
    const pdf = await buildInitialEvaluationPdf({ id, studentEmail: email, studentName: snapshot.student_name, snapshot });
    const storagePath = `students/${sha256(email).slice(0, 24)}/${id}.pdf`;
    const preferred = snapshot.estimate.ranges[snapshot.estimate.transmission] || snapshot.estimate.ranges.manual;
    const record = { id, source: 'student_questionnaire', evaluated_at: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(submittedAt)),
        method: 'Questionnaire initial en ligne', transmission: snapshot.estimate.transmission === 'auto' ? 'automatic' : 'manual',
        answers: snapshot.details, score_total: snapshot.estimate.score, score_max: 11, recommended_hours: preferred.maxHours,
        questionnaire_data: snapshot, questionnaire_source_reference: `evaluation-depart:${email}`,
        pdf_storage_path: storagePath, pdf_sha256: sha256(pdf), pdf_ready_at: new Date().toISOString() };
    return persistEvaluation(db, 'complete_student_initial_questionnaire', email, record, pdf);
}
async function persistEvaluation(db, action, email, record, pdf) {
    const storage = db.storage.from(BUCKET);
    const storagePath = record.pdf_storage_path;
    const upload = await storage.upload(storagePath, pdf, { contentType: 'application/pdf', upsert: false });
    if (upload.error) throw upload.error;
    let saved;
    try { saved = await db.rpc(action, { p_email: email, p_record: record }); }
    catch (error) { throw Object.assign(new Error('EVALUATION_SAVE_UNCONFIRMED'), { cause: error }); }
    if (saved.error) {
        // An explicit validation/constraint failure rolled back the transaction.
        // A connection loss or gateway timeout can happen after COMMIT: never
        // delete a PDF that the successfully saved evaluation may already use.
        const knownRollback = /^(?:22|23|42)[0-9A-Z]{3}$/.test(saved.error.code || '')
            || ['P0001', '40001', '40P01', 'PGRST202', 'PGRST204'].includes(saved.error.code);
        if (knownRollback) { await storage.remove([storagePath]); throw saved.error; }
        throw Object.assign(new Error('EVALUATION_SAVE_UNCONFIRMED'), { cause: saved.error });
    }
    const official = Array.isArray(saved.data) ? saved.data[0] : saved.data;
    if (!official?.id) throw new Error('EVALUATION_SAVE_UNCONFIRMED');
    if (official.pdf_storage_path !== storagePath) await storage.remove([storagePath]);
    return official;
}
async function readInitialEvaluationPdf(db, record) {
    if (!['student_questionnaire', 'digital_assessment'].includes(record?.source) || !record.pdf_ready_at || !record.pdf_storage_path || !/^[0-9a-f]{64}$/.test(record.pdf_sha256 || '')) throw new Error('EVALUATION_PDF_UNAVAILABLE');
    const result = await db.storage.from(BUCKET).download(record.pdf_storage_path);
    if (result.error) throw result.error;
    const bytes = Buffer.isBuffer(result.data) ? result.data : Buffer.from(await result.data.arrayBuffer());
    if (sha256(bytes) !== record.pdf_sha256) throw new Error('EVALUATION_PDF_CHANGED');
    return bytes;
}
module.exports = { BUCKET, buildSnapshot, completeQuestionnaire, persistEvaluation, evaluationReceipt, latestEvaluation, readInitialEvaluationPdf, sha256 };

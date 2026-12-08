const crypto = require('node:crypto');
const initial = require('../../../assets/js/evaluation-initial');
const { validateAnswers } = require('./evaluation-general-answers');
const { latestEvaluation, sha256, persistEvaluation, readInitialEvaluationPdf } = require('./initial-questionnaire-evaluation');
const { parisDate, read } = require('./contract-workflow-common');
const { questionnaireReady } = require('./questionnaire-contract-evaluation');
const { QUESTIONNAIRE_METHOD, QUESTIONNAIRE_VERSION, QUESTIONNAIRE_RUBRIC, validQuestionnaireDetails } = require('./digital-evaluation-pdf-data');

const VERSION = 'breteuil-digital-v1';
const SOURCE = 'digital_assessment';
const METHOD = 'Évaluation initiale numérique';
const ORGANIZATION = 'Auto-École Breteuil';

const exercises = [
    {
        id: 'direction', category: 'Commandes',
        title: 'Quelle commande permet de diriger la voiture ?',
        options: [['pedal', 'La pédale d’accélérateur'], ['wheel', 'Le volant'], ['lever', 'Le levier de vitesses']],
        correct: 'wheel'
    },
    {
        id: 'brakes', category: 'Commandes',
        title: 'Quelle commande utilises-tu pour ralentir normalement une voiture en mouvement ?',
        options: [['brake', 'La pédale de frein'], ['accelerator', 'La pédale d’accélérateur'], ['indicator', 'Le clignotant']],
        correct: 'brake'
    },
    {
        id: 'speed', category: 'Commandes',
        title: 'Quel instrument indique la vitesse à laquelle tu roules ?',
        options: [['tachometer', 'Le compte-tours'], ['speedometer', 'Le compteur de vitesse'], ['fuel', 'La jauge de carburant']],
        correct: 'speedometer'
    },
    {
        id: 'signal', category: 'Commandes',
        title: 'Quelle commande indique aux autres usagers ton intention de tourner à gauche ?',
        options: [['horn', 'L’avertisseur sonore'], ['left', 'Le clignotant gauche'], ['hazard', 'Les feux de détresse']],
        correct: 'left'
    },
    {
        id: 'blind-spot', category: 'Observation',
        title: 'Tu vas changer de voie. Quel contrôle permet de repérer un véhicule invisible dans tes rétroviseurs ?',
        options: [['forward', 'Regarder devant soi'], ['mirror', 'Recontrôler seulement le rétroviseur intérieur'], ['side', 'Contrôler l’angle mort du côté concerné']],
        correct: 'side'
    },
    {
        id: 'wet', category: 'Anticipation',
        title: 'La route est mouillée. Comment adaptes-tu la distance avec le véhicule devant toi ?',
        options: [['more', 'Je l’augmente'], ['same', 'Je garde la même distance'], ['less', 'Je la réduis']],
        correct: 'more'
    }
];

function publicExercises() {
    return exercises.map(({ id, title, options }) => ({
        id, title, options: [...options, ['unknown', 'Je ne sais pas']].map(([optionId, label]) => ({ id: optionId, label }))
    }));
}

function assess(answers, exerciseAnswers, requestedTransmission) {
    const declared = validateAnswers(answers);
    if (!declared) throw new Error('INVALID_ANSWERS');
    const results = publicExercises().map(({ id, title, options }, index) => {
        const exercise = exercises[index];
        const selected = options.find(option => option.id === exerciseAnswers?.[id]);
        if (!selected) throw new Error('INVALID_EXERCISE_ANSWERS');
        return {
            id, category: exercise.category, question: title, response: selected.label,
            expected: options.find(option => option.id === exercise.correct).label,
            score: Number(selected.id === exercise.correct), points: 1, scoring_rule: 'Un point par réponse correcte.'
        };
    });
    // Keep the existing duration bands. The vehicle-controls point now comes from
    // the scored controls exercises, never from a student's self-rating.
    const controls = results.filter(result => result.category === 'Commandes').every(result => result.score === 1);
    const transmission = requestedTransmission || (declared.transmission === 'auto' ? 'auto' : 'manual');
    const estimate = initial.calculate({ ...declared, transmission, vehicleControls: controls ? 'yes' : 'no' });
    const recommendedHours = estimate.ranges[transmission].maxHours;
    return {
        answers: declared, details: results, estimate, recommended_hours: recommendedHours,
        exercises: { score: results.reduce((sum, result) => sum + result.score, 0), total: results.length, results }
    };
}

function digitalEvaluationReady(record, now = new Date()) {
    const snapshot = record?.questionnaire_data;
    const metadataReady = record?.id && record.source === SOURCE
        && /^\d{4}-\d{2}-\d{2}$/.test(record.evaluated_at) && record.evaluated_at <= parisDate(now)
        && ['manual', 'automatic'].includes(record.transmission)
        && Number(record.recommended_hours) >= (record.transmission === 'automatic' ? 13 : 20)
        && Number(record.recommended_hours) <= 60
        && Number.isFinite(Date.parse(record.pdf_ready_at)) && record.pdf_storage_path
        && /^[a-f0-9]{64}$/.test(record.pdf_sha256 || '');
    if (!metadataReady) return false;
    if (snapshot?.version === QUESTIONNAIRE_VERSION) return record.method === QUESTIONNAIRE_METHOD
        && snapshot.rubric_version === QUESTIONNAIRE_RUBRIC && Boolean(snapshot.questionnaire_id)
        && record.score_max === 11 && validQuestionnaireDetails(record.score_total, record.answers);
    return snapshot?.version === VERSION && record.answers?.length === exercises.length && snapshot.exercises?.total === exercises.length
        && Number.isInteger(snapshot.exercises.score) && snapshot.exercises.score >= 0 && snapshot.exercises.score <= exercises.length;
}

function contractEvaluation(record) {
    if (record?.source !== SOURCE) return null;
    if (!digitalEvaluationReady(record)) throw new Error('INITIAL_EVALUATION_PDF_REQUIRED');
    return {
        source: SOURCE, rubric_version: record.questionnaire_data.rubric_version || VERSION, date: record.evaluated_at,
        method: record.questionnaire_data.version === QUESTIONNAIRE_VERSION ? QUESTIONNAIRE_METHOD : METHOD,
        evaluator_name: ORGANIZATION, estimated_hours: String(record.recommended_hours),
        score_total: record.score_total, score_max: record.score_max, answers: record.answers,
        initial_pdf_sha256: record.pdf_sha256, initial_pdf_storage_path: record.pdf_storage_path,
        initial_pdf_ready_at: record.pdf_ready_at, sheet_attached: true
    };
}

async function questionnaireContractCandidate(db, record) {
    if (!questionnaireReady(record)) return null;
    const name = 'student_questionnaire_contract_candidate';
    const args = { p_email: record.student_email, p_evaluation_id: record.id };
    const missingCandidate = error => ['PGRST202', '42883'].includes(error?.code)
        && /\bstudent_questionnaire_contract_candidate\s*\(/i.test(String(error.message || ''));
    let result = await db.rpc(name, { ...args, p_include_paid_pack: true });
    // Serve initial registrations while the paid-pack overload is pending.
    if (missingCandidate(result.error)
        && /\bp_include_paid_pack\b|student_questionnaire_contract_candidate\(\s*text\s*,\s*uuid\s*,\s*(?:bool|boolean)\s*\)/i
            .test([result.error.message, result.error.details].filter(Boolean).join(' '))) {
        result = await db.rpc(name, args);
    }
    // Before either overload exists, keep the already saved questionnaire.
    if (missingCandidate(result.error)) return null;
    return read(result);
}

async function completeSavedQuestionnaireAssessment(db, record, candidate, now = new Date()) {
    if (!candidate || !['manual', 'auto'].includes(candidate.transmission) || !questionnaireReady(record)) return record;
    const email = record.student_email;
    const source = record.questionnaire_data;
    const submitted = new Date(source.submitted_at);
    if (!Number.isFinite(submitted.getTime()) || submitted > now) throw new Error('INVALID_SUBMISSION_DATE');
    await readInitialEvaluationPdf(db, record);
    const estimate = initial.calculate({ ...source.answers, transmission: candidate.transmission });
    const id = crypto.randomUUID();
    const snapshot = {
        version: QUESTIONNAIRE_VERSION, rubric_version: QUESTIONNAIRE_RUBRIC, questionnaire_id: record.id,
        ...(candidate.pack_requirement_id ? { pack_requirement_id: candidate.pack_requirement_id } : {}),
        answers: source.answers, details: source.details, estimate,
        recommended_hours: estimate.ranges[candidate.transmission].maxHours,
        method: QUESTIONNAIRE_METHOD, submitted_at: source.submitted_at, student_name: source.student_name
    };
    const pdf = await require('./initial-evaluation-pdf').buildDigitalAssessmentPdf({ studentEmail: email, studentName: snapshot.student_name, snapshot });
    const assessment = {
        id, source: SOURCE, method: QUESTIONNAIRE_METHOD,
        transmission: candidate.transmission === 'auto' ? 'automatic' : 'manual',
        answers: snapshot.details, score_total: estimate.score, score_max: 11, recommended_hours: snapshot.recommended_hours,
        questionnaire_data: snapshot, pdf_storage_path: `students/${sha256(email).slice(0, 24)}/${id}.pdf`,
        pdf_sha256: sha256(pdf), pdf_ready_at: now.toISOString()
    };
    return persistEvaluation(db, 'complete_saved_student_questionnaire_assessment', email, assessment, pdf);
}

async function attachDigitalEvaluationPdf(db, pdf, evaluation) {
    const evaluationPdf = await readInitialEvaluationPdf(db, evaluation);
    const document = await require('pdf-lib').PDFDocument.load(pdf);
    await document.attach(evaluationPdf, 'Evaluation_initiale_Breteuil.pdf', {
        mimeType: 'application/pdf', description: 'Fiche d’évaluation initiale numérique'
    });
    return Buffer.from(await document.save());
}

function isDigitalAssessmentContract(data) {
    return data?.document?.digital_assessment_contract === true
        && data.document.signature_channel === 'online' && data.evaluation?.source === SOURCE;
}

function digitalReceipt(record) {
    if (!digitalEvaluationReady(record)) return null;
    const snapshot = record.questionnaire_data;
    return {
        provisional: false, submittedAt: snapshot.submitted_at, answers: snapshot.answers, pdfReady: true,
        assessment: { recommendedHours: Number(record.recommended_hours), score: record.score_total,
            total: record.score_max, transmission: record.transmission }
    };
}

async function completeDigitalEvaluation(db, email, answers, exerciseAnswers, now = new Date()) {
    const existing = await latestEvaluation(db, email);
    if (existing && existing.source !== 'student_questionnaire') return existing;
    const profile = await read(db.from('users').select('prenom,nom,transmission_type')
        .ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle());
    if (!profile) throw new Error('STUDENT_NOT_FOUND');
    const preferred = profile.transmission_type === 'manual' ? 'manual'
        : ['auto', 'automatic'].includes(profile.transmission_type) ? 'auto' : null;
    const validated = assess(existing?.questionnaire_data?.answers || answers, exerciseAnswers, preferred);
    const studentName = [profile.prenom, profile.nom].filter(Boolean).join(' ');
    const id = crypto.randomUUID();
    const snapshot = {
        ...validated, version: VERSION, rubric_version: VERSION, method: METHOD, submitted_at: now.toISOString(),
        student_name: studentName
    };
    const pdf = await require('./initial-evaluation-pdf').buildDigitalAssessmentPdf({ id, studentEmail: email, studentName, snapshot });
    const path = `students/${sha256(email).slice(0, 24)}/${id}.pdf`;
    const record = {
        id, source: SOURCE, evaluated_at: parisDate(now), method: METHOD, evaluator_name: ORGANIZATION,
        transmission: snapshot.estimate.transmission === 'auto' ? 'automatic' : 'manual',
        answers: snapshot.details, score_total: snapshot.exercises.score, score_max: snapshot.exercises.total,
        recommended_hours: snapshot.recommended_hours, questionnaire_data: snapshot,
        pdf_storage_path: path, pdf_sha256: sha256(pdf), pdf_ready_at: now.toISOString()
    };
    return persistEvaluation(db, 'complete_student_digital_assessment', email, record, pdf);
}

module.exports = {
    SOURCE, publicExercises, digitalEvaluationReady, contractEvaluation, isDigitalAssessmentContract,
    digitalReceipt, completeDigitalEvaluation, questionnaireContractCandidate, completeSavedQuestionnaireAssessment, attachDigitalEvaluationPdf,
    _test: { assess }
};

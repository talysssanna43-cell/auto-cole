'use strict';

const { latestEvaluation } = require('./initial-questionnaire-evaluation');
const { questionnaireReady } = require('./questionnaire-contract-evaluation');
const { validateAnswers } = require('./evaluation-general-answers');
const { parisDate } = require('./contract-workflow-common');
const { confirmedTeacherEvaluation } = require('./teacher-evaluation-pdf');
const { digitalEvaluationReady, questionnaireContractCandidate } = require('./digital-starting-evaluation');

function buildAdminWorkflow({ email, official = null, intake = null, contracts = [], gate, now = new Date(), preparesFromQuestionnaire = false }) {
    const submitted = Boolean(validateAnswers(intake?.metadata?.evaluation_answers));
    const questionnaire = official?.source === 'student_questionnaire';
    const dated = Boolean(official?.id && official.evaluated_at && official.evaluated_at <= parisDate(now));
    const digital = digitalEvaluationReady(official, now);
    const pdfReady = questionnaire ? dated && questionnaireReady(official) : digital || confirmedTeacherEvaluation(official, now);
    const evaluated = dated && !questionnaire && pdfReady;
    const enabled = digital || preparesFromQuestionnaire || gate.reason !== 'workflow_inactive';
    const current = contracts.find(row => row.evaluation_id === official?.id) || null;
    const canContinue = evaluated && !digital && (!current || current.internal_funding_draft || current.signature_channel === 'verified_copy' && current.status !== 'signed_copy');
    const complete = ['fully_signed', 'signed_copy'].includes(current?.status);
    const state = complete ? 'contract_complete'
        : current ? 'contract_available'
        : questionnaire && pdfReady ? (preparesFromQuestionnaire ? 'contract_preparing' : 'evaluation_submitted')
        : !evaluated && (submitted || questionnaire) ? 'evaluation_pdf_required'
        : !evaluated ? 'evaluation_required'
        : !enabled ? 'workflow_inactive'
        : digital || gate.reason === 'contract_preparing' ? 'contract_preparing' : 'contract_ready';
    const messages = {
        evaluation_required: 'L’élève peut compléter son évaluation de départ depuis son espace.',
        evaluation_submitted: 'Les réponses de l’élève et la fiche PDF sont disponibles.',
        evaluation_pdf_required: 'Le questionnaire est enregistré. Sa fiche PDF reste à préparer ou à vérifier.',
        workflow_inactive: 'L’évaluation est disponible. La préparation automatique des contrats est désactivée.',
        contract_ready: 'L’évaluation est disponible. Le contrat peut être préparé.',
        contract_preparing: preparesFromQuestionnaire ? 'Le contrat se prépare automatiquement à l’ouverture de la fiche ou de « Mon contrat » dans l’espace élève.'
            : 'L’évaluation est disponible. Le contrat est en préparation.',
        contract_available: current?.internal_funding_draft ? 'Le projet de dossier est prêt. Vérifie les pièces du financeur.'
            : current?.signature_channel === 'verified_copy' ? 'Le document est prêt. Dépose la copie après la signature des parties.'
            : current?.status === 'awaiting_representative' ? 'L’élève a signé. Le représentant légal doit maintenant signer.' : 'Le contrat est disponible pour la suite des signatures.',
        contract_complete: current?.status === 'signed_copy' ? 'La copie signée du dossier est disponible.' : 'Le contrat est signé par l’élève et l’auto-école.'
    };
    return {
        enabled,
        state,
        stage: state,
        message: messages[state],
        evaluation: {
            id: official?.id || null,
            source: official?.source || (submitted ? 'submitted_questionnaire' : null),
            submitted_at: official?.questionnaire_data?.submitted_at || (submitted ? intake.created_at : null),
            evaluated_at: official?.evaluated_at || null,
            pdf_ready: pdfReady,
            pdfReady,
            pdf_url: pdfReady ? `/.netlify/functions/student-evaluation-pdf?student=${encodeURIComponent(email)}` : null,
            pdf_sha256: pdfReady ? official.pdf_sha256 : null,
            can_prepare: submitted && !official,
            needsPdfPreparation: submitted && !official,
            provisional: Boolean((submitted || questionnaire) && !evaluated),
            pdf_kind: pdfReady ? (questionnaire || digital ? 'persisted' : 'generated_from_confirmed_record') : null,
            confirmed: evaluated
        },
        contract_id: current?.id || null,
        needs_review: Boolean(official && !evaluated),
        can_prepare_contract: canContinue,
        prepare_contract_url: canContinue
            ? `admin-contracts.html?student=${encodeURIComponent(email)}&tab=prepare#viewPrepare` : null
    };
}

async function adminContractState(db, email, contracts, gate, now = new Date()) {
    const [official, intakeResult] = await Promise.all([
        latestEvaluation(db, email),
        db.from('support_tickets').select('created_at,metadata')
            .eq('source_reference', `evaluation-depart:${email}`).eq('user_email', email).maybeSingle()
    ]);
    if (intakeResult.error) throw intakeResult.error;
    const preparesFromQuestionnaire = questionnaireReady(official) && Boolean(await questionnaireContractCandidate(db, official));
    return buildAdminWorkflow({ email, official, intake: intakeResult.data, contracts, gate, now, preparesFromQuestionnaire });
}

module.exports = { adminContractState, buildAdminWorkflow };

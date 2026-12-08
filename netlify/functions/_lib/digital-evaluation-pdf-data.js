const DIGITAL_SOURCE = 'digital_assessment';
const EXERCISES_NOTE = 'Le résultat correspond à des exercices réalisés et corrigés en ligne. Le volume de formation est une prévision et peut évoluer selon la progression constatée en conduite.';
const QUESTIONNAIRE_METHOD = 'Évaluation initiale en ligne par questionnaire déclaratif';
const QUESTIONNAIRE_VERSION = 'breteuil-digital-questionnaire-v1';
const QUESTIONNAIRE_RUBRIC = 'breteuil-declaratif-v1';
const QUESTIONNAIRE_NOTE = 'Estimation calculée d’après les réponses déclarées par l’élève. Le volume prévisionnel peut évoluer selon la progression constatée en conduite.';

function validQuestionnaireDetails(score, details) {
    return Number.isInteger(score) && Array.isArray(details) && details.length === 18
        && details.every(result => [result?.id, result?.question, result?.response, result?.scoring_rule].every(value => typeof value === 'string' && value.trim())
            && Number.isInteger(result.score))
        && new Set(details.map(result => result.id)).size === 18
        && details.reduce((total, result) => total + result.score, 0) === score;
}

function validDigitalExercises(exercises) {
    const { score, total, results } = exercises || {};
    if (!Number.isInteger(score) || !Number.isInteger(total) || total <= 0 || score < 0 || score > total
        || !Array.isArray(results) || !results.length) return false;
    let sum = 0;
    let maximum = 0;
    for (const result of results) {
        if (![result?.question, result?.response, result?.expected].every(value => typeof value === 'string' && value.trim())
            || !Number.isInteger(result.score) || !Number.isInteger(result.points)
            || result.score < 0 || result.points <= 0 || result.score > result.points) return false;
        sum += result.score;
        maximum += result.points;
    }
    return sum === score && maximum === total;
}

function validDigitalContractEvaluation(evaluation) {
    return Boolean(evaluation?.source === DIGITAL_SOURCE && evaluation.sheet_attached === true
        && typeof evaluation.method === 'string' && evaluation.method.trim()
        && typeof evaluation.evaluator_name === 'string' && evaluation.evaluator_name.trim()
        && typeof evaluation.rubric_version === 'string' && evaluation.rubric_version.trim()
        && Number.isFinite(Date.parse(evaluation.date)) && Number.isFinite(Number(evaluation.estimated_hours))
        && Number(evaluation.estimated_hours) > 0
        && typeof evaluation.initial_pdf_storage_path === 'string' && evaluation.initial_pdf_storage_path.trim()
        && /^[a-f0-9]{64}$/.test(evaluation.initial_pdf_sha256 || '') && Number.isFinite(Date.parse(evaluation.initial_pdf_ready_at))
        && (evaluation.method === QUESTIONNAIRE_METHOD
            ? evaluation.rubric_version === QUESTIONNAIRE_RUBRIC && validQuestionnaireDetails(evaluation.score_total, evaluation.answers)
            : validDigitalExercises({ score: evaluation.score_total, total: evaluation.score_max, results: evaluation.answers })));
}

function digitalScore(score, total) {
    return `${score} / ${total} point${total === 1 ? '' : 's'}`;
}

function exerciseRows(result) {
    return [
        ['Réponse de l’élève', result.response],
        ['Réponse attendue', result.expected],
        ['Points obtenus', digitalScore(result.score, result.points)]
    ];
}

function digitalEvaluationContent(evaluation) {
    if (evaluation.method === QUESTIONNAIRE_METHOD) return {
        scoreLabel: 'Résultat du questionnaire', score: `${evaluation.score_total} points`, note: QUESTIONNAIRE_NOTE,
        rows: result => [['Réponse de l’élève', result.response], ['Points attribués', String(result.score)], ['Barème', result.scoring_rule]]
    };
    return { scoreLabel: 'Résultat des exercices en ligne', score: digitalScore(evaluation.score_total, evaluation.score_max), note: EXERCISES_NOTE, rows: exerciseRows };
}

module.exports = { DIGITAL_SOURCE, QUESTIONNAIRE_METHOD, QUESTIONNAIRE_VERSION, QUESTIONNAIRE_RUBRIC,
    validQuestionnaireDetails, validDigitalExercises, validDigitalContractEvaluation, digitalEvaluationContent };

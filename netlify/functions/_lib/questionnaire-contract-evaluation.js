const initial = require('../../../assets/js/evaluation-initial');
const { validateAnswers } = require('./evaluation-general-answers');

function isQuestionnaire(record) { return record?.source === 'student_questionnaire'; }
function questionnaireReady(record) {
    return isQuestionnaire(record) && record.questionnaire_data?.version === initial.version
        && Boolean(record.pdf_storage_path) && /^[a-f0-9]{64}$/.test(String(record.pdf_sha256 || ''))
        && Number.isFinite(Date.parse(record.pdf_ready_at)) && Boolean(validateAnswers(record.questionnaire_data.answers));
}
function contractQuestionnaire(record, transmission) {
    if (!isQuestionnaire(record)) return null;
    if (!questionnaireReady(record)) throw Error('INITIAL_EVALUATION_PDF_REQUIRED');
    const answers = validateAnswers(record.questionnaire_data.answers);
    // The original responses stay frozen. A change of transmission uses the same
    // coefficients for the transmission actually purchased, and is labelled below.
    const selected = transmission === 'automatic' || transmission === 'auto' ? 'auto' : 'manual';
    const estimate = initial.calculate({ ...answers, transmission: selected });
    const range = estimate.ranges[selected];
    const span = (min, max) => min === max ? String(min) : `${min} à ${max}`;
    return {
        source:'student_questionnaire', rubric_version:record.questionnaire_data.rubric_version, questionnaire_version:initial.version,
        date:record.evaluated_at, method:'Questionnaire initial en ligne',
        evaluator_name:'', authorization_number:'', authorization_date:'',
        estimated_hours:span(range.minHours, range.maxHours),
        estimated_hours_min:range.minHours, estimated_hours_max:range.maxHours,
        estimated_lessons_min:range.minLessons, estimated_lessons_max:range.maxLessons,
        lesson_unit_minutes:45,
        estimate_label:`${span(range.minLessons, range.maxLessons)} cours de 45 min (barème : ${span(range.minHours, range.maxHours)} h)`,
        estimate_transmission:selected, original_transmission:answers.transmission,
        transmission_adjusted:answers.transmission !== 'undecided' && answers.transmission !== selected,
        score_total:estimate.score, score_max:0,
        answers:initial.details(answers), evaluation_notes:answers.note,
        sheet_attached:true, initial_pdf_storage_path:record.pdf_storage_path,
        initial_pdf_sha256:record.pdf_sha256, initial_pdf_ready_at:record.pdf_ready_at
    };
}
function validContractQuestionnaire(evaluation) {
    const e = evaluation || {};
    return e.source === 'student_questionnaire' && e.questionnaire_version === initial.version && e.rubric_version === 'breteuil-declaratif-v1'
        && /^[a-f0-9]{64}$/.test(String(e.initial_pdf_sha256 || '')) && Boolean(e.initial_pdf_storage_path)
        && Number.isFinite(Date.parse(e.initial_pdf_ready_at))
        && Number(e.estimated_hours_min) > 0 && Number(e.estimated_hours_max) >= Number(e.estimated_hours_min)
        && e.lesson_unit_minutes === 45
        && e.estimated_lessons_min === Math.ceil(e.estimated_hours_min * 60 / 45)
        && e.estimated_lessons_max === Math.ceil(e.estimated_hours_max * 60 / 45)
        && Array.isArray(e.answers) && e.answers.length > 0 && e.sheet_attached === true;
}
module.exports = { isQuestionnaire, questionnaireReady, contractQuestionnaire, validContractQuestionnaire };

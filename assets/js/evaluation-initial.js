(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./evaluation-provisional'), require('./evaluation-display'));
    else root.evaluationInitial = factory(root.evaluationProvisional, root.evaluationDisplay);
})(typeof window !== 'undefined' ? window : globalThis, function (rubric, display) {
    'use strict';
    const version = 'breteuil-initial-questionnaire-v1';
    const rules = {
        experience: 'Jamais : 0. Expérience sur terrain privé ou dans un autre cadre : +1. En auto-école : +3. Le complément lié à 20 cours déjà suivis est détaillé à la question suivante.',
        previousLessons: '20 cours ou plus et une expérience de conduite déclarée : +1 complémentaire. Les autres réponses : 0.',
        otherPermit: 'Permis AM ou moto : +2. Aucun ou autre permis : 0.',
        transmission: 'Aucun point supplémentaire. La boîte automatique retire 7 heures au barème de la boîte manuelle. En cas d’indécision, les deux estimations sont indiquées.',
        vehicleControls: 'Commandes connues : +1. Un peu ou pas encore : 0.',
        confidence: 'À l’aise : +1. Très inquiet : -1. Un peu inquiet ou sans avis : 0.',
        learningInterest: 'Très envie d’apprendre : +2. Utile : -2. Sans avis : 0.',
        learningFeeling: 'Enthousiasme : +1. Inquiétude : -1. Autres réponses : 0.'
    };
    function points(answers) {
        const driven = answers.experience !== 'never';
        return { experience: driven ? (answers.experience === 'school' ? 3 : 1) : 0,
            previousLessons: driven && answers.previousLessons === 'twenty-plus' ? 1 : 0,
            otherPermit: ['am', 'motorcycle'].includes(answers.otherPermit) ? 2 : 0,
            vehicleControls: answers.vehicleControls === 'yes' ? 1 : 0,
            confidence: answers.confidence === 'comfortable' ? 1 : answers.confidence === 'very-concerned' ? -1 : 0,
            learningInterest: answers.learningInterest === 'high' ? 2 : answers.learningInterest === 'moderate' ? -2 : 0,
            learningFeeling: answers.learningFeeling === 'pleased' ? 1 : answers.learningFeeling === 'concerned' ? -1 : 0 };
    }
    function calculate(answers) {
        const result = rubric.calculate(answers);
        if (!result) return null;
        return { ...result, provisional: false, lesson_duration_minutes: 45,
            ranges: Object.fromEntries(Object.entries(result.ranges).map(([key, range]) => [key, { ...range,
                minLessons: Math.ceil(range.minHours * 60 / 45), maxLessons: Math.ceil(range.maxHours * 60 / 45) }])) };
    }
    function details(answers) {
        const scores = points(answers);
        return display.questions.map(question => ({ id: question.key, question: question.title,
            response_code: answers[question.key], response: question.options.find(([key]) => key === answers[question.key])?.[1] || '',
            score: scores[question.key] || 0,
            scoring_rule: rules[question.key] || 'Question d’information et d’accompagnement : aucun point attribué. Elle ne modifie pas l’estimation.',
            rubric_choices: question.options.map(([code, label]) => ({ code, label, points: points({ ...answers, [question.key]: code })[question.key] || 0 })) }));
    }
    function summary(estimate) {
        if (!estimate?.ranges) return '';
        return Object.entries(estimate.ranges).map(([transmission, range]) => {
            const lessons = range.minLessons === range.maxLessons ? range.minLessons : `${range.minLessons} à ${range.maxLessons}`;
            const hours = range.minHours === range.maxHours ? range.minHours : `${range.minHours} à ${range.maxHours}`;
            return `${lessons} cours de 45 min (${hours} h)${estimate.transmission === 'undecided' ? transmission === 'auto' ? ' en automatique' : ' en manuelle' : ''}`;
        }).join(' · ');
    }
    return Object.freeze({ version, calculate, details, summary, rules });
});

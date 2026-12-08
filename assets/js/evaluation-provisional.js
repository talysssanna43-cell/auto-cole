(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.evaluationProvisional = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';
    // Adaptation déclarative des coefficients de la fiche école : aucun exercice
    // pratique n'est considéré comme observé. Ce résultat reste provisoire.
    const version = 'breteuil-declaratif-v1';
    const bands = Object.freeze([
        { minimum: 11, minHours: 20, maxHours: 20 },
        { minimum: 9, minHours: 21, maxHours: 23 },
        { minimum: 5, minHours: 24, maxHours: 27 },
        { minimum: 0, minHours: 28, maxHours: 30 },
        { minimum: -5, minHours: 31, maxHours: 35 },
        { minimum: -Infinity, minHours: 40, maxHours: 40 }
    ]);
    function rangeForScore(score, transmission) {
        if (!Number.isInteger(score)) throw new TypeError('INVALID_SCORE');
        if (!['manual', 'auto'].includes(transmission)) throw new TypeError('INVALID_TRANSMISSION');
        const band = bands.find(row => score >= row.minimum);
        const offset = transmission === 'auto' ? 7 : 0;
        return { minHours: band.minHours - offset, maxHours: band.maxHours - offset };
    }
    function formatRange(range) {
        return range.minHours === range.maxHours ? `${range.minHours} heures` : `${range.minHours} à ${range.maxHours} heures`;
    }
    function calculate(answers) {
        if (!answers || !['manual', 'auto', 'undecided'].includes(answers.transmission)) return null;
        const breakdown = [];
        const add = (criterion, label, points) => breakdown.push({ criterion, label, points });
        // Une déclaration générale sur les commandes vaut un seul point : elle
        // ne prouve pas la connaissance des quatre commandes de la fiche pratique.
        add('permit', 'Expérience déclarée d’un permis deux-roues', ['am', 'motorcycle'].includes(answers.otherPermit) ? 2 : 0);
        const hasDriven = answers.experience && answers.experience !== 'never';
        add('experience', 'Expérience déclarée de conduite automobile', hasDriven ? (answers.previousLessons === 'twenty-plus' ? 2 : 1) : 0);
        add('school', 'Apprentissage déclaré en auto-école', answers.experience === 'school' ? 2 : 0);
        add('controls', 'Connaissance générale déclarée des commandes', answers.vehicleControls === 'yes' ? 1 : 0);
        add('motivation', 'Envie ou nécessité déclarée d’apprendre', answers.learningInterest === 'high' ? 2 : answers.learningInterest === 'moderate' ? -2 : 0);
        add('emotion', 'Émotivité déclarée avant la conduite', answers.learningFeeling === 'pleased' ? 1 : answers.learningFeeling === 'concerned' ? -1 : 0);
        add('tension', 'Appréhension déclarée des premiers cours', answers.confidence === 'comfortable' ? 1 : answers.confidence === 'very-concerned' ? -1 : 0);
        const score = breakdown.reduce((sum, row) => sum + row.points, 0);
        const transmission = answers.transmission;
        return { version, provisional: true, score, transmission, breakdown,
            ranges: transmission === 'undecided'
                ? { manual: rangeForScore(score, 'manual'), auto: rangeForScore(score, 'auto') }
                : { [transmission]: rangeForScore(score, transmission) } };
    }
    function summary(estimate) {
        if (!estimate?.ranges) return '';
        return Object.entries(estimate.ranges).map(([transmission, range]) =>
            `${formatRange(range)}${estimate.transmission === 'undecided' ? transmission === 'auto' ? ' en automatique' : ' en manuelle' : ' de conduite'}`).join(' · ');
    }
    return Object.freeze({ version, bands, rangeForScore, formatRange, calculate, summary });
});

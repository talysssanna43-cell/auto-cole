(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.evaluationDisplay = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
    const items = [
        ['experience', 'Conduite d’une voiture', { never: 'Jamais', private: 'Terrain privé', school: 'En auto-école', other: 'Autre cadre' }],
        ['previousLessons', 'Cours déjà suivis', { none: 'Aucun', 'one-to-five': '1 à 5', 'six-to-nineteen': '6 à 19', 'twenty-plus': '20 ou plus' }],
        ['previousExam', 'Examen pratique déjà passé', { never: 'Non', yes: 'Oui' }],
        ['otherPermit', 'Autre permis', { none: 'Aucun', am: 'AM', motorcycle: 'Moto', other: 'Autre' }],
        ['code', 'Code de la route', { obtained: 'Obtenu', preparing: 'En préparation', 'not-started': 'Non commencé' }],
        ['transmission', 'Transmission envisagée', { manual: 'Manuelle', auto: 'Automatique', undecided: 'Indécise' }],
        ['vehicleControls', 'Commandes du véhicule', { yes: 'Connues', 'a-little': 'Un peu', no: 'Pas encore' }],
        ['roadExperience', 'Circulation à vélo ou deux-roues', { regular: 'Régulière', occasional: 'Occasionnelle', none: 'Aucune' }],
        ['confidence', 'Ressenti avant les cours', { comfortable: 'À l’aise', 'some-concern': 'Un peu inquiet', 'very-concerned': 'Très inquiet', unsure: 'Ne sait pas' }],
        ['goal', 'Objectif', { work: 'Travail', studies: 'Études', 'daily-life': 'Vie quotidienne', other: 'Autre' }],
        ['availability', 'Disponibilités', { weekday: 'Semaine', evening: 'Soir', weekend: 'Week-end', variable: 'Variables' }],
        ['passengerExperience', 'Passager avant', { frequent: 'Souvent', occasional: 'Parfois', rare: 'Rarement ou jamais' }],
        ['learningInterest', 'Intérêt pour la conduite', { high: 'Très motivé', moderate: 'Utile', unsure: 'Ne sait pas' }],
        ['learningFeeling', 'Ressenti de l’apprentissage', { pleased: 'Enthousiasme', mixed: 'Envie et appréhension', concerned: 'Inquiétude', unsure: 'Ne sait pas' }],
        ['setbackReaction', 'Aide après une difficulté', { 'ask-and-retry': 'Explication puis nouvel essai', 'need-a-break': 'Pause', unsure: 'Ne sait pas' }],
        ['learningConfidence', 'Confiance pour apprendre', { confident: 'Confiant', 'need-support': 'Besoin d’accompagnement', unsure: 'Ne sait pas' }],
        ['safetyKnowledge', 'Réflexes de sécurité', { some: 'Quelques-uns', none: 'Pas encore', unsure: 'Ne sait pas' }],
        ['selfAssessment', 'Expérience déclarée', { beginner: 'Débutant', 'some-experience': 'Un peu pratiqué', experienced: 'Beaucoup pratiqué', unsure: 'Ne sait pas' }]
    ];
    const escape = (value) => String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    return {
        questions: [
        { key: 'experience', title: 'As-tu déjà conduit une voiture ?', options: [['never', 'Jamais'], ['private', 'Seulement sur terrain privé'], ['school', 'Oui, en auto-école'], ['other', 'Oui, dans un autre cadre']] },
        { key: 'previousLessons', title: 'Combien de cours de conduite as-tu déjà suivis ?', options: [['none', 'Aucun'], ['one-to-five', '1 à 5'], ['six-to-nineteen', '6 à 19'], ['twenty-plus', '20 ou plus']] },
        { key: 'previousExam', title: 'As-tu déjà passé l’examen pratique du permis B ?', options: [['never', 'Non'], ['yes', 'Oui']] },
        { key: 'otherPermit', title: 'As-tu déjà obtenu un autre permis ?', options: [['none', 'Aucun'], ['am', 'AM / cyclomoteur'], ['motorcycle', 'Moto'], ['other', 'Un autre permis']] },
        { key: 'code', title: 'Où en es-tu avec le code de la route ?', options: [['obtained', 'Déjà obtenu'], ['preparing', 'En préparation'], ['not-started', 'Pas encore commencé']] },
        { key: 'transmission', title: 'Quelle boîte de vitesses envisages-tu ?', options: [['manual', 'Manuelle'], ['auto', 'Automatique'], ['undecided', 'Je ne sais pas encore']] },
        { key: 'vehicleControls', title: 'Connais-tu déjà les commandes principales d’une voiture ?', options: [['yes', 'Oui'], ['a-little', 'Un peu'], ['no', 'Pas encore']] },
        { key: 'roadExperience', title: 'Circules-tu déjà dans la rue à vélo, à cyclomoteur ou à moto ?', options: [['regular', 'Régulièrement'], ['occasional', 'Parfois'], ['none', 'Non']] },
        { key: 'confidence', title: 'Comment abordes-tu tes premiers cours ?', options: [['comfortable', 'À l’aise'], ['some-concern', 'Un peu inquiet ou inquiète'], ['very-concerned', 'Très inquiet ou inquiète'], ['unsure', 'Je ne sais pas encore']] },
        { key: 'goal', title: 'Quel est ton principal objectif ?', options: [['work', 'Travail'], ['studies', 'Études'], ['daily-life', 'Déplacements personnels'], ['other', 'Autre']] },
        { key: 'availability', title: 'Quelles sont tes disponibilités habituelles ?', options: [['weekday', 'En semaine'], ['evening', 'En soirée'], ['weekend', 'Le week-end'], ['variable', 'Variables']] },
        { key: 'passengerExperience', title: 'Voyages-tu souvent à l’avant d’une voiture, comme passager ou passagère ?', options: [['frequent', 'Souvent'], ['occasional', 'Parfois'], ['rare', 'Rarement ou jamais']] },
        { key: 'learningInterest', title: 'Quelle place a pour toi l’apprentissage de la conduite ?', options: [['high', 'J’ai très envie d’apprendre'], ['moderate', 'C’est utile pour moi'], ['unsure', 'Je ne sais pas encore']] },
        { key: 'learningFeeling', title: 'Qu’imagines-tu ressentir en apprenant à conduire ?', options: [['pleased', 'De l’enthousiasme'], ['mixed', 'Un mélange d’envie et d’appréhension'], ['concerned', 'Plutôt de l’inquiétude'], ['unsure', 'Je ne sais pas encore']] },
        { key: 'setbackReaction', title: 'Quand un exercice est difficile, qu’est-ce qui t’aide le plus ?', options: [['ask-and-retry', 'Une explication puis réessayer'], ['need-a-break', 'Faire une pause avant de reprendre'], ['unsure', 'Je ne sais pas encore']] },
        { key: 'learningConfidence', title: 'Comment te sens-tu face à un nouvel apprentissage ?', options: [['confident', 'Plutôt confiant ou confiante'], ['need-support', 'J’ai besoin d’être accompagné ou accompagnée'], ['unsure', 'Je ne sais pas encore']] },
        { key: 'safetyKnowledge', title: 'Connais-tu déjà quelques réflexes de sécurité avant de partir en voiture ?', options: [['some', 'Oui, quelques-uns'], ['none', 'Pas encore'], ['unsure', 'Je ne sais pas']] },
        { key: 'selfAssessment', title: 'Comment décrirais-tu ton expérience actuelle de la conduite ?', options: [['beginner', 'Je débute complètement'], ['some-experience', 'J’ai déjà un peu pratiqué'], ['experienced', 'J’ai déjà beaucoup pratiqué'], ['unsure', 'Je ne sais pas me situer']] }
    ],
        render(answers) {
            if (!answers) return '<p>Aucun questionnaire préparatoire reçu.</p>';
            return `<dl>${items.map(([key, title, options]) => `<div><dt>${escape(title)}</dt><dd>${escape(options[answers[key]] || 'Non renseigné')}</dd></div>`).join('')}${answers.note ? `<div><dt>Précision libre</dt><dd>${escape(answers.note)}</dd></div>` : ''}</dl>`;
        }
    };
});

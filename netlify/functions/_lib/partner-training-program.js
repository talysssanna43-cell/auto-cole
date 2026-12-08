'use strict';

function validCalendarDate(day) {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
    const noon = new Date(day + 'T12:00:00Z');
    return Number.isFinite(+noon) && noon.toISOString().slice(0, 10) === day;
}

function readDrivingCalendar(calendar) {
    if (calendar === undefined) return null;
    const { starts_on, ends_on } = calendar ?? {};
    if (!validCalendarDate(starts_on) || !validCalendarDate(ends_on) || starts_on > ends_on) {
        throw Error('INVALID_QUOTE_TRAINING_DATES');
    }
    return { starts_on, ends_on };
}

function proposedTrainingProgram(quote) {
    const courses = quote.partnerAdditionalLessons?.totalCourses ?? quote.hours;
    if (!/^tarif-(chill|zen|premium|accelere|aac|supervisee)(?:-|$)/.test(quote.packId)
        || !Number.isSafeInteger(courses) || courses < 1) return null;

    const withCode = quote.partnerExamBundle?.codeOption === 'with_code';
    const assisted = /^tarif-(aac|supervisee)(?:-|$)/.test(quote.packId);
    const gearbox = quote.transmission === 'auto' ? 'automatique' : 'manuelle';
    return {
        ...quote.drivingCalendar,
        onsite_minutes: 45 * courses,
        remote_minutes: 15 * courses,
        objectives: 'Acquérir les compétences nécessaires pour conduire en sécurité et se préparer à l’épreuve pratique du permis B.',
        content: [
            ...(withCode ? ['Réviser les règles et la sécurité routière et se préparer à l’épreuve du code.'] : []),
            'Maîtriser le maniement du véhicule en circulation faible ou nulle.',
            'Appréhender la route et circuler dans des conditions normales.',
            'Circuler dans des conditions difficiles et partager la route.',
            'Pratiquer une conduite autonome, sûre et économique.',
            ...(assisted ? ['Préparer la phase de conduite avec l’accompagnateur selon le parcours choisi.'] : [])
        ].join('\n'),
        means: `Enseignant de la conduite, véhicule-école à double commande en boîte ${gearbox}, livret d’apprentissage et supports de préparation en ligne.`,
        delivery: [
            'Cours de 45 minutes de conduite avec un enseignant et préparation des thèmes de 15 minutes par cours à distance. Le calendrier indique la période prévisionnelle des cours de conduite.',
            ...(withCode ? ['Accès à la formation au code en ligne dès l’inscription validée. Les révisions autonomes du code se font au rythme de l’élève.'] : [])
        ].join('\n'),
        tracking: 'Suivi des cours effectivement réalisés et des compétences travaillées dans le livret d’apprentissage. Bilans de progression réalisés avec l’enseignant.',
        assessment: 'Évaluation de départ, bilans de compétences pendant la formation et épreuve pratique du permis B selon le niveau du candidat et les places d’examen disponibles.'
    };
}

module.exports = { validCalendarDate, readDrivingCalendar, proposedTrainingProgram };

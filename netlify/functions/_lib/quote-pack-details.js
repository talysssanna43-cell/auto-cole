// Content shown in the public pack cards. Amounts remain validated by catalog.js.
// A quote stores this snapshot so later catalogue edits cannot rewrite its contents.
function legacyQuotePackDetails({ packId, hours }) {
    const id = String(packId || '');
    const included = [], notIncluded = [], conditions = [];
    const duration = 'Chaque cours comprend 15 minutes de préparation en ligne et 45 minutes de conduite effective.';
    const examCondition = 'La présentation à l’examen reste soumise à la validation du niveau par le moniteur.';
    const driving = /^(?:tarif-(?:chill|zen|premium|accelere|aac|supervisee)(?:-auto)?-\d+|heures-conduite)$/.test(id) || id === 'am';
    if (driving) {
        included.push(`${hours} cours de conduite`);
        conditions.push(duration);
    }
    if (/^tarif-(?:chill|zen|premium|accelere)(?:-auto)?-\d+$/.test(id)) {
        included.push('Évaluation initiale', 'Formation au Code');
        if (/^tarif-accelere-/.test(id)) {
            included.push('Formation en 30 jours', 'Date de convocation à l’examen sous 30 jours', 'Cours de conduite disponibles le samedi');
            conditions.push(examCondition);
        } else if (/^tarif-premium-/.test(id)) {
            included.push('Date de convocation à l’examen sous 30 jours');
            notIncluded.push('Formation en 30 jours');
            conditions.push(examCondition);
        } else {
            notIncluded.push('Formation en 30 jours', 'Date de convocation à l’examen sous 30 jours');
        }
    } else if (/^tarif-(aac|supervisee)(?:-auto)?-\d+$/.test(id)) {
        const accompanied = id.startsWith('tarif-aac-');
        included.push('Évaluation initiale', 'Formation au Code', 'Suivi de formation par un coach',
            'Livret d’apprentissage en ligne', `Rendez-vous préalable conduite ${accompanied ? 'accompagnée' : 'supervisée'}`);
        conditions.push(`Accessible dès ${accompanied ? 15 : 18} ans.`);
    } else if (id === 'am') {
        included.push('Formation au Code', 'Cours de conduite disponibles le samedi');
    } else if (['code-etudiant', 'code-classique'].includes(id)) {
        included.push('Accès à l’application de code', 'Cours en vidéos et manuel en ligne', '5 000 questions et 30 examens blancs');
    } else if (id === 'carte-rdv') {
        included.push('Rendez-vous préalable ou pédagogique');
    } else if (/^carte-accompagnement-(manual|auto)$/.test(id)) {
        included.push('Accompagnement à l’examen pratique');
    }
    return { included, notIncluded, conditions };
}

function durationLabel(minutes) {
    const completeHours = Math.floor(minutes / 60);
    const remaining = minutes % 60;
    return `${completeHours} h${remaining ? ` ${String(remaining).padStart(2, '0')}` : ''}`;
}

function partnerExamPackDetails(details, bundle) {
    const managedItem = text => /\bETG\b|\bcode de la route\b|\bcode en ligne\b|(?:acces|formation|revision).{0,30}\b(?:code|theorique)\b|(?:passage|inscription|epreuve).{0,40}\b(?:theorique|code)\b|\baccompagnement\b.{0,60}\b(?:epreuve|examen|jour J)\b/i
        .test(text.normalize('NFD').replace(/\p{M}/gu, ''));
    const included = details.included.filter(text => !managedItem(text));
    const notIncluded = details.notIncluded.filter(text => !managedItem(text));
    if (bundle.codeOption === 'with_code') {
        included.push('Formation au Code en ligne, accès pendant un an à partir de l’inscription validée');
        included.push('Un passage de l’épreuve théorique du Code (ETG) auprès d’un opérateur agréé');
    }
    included.push('Un accompagnement à l’épreuve pratique avec un enseignant et un véhicule-école');
    const examCondition = 'La présentation à l’épreuve pratique est gratuite. La date de l’épreuve dépend de la validation du niveau et des places attribuées par l’administration.';
    const conditions = details.conditions.filter(text => text !== examCondition
        && text !== 'La présentation aux épreuves, la restitution et le transfert du dossier sont gratuits. Des frais d’accompagnement à l’examen peuvent s’appliquer selon les prestations décrites.');
    conditions.push(examCondition, 'La restitution et le transfert du dossier sont gratuits.');
    return { included, notIncluded, conditions: [...new Set(conditions)] };
}

function quotePackDetails({ packId, hours, transmission, partnerExamBundle, partnerAdditionalLessons, financedTraining }) {
    const { getPackDefinition, getHourlyPriceCents, getBaseAmount } = require('./catalog');
    const { includesCodeAccess } = require('./code-access');
    const id = String(packId || '');
    const definition = getPackDefinition(id);
    const courses = Number(hours);
    const automatic = transmission === 'auto' || definition?.transmissions?.[0] === 'auto';
    const included = [], notIncluded = [], conditions = [];
    const financedBase = financedTraining && id.match(/^tarif-((?:chill|premium|accelere)(?:-auto)?)-\d+$/)?.[1];
    const base = definition?.basePack || financedBase || '';
    const accompanied = /^aac(?:-|$)/.test(base);
    const supervised = /^supervisee(?:-|$)/.test(base);
    const standardB = /^(?:chill|zen|premium|accelere)(?:-auto)?$/.test(base);
    const courseOnly = id === 'heures-conduite';
    const drivingB = standardB || accompanied || supervised || courseOnly;
    const code = includesCodeAccess(id);

    if (drivingB && Number.isInteger(courses) && courses > 0) {
        included.push(`${courses} cours de conduite de 45 minutes${partnerAdditionalLessons ? ' inclus dans le forfait' : ''}, soit ${durationLabel(courses * 45)} effectives au volant`);
        const totalCourses = partnerAdditionalLessons?.totalCourses ?? courses;
        if (partnerAdditionalLessons) {
            const count = partnerAdditionalLessons.additionalCourses;
            included.push(`${count} cours supplémentaire${count > 1 ? 's' : ''} de 45 minutes, pour un total de ${totalCourses} cours et ${durationLabel(totalCourses * 45)} de conduite effective`);
        }
        conditions.push(`Préparation des thèmes à distance distincte de la conduite, à raison de 15 minutes par cours, soit ${durationLabel(totalCourses * 15)} prévues. Ces minutes ne constituent pas du temps de conduite effective.`);
        if (!courseOnly) included.push('Évaluation initiale');
        if (code) included.push('Formation au Code en ligne, accès pendant un an à partir de l’inscription validée');
        if (standardB && /^accelere(?:-|$)/.test(base)) {
            included.push('Planning de formation accélérée en 30 jours', 'Cours de conduite disponibles le samedi');
            conditions.push('La période de 30 jours et la date d’examen sont vérifiées avec l’agence selon les disponibilités de l’élève et du planning. La présentation dépend du niveau validé par le moniteur et des places attribuées par l’administration.');
        } else if (standardB && /^premium(?:-|$)/.test(base)) {
            notIncluded.push('Planning de formation accélérée en 30 jours');
            conditions.push('Demande de convocation à l’examen sous 30 jours après validation du niveau et du dossier, selon les places attribuées par l’administration. Le planning intensif en 30 jours est proposé séparément.');
        } else if (standardB) {
            notIncluded.push('Planning de formation accélérée en 30 jours', 'Demande de convocation à l’examen sous 30 jours');
        }
        if (accompanied || supervised) {
            included.push('Suivi de formation par un coach', 'Livret d’apprentissage en ligne',
                `Rendez-vous préalable à la conduite ${accompanied ? 'accompagnée' : 'supervisée'}`);
            conditions.push(`Accessible dès ${accompanied ? 15 : 18} ans. La phase avec accompagnateur commence après le code, la validation de la formation initiale et le rendez-vous préalable. L’accord de l’assureur du véhicule est nécessaire.`);
            if (base.includes('accelere')) conditions.push('Le calendrier accéléré concerne la formation initiale et doit être confirmé par l’agence. Les durées et conditions réglementaires de conduite accompagnée ou supervisée continuent de s’appliquer.');
            const meeting = getBaseAmount({ hours: 0 }, 'carte-rdv');
            notIncluded.push(`Autres rendez-vous pédagogiques éventuels, sur devis selon le parcours (${(meeting / 100).toFixed(2).replace('.', ',')} € TTC par rendez-vous au tarif constaté)`);
        }
        const perCourse = getHourlyPriceCents(automatic ? 'auto' : 'manual');
        notIncluded.push(`Cours supplémentaires au-delà des ${totalCourses} cours, proposés avec accord avant achat au tarif constaté de ${(perCourse / 100).toFixed(2).replace('.', ',')} € TTC par cours de 45 minutes`);
        const exam = getBaseAmount({ hours: 0 }, `carte-accompagnement-${automatic ? 'auto' : 'manual'}`);
        notIncluded.push(`Accompagnement à l’examen pratique, ${(exam / 100).toFixed(2).replace('.', ',')} € TTC au tarif constaté, à confirmer avant réservation`);
        conditions.push('Le volume total nécessaire est déterminé après évaluation et selon la progression. Ce forfait peut constituer une partie de la formation et nécessiter des cours complémentaires.');
        conditions.push('Durée d’utilisation des cours du forfait : un an à compter de l’achat, selon le contrat remis à l’inscription. Les conditions de réservation et d’annulation figurent dans ce contrat.');
    } else if (id === 'am') {
        included.push('Formation pratique et théorique au permis AM, selon le programme réglementaire');
        conditions.push('La durée, les séquences de formation et les dates sont vérifiées avec l’agence avant le devis définitif. Le format de cours de 45 minutes du permis B ne s’applique pas à cette estimation AM.');
    } else if (['code', 'code-etudiant', 'code-classique'].includes(id)) {
        included.push('Accès au Code en ligne pendant un an à partir de l’inscription validée',
            'Cours en vidéos et manuel en ligne', '5 000 questions et 30 examens blancs');
        conditions.push('Accès en ligne sans volume d’heures encadrées prévu. La fréquence des révisions dépend de l’élève.');
    } else if (id === 'carte-rdv') {
        included.push('Un rendez-vous préalable ou pédagogique');
        conditions.push('La nature et la durée du rendez-vous sont confirmées par l’agence selon le parcours avant la réservation.');
    } else if (/^carte-accompagnement-(manual|auto)$/.test(id)) {
        included.push('Un accompagnement à l’examen pratique, selon la date de convocation');
        conditions.push('Le montant couvre forfaitairement l’accompagnement à cette épreuve et reste plafonné au tarif d’une heure de formation pratique correspondante. La durée du rendez-vous est confirmée avec la convocation.');
    }
    if (code || drivingB) notIncluded.push('Inscription à l’épreuve théorique du Code (ETG), 30 € TTC par passage à régler à l’opérateur agréé si l’épreuve est nécessaire');
    conditions.push('La présentation aux épreuves, la restitution et le transfert du dossier sont gratuits. Des frais d’accompagnement à l’examen peuvent s’appliquer selon les prestations décrites.');
    conditions.push('Les démarches administratives, les fournitures et les frais annexes doivent être détaillés dans le devis définitif avant tout engagement. Aucun montant non indiqué ne fait partie du total estimé ci-dessous.');
    const details = { included, notIncluded, conditions };
    return partnerExamBundle ? partnerExamPackDetails(details, partnerExamBundle) : details;
}

module.exports = { quotePackDetails, legacyQuotePackDetails, durationLabel, partnerExamPackDetails };

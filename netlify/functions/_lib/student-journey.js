const PREPARATION_QUESTIONS = require('../../../assets/js/lesson-preparation-questions');
const { TARIF_PACK_PRICES_CENTS, getHourlyPriceCents, getPackDefinition } = require('./catalog');
const { hasUnitAssessmentModel, unitAssessmentFacts, unitAssessmentComplete, expandUnitAssessmentReports } = require('./supplemental-unit-assessment');

function endPackOptions(minimum, transmission) {
    if (minimum <= 0) return null;
    const families = ['chill', 'premium', 'accelere', 'express'];
    const packs = families.flatMap(family => {
        const key = family + (transmission === 'auto' ? '-auto' : '');
        return Object.entries(TARIF_PACK_PRICES_CENTS[key] || {}).filter(([courses]) => Number(courses) >= minimum)
            .map(([courses, price]) => ({ id:`tarif-${key}-${courses}`, family, courses:Number(courses), priceCents:price }));
    });
    return { minimum, transmission, unitPriceCents:getHourlyPriceCents(transmission), packs };
}
const COMPETENCY_GROUPS = Object.freeze([
    {
        id: 'c1', short: 'Maniement du véhicule', title: 'Maîtriser le maniement du véhicule dans un trafic faible ou nul',
        description: 'Installation, commandes, démarrage, trajectoire, allure et manœuvres.',
        objectives: [
            { id: 'c1_1', title: 'Connaître les principaux organes et commandes du véhicule, effectuer des vérifications intérieures et extérieures.' },
            { id: 'c1_2', title: 'Entrer, s’installer au poste de conduite et en sortir.' },
            { id: 'c1_3', title: 'Tenir, tourner le volant et maintenir la trajectoire.' },
            { id: 'c1_4', title: 'Démarrer et s’arrêter.' },
            { id: 'c1_5', title: 'Doser l’accélération et le freinage à diverses allures.' },
            { id: 'c1_6', title: 'Utiliser la boîte de vitesses.' },
            { id: 'c1_7', title: 'Diriger la voiture en avant en ligne droite et en courbe en adaptant allure et trajectoire.' },
            { id: 'c1_8', title: 'Regarder autour de soi et avertir.' },
            { id: 'c1_9', title: 'Effectuer une marche arrière et un demi-tour en sécurité.' }
        ]
    },
    {
        id: 'c2', short: 'Route et circulation', title: 'Appréhender la route et circuler dans des conditions normales',
        description: 'Signalisation, placement, intersections, allure et stationnement.',
        objectives: [
            { id: 'c2_1', title: 'Rechercher la signalisation, les indices utiles et en tenir compte.' },
            { id: 'c2_2', title: 'Positionner le véhicule sur la chaussée et choisir la voie de circulation.' },
            { id: 'c2_3', title: 'Adapter l’allure aux situations.' },
            { id: 'c2_4', title: 'Tourner à droite et à gauche en agglomération.' },
            { id: 'c2_5', title: 'Détecter, identifier et franchir les intersections suivant le régime de priorité.' },
            { id: 'c2_6', title: 'Franchir les ronds-points et les carrefours à sens giratoire.' },
            { id: 'c2_7', title: 'S’arrêter et stationner en épi, en bataille et en créneau.' },
            { id: 'c2_8', title: 'Franchir les différents types d’intersection et y changer de direction.' }
        ]
    },
    {
        id: 'c3', short: 'Situations difficiles', title: 'Circuler dans des conditions difficiles et partager la route avec les autres usagers',
        description: 'Distances, dépassements, voies rapides, usagers et visibilité réduite.',
        objectives: [
            { id: 'c3_1', title: 'Évaluer et maintenir les distances de sécurité.' },
            { id: 'c3_2', title: 'Croiser, dépasser, être dépassé.' },
            { id: 'c3_3', title: 'Passer des virages et conduire en déclivité.' },
            { id: 'c3_4', title: 'Connaître les caractéristiques des autres usagers et savoir se comporter à leur égard avec respect et courtoisie.' },
            { id: 'c3_5', title: 'S’insérer, circuler et sortir d’une voie rapide.' },
            { id: 'c3_6', title: 'Conduire dans une file de véhicules et dans une circulation dense.' },
            { id: 'c3_7', title: 'Connaître les règles de la circulation inter-files des motocyclistes et savoir en tenir compte.' },
            { id: 'c3_8', title: 'Conduire quand l’adhérence et la visibilité sont réduites.' },
            { id: 'c3_9', title: 'Conduire à l’abord et dans la traversée d’ouvrages routiers tels que les tunnels et les ponts.' }
        ]
    },
    {
        id: 'c4', short: 'Autonomie et sécurité', title: 'Pratiquer une conduite autonome, sûre et économique',
        description: 'Autonomie, risques, secours, entretien, aides à la conduite et écoconduite.',
        objectives: [
            { id: 'c4_1', title: 'Suivre un itinéraire de manière autonome.' },
            { id: 'c4_2', title: 'Préparer et effectuer un voyage « longue distance » en autonomie.' },
            { id: 'c4_3', title: 'Connaître les principaux facteurs de risque au volant et les recommandations à appliquer.' },
            { id: 'c4_4', title: 'Connaître les comportements à adopter en cas d’accident : protéger, alerter, secourir.' },
            { id: 'c4_5', title: 'Faire l’expérience des aides à la conduite du véhicule : régulateur, limiteur de vitesse, ABS et aides à la navigation.' },
            { id: 'c4_6', title: 'Avoir des notions sur l’entretien, le dépannage et les situations d’urgence.' },
            { id: 'c4_7', title: 'Pratiquer l’écoconduite.' }
        ]
    }
]);

const LEVELS = Object.freeze({
    0: { label: 'Non évaluée', className: 'neutral' },
    1: { label: 'En cours d’acquisition', className: 'learning' },
    2: { label: 'À consolider', className: 'medium' },
    3: { label: 'Validée par le moniteur', className: 'good' }
});

const DRIVING_LESSON_PLAN = Object.freeze([
    { number: 1, competency: 'c1', objectiveIds: ['c1_1', 'c1_2', 'c1_3'] },
    { number: 2, competency: 'c1', objectiveIds: ['c1_4'] },
    { number: 3, competency: 'c1', objectiveIds: ['c1_5'] },
    { number: 4, competency: 'c1', objectiveIds: ['c1_6'] },
    { number: 5, competency: 'c1', objectiveIds: ['c1_7'] },
    { number: 6, competency: 'c1', objectiveIds: ['c1_8', 'c1_9'] },
    { number: 7, competency: 'c2', objectiveIds: ['c2_1', 'c2_2'] },
    { number: 8, competency: 'c2', objectiveIds: ['c2_3', 'c2_4'] },
    { number: 9, competency: 'c2', objectiveIds: ['c2_5'] },
    { number: 10, competency: 'c2', objectiveIds: ['c2_6'] },
    { number: 11, competency: 'c2', objectiveIds: ['c2_7'] },
    { number: 12, competency: 'c2', objectiveIds: ['c2_8'] },
    { number: 13, competency: 'c3', objectiveIds: ['c3_1', 'c3_2'] },
    { number: 14, competency: 'c3', objectiveIds: ['c3_3', 'c3_4'] },
    { number: 15, competency: 'c3', objectiveIds: ['c3_5'] },
    { number: 16, competency: 'c3', objectiveIds: ['c3_6', 'c3_7'] },
    { number: 17, competency: 'c3', objectiveIds: ['c3_8', 'c3_9'] },
    { number: 18, competency: null, objectiveIds: [], flexible: true },
    { number: 19, competency: null, objectiveIds: [], flexible: true, finishChoice: true },
    { number: 20, competency: null, objectiveIds: [], flexible: true, finishChoice: true }
]);

const AUTOMATIC_LESSON_PLAN = Object.freeze([
    ['c1_1', 'c1_2', 'c1_3'],
    ['c1_4', 'c1_5', 'c1_7'],
    ['c1_8', 'c1_9'],
    ['c2_1'],
    ['c2_2', 'c2_3'],
    ['c2_4', 'c2_5'],
    ['c2_6'],
    ['c2_7'],
    ['c2_8'],
    ['c3_1', 'c3_2', 'c3_3'],
    ['c3_5'],
    ['c3_4', 'c3_6', 'c3_7'],
    ['c3_8', 'c3_9']
].map((objectiveIds, index) => ({ number: index + 1, competency: objectiveIds[0].split('_')[0], objectiveIds })));

// Retain the original blocks for historical assignments and other automatic packs.
// The 13-course pack combines two pairs of blocks to leave its last two courses free.
const AUTOMATIC_13_LESSON_PLAN = Object.freeze([
    [...AUTOMATIC_LESSON_PLAN[0].objectiveIds, ...AUTOMATIC_LESSON_PLAN[1].objectiveIds],
    AUTOMATIC_LESSON_PLAN[2].objectiveIds,
    AUTOMATIC_LESSON_PLAN[3].objectiveIds,
    [...AUTOMATIC_LESSON_PLAN[4].objectiveIds, ...AUTOMATIC_LESSON_PLAN[5].objectiveIds],
    ...AUTOMATIC_LESSON_PLAN.slice(6).map((lesson) => lesson.objectiveIds),
    [], []
].map((objectiveIds, index) => ({ number: index + 1,
    competency: objectiveIds.length ? objectiveIds[0].split('_')[0] : null,
    objectiveIds: [...objectiveIds], ...(objectiveIds.length ? {} : { flexible: true, finishChoice: true }) })));

function isAutomatic(user) {
    return user?.transmission_type === 'auto' || /(?:^boite-auto$|^tarif-.*-auto-)/.test(String(user?.forfait || ''));
}

function lessonPlanFor(user) {
    if (!isAutomatic(user)) return DRIVING_LESSON_PLAN;
    const pack = getPackDefinition(user?.forfait);
    return Number(user?.lesson_unit_minutes) === 45 && pack?.hours === 13
        ? AUTOMATIC_13_LESSON_PLAN : AUTOMATIC_LESSON_PLAN;
}

function curriculumFor(user) {
    return COMPETENCY_GROUPS.map((group) => ({ ...group,
        objectives: group.objectives.filter((objective) => !isAutomatic(user) || objective.id !== 'c1_6')
            .map((objective) => ({ ...objective, question: PREPARATION_QUESTIONS[objective.id] || '' }))
    }));
}

const OBJECTIVES = Object.freeze(Object.fromEntries(
    COMPETENCY_GROUPS.flatMap((group) => group.objectives.map((objective) => [objective.id, { ...objective, competency: group.id }]))
));

// Associer la préparation à distance au cours qui utilise les mêmes notions.
const ONLINE_THEMES_BY_DRIVING_THEME = Object.freeze({
    c1_1: 'c4_6',
    c1_5: 'c4_7',
    c1_8: 'c4_5',
    c2_3: 'c4_3',
    c3_1: 'c4_4',
    c3_6: 'c4_1',
    c3_9: 'c4_2'
});

function sanitizeObjectiveIds(value) {
    const values = Array.isArray(value) ? value : [];
    return [...new Set(values.map((item) => String(item || '').trim()).filter((item) => OBJECTIVES[item]))];
}

function reportObjectiveIds(report) {
    const explicit = sanitizeObjectiveIds(report?.target_objective_ids);
    if (hasUnitAssessmentModel(report)) return sanitizeObjectiveIds([...explicit, ...unitAssessmentFacts(report).map(fact => fact.objective_id)]);
    if (explicit.length) return explicit;
    const competencies = report?.competencies && typeof report.competencies === 'object' ? report.competencies : {};
    return Object.keys(competencies).filter((key) => OBJECTIVES[key] && Number(competencies[key]) > 0);
}

function normalizeLessonAssessment(value, objectiveIds) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const ids = sanitizeObjectiveIds(objectiveIds);
    if (!ids.length || ids.some((id) => ![1, 3].includes(source[id]))) throw new Error('ASSESSMENT_REQUIRED');
    return Object.fromEntries(ids.map((id) => [id, source[id]]));
}

function applyPackFinishRecommendation(pedagogical, finish) {
    if (!finish?.in_final_pair) return pedagogical;
    const firstCourseNumber = Number(finish.course_numbers?.[0]);
    if (Number.isInteger(firstCourseNumber) && firstCourseNumber > 0) pedagogical.next.courseNumber = firstCourseNumber;
    const finalNumbers = (finish.course_numbers || []).filter((number) =>
        (finish.last_course_numbers || finish.pack?.last_course_numbers || []).includes(number));
    const count = finalNumbers.length || Math.min(2, (finish.course_numbers || []).length);
    pedagogical.next.packFinishChoice = finish.choice || null;
    pedagogical.next.choiceRequired = !finish.choice;
    pedagogical.next.maxThemesToValidate = finish.choice === 'refinement' ? count : 0;
    pedagogical.next.curriculumLessonNumber = null;
    if (finish.choice !== 'refinement') {
        // The exam sheet assesses examination criteria, never pedagogy automatically.
        pedagogical.next.objectiveIds = [];
        pedagogical.next.objectives = [];
    } else if (!pedagogical.next.preparedByInstructor) {
        const selected = [...(pedagogical.nonAcquiredObjectives || []),
            ...(pedagogical.unassessedObjectiveItems || [])].slice(0, count);
        pedagogical.next.objectiveIds = selected.map((objective) => objective.id);
        pedagogical.next.objectives = selected.map((objective) => ({ ...objective,
            question: PREPARATION_QUESTIONS[objective.id] || '' }));
    }
    return pedagogical;
}

function normalizeRefinementAssignments(value, competencies, objectiveIds, finish, previousAssignments = []) {
    if (finish?.choice !== 'refinement' || !finish.in_final_pair) return null;
    const finals = finish.last_course_numbers || finish.pack?.last_course_numbers || [];
    const numbers = [...new Set((finish.course_numbers || []).map(Number))]
        .filter((number) => !finals.length || finals.includes(number)).sort((a, b) => a - b);
    const acquired = sanitizeObjectiveIds(objectiveIds).filter((id) => Number(competencies?.[id]) === 3);
    const previous = Array.isArray(previousAssignments) ? previousAssignments.map((item) => ({
        course_number: Number(item?.course_number), objective_id: String(item?.objective_id || '') })) : [];
    const usedIds = new Set(previous.map((item) => item.objective_id));
    const newIds = acquired.filter((id) => !usedIds.has(id));
    const unionIds = [...new Set([...usedIds, ...acquired])];
    if (!numbers.length || unionIds.length > numbers.length) throw new Error('REFINEMENT_THEME_LIMIT');
    const availableNumbers = numbers.filter((number) => !previous.some((item) => item.course_number === number));
    const source = value === undefined || value === null
        ? [...previous, ...newIds.map((id, index) => ({ course_number: availableNumbers[index], objective_id: id }))] : value;
    if (!Array.isArray(source)) throw new Error('REFINEMENT_ASSIGNMENTS_INVALID');
    const requested = source.map((item) => ({ course_number: Number(item?.course_number), objective_id: String(item?.objective_id || '') }));
    const assignments = [...previous];
    requested.forEach((item) => {
        const existing = assignments.find((previousItem) => previousItem.objective_id === item.objective_id);
        if (existing && existing.course_number !== item.course_number) throw new Error('REFINEMENT_ASSIGNMENTS_INVALID');
        if (!existing) assignments.push(item);
    });
    if (assignments.length !== unionIds.length || assignments.some((item) => !numbers.includes(item.course_number) || !unionIds.includes(item.objective_id))
        || new Set(assignments.map((item) => item.course_number)).size !== assignments.length
        || new Set(assignments.map((item) => item.objective_id)).size !== assignments.length) throw new Error('REFINEMENT_ASSIGNMENTS_INVALID');
    return assignments;
}

function isLessonPreparation(report) {
    if (hasUnitAssessmentModel(report)) return unitAssessmentFacts(report).length === 0;
    return sanitizeObjectiveIds(report?.target_objective_ids).length > 0
        && !Object.values(report?.competencies || {}).some((value) => Number(value) > 0);
}

function orderedLessonReports(reports) {
    const unique = new Map();
    (reports || []).forEach((report, index) => {
        const key = report.reservation_id || report.id || `row-${index}`;
        const previous = unique.get(key);
        if (!previous || new Date(report.updated_at || 0) >= new Date(previous.updated_at || 0)) unique.set(key, report);
    });
    return [...unique.values()].sort((a, b) => new Date(a.lesson_date || a.created_at || 0) - new Date(b.lesson_date || b.created_at || 0));
}

function annotateLessonReports(reports) {
    const seen = new Set();
    let completed = 0;
    return orderedLessonReports(reports).map((report) => {
        const ids = reportObjectiveIds(report).filter((id) => !id.startsWith('c4_'));
        const preparation = isLessonPreparation(report);
        const standalone = report.assessment_source === 'standalone_admin';
        const facts = hasUnitAssessmentModel(report) ? unitAssessmentFacts(report) : null;
        const count = preparation || standalone ? 0 : facts ? facts.length : 1;
        const savedNumber = Number(report.course_number);
        const firstCourse = Number.isSafeInteger(savedNumber) && savedNumber > 0 ? savedNumber : completed + 1;
        let correctionUnits = 0;
        const correction = !preparation && !standalone && ids.length > 0 && ids.every((id) => seen.has(id));
        if (facts) {
            facts.filter(fact => fact.summary_only !== true).forEach(fact => { if (seen.has(fact.objective_id)) correctionUnits++; seen.add(fact.objective_id); });
        } else if (!preparation && !standalone) { correctionUnits = correction ? 1 : 0; ids.forEach((id) => seen.add(id)); }
        completed += count;
        return { ...report, is_preparation: preparation, course_number: preparation || standalone ? null : firstCourse, is_correction: correction,
            completed_unit_count: count, correction_unit_count: correctionUnits,
            ...(facts ? { report_complete: unitAssessmentComplete(report), is_partial_assessment: count > 0 && !unitAssessmentComplete(report),
                unit_count: Number(report.supplemental_unit_count), assessed_unit_indexes: facts.map(fact => fact.unit_index) } : {}),
            objective_assessments: facts ? facts.filter(fact => fact.summary_only !== true).map(fact => ({ id: fact.objective_id, title: OBJECTIVES[fact.objective_id].title,
                level: fact.level, unit_index: fact.unit_index, assessed_at: fact.assessed_at }))
                : reportObjectiveIds(report).map((id) => ({ id, title: OBJECTIVES[id].title, level: Number(report.competencies?.[id] || 0) })) };
    });
}

async function loadLessonReports(supabase, studentEmail, publishedOnly = false, studentId = null) {
    const rows = [];
    for (let offset = 0; ; offset += 200) {
        let query = supabase.from('lesson_reports').select('*')
            .ilike('student_email', String(studentEmail).replace(/[\\%_]/g, '\\$&'))
            .order('lesson_date', { ascending: true }).order('id', { ascending: true }).range(offset, offset + 199);
        if (publishedOnly) query = query.eq('published', true);
        const result = await query;
        if (result.error) throw result.error;
        rows.push(...(result.data || []).filter(report => report.assessment_source !== 'standalone_admin'
            || studentId != null && String(report.assessment_subject_id) === String(studentId)));
        if ((result.data || []).length < 200) return rows;
    }
}

function hasManual20Allowance(user) {
    return Number(user?.lesson_unit_minutes) === 45 && user?.transmission_type === 'manual'
        && /^tarif-(chill|zen|premium|accelere)-20$/.test(String(user?.forfait || ''));
}

function includedLessonCount(user) {
    const purchased = Number(user?.hours_goal);
    if (Number.isFinite(purchased) && purchased > 0) return purchased;
    return getPackDefinition(user?.forfait)?.hours || (isAutomatic(user) ? 13 : 20);
}

function curriculumPackLessonCount(user) {
    const originalPack = Number(user?.lesson_unit_minutes) === 45 ? getPackDefinition(user?.forfait)?.hours : null;
    return Math.min(includedLessonCount(user), originalPack || Infinity);
}

function curriculumLessonFor(user, courseNumber, courseCount = 1) {
    const firstIndex = courseNumber - 1;
    const lastIndex = Math.min(firstIndex + courseCount, Math.floor(curriculumPackLessonCount(user)));
    const planned = lessonPlanFor(user).slice(firstIndex, lastIndex);
    const objectiveIds = sanitizeObjectiveIds(planned.flatMap(lesson => lesson.objectiveIds));
    const onlineObjectiveIds = /^(?:tarif-)?am(?:-|$)/i.test(String(user?.forfait || '')) ? []
        : objectiveIds.map(id => ONLINE_THEMES_BY_DRIVING_THEME[id]).filter(Boolean);
    return {
        courseNumber,
        curriculumLessonNumber: planned[0]?.number || null,
        objectiveIds,
        objectives: objectiveIds.map(id => ({ ...OBJECTIVES[id], question: PREPARATION_QUESTIONS[id] || '' })),
        onlineObjectiveIds,
        onlineObjectives: onlineObjectiveIds.map(id => OBJECTIVES[id]),
        isCorrection: false,
        correctionSourceReportId: null,
        flexible: !objectiveIds.length,
        competency: planned[0]?.competency || null
    };
}

function buildPedagogicalRecommendation(reports, user, context = {}) {
    const sorted = annotateLessonReports(reports).filter(report => !report.is_preparation);
    const correctionUsed = sorted.reduce((count, report) => count + Number(report.correction_unit_count ?? (report.is_correction ? 1 : 0)), 0);
    const recordedLessons = sorted.reduce((count, report) => count + Number(report.completed_unit_count ?? 1), 0);
    const actualCompleted = Number(context.completedLessons);
    const completed = Number.isFinite(actualCompleted) && actualCompleted >= 0 ? actualCompleted : recordedLessons;
    const courseNumber = Number.isSafeInteger(context.courseNumber) && context.courseNumber > 0 ? context.courseNumber : Math.floor(completed) + 1;
    const courseCount = Number.isSafeInteger(context.courseCount) && context.courseCount > 0 ? context.courseCount : 1;
    const allowance = user === undefined || hasManual20Allowance(user) ? 3 : 0;
    return {
        ...curriculumLessonFor(user, courseNumber, courseCount),
        correctionBankUsed: correctionUsed,
        correctionBankRemaining: Math.max(0, allowance - correctionUsed),
        estimatedExtraLessons: Math.max(0, correctionUsed - allowance)
    };
}

function summarizePedagogicalPlan(reports, user, context = {}) {
    const next = buildPedagogicalRecommendation(reports, user, context);
    const plan = lessonPlanFor(user).filter((lesson) => lesson.objectiveIds.length);
    // Keep acquired skills across renewals; only the current contract consumes this allowance.
    const levels = summarizeCompetencies(orderedLessonReports([...(context.historyReports || []), ...reports]), user).items.flatMap((group) => group.objectives);
    const pendingLessons = plan.map((lesson) => ({ number: lesson.number,
        objectives: lesson.objectiveIds.map((id) => levels.find((objective) => objective.id === id)).filter((objective) => objective.level < 3)
    })).filter((lesson) => lesson.objectives.length);
    const pendingObjectives = [...new Map(pendingLessons.flatMap(lesson => lesson.objectives).map(objective => [objective.id, objective])).values()];
    const nonAcquiredObjectives = pendingObjectives.filter(objective => objective.level > 0 && objective.level < 3);
    const unassessedObjectives = pendingObjectives.filter(objective => objective.level === 0);
    const includedLessons = curriculumPackLessonCount(user);
    const actualCompleted = Number(context.completedLessons);
    const completedLessons = Number.isFinite(actualCompleted) && actualCompleted >= 0 ? actualCompleted : next.courseNumber - 1;
    const atPackEnd = completedLessons >= includedLessons;
    const minimumLessonsToRework = atPackEnd ? nonAcquiredObjectives.length : 0;
    const expectedInPack = new Set(plan.filter(lesson => lesson.number <= includedLessons).flatMap(lesson => lesson.objectiveIds));
    const unassessedPackObjectiveItems = unassessedObjectives.filter(objective => expectedInPack.has(objective.id));
    const packAssessmentIncomplete = unassessedPackObjectiveItems.length > 0 || Number(context.missingReports || 0) > 0;
    const preparation = context.reservationId && orderedLessonReports(reports).find((report) =>
        String(report.reservation_id) === String(context.reservationId) && isLessonPreparation(report));
    if (preparation) {
        next.objectiveIds = reportObjectiveIds(preparation).filter((id) => !id.startsWith('c4_') && (!isAutomatic(user) || id !== 'c1_6'));
        next.objectives = next.objectiveIds.map((id) => ({ ...OBJECTIVES[id], question: PREPARATION_QUESTIONS[id] || '' }));
        next.preparedByInstructor = true;
    }
    next.estimatedExtraLessons = minimumLessonsToRework;
    return {
        completedLessons,
        includedLessons,
        transmission: isAutomatic(user) ? 'auto' : 'manual',
        correctionAllowance: hasManual20Allowance(user) ? 3 : 0,
        atPackEnd,
        pendingLessons,
        pendingObjectives,
        nonAcquiredObjectives,
        acquiredObjectives: levels.filter(objective => objective.level === 3 && plan.some(lesson => lesson.objectiveIds.includes(objective.id))),
        unassessedObjectiveItems: unassessedObjectives,
        unassessedPackObjectiveItems,
        unassessedObjectives: unassessedObjectives.length,
        minimumLessonsToRework,
        purchaseOptions: atPackEnd && completedLessons >= includedLessonCount(user)
            && !unassessedObjectives.length && !Number(context.missingReports || 0)
            ? endPackOptions(minimumLessonsToRework, isAutomatic(user) ? 'auto' : 'manual') : null,
        minimumExtraLessons: minimumLessonsToRework,
        packAssessmentIncomplete,
        assessmentIncomplete: unassessedObjectives.length > 0 || Number(context.missingReports || 0) > 0,
        finalReportAvailable: atPackEnd && !packAssessmentIncomplete,
        practicalReady: pendingObjectives.length === 0 && !Number(context.missingReports || 0),
        missingReports: Number(context.missingReports || 0),
        allowanceApplicable: hasManual20Allowance(user),
        correctionBankUsed: next.correctionBankUsed,
        correctionBankRemaining: next.correctionBankRemaining,
        estimatedExtraLessons: minimumLessonsToRework,
        next
    };
}

function clampLevel(value) {
    const number = Math.round(Number(value || 0));
    return Math.max(0, Math.min(3, Number.isFinite(number) ? number : 0));
}

function normalizeCompetencies(value) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const keys = COMPETENCY_GROUPS.flatMap((group) => [group.id, ...group.objectives.map((objective) => objective.id)]);
    return Object.fromEntries(keys.map((key) => [key, clampLevel(source[key])]));
}

function summarizeCompetencies(reports, user, options = {}) {
    const keys = COMPETENCY_GROUPS.flatMap((group) => [group.id, ...group.objectives.map((objective) => objective.id)]);
    const latest = Object.fromEntries(keys.map((key) => [key, 0]));
    const latestMeta = Object.fromEntries(keys.map((key) => [key, null]));
    const pendingEvaluations = Object.fromEntries(keys.map((key) => [key, []]));
    const sorted = expandUnitAssessmentReports(reports, options)
        .sort((a, b) => new Date(a.lesson_date || a.updated_at || 0) - new Date(b.lesson_date || b.updated_at || 0));
    sorted.forEach((report) => {
        const values = normalizeCompetencies(report.competencies);
        reportObjectiveIds(report).forEach((key) => {
            if (values[key] > 0) return;
            pendingEvaluations[key].push({ instructorName: String(report.instructor_name || ''),
                lessonDate: report.lesson_date || null, reservationId: report.original_reservation_id || report.reservation_id || null });
        });
        keys.forEach((key) => {
            if (values[key] > 0) {
                latest[key] = values[key];
                latestMeta[key] = {
                    instructorName: String(report.instructor_name || ''),
                    instructorEmail: String(report.instructor_email || ''),
                    evaluatedAt: report.supplemental_unit_assessed_at || report.lesson_date || report.updated_at || null
                };
            }
        });
    });
    const items = curriculumFor(user).map((group) => {
        const objectives = group.objectives.map((objective) => {
            const level = latest[objective.id];
            return { ...objective, level, percent: Math.round((level / 3) * 100), status: LEVELS[level], evaluation: latestMeta[objective.id], pendingEvaluations: pendingEvaluations[objective.id] };
        });
        const evaluated = objectives.filter((objective) => objective.level > 0).length;
        const detailed = evaluated > 0;
        const legacyLevel = latest[group.id];
        const percent = detailed
            ? Math.round((objectives.reduce((sum, objective) => sum + objective.level, 0) / (objectives.length * 3)) * 100)
            : Math.round((legacyLevel / 3) * 100);
        const validated = detailed ? objectives.every((objective) => objective.level === 3) : legacyLevel === 3;
        const level = validated ? 3 : percent >= 67 ? 2 : percent > 0 ? 1 : 0;
        return {
            ...group,
            objectives,
            evaluated,
            validatedObjectives: objectives.filter((objective) => objective.level === 3).length,
            totalObjectives: objectives.length,
            level,
            percent,
            validated,
            legacy: !detailed && legacyLevel > 0,
            status: LEVELS[level]
        };
    });
    return {
        items,
        mastered: items.filter((item) => item.validated).length,
        toConsolidate: items.filter((item) => item.percent > 0 && !item.validated).length,
        averagePercent: items.length ? Math.round(items.reduce((sum, item) => sum + item.percent, 0) / items.length) : 0
    };
}

function documentSummary(expected, documents) {
    const keys = Array.isArray(expected) ? expected : [];
    const source = documents && typeof documents === 'object' && !Array.isArray(documents) ? documents : {};
    const items = keys.map((key) => {
        const document = source[key] || {};
        const raw = String(document.status || (document.data || document.name ? 'pending' : 'missing')).toLowerCase();
        const status = ['accepted', 'rejected', 'pending'].includes(raw) ? raw : 'missing';
        return { key, status, adminComment: String(document.admin_comment || '') };
    });
    const valid = items.filter((item) => item.status === 'accepted').length;
    return {
        items,
        total: items.length,
        valid,
        pending: items.filter((item) => item.status === 'pending').length,
        rejected: items.filter((item) => item.status === 'rejected').length,
        missing: items.filter((item) => item.status === 'missing').length,
        percent: items.length ? Math.round((valid / items.length) * 100) : 100,
        complete: items.length === valid
    };
}

function deriveJourneyStage({ documents, totals, examRequest, examDate, examResult }) {
    if (examResult?.result) return { id: 'result', index: 5, label: 'Résultat' };
    if (examDate?.exam_date || examRequest?.status === 'scheduled') return { id: 'exam', index: 4, label: 'Examen' };
    const started = Number(totals?.completed_hours || 0) + Number(totals?.hours_completed_initial || 0) > 0;
    if (started || documents?.complete) return { id: 'training', index: 3, label: 'Formation' };
    if (!documents?.complete) return { id: 'documents', index: 2, label: 'Dossier' };
    return { id: 'registration', index: 1, label: 'Inscription' };
}

function deriveNextAction({ documents, totals, upcomingSession, examRequest, examDate, examResult }) {
    if (examResult?.result === 'passed') return { id: 'success', title: 'Ton permis est obtenu', text: 'Retrouve ton résultat et les informations de fin de parcours.', action: 'Voir mon résultat', target: 'exam' };
    if (examResult?.result === 'failed') return { id: 'retry', title: 'Prépare la suite avec ton équipe', text: 'Consulte le résultat puis organise les prochains cours ciblés.', action: 'Voir la suite', target: 'exam' };
    if (examDate?.exam_date) return { id: 'exam-prep', title: 'Prépare ton examen', text: 'Ta date est confirmée. Vérifie ta convocation et prépare l’épreuve.', action: 'Ouvrir le centre Examen', target: 'exam' };
    if (examRequest && ['pending', 'scheduled'].includes(examRequest.status)) return { id: 'exam-followup', title: 'Suis ta demande d’examen', text: 'Ton équipe s’occupe de la demande de place. Tu peux continuer à te préparer.', action: 'Suivre ma demande', target: 'exam' };
    if (!documents?.complete) return { id: 'documents', title: 'Complète ton dossier', text: 'Il reste une ou plusieurs pièces à envoyer ou à remplacer.', action: 'Compléter mon dossier', target: 'documents' };
    if (upcomingSession) return { id: 'prepare', title: 'Prépare ton prochain cours', text: 'Relis ton dernier compte rendu et les objectifs à travailler.', action: 'Voir ma préparation', target: 'preparation' };
    if (Number(totals?.remaining_hours || 0) > 0) return { id: 'book', title: 'Planifie ton prochain cours', text: 'Choisis un jour et un horaire disponibles dans ton planning.', action: 'Réserver un cours', target: 'sessions' };
    return { id: 'review', title: 'Fais le point avec ton moniteur', text: 'Ton volume de cours est réalisé. Vérifie ton niveau avant la demande d’examen.', action: 'Voir mes compétences', target: 'skills' };
}

module.exports = {
    AUTOMATIC_LESSON_PLAN,
    AUTOMATIC_13_LESSON_PLAN,
    curriculumFor,
    curriculumPackLessonCount,
    curriculumLessonFor,
    lessonPlanFor,
    isAutomatic,
    annotateLessonReports,
    hasManual20Allowance,
    isLessonPreparation,
    loadLessonReports,
    COMPETENCY_GROUPS,
    DRIVING_LESSON_PLAN,
    LEVELS,
    buildPedagogicalRecommendation,
    clampLevel,
    deriveJourneyStage,
    deriveNextAction,
    documentSummary,
    normalizeCompetencies,
    normalizeLessonAssessment,
    normalizeRefinementAssignments,
    applyPackFinishRecommendation,
    reportObjectiveIds,
    sanitizeObjectiveIds,
    summarizeCompetencies,
    summarizePedagogicalPlan
};

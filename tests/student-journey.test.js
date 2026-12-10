const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    clampLevel,
    DRIVING_LESSON_PLAN,
    buildPedagogicalRecommendation,
    deriveJourneyStage,
    deriveNextAction,
    documentSummary,
    normalizeCompetencies,
    summarizeCompetencies
} = require('../netlify/functions/_lib/student-journey');

test('competency levels are normalized to the supported range', () => {
    assert.equal(clampLevel(-10), 0);
    assert.equal(clampLevel(2.4), 2);
    assert.equal(clampLevel(99), 3);
    const normalized = normalizeCompetencies({ c1: 3, c2: 2, c1_1: 99, c4_7: -5, injected: 3 });
    assert.equal(normalized.c1, 3);
    assert.equal(normalized.c2, 2);
    assert.equal(normalized.c1_1, 3);
    assert.equal(normalized.c4_7, 0);
    assert.equal(normalized.injected, undefined);
    assert.equal(Object.keys(normalized).length, 37);
});

test('the 20-lesson plan follows the Breteuil 45-minute curriculum', () => {
    assert.equal(DRIVING_LESSON_PLAN.length, 20);
    assert.deepEqual(DRIVING_LESSON_PLAN[0].objectiveIds, ['c1_1', 'c1_2', 'c1_3']);
    assert.deepEqual(DRIVING_LESSON_PLAN[6].objectiveIds, ['c2_1', 'c2_2']);
    assert.deepEqual(DRIVING_LESSON_PLAN[11].objectiveIds, ['c2_8']);
    assert.deepEqual(DRIVING_LESSON_PLAN[16].objectiveIds, ['c3_8', 'c3_9']);
    assert.equal(DRIVING_LESSON_PLAN.slice(17).every((lesson) => lesson.flexible), true);
});

test('recorded historical repeats count toward the allowance without changing the next programme block', () => {
    const reports = [
        { id: 'r1', lesson_date: '2026-09-01', course_number: 1, curriculum_lesson_number: 1, target_objective_ids: ['c1_1'], competencies: { c1_1: 1 }, is_correction: false },
        { id: 'r2', lesson_date: '2026-09-02', course_number: 2, curriculum_lesson_number: 1, target_objective_ids: ['c1_1'], competencies: { c1_1: 1 }, is_correction: true },
        { id: 'r3', lesson_date: '2026-09-03', course_number: 3, curriculum_lesson_number: 1, target_objective_ids: ['c1_1'], competencies: { c1_1: 1 }, is_correction: true },
        { id: 'r4', lesson_date: '2026-09-04', course_number: 4, curriculum_lesson_number: 1, target_objective_ids: ['c1_1'], competencies: { c1_1: 1 }, is_correction: true }
    ];
    const included = buildPedagogicalRecommendation(reports);
    assert.equal(included.isCorrection, false);
    assert.deepEqual(included.objectiveIds, DRIVING_LESSON_PLAN[4].objectiveIds);
    assert.equal(included.correctionBankRemaining, 0);
    assert.equal(included.estimatedExtraLessons, 0);
    const fourthCorrection = buildPedagogicalRecommendation([...reports, { ...reports[3], id: 'r5', lesson_date: '2026-09-05', course_number: 5 }]);
    assert.equal(fourthCorrection.estimatedExtraLessons, 1);
});

test('competency summary keeps the latest evaluated level for each block', () => {
    const summary = summarizeCompetencies([
        { lesson_date: '2026-09-01T10:00:00Z', competencies: { c1: 1, c2: 2, c3: 0, c4: 0 } },
        { lesson_date: '2026-09-02T10:00:00Z', competencies: { c1: 3, c2: 0, c3: 2, c4: 1 } }
    ]);

    assert.deepEqual(summary.items.map((item) => item.level), [3, 2, 2, 1]);
    assert.equal(summary.mastered, 1);
    assert.equal(summary.toConsolidate, 3);
    assert.equal(summary.averagePercent, 67);
});

test('detailed competency score uses only instructor ratings and requires every objective for validation', () => {
    const summary = summarizeCompetencies([
        {
            lesson_date: '2026-09-01T10:00:00Z',
            instructor_name: 'Nail',
            instructor_email: 'nail@example.test',
            competencies: { c1_1: 3, c1_2: 2, c1_3: 1 }
        },
        {
            lesson_date: '2026-09-02T10:00:00Z',
            instructor_name: 'Sammy',
            instructor_email: 'sammy@example.test',
            competencies: { c1_2: 3 }
        }
    ]);

    const competency = summary.items[0];
    assert.equal(competency.evaluated, 3);
    assert.equal(competency.validatedObjectives, 2);
    assert.equal(competency.percent, 26);
    assert.equal(competency.validated, false);
    assert.equal(competency.objectives[1].evaluation.instructorName, 'Sammy');
    assert.equal(competency.objectives[1].level, 3);
});

test('quiz and e-learning progress never contribute to the official competency score', () => {
    const summary = summarizeCompetencies([
        { lesson_date: '2026-09-01T10:00:00Z', quiz_score: 100, reviewed_objectives: ['c1_1'], competencies: {} }
    ]);
    assert.equal(summary.averagePercent, 0);
    assert.equal(summary.mastered, 0);
    assert.equal(summary.items[0].evaluated, 0);
});

test('the competency write endpoint allows admins and restricts instructors to their own lessons', () => {
    const source = fs.readFileSync(path.join(__dirname, '../netlify/functions/instructor-lesson-report.js'), 'utf8');
    assert.match(source, /verifySession\(getBearerToken\(event\), \['instructor', 'admin'\]\)/);
    assert.match(source, /const isAdmin = session\.app_role === 'admin'/);
    assert.match(source, /!instructorOwnsSlot\(data, instructor, labels\)/);
    assert.match(source, /instructor_email:\s*email\(instructor\.email\)/);
});

test('document checklist counts accepted, pending, rejected and missing files', () => {
    const summary = documentSummary(
        ['pieceIdentite', 'assr', 'jdc', 'ephoto'],
        {
            pieceIdentite: { status: 'accepted' },
            assr: { data: 'base64' },
            jdc: { status: 'rejected', admin_comment: 'Document illisible' }
        }
    );

    assert.equal(summary.total, 4);
    assert.equal(summary.valid, 1);
    assert.equal(summary.pending, 1);
    assert.equal(summary.rejected, 1);
    assert.equal(summary.missing, 1);
    assert.equal(summary.percent, 25);
    assert.equal(summary.complete, false);
    assert.equal(summary.items[2].adminComment, 'Document illisible');
});

test('journey stage follows dossier, training, exam and result progression', () => {
    assert.equal(deriveJourneyStage({ documents: { complete: false }, totals: {} }).id, 'documents');
    assert.equal(deriveJourneyStage({ documents: { complete: true }, totals: {} }).id, 'training');
    assert.equal(deriveJourneyStage({ documents: { complete: true }, totals: {}, examDate: { exam_date: '2026-10-10' } }).id, 'exam');
    assert.equal(deriveJourneyStage({ documents: { complete: true }, totals: {}, examResult: { result: 'passed' } }).id, 'result');
});

test('next action gives priority to exam status, then dossier, then lessons', () => {
    const base = { documents: { complete: true }, totals: { remaining_hours: 5 } };
    assert.equal(deriveNextAction({ ...base, examResult: { result: 'passed' } }).id, 'success');
    assert.equal(deriveNextAction({ ...base, examDate: { exam_date: '2026-10-10' } }).id, 'exam-prep');
    assert.equal(deriveNextAction({ ...base, documents: { complete: false } }).id, 'documents');
    assert.equal(deriveNextAction({ ...base, upcomingSession: { id: 'reservation-1' } }).id, 'prepare');
    assert.equal(deriveNextAction(base).id, 'book');
});

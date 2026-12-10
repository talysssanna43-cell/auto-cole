const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const {
    COMPETENCY_GROUPS,
    curriculumFor,
    curriculumLessonFor,
    lessonPlanFor,
    isAutomatic,
    annotateLessonReports,
    isLessonPreparation,
    loadLessonReports,
    normalizeLessonAssessment,
    normalizeRefinementAssignments,
    applyPackFinishRecommendation,
    reportObjectiveIds,
    sanitizeObjectiveIds,
    summarizeCompetencies,
    summarizePedagogicalPlan
} = require('./_lib/student-journey');
const { isCurrentContract, drivingLessonUnits, precedingDrivingBookings } = require('./_lib/lesson-contracts');
const { getPackDefinition } = require('./_lib/catalog');
const { annotateLessonAttendance, isAbsent } = require('./_lib/lesson-attendance');
const { isComplete, loadPendingReports } = require('./_lib/pending-lesson-reports');
const { createRequest: createExamRequest } = require('./exam-requests')._private;
const { getPackFinishContext, getLessonFinishContext, migrationMissing } = require('./_lib/pack-finish');
const { refreshSupplementalPlan, attachSupplementalPlan } = require('./_lib/supplemental-lesson-integration');
const { normalizeUnitAssessments, expandUnitAssessmentReports } = require('./_lib/supplemental-unit-assessment');
const { lessonNoteContext, loadLessonNotes, saveLessonNote } = require('./_lib/lesson-internal-notes');
const { openConsecutiveLessons } = require('./_lib/consecutive-lesson-reports');
const { loadConsecutiveDraft, saveConsecutiveDraft, clearConsecutiveDraft } = require('./_lib/consecutive-lesson-drafts');

function clean(value, max = 1500) { return String(value || '').replace(/[<>]/g, '').trim().slice(0, max); }
function email(value) { return String(value || '').trim().toLowerCase(); }
function missingStorage(error) { return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error?.code) || /does not exist|schema cache|could not find the table|column .* does not exist/i.test(String(error?.message || error?.details || '')); }
function first(value) { return Array.isArray(value) ? value[0] : value; }

async function refreshSupplementalSafely(supabase, studentEmail) {
    try { return await refreshSupplementalPlan(supabase, studentEmail); }
    catch (error) {
        console.error('supplemental-report-plan:', error?.code || 'UNAVAILABLE');
        return { entries: [], persisted: false, storage_ready: false, reason: 'SUPPLEMENTAL_PLAN_UNAVAILABLE' };
    }
}

function supplementalTargets(plan, reservation, slot) {
    const units = (new Date(slot.end_at) - new Date(slot.start_at)) / (45 * 60000);
    if (plan?.persisted !== true) return { entries: [], ids: [], units, startAt: slot.start_at };
    const entries = (plan.entries || []).filter(entry => String(entry.reservationId) === String(reservation.id) && entry.isSupplemental !== false);
    const byUnit = new Map(entries.filter(entry => sanitizeObjectiveIds([entry.objectiveId]).length === 1)
        .map(entry => [Number(entry.unitIndex || 1), entry.objectiveId]));
    const ids = Number.isInteger(units) && units > 0 && byUnit.size === units
        ? Array.from({ length: units }, (_, index) => byUnit.get(index + 1)).filter(Boolean) : [];
    return { entries, ids, units, startAt: slot.start_at };
}

function supplementalAssessmentState(plan, user, before, currentReport) {
    if (!plan.context) {
        const rework = plan.nonAcquiredObjectives || [];
        const unassessed = plan.unassessedObjectives || [];
        return { choices: [...new Map([...rework, ...unassessed].map(objective => [objective.id, objective])).values()],
            onlyUnassessed: !rework.length && unassessed.length > 0,
            allAcquired: Array.isArray(plan.nonAcquiredObjectives) && Array.isArray(plan.unassessedObjectives)
                && !rework.length && !unassessed.length };
    }
    const cutoff = new Date(before).getTime();
    const context = plan.context;
    const bookings = new Map((context.reservations || []).map(row => [String(row.id), row]));
    const sourceReports = [...(context.reports || []), ...(currentReport ? [currentReport] : [])];
    // Keep distinct assessments without a reservation while allowing the current
    // report to replace the earlier snapshot of the same lesson.
    const distinctReports = new Map(sourceReports.map(report => [
        report.reservation_id == null ? report : String(report.reservation_id), report
    ]));
    // A grade entered late still describes its original physical lesson. Future
    // lessons cannot make an older unprepared course lose its available themes.
    const earlier = expandUnitAssessmentReports([...distinctReports.values()], { now: new Date() })
        .filter(report => {
            if (report._supplemental_pending_units || isLessonPreparation(report)) return false;
            const reservation = bookings.get(String(report.original_reservation_id || report.reservation_id));
            if (reservation && (isAbsent(reservation) || !['upcoming', 'booked', 'pending', 'done', 'completed'].includes(reservation.status))) return false;
            const slot = first(reservation?.slots);
            const ended = report._supplemental_unit_fact ? new Date(report.lesson_date).getTime()
                : slot?.end_at ? new Date(slot.end_at).getTime() : new Date(report.lesson_date).getTime();
            return Number.isFinite(ended) && ended <= cutoff;
        });
    const objectives = summarizeCompetencies(earlier, user).items.filter(group => group.id !== 'c4')
        .flatMap(group => group.objectives);
    const rework = objectives.filter(objective => objective.level > 0 && objective.level < 3);
    const unassessed = objectives.filter(objective => objective.level === 0);
    return { choices: [...rework, ...unassessed], onlyUnassessed: !rework.length && unassessed.length > 0,
        allAcquired: objectives.length > 0 && !rework.length && !unassessed.length };
}

function supplementalFirstCourseNumber(context) {
    const ordinals = (context.entries || []).map(entry => {
        const number = Number(entry.courseNumber);
        const unit = Number(entry.unitIndex || 1);
        return Number.isInteger(number) && Number.isInteger(unit) && number >= unit && unit <= context.units
            ? number - unit + 1 : null;
    });
    return ordinals.length && ordinals.every(number => number !== null && number === ordinals[0]) ? ordinals[0] : null;
}

function pendingSupplementalThemesBefore(plan, startAt) {
    const cutoff = new Date(startAt).getTime();
    return new Set((plan.entries || []).filter(entry => entry.objectiveId && entry.startAt && entry.status === 'awaiting_assessment'
        && new Date(entry.startAt).getTime() < cutoff).map(entry => entry.objectiveId));
}

function validateSupplementalTargets(plan, context, targets, currentReport, revised, assessingStartedCourse, assessmentChoices) {
    if (!context.entries.length) return null;
    const saved = currentReport ? reportObjectiveIds(currentReport) : [];
    // Existing assessments retain their original targets. The scheduler never
    // rewrites a completed report, including older multi-theme assessments.
    if (currentReport && !isLessonPreparation(currentReport)) {
        return targets.length === saved.length && targets.every((id, index) => id === saved[index])
            ? null : 'SUPPLEMENTAL_ASSESSED_THEMES_IMMUTABLE';
    }
    // A late grade on an older lesson may make a prepared target acquired. Once
    // this booked lesson has begun, its actual assessment must still be recorded
    // against the preparation that was saved for it, without changing history.
    if (assessingStartedCourse && saved.length) {
        return targets.length === saved.length && targets.every((id, index) => id === saved[index])
            ? null : 'SUPPLEMENTAL_STARTED_THEMES_IMMUTABLE';
    }
    if (!Number.isInteger(context.units) || context.units < 1) return 'SUPPLEMENTAL_ONE_THEME_PER_COURSE_REQUIRED';
    const wholeSupplemental = context.entries.length === context.units;
    if ((wholeSupplemental && targets.length !== context.units) || targets.length < context.entries.length) return 'SUPPLEMENTAL_ONE_THEME_PER_COURSE_REQUIRED';
    const eligible = new Set((assessingStartedCourse ? assessmentChoices : plan.nonAcquiredObjectives || []).map(objective => objective.id));
    for (const entry of context.entries) {
        // Included curriculum lessons can legitimately cover several objectives
        // in one unit. Only wholly supplemental bookings have an unconditional
        // one-target-per-position mapping. In a mixed booking with grouped
        // included themes, its persisted extra theme must remain explicitly named.
        const selected = targets.length === context.units ? targets[Number(entry.unitIndex || 1) - 1]
            : !wholeSupplemental && targets.includes(entry.objectiveId) ? entry.objectiveId : null;
        if (!selected) return 'SUPPLEMENTAL_ONE_THEME_PER_COURSE_REQUIRED';
        if (assessingStartedCourse && entry.objectiveId
            && (!entry.startAt || new Date(entry.startAt).getTime() <= Date.now())) {
            if (selected !== entry.objectiveId) return 'SUPPLEMENTAL_STARTED_THEMES_IMMUTABLE';
            continue;
        }
        if (entry.objectiveId && selected !== entry.objectiveId && !revised) return 'SUPPLEMENTAL_THEMES_CHANGED_RELOAD';
        if (!eligible.has(selected)) return 'SUPPLEMENTAL_NON_ACQUIRED_THEME_REQUIRED';
        if (!assessingStartedCourse && pendingSupplementalThemesBefore(plan, entry.startAt || context.startAt).has(selected)) return 'SUPPLEMENTAL_THEME_ASSESSMENT_PENDING';
        if (!assessingStartedCourse && (plan.entries || []).some(other => String(other.reservationId) !== String(entry.reservationId)
            && other.status === 'assigned' && other.objectiveId === selected
            && new Date(other.endAt || other.startAt).getTime() > Date.now())) return 'SUPPLEMENTAL_THEME_ALREADY_ASSIGNED';
    }
    return null;
}

function supplementalUnitFacts(report) {
    const facts = Array.isArray(report?.supplemental_unit_assessments) ? report.supplemental_unit_assessments : [];
    if (facts.length) normalizeUnitAssessments(facts, { unitCount: Number(report.supplemental_unit_count) });
    // Preserve the database's original timestamp precision verbatim. The
    // immutable SQL guard compares every previous fact, not a rounded copy.
    return facts;
}

function supplementalUnitMode(context, report) {
    if (!Number.isInteger(context.units) || context.units <= 1) return false;
    if (Number(report?.supplemental_unit_count) === context.units) return true;
    if (context.entries.length !== context.units) return false;
    // An older completed aggregate report has no unit-by-unit evidence. Preserve
    // that historical report; never manufacture individual historical grades.
    return !(report && !isLessonPreparation(report) && !Number(report.supplemental_unit_count)
        && !supplementalUnitFacts(report).length);
}

function supplementalUnitDetails(plan, context, report, slot, user) {
    if (!supplementalUnitMode(context, report)) return { per_unit_reporting: false, supplemental_units: [] };
    const facts = supplementalUnitFacts(report);
    const now = Date.now();
    const slotStart = new Date(slot.start_at).getTime();
    const definitions = new Map(COMPETENCY_GROUPS.flatMap(group => group.objectives.map(objective => [objective.id, objective])));
    const units = Array.from({ length: context.units }, (_, index) => {
        const unitIndex = index + 1;
        const start = new Date(slotStart + index * 45 * 60000);
        const end = new Date(start.getTime() + 45 * 60000);
        const state = supplementalAssessmentState(plan, user, start, report);
        const options = (plan.persisted && plan.storage_ready ? state.choices : []).filter(objective => sanitizeObjectiveIds([objective.id]).length
            && !objective.id.startsWith('c4_'));
        const entry = context.entries.find(item => Number(item.unitIndex) === unitIndex);
        const fact = facts.find(item => Number(item.unit_index) === unitIndex) || null;
        const objectiveId = fact?.objective_id || entry?.objectiveId || null;
        const allowed = objectiveId ? [{ id: objectiveId, title: definitions.get(objectiveId)?.title || objectiveId }]
            : options.map(objective => ({ id: objective.id, title: objective.title }));
        const priorAssessed = Array.from({ length: index }, (_, previous) => previous + 1)
            .every(previous => facts.some(item => Number(item.unit_index) === previous));
        const ended = end.getTime() <= now;
        const allowSummary = plan.persisted && plan.storage_ready && state.allAcquired && !objectiveId;
        return { unit_index: unitIndex, start_at: start.toISOString(), end_at: end.toISOString(),
            objective_id: objectiveId, objective_title: objectiveId ? definitions.get(objectiveId)?.title || objectiveId : null,
            assessment: fact, theme_prepared: Boolean(entry?.objectiveId), objective_options: allowed,
            allow_summary_without_theme: Boolean(allowSummary),
            can_assess: !fact && ended && priorAssessed && (allowed.length > 0 || allowSummary),
            status: fact ? 'assessed' : !ended ? 'not_ended' : !plan.persisted || !plan.storage_ready ? 'storage_unavailable' : !priorAssessed ? 'awaiting_prior_assessment'
                : allowed.length || allowSummary ? 'ready' : 'needs_instructor_review' };
    });
    const batch = [];
    const plannedBatch = [];
    if (plan.persisted && plan.storage_ready) {
        for (const unit of units) {
            if (unit.assessment) continue;
            if (!unit.objective_options.length && !unit.allow_summary_without_theme) break;
            plannedBatch.push(unit.unit_index);
            if (batch.length === plannedBatch.length - 1 && new Date(unit.end_at).getTime() <= now) batch.push(unit.unit_index);
        }
    }
    return { per_unit_reporting: true, supplemental_unit_count: context.units, supplemental_units: units, batch_unit_indexes: batch,
        ...(slotStart <= now && plannedBatch.length > 1 ? { planned_batch_unit_indexes: plannedBatch,
            batch_can_publish: batch.length === plannedBatch.length } : {}) };
}

function validateUnitReports(requested, details, currentReport, user) {
    if (!Array.isArray(requested) || !requested.length || requested.length > details.supplemental_units.length) {
        throw new Error('SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID');
    }
    const facts = [...supplementalUnitFacts(currentReport)];
    const now = new Date();
    for (const request of requested) {
        const unit = details.supplemental_units.find(item => item.unit_index === request?.unit_index);
        const summaryOnly = request?.summary_only === true;
        if (!unit || (summaryOnly ? request.objective_id != null || request.level != null
            : ![1, 3].includes(request.level) || sanitizeObjectiveIds([request.objective_id]).length !== 1)) {
            throw new Error('SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID');
        }
        if (facts.some(item => item.unit_index === unit.unit_index)) throw new Error('SUPPLEMENTAL_UNIT_ALREADY_ASSESSED');
        if (new Date(unit.end_at) > now) throw new Error('SUPPLEMENTAL_UNIT_NOT_ENDED');
        if (facts.filter(item => item.unit_index < unit.unit_index).length !== unit.unit_index - 1) {
            throw new Error('SUPPLEMENTAL_THEME_ASSESSMENT_PENDING');
        }
        if (unit.objective_id && request.objective_id !== unit.objective_id) throw new Error('SUPPLEMENTAL_UNIT_THEME_IMMUTABLE');
        const prior = new Map(facts.filter(item => item.unit_index < unit.unit_index).map(item => [item.objective_id, item.level]));
        if (summaryOnly && !unit.allow_summary_without_theme
            && !(unit.objective_options.length && unit.objective_options.every(option => prior.get(option.id) === 3))) {
            throw new Error('SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID');
        }
        if (!summaryOnly && (!unit.objective_options.some(objective => objective.id === request.objective_id)
            || (!unit.objective_id && prior.get(request.objective_id) === 3))) {
            throw new Error('SUPPLEMENTAL_NON_ACQUIRED_THEME_REQUIRED');
        }
        if (isAutomatic(user) && request.objective_id === 'c1_6') throw new Error('MANUAL_OBJECTIVE_NOT_APPLICABLE');
        facts.push({ unit_index: unit.unit_index, objective_id: summaryOnly ? null : request.objective_id,
            level: summaryOnly ? null : request.level, ...(summaryOnly ? { summary_only: true } : {}), assessed_at: now.toISOString() });
    }
    return facts.sort((left, right) => left.unit_index - right.unit_index);
}

function hasActualReport(report) {
    return report && !isLessonPreparation(report) && (!Number(report.supplemental_unit_count) || isComplete(report));
}

async function loadFinishLesson(supabase, user, reservation, slot) {
    try {
        const context = await getPackFinishContext(supabase, reservation.email, { ...user, email: reservation.email });
        if (!context.eligible) return { eligible: false, storage_ready: true };
        const lesson = await getLessonFinishContext(supabase, context, slot.id);
        const finals = context.pack.last_course_numbers;
        const courseNumbers = (lesson.course_numbers || []).filter((number) => finals.includes(Number(number)));
        return { ...lesson, eligible: true, storage_ready: true, choice: context.choice,
            pack: context.pack, last_course_numbers: finals, refinement_course_numbers: courseNumbers,
            max_validated_themes: context.choice === 'refinement' && lesson.in_final_pair ? courseNumbers.length : 0 };
    } catch (error) {
        if (migrationMissing(error)) return { eligible: false, storage_ready: false };
        throw error;
    }
}

async function loadInstructor(supabase, session) {
    const { data, error } = await supabase.from('instructors').select('id,prenom,nom,email,is_active').ilike('email', email(session.email).replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (error) throw error;
    if (!data || data.is_active === false) throw new Error('ACCOUNT_DISABLED');
    return data;
}

async function loadLesson(supabase, slotId, instructor) {
    const query = supabase.from('slots')
        .select('id,start_at,end_at,status,instructor,instructor_id,reservations(id,email,user_id,created_at,first_name,last_name,status,lesson_contract_id)')
        .eq('id', slotId);
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    const { trustedInstructorLabels, instructorOwnsSlot } = require('./_lib/instructor-identity');
    const labels = instructor && data && data.instructor_id == null ? await trustedInstructorLabels(supabase, instructor) : [];
    const reservations = (data?.reservations || []).filter((row) => ['upcoming', 'booked', 'pending', 'done', 'completed'].includes(row.status));
    const reservation = reservations.length === 1 ? reservations[0] : null;
    if (!data || (instructor && !instructorOwnsSlot(data, instructor, labels))
        || !reservation?.id || !reservation.email) throw new Error('LESSON_NOT_FOUND');
    return { slot: data, reservation };
}

async function loadStudentReports(supabase, studentEmail, studentId) {
    return loadLessonReports(supabase, email(studentEmail), false, studentId);
}

async function loadLessonProgress(supabase, slot, reservation, now) {
    const student = email(reservation.email).replace(/[\\%_]/g, '\\$&');
    const [profile, bookings] = await Promise.all([
        supabase.from('users').select('id,created_at,account_deleted_at,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,transmission_type,active_lesson_contract_id')
            .ilike('email', student).maybeSingle(),
        supabase.from('reservations').select('id,email,user_id,created_at,status,lesson_contract_id,slots(id,start_at,end_at,status,instructor,instructor_id)').ilike('email', student)
    ]);
    if (profile.error) throw profile.error;
    if (bookings.error) throw bookings.error;
    let user = profile.data || {};
    const currentContract = isCurrentContract(user, reservation);
    let initial = currentContract ? Math.max(0, Number(user.hours_completed_initial) || 0) : 0;
    if (!currentContract && reservation.lesson_contract_id) {
        const archived = await supabase.from('lesson_contracts').select('forfait,hours_goal,hours_completed_initial,lesson_unit_minutes')
            .eq('id', reservation.lesson_contract_id).ilike('user_email', student).maybeSingle();
        if (archived.error && !missingStorage(archived.error)) throw archived.error;
        if (archived.data) {
            const transmission = getPackDefinition(archived.data.forfait)?.transmissions?.[0];
            user = { ...archived.data, transmission_type: transmission || undefined };
            initial = Math.max(0, Number(user.hours_completed_initial) || 0);
        }
    }
    const attended = await annotateLessonAttendance(supabase, bookings.data || []);
    const cycleBookings = attended.filter(row => (row.lesson_contract_id || null) === (reservation.lesson_contract_id || null));
    const preceding = precedingDrivingBookings(cycleBookings, reservation.id, slot);
    const completed = preceding.filter(row => new Date(first(row.slots).end_at).getTime() <= now);
    const count = rows => rows.reduce((total, row) => total + drivingLessonUnits(row.slots, user.lesson_unit_minutes), 0);
    return {
        user, student: profile.data, studentId: profile.data?.id, currentContract, completed, cycleBookings,
        cycleIds: new Set(cycleBookings.map(row => String(row.id))),
        completedLessons: count(completed) + initial,
        courseNumber: Math.floor(count(preceding) + initial) + 1,
        courseCount: drivingLessonUnits(slot, user.lesson_unit_minutes) || 1
    };
}

function buildReportPlan(reports, progress, reservation, slot) {
    const currentReport = reports.find(report => String(report.reservation_id) === String(reservation.id)) || null;
    const historicalReports = reports.filter(report => String(report.reservation_id) !== String(reservation.id)
        && new Date(report.lesson_date) < new Date(slot.start_at));
    const previousReports = historicalReports.filter(report => progress.cycleIds.has(String(report.reservation_id)) && !isLessonPreparation(report));
    const planContext = {
        reservationId: reservation.id, historyReports: historicalReports, courseNumber: progress.courseNumber,
        courseCount: progress.courseCount, completedLessons: progress.completedLessons,
        missingReports: progress.completed.filter(row =>
            !reports.some(report => String(report.reservation_id) === String(row.id) && hasActualReport(report))).length
    };
    const pedagogical = summarizePedagogicalPlan(currentReport ? [...previousReports, currentReport] : previousReports, progress.user, planContext);
    return { currentReport, previousReports, planContext, pedagogical };
}

function themeSummary(ids, saved, options = {}) {
    const titles = new Map(COMPETENCY_GROUPS.filter(group => group.id !== 'c4')
        .flatMap(group => group.objectives.map(({ id, title }) => [id, title])));
    const objectives = ids.filter(id => titles.has(id)).map(id => ({ id, title: titles.get(id) }));
    return { lesson: { objective_ids: objectives.map(objective => objective.id), themes_saved: saved && objectives.length > 0, ...options }, objectives };
}

async function loadLessonThemeSummary(supabase, slot, reservation) {
    const [report, assignments] = await Promise.all([
        supabase.from('lesson_reports').select('*').eq('reservation_id', reservation.id).maybeSingle(),
        supabase.from('student_supplemental_lesson_assignments').select('objective_id,unit_index')
            .eq('reservation_id', reservation.id).eq('slot_id', slot.id)
            .in('status', ['assigned', 'awaiting_assessment', 'needs_instructor_preparation', 'all_acquired']).order('unit_index')
    ]);
    if (report.error) throw report.error;
    if (assignments.error && !missingStorage(assignments.error)) throw assignments.error;
    const recorded = reportObjectiveIds(report.data);
    const units = assignments.data || [];
    const supplemental = sanitizeObjectiveIds(units.map(entry => entry.objective_id));
    if (report.data && hasActualReport(report.data)) return themeSummary(recorded, true);
    const saved = sanitizeObjectiveIds([...recorded, ...supplemental]);
    const firstSupplementalUnit = units.length ? Number(units[0].unit_index) || 1 : null;
    if (recorded.length || firstSupplementalUnit === 1) return themeSummary(saved, true);

    const progress = await loadLessonProgress(supabase, slot, reservation, Date.now());
    if (firstSupplementalUnit) progress.courseCount = firstSupplementalUnit - 1;
    const finish = progress.currentContract ? await loadFinishLesson(supabase, progress.user, reservation, slot) : null;
    if (!finish?.in_final_pair) {
        const { objectiveIds } = curriculumLessonFor(progress.user, progress.courseNumber, progress.courseCount);
        return themeSummary(sanitizeObjectiveIds([...objectiveIds, ...saved]), false,
            objectiveIds.length ? { themes_source: 'programme' } : {});
    }
    const reports = finish.choice === 'refinement' ? await loadStudentReports(supabase, reservation.email, progress.studentId) : [];
    const { pedagogical } = buildReportPlan(reports, progress, reservation, slot);
    const { next } = applyPackFinishRecommendation(pedagogical, finish);
    return themeSummary(sanitizeObjectiveIds([...next.objectiveIds, ...saved]), false, {
        pack_finish_choice: finish.choice || null,
        ...(next.choiceRequired ? { choice_required: true } : {}),
        ...(next.objectiveIds.length ? { themes_source: 'refinement' } : {})
    });
}

function isCorrectionAttempt(reports, objectiveIds) {
    const latest = new Map();
    reports.forEach((report) => {
        const competencies = report?.competencies || {};
        reportObjectiveIds(report).forEach((id) => latest.set(id, Number(competencies[id] || 0)));
    });
    return objectiveIds.every((id) => latest.has(id));
}

function findCorrectionSource(reports, objectiveIds) {
    return [...reports].reverse().find((report) => {
        const ids = reportObjectiveIds(report).filter((id) => objectiveIds.includes(id));
        return ids.length > 0;
    }) || null;
}

async function queueExamRequestWhenReady(supabase, session, instructor, reservation, user, reports) {
    const practicalCompetencies = summarizeCompetencies(reports, user).items
        .filter((competency) => ['c1', 'c2', 'c3'].includes(competency.id));
    const ready = practicalCompetencies.length === 3
        && practicalCompetencies.every((competency) => competency.validated === true);
    if (!ready) return { ready: false, queued: false };

    try {
        const request = await createExamRequest(supabase, session, {
            student_email: reservation.email,
            student_name: `${reservation.first_name || ''} ${reservation.last_name || ''}`.trim(),
            instructor: `${instructor.prenom || ''} ${instructor.nom || ''}`.replace(/\s*\(saisie admin\)\s*$/i, '').trim() || instructor.prenom,
            comment: 'Toutes les compétences pratiques (1 à 3) ont été validées acquises. Demande créée automatiquement après le dernier bilan.'
        });
        return { ready: true, queued: true, request_id: request?.id || null };
    } catch (error) {
        console.error('automatic exam request:', error.message);
        return { ready: true, queued: false, error: 'EXAM_REQUEST_QUEUE_FAILED' };
    }
}

async function saveConsecutiveDraftResponse(db, scope, body) {
    if (!scope.slots.length) return response(409, { ok: false, error: 'CONSECUTIVE_REPORTS_CHANGED' });
    const draft = await saveConsecutiveDraft(db, scope, body.draft, body.expected_draft_revision, body.draft_group);
    return response(200, { ok: true, draft });
}

async function clearConsecutiveDraftSafely(db, scope) {
    if (!scope.slots.length) return;
    try { await clearConsecutiveDraft(db, scope); }
    catch (error) { console.error('consecutive-lesson-drafts:', error?.code || 'UNAVAILABLE'); }
}

async function saveConsecutiveReports(db, event, body, chain, examContext) {
    if (chain.length > 1 && Date.parse(chain.at(-1).end_at) > Date.now()) {
        return response(409, { ok: false, error: 'CONSECUTIVE_REPORTS_NOT_ENDED' });
    }
    const input = body.lesson_reports;
    if (chain.length < 2 || !Array.isArray(input) || input.length !== chain.length
        || chain.some((member, index) => input[index]?.slot_id !== member.slot_id || input[index]?.reservation_id !== member.reservation_id)) {
        return response(409, { ok: false, error: 'CONSECUTIVE_REPORTS_CHANGED' });
    }
    const prepared = [];
    const shared = { summary: body.summary, strengths: body.strengths, next_objective: body.next_objective };
    for (const member of input) {
        const phase = await lessonReport({ ...event, body: JSON.stringify({ ...member, ...shared,
            action: Object.hasOwn(member, 'unit_assessments') ? 'assess_units' : 'assess' }) }, true);
        if (!phase.payload) return phase;
        if (!isComplete(phase.payload)) return response(400, { ok: false, error: 'CONSECUTIVE_REPORTS_INVALID' });
        prepared.push(phase);
    }
    const result = await db.rpc('save_consecutive_lesson_reports', { p_reports: prepared });
    if (result.error) {
        if (['PGRST202', '42883'].includes(result.error.code)) return response(503, { ok: false, error: 'CONSECUTIVE_REPORTS_UNAVAILABLE' });
        throw result.error;
    }
    const committed = result.data?.reports;
    const saved = chain.map(({ slot_id, reservation_id }) => ({ slot_id, reservation_id }));
    if (committed?.length !== saved.length) throw new Error('CONSECUTIVE_REPORTS_UNCONFIRMED');
    const { session, instructor, reservation, user, reports, draftScope } = examContext;
    await clearConsecutiveDraftSafely(db, draftScope);
    const replaced = new Set(saved.map(row => row.reservation_id));
    if (committed.some(report => Object.keys(report.competencies || {}).length)) {
        await queueExamRequestWhenReady(db, session, instructor, reservation, user,
            [...reports.filter(report => !replaced.has(report.reservation_id)), ...committed]);
    }
    return response(200, { ok: true, report_completed: true, saved_lessons: saved });
}

async function lessonReport(event, prepareGroupedWrite = false) {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['instructor', 'admin']), supabase);
        const isAdmin = session.app_role === 'admin';
        let instructor = isAdmin ? null : await loadInstructor(supabase, session);
        const body = event.httpMethod === 'POST' ? parseJsonBody(event) || {} : event.queryStringParameters || {};
        if (event.httpMethod === 'GET' && body.action === 'pending') {
            return response(200, { ok: true, items: await loadPendingReports(supabase, instructor) });
        }
        const slotId = clean(body.slot_id || body.slotId, 80);
        if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(slotId)) return response(400, { ok: false, error: 'SLOT_REQUIRED' });
        const { slot, reservation: originalReservation } = await loadLesson(supabase, slotId, instructor);
        const reservationId = String(body.reservation_id || '').trim().toLowerCase();
        if (reservationId && reservationId !== String(originalReservation.id).toLowerCase()) throw new Error('LESSON_NOT_FOUND');
        if (event.httpMethod === 'GET' && body.summary === '1') {
            return response(200, { ok: true, ...await loadLessonThemeSummary(supabase, slot, originalReservation) });
        }
        const [reservation] = await annotateLessonAttendance(supabase,[originalReservation],{includeActor:true});
        if (event.httpMethod === 'POST' && isAbsent(reservation)) return response(409,{ok:false,error:'LESSON_MARKED_ABSENT'});
        const slotInstructor = instructor;
        if (isAdmin) instructor = { email: session.email, prenom: slot.instructor || 'Moniteur', nom: '(saisie admin)' };
        const progress = await loadLessonProgress(supabase, slot, reservation, Date.now());
        const { user, completed: completedBookings } = progress;
        const lessonStarted = new Date(slot.start_at).getTime() <= Date.now();
        const canAssess = lessonStarted && !isAbsent(reservation);
        const noteContext = lessonNoteContext(progress.student, reservation, slot, session, slotInstructor);
        if (event.httpMethod === 'POST' && body.action === 'save_internal_note') {
            if (isAdmin) return response(403, { ok: false, error: 'INTERNAL_NOTE_READ_ONLY' });
            if (!reservationId) return response(400, { ok: false, error: 'INTERNAL_NOTE_INVALID' });
            if (!lessonStarted) return response(409, { ok: false, error: 'LESSON_NOT_STARTED' });
            const note = await saveLessonNote(supabase, noteContext, slot, slotInstructor, body);
            return response(200, { ok: true, internal_notes_can_edit: true, ...note });
        }
        let reports;
        try {
            reports = await loadStudentReports(supabase, reservation.email, progress.studentId);
        } catch (error) {
            if (missingStorage(error)) return response(503, { ok: false, error: 'LESSON_REPORTS_STORAGE_MISSING' });
            throw error;
        }
        const groupingRequested = event.httpMethod === 'POST' && body.action === 'assess_consecutive';
        const draftRequested = event.httpMethod === 'POST' && body.action === 'save_consecutive_draft';
        let consecutive = [];
        if (groupingRequested || draftRequested || (event.httpMethod === 'GET' && body.individual !== '1')) {
            try { consecutive = await openConsecutiveLessons(supabase, progress, reports, reservation, slot, Date.now()); }
            catch (error) {
                console.error('consecutive-lesson-reports:', error?.code || 'UNAVAILABLE');
                if (groupingRequested || draftRequested) return response(503, { ok: false, error: 'CONSECUTIVE_REPORTS_UNAVAILABLE' });
            }
        }
        const draftScope = { studentId: progress.studentId, actorEmail: session.email, slots: consecutive };
        if (groupingRequested) return await saveConsecutiveReports(supabase, event, body, consecutive, { session, instructor, reservation, user, reports, draftScope });
        if (draftRequested && consecutive.length) return await saveConsecutiveDraftResponse(supabase, draftScope, body);
        const { currentReport, previousReports, planContext, pedagogical } = buildReportPlan(reports, progress, reservation, slot);
        const packFinish = progress.currentContract ? await loadFinishLesson(supabase, user, reservation, slot) : { eligible: false, storage_ready: true };
        if (prepareGroupedWrite && packFinish.in_final_pair && packFinish.choice === 'mock_exam') {
            return response(409, { ok: false, error: 'CONSECUTIVE_REPORTS_CHANGED' });
        }
        applyPackFinishRecommendation(pedagogical, packFinish);
        const includedObjectiveIds = [...(pedagogical.next.objectiveIds || [])];
        // Authorization and reservation ownership have been checked before any
        // cross-reservation preparation context is read or updated.
        const [supplemental, notes] = await Promise.all([
            refreshSupplementalSafely(supabase, reservation.email),
            event.httpMethod === 'GET' ? loadLessonNotes(supabase, noteContext, slot, slotInstructor) : null
        ]);
        attachSupplementalPlan(pedagogical, supplemental, reservation.id);
        const supplementalContext = supplementalTargets(supplemental, reservation, slot);
        const finishCourseNumber = packFinish.in_final_pair ? Number(packFinish.course_numbers?.[0]) : null;
        const supplementalCourseNumber = supplementalFirstCourseNumber(supplementalContext);
        const reportCourseNumber = Number(currentReport?.course_number || supplementalCourseNumber
            || (Number.isInteger(finishCourseNumber) && finishCourseNumber > 0 ? finishCourseNumber : progress.courseNumber));
        const assignedObjectiveIds = currentReport ? reportObjectiveIds(currentReport) : supplementalContext.ids;
        const mixedBooking = supplementalContext.entries.length > 0 && supplementalContext.entries.length < supplementalContext.units;
        const singleSupplementalCourse = supplementalContext.units === 1 && supplementalContext.entries.length === 1;
        const singleSupplementalTheme = singleSupplementalCourse && (!currentReport || assignedObjectiveIds.length === 1);
        const lessonObjectiveIds = assignedObjectiveIds.length || singleSupplementalTheme || hasActualReport(currentReport) ? assignedObjectiveIds : mixedBooking
            ? sanitizeObjectiveIds([...includedObjectiveIds, ...supplementalContext.entries.map(entry => entry.objectiveId)])
            : pedagogical.next.objectiveIds;
        const assessmentState = supplementalAssessmentState(supplemental, user, slot.start_at, currentReport);
        const assessmentChoices = assessmentState.choices;
        const unitDetails = supplementalUnitDetails(supplemental, supplementalContext, currentReport, slot, user);
        if (!draftScope.slots.length && body.individual !== '1' && canAssess && noteContext
            && slot.status !== 'permis' && unitDetails.planned_batch_unit_indexes?.length) {
            draftScope.slots = [{ slot_id: slot.id, reservation_id: reservation.id, start_at: slot.start_at, end_at: slot.end_at }];
        }
        if (draftRequested) return await saveConsecutiveDraftResponse(supabase, draftScope, body);
        const allowSummary = singleSupplementalCourse && new Date(slot.end_at).getTime() <= Date.now() && supplemental.persisted && supplemental.storage_ready
            && assessmentState.allAcquired && !assignedObjectiveIds.length;

        if (event.httpMethod === 'GET') {
            let privateDraft = null;
            if (draftScope.slots.length) {
                try { privateDraft = await loadConsecutiveDraft(supabase, draftScope); }
                catch (error) {
                    console.error('consecutive-lesson-drafts:', error?.code || 'UNAVAILABLE');
                    privateDraft = { ready: false, draft: null };
                }
            }
            // Preserve the theme of a started lesson or an existing assessment.
            // A new choice comes only from the actual competency backlog.
            const lockedTheme = assignedObjectiveIds.length > 0 && (lessonStarted || currentReport && !isLessonPreparation(currentReport));
            const choices = lessonStarted ? assessmentChoices : supplemental.nonAcquiredObjectives || [];
            const pendingThemes = singleSupplementalCourse && !lockedTheme && !lessonStarted ? pendingSupplementalThemesBefore(supplemental, slot.start_at) : new Set();
            const supplementalThemeIds = singleSupplementalCourse
                ? lockedTheme ? assignedObjectiveIds : choices.map(objective => objective.id).filter(id => !pendingThemes.has(id))
                : null;
            const objectiveIds = supplementalThemeIds ? lessonObjectiveIds.filter(id => supplementalThemeIds.includes(id)) : lessonObjectiveIds;
            const curriculum = curriculumFor(user).filter(group => group.id !== 'c4');
            const objectives = new Map(curriculum.flatMap(group => group.objectives.map(objective => [objective.id, { ...objective, competency: group.id }])));
            const recommendation = { ...pedagogical.next, courseNumber: reportCourseNumber, objectiveIds,
                objectives: objectiveIds.map(id => objectives.get(id)).filter(Boolean) };
            return response(200, {
                ok: true,
                storage_ready: true,
                ...notes,
                internal_notes_can_edit: notes.internal_notes_ready && !isAdmin && canAssess,
                report: currentReport,
                reports: annotateLessonReports(reports),
                curriculum,
                pedagogical: { ...pedagogical, next: recommendation },
                pack_finish: packFinish,
                recommendation,
                lesson: {
                    ...unitDetails,
                    reservation_id: reservation.id,
                    ...(consecutive.length ? { consecutive_slots: consecutive,
                        consecutive_can_publish: Date.parse(consecutive.at(-1).end_at) <= Date.now() } : {}),
                    ...(privateDraft ? { consecutive_draft_ready: privateDraft.ready, consecutive_draft: privateDraft.draft,
                        consecutive_draft_group: privateDraft.groupKey || null } : {}),
                    objective_ids: objectiveIds,
                    single_supplemental_theme: singleSupplementalTheme,
                    allow_summary_without_theme: Boolean(allowSummary),
                    supplemental_theme_ids: supplementalThemeIds,
                    supplemental_first_assessment: singleSupplementalCourse && !lockedTheme && lessonStarted
                        && supplementalThemeIds.length > 0 && assessmentState.onlyUnassessed,
                    themes_saved: assignedObjectiveIds.length > 0,
                    report_completed: isComplete(currentReport),
                    student_name: `${reservation.first_name || ''} ${reservation.last_name || ''}`.trim(),
                    lesson_date: slot.start_at,
                    course_number: reportCourseNumber,
                    duration_minutes: Math.round((new Date(slot.end_at) - new Date(slot.start_at)) / 60000),
                    attendance:reservation.attendance || null, attendance_status:reservation.attendance_status,
                    can_assess: canAssess,
                    max_validated_themes: packFinish.max_validated_themes || null,
                    refinement_course_numbers: packFinish.refinement_course_numbers || []
                }
            });
        }

        const summary = clean(body.summary, 1200);
        const nextObjective = clean(body.next_objective || body.nextObjective, 1200);
        const preparation = body.action === 'prepare';
        const unitAssessment = ['assess_unit', 'assess_units'].includes(body.action);
        const requestedUnits = body.action === 'assess_units' ? body.unit_assessments : [body];
        if (preparation && currentReport && !isLessonPreparation(currentReport)) return response(409, { ok: false, error: 'REPORT_ALREADY_COMPLETED' });
        if (!preparation && !lessonStarted) return response(409, { ok: false, error: 'LESSON_NOT_STARTED' });
        if (!preparation && (!summary || !nextObjective)) return response(400, { ok: false, error: 'REPORT_REQUIRED' });
        if (unitDetails.per_unit_reporting && !preparation && !unitAssessment) return response(409, { ok: false, error: 'SUPPLEMENTAL_UNIT_ASSESSMENT_REQUIRED' });
        if (unitAssessment && !unitDetails.per_unit_reporting) return response(409, { ok: false, error: 'SUPPLEMENTAL_UNIT_REPORT_NOT_APPLICABLE' });
        if (unitAssessment && (!supplemental.persisted || !supplemental.storage_ready)) return response(503, { ok: false, error: 'SUPPLEMENTAL_PLAN_UNAVAILABLE' });
        const unitFacts = unitAssessment ? validateUnitReports(requestedUnits, unitDetails, currentReport, user) : null;
        const requestedObjectiveIds = unitAssessment ? [...new Set(unitFacts.map(item => item.objective_id).filter(Boolean))]
            : sanitizeObjectiveIds(body.target_objective_ids || body.targetObjectiveIds);
        if (!unitAssessment && supplementalContext.entries.length && assignedObjectiveIds.length && body.revise_themes !== true
            && requestedObjectiveIds.length && (requestedObjectiveIds.length !== assignedObjectiveIds.length
                || requestedObjectiveIds.some((id, index) => id !== assignedObjectiveIds[index]))) {
            return response(409, { ok: false, error: 'SUPPLEMENTAL_THEMES_CHANGED_RELOAD' });
        }
        const targetObjectiveIds = !unitAssessment && assignedObjectiveIds.length && body.revise_themes !== true
            && (!preparation || supplementalContext.entries.length) ? assignedObjectiveIds : requestedObjectiveIds;
        const summaryOnly = !preparation && !unitAssessment && allowSummary && !targetObjectiveIds.length;
        const unitSummaryOnly = unitAssessment && unitFacts.every(item => item.summary_only === true);
        if ((!targetObjectiveIds.length && !summaryOnly && !unitSummaryOnly) || targetObjectiveIds.some((id) => id.startsWith('c4_'))) return response(400, { ok: false, error: 'LESSON_OBJECTIVES_REQUIRED' });
        if (isAutomatic(user) && targetObjectiveIds.includes('c1_6')) return response(400, { ok: false, error: 'MANUAL_OBJECTIVE_NOT_APPLICABLE' });
        const supplementalError = !unitAssessment && !summaryOnly && validateSupplementalTargets(supplemental, supplementalContext, targetObjectiveIds, currentReport, body.revise_themes === true,
            !preparation && lessonStarted, assessmentChoices);
        if (supplementalError) return response(['SUPPLEMENTAL_THEMES_CHANGED_RELOAD', 'SUPPLEMENTAL_THEME_ALREADY_ASSIGNED', 'SUPPLEMENTAL_THEME_ASSESSMENT_PENDING'].includes(supplementalError) ? 409 : 400,
            { ok: false, error: supplementalError });
        const competencies = unitAssessment ? Object.fromEntries(unitFacts.filter(item => !item.summary_only).map(item => [item.objective_id, item.level]))
            : preparation || summaryOnly ? {} : normalizeLessonAssessment(body.competencies, targetObjectiveIds);
        const refinementAssignments = normalizeRefinementAssignments(body.refinement_course_assignments,
            competencies, targetObjectiveIds, packFinish, currentReport?.refinement_course_assignments);
        const now = new Date().toISOString();
        const inRework = packFinish.in_final_pair && packFinish.choice === 'refinement' || supplementalContext.entries.length > 0;
        const isCorrection = currentReport?.is_correction ?? (inRework && targetObjectiveIds.length > 0 && isCorrectionAttempt(previousReports, targetObjectiveIds));
        const sourceReport = isCorrection ? findCorrectionSource(previousReports, targetObjectiveIds) : null;
        const payload = {
            reservation_id: reservation.id,
            slot_id: slot.id,
            student_email: email(reservation.email),
            instructor_email: email(instructor.email),
            instructor_name: `${instructor.prenom || ''} ${instructor.nom || ''}`.trim() || instructor.prenom,
            lesson_date: slot.start_at,
            summary,
            strengths: clean(body.strengths, 1200),
            next_objective: nextObjective,
            competencies,
            course_number: reportCourseNumber,
            curriculum_lesson_number: lessonPlanFor(user).find((lesson) => lesson.objectiveIds.some((id) => targetObjectiveIds.includes(id)))?.number || null,
            is_correction: !preparation && isCorrection,
            target_objective_ids: targetObjectiveIds,
            correction_source_report_id: currentReport?.correction_source_report_id || sourceReport?.id || null,
            published: true,
            updated_at: now
        };
        if (unitAssessment) {
            payload.supplemental_unit_assessments = unitFacts;
            payload.supplemental_unit_count = supplementalContext.units;
        }
        if (summaryOnly || currentReport?.supplemental_summary_only === true) {
            payload.supplemental_summary_only = summaryOnly;
        }
        if (refinementAssignments !== null) payload.refinement_course_assignments = refinementAssignments;
        if (currentReport && body.expected_updated_at !== currentReport.updated_at) return response(409, { ok: false, error: 'REPORT_CHANGED_RELOAD' });
        if (prepareGroupedWrite) {
            if (isComplete(currentReport)) return response(409, { ok: false, error: 'CONSECUTIVE_REPORTS_CHANGED' });
            return { payload, expected_report_id: currentReport?.id || null, expected_updated_at: currentReport?.updated_at || null,
                expected_instructor_id: slot.instructor_id || null, expected_student_id: progress.studentId, expected_end_at: slot.end_at };
        }
        // Conditional updates prevent a stale preparation from replacing a completed assessment.
        const result = currentReport
            ? await supabase.from('lesson_reports').update(payload).eq('id', currentReport.id).eq('updated_at', currentReport.updated_at).select('*').maybeSingle()
            : await supabase.from('lesson_reports').insert(payload).select('*').single();
        if (result.error?.code === '23505' || (!result.error && !result.data)) return response(409, { ok: false, error: 'REPORT_CHANGED_RELOAD' });
        if (result.error && missingStorage(result.error)) return response(503, { ok: false, error: 'LESSON_REPORTS_STORAGE_MISSING' });
        if (result.error) throw result.error;
        if (unitAssessment && isComplete(result.data)) await clearConsecutiveDraftSafely(supabase, draftScope);
        const refreshedReports = [...previousReports, result.data];
        const refreshedContext = { ...planContext, missingReports: completedBookings.filter((row) =>
            !refreshedReports.some((report) => String(report.reservation_id) === String(row.id) && hasActualReport(report))).length };
        const allUpdatedReports = [...reports.filter((report) => String(report.reservation_id) !== String(reservation.id)), result.data];
        const examRequest = preparation || summaryOnly || unitAssessment && requestedUnits.every(unit => unit.summary_only === true)
            || !(new Date(slot.end_at).getTime() <= Date.now())
            || (unitDetails.per_unit_reporting && !isComplete(result.data))
            ? { ready: false, queued: false }
            : await queueExamRequestWhenReady(supabase, session, instructor, reservation, user, allUpdatedReports);
        const refreshedPedagogical = applyPackFinishRecommendation(summarizePedagogicalPlan(refreshedReports, user, refreshedContext), packFinish);
        const refreshedSupplemental = await refreshSupplementalSafely(supabase, reservation.email);
        attachSupplementalPlan(refreshedPedagogical, refreshedSupplemental, reservation.id);
        return response(200, { ok: true, report: result.data, report_completed: isComplete(result.data), pack_finish: packFinish,
            lesson: supplementalUnitDetails(refreshedSupplemental, supplementalTargets(refreshedSupplemental, reservation, slot), result.data, slot, user),
            reports: annotateLessonReports(allUpdatedReports),
            pedagogical: refreshedPedagogical,
            exam_request: examRequest });
    } catch (error) {
        const noteErrors = { INTERNAL_NOTE_UNAVAILABLE: 503, INTERNAL_NOTE_CHANGED: 409, INTERNAL_NOTE_INVALID: 400 };
        if (Object.hasOwn(noteErrors, error.message)) return response(noteErrors[error.message], { ok: false, error: error.message });
        const draftErrors = { INVALID_CONSECUTIVE_DRAFT: 400, CONSECUTIVE_DRAFT_CHANGED: 409, CONSECUTIVE_DRAFTS_UNAVAILABLE: 503 };
        if (Object.hasOwn(draftErrors, error.message)) return response(draftErrors[error.message], { ok: false, error: error.message });
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = ['SUPPLEMENTAL_THEME_ALREADY_ASSIGNED', 'SUPPLEMENTAL_THEME_ASSESSMENT_PENDING',
            'SUPPLEMENTAL_UNIT_ASSESSMENT_IMMUTABLE', 'SUPPLEMENTAL_UNIT_ASSESSMENT_LEGACY_IMMUTABLE',
            'SUPPLEMENTAL_UNIT_ALREADY_ASSESSED', 'SUPPLEMENTAL_UNIT_NOT_ENDED', 'SUPPLEMENTAL_UNIT_THEME_IMMUTABLE',
            'SUPPLEMENTAL_UNIT_ASSESSMENT_NOT_ENDED', 'SUPPLEMENTAL_UNIT_ASSESSMENT_THEME_UNPREPARED', 'LESSON_MARKED_ABSENT',
            'REPORT_CHANGED_RELOAD', 'CONSECUTIVE_REPORTS_CHANGED'].includes(error.message) ? 409
            : ['ASSESSMENT_REQUIRED', 'REFINEMENT_THEME_LIMIT', 'REFINEMENT_ASSIGNMENTS_INVALID', 'SUPPLEMENTAL_THEME_COUNT',
                'SUPPLEMENTAL_THEME_ACQUIRED', 'SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID', 'SUPPLEMENTAL_UNIT_ASSESSMENTS_INVALID',
                'SUPPLEMENTAL_UNIT_ASSESSMENT_PUBLISHED_REQUIRED', 'SUPPLEMENTAL_SUMMARY_ONLY_INVALID',
                'SUPPLEMENTAL_NON_ACQUIRED_THEME_REQUIRED', 'MANUAL_OBJECTIVE_NOT_APPLICABLE', 'CONSECUTIVE_REPORTS_INVALID'].includes(error.message) ? 400
                : error.message === 'LESSON_NOT_FOUND' ? 404 : authErrors.includes(error.message) ? 401 : 500;
        console.error('instructor-lesson-report:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : error.message || 'LESSON_REPORT_FAILED' });
    }
}

exports.handler = event => lessonReport(event);

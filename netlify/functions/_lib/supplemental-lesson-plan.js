const { getPackDefinition } = require('./catalog');
const { isCurrentContract } = require('./lesson-contracts');
const { COMPETENCY_GROUPS, isAutomatic, reportObjectiveIds, isLessonPreparation, summarizeCompetencies } = require('./student-journey');
const { hasUnitAssessmentModel, unitAssessmentComplete, unitAssessmentFor, expandUnitAssessmentReports } = require('./supplemental-unit-assessment');

const ACTIVE_STATUSES = new Set(['upcoming', 'booked', 'pending', 'done', 'completed']);
const { isAbsent } = require('./lesson-attendance');
const LESSON_MS = 45 * 60000;
const OBJECTIVES = Object.freeze(Object.fromEntries(COMPETENCY_GROUPS.flatMap(group =>
    group.objectives.filter(objective => group.id !== 'c4').map(objective => [objective.id, { ...objective, competency: group.id }]))));
const time = value => value == null || value === '' ? NaN : new Date(value).getTime();
const id = value => value == null ? '' : String(value);
const email = value => String(value || '').trim().toLowerCase();
const slotOf = row => Array.isArray(row?.slots) ? row.slots[0] : row?.slots || row?.slot || row || {};
const reportKey = (report, index) => id(report.reservation_id || report.id) || `anonymous:${index}`;

function latestReports(rows) {
    const result = new Map();
    (rows || []).forEach((report, index) => {
        const key = reportKey(report, index), previous = result.get(key);
        if (!previous || (time(report.updated_at || report.lesson_date) || 0) >= (time(previous.updated_at || previous.lesson_date) || 0)) result.set(key, report);
    });
    return [...result.values()];
}

// A purchased top-up changes hours_goal, never the original pack boundary. Legacy
// hour-based formats require a verified conversion before a 45-minute plan exists.
function baseIncludedLessons(user, override) {
    if (Number(user?.lesson_unit_minutes) !== 45) return null;
    const value = override === undefined ? getPackDefinition(user?.forfait)?.hours : Number(override);
    return Number.isInteger(value) && value > 0 ? value : null;
}

function assignmentObjective(entry) {
    return id(entry?.objectiveId || entry?.objective_id || entry?.objective?.id);
}
const entryKey = entry => `${id(entry.reservationId || entry.reservation_id)}:${Number(entry.unitIndex || entry.unit_index || 1)}`;

/**
 * Pure projection: no booking, charging, balance, report or competency writes.
 * Only completed instructor ratings establish a backlog. An unknown rating is
 * surfaced for preparation; it is never converted into a failed competency.
 */
function buildSupplementalLessonPlan({ user = {}, reservations = [], reports = [], historyReports = [],
    existingAssignments = [], now = new Date(), baseIncludedLessons: baseOverride,
    missingReports: missingOverride, transferredMockSlotIds = [] } = {}) {
    const nowMs = time(now);
    if (!Number.isFinite(nowMs)) throw new Error('SUPPLEMENTAL_PLAN_INVALID_TIME');
    const base = baseIncludedLessons(user, baseOverride);
    const allowed = objectiveId => Boolean(OBJECTIVES[objectiveId]) && (!isAutomatic(user) || objectiveId !== 'c1_6');
    const owns = row => !user.email || !row?.email || email(row.email) === email(user.email);
    const knownReservations = new Map(reservations.filter(owns).map(row => [id(row.id), row]));
    const seenBookings = new Set();
    const bookings = reservations.filter(row => {
        const key = id(row.id);
        if (!key || !owns(row) || seenBookings.has(key) || !isCurrentContract(user, row) || !ACTIVE_STATUSES.has(row.status || 'upcoming')) return false;
        seenBookings.add(key);
        return true;
    }).map(row => {
        const slot = slotOf(row);
        return { row, slot, start: time(slot.start_at), end: time(slot.end_at) };
    }).sort((a, b) => (Number.isFinite(a.start) ? a.start : Infinity) - (Number.isFinite(b.start) ? b.start : Infinity)
        || id(a.row.slot_id || a.slot.id).localeCompare(id(b.row.slot_id || b.slot.id)) || id(a.row.id).localeCompare(id(b.row.id)));
    const byId = new Map(bookings.map(booking => [id(booking.row.id), booking]));
    const allReports = latestReports([...historyReports, ...reports].filter(report => !user.email || !report?.student_email
        || email(report.student_email) === email(user.email)));
    const assessments = expandUnitAssessmentReports(allReports, { now }).filter(report => {
        if (report._supplemental_pending_units || isLessonPreparation(report)) return false;
        const reservationId = id(report.original_reservation_id || report.reservation_id);
        const booking = byId.get(reservationId);
        // Cancelled lessons cannot contribute an assessment or consume a theme.
        const known = knownReservations.get(reservationId);
        if (known && (isAbsent(known) || !ACTIVE_STATUSES.has(known.status || 'upcoming'))) return false;
        const ended = booking ? report.supplemental_unit_index ? booking.start + report.supplemental_unit_index * LESSON_MS
            : booking.end : time(report.lesson_date);
        return Number.isFinite(ended) && ended <= nowMs && time(report.lesson_date) <= nowMs;
    });
    const levels = summarizeCompetencies(assessments, user).items.flatMap(group => group.objectives).filter(objective => allowed(objective.id));
    const byObjective = new Map(levels.map(objective => [objective.id, objective]));
    const nonAcquired = levels.filter(objective => objective.level > 0 && objective.level < 3);
    const unassessed = levels.filter(objective => objective.level === 0);
    const exemption = new Set(Array.from(transferredMockSlotIds || [], id));
    const missingReports = missingOverride === undefined ? bookings.filter(booking => !isAbsent(booking.row) && Number.isFinite(booking.end) && booking.end <= nowMs
        && !exemption.has(id(booking.row.slot_id || booking.slot.id)) && !allReports.some(report => id(report.reservation_id) === id(booking.row.id)
            && (hasUnitAssessmentModel(report) ? unitAssessmentComplete(report) : !isLessonPreparation(report)
                && (report.supplemental_summary_only === true || reportObjectiveIds(report).some(objectiveId => Number(report.competencies?.[objectiveId]) > 0))))).length : Math.max(0, Number(missingOverride) || 0);
    const initial = Number(user.hours_completed_initial || 0);
    let boundaryReason = base === null ? 'PACK_BOUNDARY_REQUIRES_REVIEW' : !Number.isInteger(initial) || initial < 0 ? 'INITIAL_USAGE_REQUIRES_REVIEW' : null;
    let ordinal = Number.isInteger(initial) && initial >= 0 ? initial : 0;
    const reportByReservation = new Map(allReports.map(report => [id(report.reservation_id), report]));
    const storedByUnit = new Map(existingAssignments.map(entry => [entryKey(entry), entry]));
    const bookingUnits = new Map();
    const entries = [];
    for (const booking of bookings) {
        const units = (booking.end - booking.start) / LESSON_MS;
        if (!Number.isFinite(units) || units <= 0 || !Number.isInteger(units)) boundaryReason ||= 'LESSON_DURATION_REQUIRES_REVIEW';
        bookingUnits.set(id(booking.row.id), units);
        // Multi-unit bookings are paid 45-minute courses, including a booking
        // that crosses the last included course. Never split a legacy format.
        const count = boundaryReason ? 1 : units;
        for (let index = 0; index < count; index++) {
            const courseNumber = ordinal + index + 1;
            const isSupplemental = base !== null && courseNumber > base;
            if (!isAbsent(booking.row) && (isSupplemental || boundaryReason)) entries.push({
                reservationId: id(booking.row.id), slotId: id(booking.row.slot_id || booking.slot.id) || null,
                startAt: boundaryReason ? booking.slot.start_at || null : new Date(booking.start + index * LESSON_MS).toISOString(),
                endAt: boundaryReason ? booking.slot.end_at || null : new Date(booking.start + (index + 1) * LESSON_MS).toISOString(),
                instructor: String(booking.slot.instructor || ''), unitIndex: index + 1,
                courseNumber: boundaryReason ? null : courseNumber, isSupplemental,
                objectiveId: null, objective: null, status: 'needs_instructor_preparation', source: 'automatic', reason: boundaryReason
            });
        }
        if (Number.isFinite(units) && units > 0 && Number.isInteger(units)) ordinal += units;
    }

    const candidateFor = entry => {
        const report = reportByReservation.get(entry.reservationId);
        if (report) {
            if (hasUnitAssessmentModel(report)) {
                const fact = unitAssessmentFor(report, entry.unitIndex, { now, startAt: byId.get(entry.reservationId)?.slot.start_at });
                if (fact?.summary_only === true) return { summaryOnly: true, source: 'instructor', fact, report };
                if (fact) return { objectiveId: fact.objective_id, source: 'instructor', fact,
                    report: { ...report, lesson_date: fact.assessed_at, target_objective_ids: [fact.objective_id], competencies: { [fact.objective_id]: fact.level } } };
                // A partial report's scalar targets/grades summarize only its
                // assessed units. They never assign the remaining 45 minutes.
                const stored = storedByUnit.get(entryKey(entry));
                return stored?.status !== 'cancelled' && allowed(assignmentObjective(stored)) ? {
                    objectiveId: assignmentObjective(stored), source: stored.source === 'instructor' ? 'instructor' : 'automatic', stored
                } : null;
            }
            if (report.supplemental_summary_only === true) return { summaryOnly: true, source: 'instructor', report };
            const ids = reportObjectiveIds(report).filter(allowed);
            const expectedCount = bookingUnits.get(entry.reservationId);
            const valid = ids.length === expectedCount;
            // A normal included course can group several objectives. A booking
            // crossing the pack boundary may therefore have more report targets
            // than 45-minute units. Its persisted extra-unit theme remains the
            // only unambiguous mapping, provided the instructor still named it.
            const mixed = entries.filter(other => other.reservationId === entry.reservationId).length < expectedCount;
            const stored = storedByUnit.get(entryKey(entry));
            const preserved = mixed && stored?.status !== 'cancelled' && allowed(assignmentObjective(stored))
                && ids.includes(assignmentObjective(stored)) ? assignmentObjective(stored) : null;
            const objectiveId = valid ? ids[entry.unitIndex - 1] || null : preserved;
            return { objectiveId, source: 'instructor', invalid: !objectiveId, report };
        }
        const stored = storedByUnit.get(entryKey(entry));
        return stored && allowed(assignmentObjective(stored)) ? {
            objectiveId: assignmentObjective(stored), source: stored.source === 'instructor' ? 'instructor' : 'automatic', stored
        } : null;
    };
    // Preserve existing preparations before filling new dates. This also keeps a
    // newly inserted earlier booking from stealing another lesson's known theme.
    const reservationsByTheme = new Map();
    for (const entry of entries.filter(entry => !entry.reason && time(entry.endAt) > nowMs)) {
        const candidate = candidateFor(entry);
        if (!candidate?.objectiveId || Number(byObjective.get(candidate.objectiveId)?.level) === 3) continue;
        const previous = reservationsByTheme.get(candidate.objectiveId);
        if (!previous || candidate.source === 'instructor' && previous.source !== 'instructor') {
            reservationsByTheme.set(candidate.objectiveId, { entryKey: entryKey(entry), source: candidate.source });
        }
    }
    const used = new Set(), awaitingAssessment = new Set();
    const assign = (entry, objectiveId, source) => {
        const objective = byObjective.get(objectiveId);
        entry.objectiveId = objectiveId;
        entry.objective = { ...OBJECTIVES[objectiveId], level: objective?.level || 0,
            question: objective?.question || '' };
        entry.status = 'assigned';
        entry.source = source;
        entry.reason = null;
    };
    for (const entry of entries) {
        if (entry.reason) continue;
        const candidate = candidateFor(entry), past = time(entry.endAt) <= nowMs;
        const started = time(entry.startAt) <= nowMs;
        if (past && candidate?.summaryOnly) {
            entry.status = 'all_acquired';
            entry.source = 'instructor';
            entry.reason = 'ALL_DRIVING_THEMES_ACQUIRED';
            continue;
        }
        if (started) {
            // Once a course has started its persisted theme is immutable. A late
            // prior report may change today's competency level, but cannot
            // retrospectively change what this booked course was prepared for.
            const stored = storedByUnit.get(entryKey(entry));
            const preserved = stored?.status !== 'cancelled' && allowed(assignmentObjective(stored))
                ? assignmentObjective(stored) : null;
            const actual = candidate?.report && candidate.objectiveId ? candidate.objectiveId : preserved;
            if (actual) {
                assign(entry, actual, candidate?.report && candidate.objectiveId ? 'instructor' : stored.source === 'instructor' ? 'instructor' : 'automatic');
                const assessed = past && candidate?.report && !isLessonPreparation(candidate.report)
                    && Number(candidate.report.competencies?.[actual]) > 0;
                if (!assessed) {
                    awaitingAssessment.add(actual);
                    if (!past) used.add(actual);
                }
                if (past && !assessed) {
                    entry.status = 'awaiting_assessment'; entry.reason = 'LESSON_ASSESSMENT_PENDING';
                }
            } else entry.reason = past ? 'COMPLETED_LESSON_HISTORY_REQUIRES_REVIEW' : 'LESSON_STARTED_WITHOUT_PREPARATION';
            continue;
        }
        if (candidate?.invalid) { entry.reason = 'ONE_THEME_PER_SUPPLEMENTAL_LESSON_REQUIRED'; continue; }
        const selected = candidate?.objectiveId;
        const selectedLevel = Number(byObjective.get(selected)?.level);
        if (selected && awaitingAssessment.has(selected)) {
            entry.status = 'awaiting_assessment'; entry.reason = 'PREVIOUS_THEME_ASSESSMENT_REQUIRED'; continue;
        }
        if (selected && selectedLevel === 3 && candidate.source === 'instructor') {
            entry.reason = 'PREPARED_THEME_ALREADY_ACQUIRED'; continue;
        }
        if (selected && selectedLevel !== 3 && !used.has(selected)
            && reservationsByTheme.get(selected)?.entryKey === entryKey(entry)) {
            // An explicit instructor preparation can supply an unassessed theme;
            // automatic assignments require an actual non-acquired rating.
            if (candidate.source === 'instructor' || selectedLevel > 0) {
                assign(entry, selected, candidate.source); used.add(selected); continue;
            }
        }
        if (selected && selectedLevel !== 3 && candidate.source === 'instructor') {
            entry.status = 'awaiting_assessment'; entry.reason = 'PREVIOUS_THEME_ASSESSMENT_REQUIRED'; continue;
        }
        if (missingReports > 0) { entry.reason = 'COMPLETED_LESSON_ASSESSMENTS_MISSING'; continue; }
        const objective = nonAcquired.find(objective => !used.has(objective.id) && !awaitingAssessment.has(objective.id)
            && (!reservationsByTheme.has(objective.id) || reservationsByTheme.get(objective.id).entryKey === entryKey(entry)));
        if (objective) { assign(entry, objective.id, 'automatic'); used.add(objective.id); continue; }
        if (!nonAcquired.length && !unassessed.length) {
            entry.status = 'all_acquired'; entry.reason = 'ALL_DRIVING_THEMES_ACQUIRED';
        } else if (nonAcquired.length) {
            entry.status = 'awaiting_assessment'; entry.reason = 'PREVIOUS_THEME_ASSESSMENT_REQUIRED';
        } else entry.reason = 'THEME_ASSESSMENT_REQUIRED';
    }
    const reworkSummary = nonAcquired.map(objective => ({ id: objective.id, title: objective.title,
        competency: objective.competency || objective.id.split('_')[0], level: objective.level, minimumLessons: 1,
        failedAttempts: assessments.filter(report => [1, 2].includes(Number(report.competencies?.[objective.id]))).length,
        reservationId: entries.find(entry => time(entry.endAt) > nowMs && entry.status === 'assigned' && entry.objectiveId === objective.id)?.reservationId || null,
        unitIndex: entries.find(entry => time(entry.endAt) > nowMs && entry.status === 'assigned' && entry.objectiveId === objective.id)?.unitIndex || null }));
    return {
        entries, baseIncludedLessons: base, minimumLessonsToRework: nonAcquired.length,
        nonAcquiredObjectives: nonAcquired, unassessedObjectives: unassessed,
        assessmentIncomplete: missingReports > 0 || unassessed.length > 0,
        missingReports, reworkSummary,
        remainingUnassignedThemes: reworkSummary.filter(objective => !objective.reservationId),
        reason: boundaryReason
    };
}

module.exports = { buildSupplementalLessonPlan, baseIncludedLessons };

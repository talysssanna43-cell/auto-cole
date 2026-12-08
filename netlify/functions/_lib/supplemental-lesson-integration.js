const { ensureSupplementalPlan, missingMigration } = require('./supplemental-lesson-storage');

/** A scheduling/report commit must never look failed because this secondary
 * projection is temporarily unavailable. Conversely, no unsaved theme is
 * presented as a confirmed advance assignment. */
async function refreshSupplementalPlan(db, email, options = {}) {
    if (typeof db?.rpc !== 'function') return { storage_ready: false, persisted: false, entries: [], reason: 'SUPPLEMENTAL_PLAN_UNAVAILABLE' };
    try {
        const result = await (options.ensure || ensureSupplementalPlan)(db, email, {
            ...(options.now ? { now: options.now } : {}),
            ...(options.planOptions ? { planOptions: options.planOptions } : {})
        });
        return { ...result, computed_at: new Date(options.now || Date.now()).toISOString() };
    } catch (error) {
        const missing = missingMigration(error);
        if (!missing) console.warn('supplemental-lesson-plan:', error?.code || 'REFRESH_UNAVAILABLE');
        return { storage_ready: false, persisted: false, entries: [],
            reason: missing ? 'SUPPLEMENTAL_PLAN_MIGRATION_REQUIRED' : 'SUPPLEMENTAL_PLAN_UNAVAILABLE' };
    }
}

function attachSupplementalPlan(pedagogical, result, reservationId) {
    if (!pedagogical) return pedagogical;
    const confirmed = result?.persisted === true && result?.storage_ready === true;
    const entries = confirmed ? result.entries || [] : [];
    pedagogical.supplementalStorageReady = result?.storage_ready === true;
    const now = new Date(result?.computed_at || Date.now()).getTime();
    pedagogical.supplementalSchedule = entries.filter(entry => new Date(entry.endAt).getTime() > now);
    pedagogical.supplementalSummary = confirmed && pedagogical.atPackEnd !== false ? {
        minimumLessonsToRework: Number(result.minimumLessonsToRework || 0),
        nonAcquiredObjectives: result.nonAcquiredObjectives || [],
        remainingUnassignedThemes: result.remainingUnassignedThemes || [],
        assessmentIncomplete: result.assessmentIncomplete === true,
        reworkSummary: result.reworkSummary || [],
        baseIncludedLessons: result.baseIncludedLessons || null
    } : null;
    // Each per-reservation renderer/reminder must use that reservation's themes,
    // never the recommendation for a different future lesson.
    const target = entries.filter(entry => String(entry.reservationId) === String(reservationId || ''));
    if (target.length && pedagogical.next) {
        const firstExtra = target.reduce((first, entry) => Number(entry.unitIndex || 1) < Number(first.unitIndex || 1) ? entry : first);
        const includedUnits = Math.max(0, Number(firstExtra.unitIndex || 1) - 1);
        const includedObjectives = includedUnits ? pedagogical.next.objectives || [] : [];
        const assigned = target.filter(entry => entry.status === 'assigned' && entry.objective);
        const unique = [...new Map([...includedObjectives, ...assigned.map(entry => entry.objective)]
            .map(objective => [objective.id, objective])).values()];
        if (includedUnits) pedagogical.next.includedObjectives = includedObjectives;
        pedagogical.next.objectiveIds = unique.map(item => item.id);
        pedagogical.next.objectives = unique;
        pedagogical.next.courseNumber = (firstExtra.courseNumber && firstExtra.courseNumber - includedUnits) || pedagogical.next.courseNumber;
        pedagogical.next.isSupplemental = true;
        pedagogical.next.assignedInAdvance = assigned.length === target.length;
        pedagogical.next.preparedByInstructor = assigned.length > 0 && assigned.every(entry => entry.source === 'instructor');
        pedagogical.next.needsInstructorPreparation = target.some(entry => entry.status === 'needs_instructor_preparation');
        pedagogical.next.supplementalStatus = target.every(entry => entry.status === 'all_acquired') ? 'all_acquired'
            : target.some(entry => entry.status === 'awaiting_assessment') ? 'awaiting_assessment'
                : assigned.length === target.length ? 'assigned' : 'needs_instructor_preparation';
        pedagogical.next.supplementalSchedule = target;
    }
    return pedagogical;
}

module.exports = { refreshSupplementalPlan, attachSupplementalPlan };

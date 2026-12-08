const { buildSupplementalLessonPlan } = require('./supplemental-lesson-plan');

const normalizeEmail = value => String(value || '').trim().toLowerCase();
const missingMigration = error => ['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error?.code);

async function loadSupplementalContext(db, email) {
    const result = await db.rpc('supplemental_lesson_plan_context', { p_email: normalizeEmail(email) });
    if (result.error) throw result.error;
    if (!result.data?.user || typeof result.data.revision !== 'string') throw new Error('SUPPLEMENTAL_PLAN_CONTEXT_UNAVAILABLE');
    return result.data;
}

function entryForStorage(entry) {
    return {
        reservation_id: String(entry.reservationId || entry.reservation_id || ''),
        unit_index: Number(entry.unitIndex || entry.unit_index || 1),
        objective_id: entry.objectiveId || entry.objective_id || null,
        course_number: entry.courseNumber || entry.course_number || null,
        status: entry.status,
        source: entry.source === 'instructor' ? 'instructor' : 'automatic',
        reason: entry.reason || null
    };
}

async function syncSupplementalAssignments(db, email, revision, entries) {
    const result = await db.rpc('supplemental_lesson_plan_sync', {
        p_email: normalizeEmail(email), p_revision: revision, p_entries: entries.map(entryForStorage)
    });
    if (result.error) throw result.error;
    if (!result.data || typeof result.data.ok !== 'boolean') throw new Error('SUPPLEMENTAL_PLAN_SYNC_UNAVAILABLE');
    return result.data;
}

/** The database rechecks every source and assignment revision under the same
 * advisory lock as bookings. A stale read recomputes; it never replays old themes.
 * No fallback pretends an unsaved assignment was persisted. */
async function ensureSupplementalPlan(db, email, buildOrOptions = {}, extraOptions = {}) {
    const options = typeof buildOrOptions === 'function' ? extraOptions : buildOrOptions || {};
    const contextBuilder = typeof buildOrOptions === 'function' ? buildOrOptions : null;
    const build = typeof options.build === 'function' ? options.build : buildSupplementalLessonPlan;
    const attempts = Math.min(3, Math.max(1, Number(options.attempts) || 3));
    for (let attempt = 0; attempt < attempts; attempt++) {
        const context = await loadSupplementalContext(db, email);
        const now = options.now ? new Date(options.now) : new Date();
        const plan = contextBuilder ? contextBuilder({ ...context, now }) : build({ user: context.user, reservations: context.reservations, reports: context.reports,
            contracts: context.contracts, existingAssignments: context.assignments,
            transferredMockSlotIds: context.transferred_mock_slot_ids || [], now,
            ...(options.planOptions || {}) });
        // Legacy/ambiguous formats remain visibly unprepared; do not reinterpret
        // hour balances or create a 45-minute record against an old contract.
        if (Number(context.user.lesson_unit_minutes) !== 45) {
            return { ...plan, context, assignments: context.assignments, persisted: false,
                storageReady: true, storage_ready: true, reason: plan.reason || 'LESSON_FORMAT_REQUIRES_REVIEW' };
        }
        const entries = (plan.entries || []).filter(entry => new Date(entry.startAt || entry.start_at).getTime() > now.getTime());
        const saved = await syncSupplementalAssignments(db, email, context.revision, entries);
        if (saved.stale || saved.error === 'SUPPLEMENTAL_PLAN_STALE') continue;
        if (!saved.ok) throw Object.assign(new Error(saved.error || 'SUPPLEMENTAL_PLAN_SYNC_FAILED'), { code: saved.error });
        return { ...plan, context: { ...context, assignments: saved.assignments || [], revision: saved.revision },
            assignments: saved.assignments || [], persisted: true, storageReady: true, storage_ready: true };
    }
    throw Object.assign(new Error('SUPPLEMENTAL_PLAN_STALE'), { code: 'SUPPLEMENTAL_PLAN_STALE' });
}

module.exports = { loadSupplementalContext, syncSupplementalAssignments, ensureSupplementalPlan,
    entryForStorage, missingMigration };

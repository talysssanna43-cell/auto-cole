const PLANNING_SLOT_FIELDS = 'id,start_at,end_at,status,instructor,notes';
const PLANNING_SLOT_STATUSES = new Set(['available', 'indisponible', 'permis', 'booked']);

function canonicalPlanningSlot(slot, expectedId, expectedStatuses) {
    if (!slot || slot.id !== expectedId || !PLANNING_SLOT_STATUSES.has(slot.status)
        || !expectedStatuses.includes(slot.status)
        || !slot.start_at || !slot.end_at || !slot.instructor
        || !Number.isFinite(new Date(slot.start_at).getTime())
        || new Date(slot.end_at).getTime() <= new Date(slot.start_at).getTime()
        || !Number.isFinite(new Date(slot.end_at).getTime())) return null;
    return {
        id: slot.id,
        start_at: slot.start_at,
        end_at: slot.end_at,
        status: slot.status,
        instructor: slot.instructor,
        notes: slot.notes || ''
    };
}

async function readConfirmedPlanningSlot(supabase, result, options = {}) {
    const id = result?.slot_id;
    if (!id) return null;
    const expectedStatuses = options.expectedStatuses || Array.from(PLANNING_SLOT_STATUSES);
    const supplied = canonicalPlanningSlot(result.slot, id, expectedStatuses);
    if (supplied) return supplied;
    try {
        const { data, error } = await supabase.from('slots')
            .select(PLANNING_SLOT_FIELDS).eq('id', id).maybeSingle();
        if (error) throw error;
        return canonicalPlanningSlot(data, id, expectedStatuses);
    } catch (error) {
        // Booking is already committed: a refresh failure must never invite a retry.
        console.warn('planning slot read after mutation:', error?.message || 'READ_FAILED');
        return null;
    }
}

module.exports = { readConfirmedPlanningSlot };

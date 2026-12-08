const { reservationBelongsToStudent } = require('./lesson-internal-notes');
const { isAbsent } = require('./lesson-attendance');
const { isComplete, loadTransferredMockSlotIds } = require('./pending-lesson-reports');

const AVAILABLE_STATUSES = ['upcoming', 'booked', 'pending', 'done', 'completed'];
const slotFor = row => Array.isArray(row.slots) ? row.slots[0] : row.slots;

function contiguousFromAnchor(candidates, anchorId) {
    const anchor = candidates.find(row => row.reservation_id === anchorId);
    if (!anchor) return [];
    const group = [anchor];
    const scheduled = new Set([anchor.reservation_id]);
    for (const side of ['before', 'after']) {
        const before = side === 'before';
        for (;;) {
            const boundary = before ? group[0].start : group[group.length - 1].end;
            const matches = candidates.filter(row => !scheduled.has(row.reservation_id) && (before ? row.end : row.start) === boundary);
            if (matches.length !== 1) break;
            scheduled.add(matches[0].reservation_id);
            if (before) group.unshift(matches[0]);
            else group.push(matches[0]);
        }
    }
    return group.length >= 2 ? group : [];
}

async function openConsecutiveLessons(db, progress, reports, anchor, instructorSlot, now = Date.now()) {
    if (!reservationBelongsToStudent(progress.student, anchor)) return [];
    const recorded = new Map(reports.map(report => [String(report.reservation_id), report]));
    const available = [];
    for (const row of progress.cycleBookings) {
        const slot = slotFor(row);
        if (!slot?.id || slot.status === 'permis' || !AVAILABLE_STATUSES.includes(row.status) || isAbsent(row)
            || !reservationBelongsToStudent(progress.student, row) || isComplete(recorded.get(String(row.id)))) continue;
        const instructorMatches = instructorSlot.instructor_id != null
            ? String(slot.instructor_id) === String(instructorSlot.instructor_id)
            : slot.instructor_id == null && Boolean(slot.instructor) && slot.instructor === instructorSlot.instructor;
        if (!instructorMatches) continue;
        const start = Date.parse(slot.start_at);
        const end = Date.parse(slot.end_at);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
        available.push({ slot, reservation: row, start, end, slot_id: slot.id, reservation_id: row.id,
            start_at: slot.start_at, end_at: slot.end_at });
    }
    const chain = contiguousFromAnchor(available, anchor.id);
    if (!chain.length || chain[0].start > now) return [];
    const mockSlots = await loadTransferredMockSlotIds(db, chain);
    const remaining = contiguousFromAnchor(chain.filter(row => !mockSlots.has(String(row.slot_id))), anchor.id);
    if (!remaining.length || remaining[0].start > now) return [];
    return remaining
        .map(({ slot_id, reservation_id, start_at, end_at }) => ({ slot_id, reservation_id, start_at, end_at }));
}

module.exports = { openConsecutiveLessons };

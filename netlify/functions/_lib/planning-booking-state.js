const ACTIVE_RESERVATION_STATUSES = new Set(['upcoming', 'booked', 'pending', 'done', 'completed']);

function reservationStatus(reservation) {
    // Older reservations may omit their status; existing booking code treats
    // those records as upcoming. An explicit cancelled status is never active.
    return String(reservation?.status || 'upcoming').trim().toLowerCase();
}

function planningSlotWithReservations(slot, reservations = slot.reservations) {
    const sourceReservations = Array.isArray(reservations) ? reservations : reservations ? [reservations] : [];
    const active = sourceReservations.filter(reservation => ACTIVE_RESERVATION_STATUSES.has(reservationStatus(reservation)));
    const reservation = active[0] || null;
    const sourceStatus = String(slot.status || '').toLowerCase();
    if (reservation) {
        const status = reservationStatus(reservation);
        return { ...slot, source_slot_status: slot.status,
            status: ['done', 'completed'].includes(status) ? status : 'booked',
            booking_status_mismatch: !['booked', 'done', 'completed'].includes(sourceStatus),
            reservations: active };
    }
    if (['booked', 'done', 'completed'].includes(sourceStatus)) {
        // A stale slot flag cannot invent a pupil or a countable lesson. Keep
        // the interval blocked until its database state is reviewed.
        return { ...slot, source_slot_status: slot.status, source_slot_notes: slot.notes || '',
            status: 'indisponible', booking_status_mismatch: true, reopen_blocked: true,
            notes: 'INDISPONIBLE - Réservation absente ou annulée (à vérifier)', reservations: [] };
    }
    return { ...slot, source_slot_status: slot.status, booking_status_mismatch: false, reservations: [] };
}

module.exports = { planningSlotWithReservations };

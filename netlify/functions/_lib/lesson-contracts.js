const { isAbsent } = require('./lesson-attendance');

function isCurrentContract(user, reservation) {
    return (reservation?.lesson_contract_id || null) === (user?.active_lesson_contract_id || null);
}
function annotateReservations(user, reservations) {
    return (reservations || []).map(row => ({ ...row, counts_toward_balance: isCurrentContract(user, row) }));
}

function drivingLessonUnits(slot, lessonMinutes) {
    const times = Array.isArray(slot) ? slot[0] : slot;
    if (!times?.start_at || !times?.end_at) return 0;
    const durationMinutes = (new Date(times.end_at) - new Date(times.start_at)) / 60000;
    const unitMinutes = Number(lessonMinutes) === 45 ? 45 : 60;
    return durationMinutes > 0 ? Math.max(1, Math.round(durationMinutes / unitMinutes)) : 0;
}

function precedingDrivingBookings(bookings, reservationId, slot) {
    const start = new Date(slot?.start_at).getTime();
    return bookings.filter(row => {
        const times = Array.isArray(row.slots) ? row.slots[0] : row.slots;
        return String(row.id) !== String(reservationId) && !isAbsent(row)
            && ['upcoming', 'booked', 'pending', 'done', 'completed'].includes(row.status)
            && drivingLessonUnits(times, 45) > 0 && new Date(times.end_at).getTime() <= start;
    });
}

async function professionalPaidCourses(supabase, lessonContractId) {
    if (!lessonContractId) return null;
    const { data, error } = await supabase.rpc('professional_booking_paid_courses', {
        p_lesson_contract_id: lessonContractId
    });
    // The new booking guard and this read endpoint are installed together.
    if (['42883', 'PGRST202'].includes(error?.code)) return null;
    if (error) throw error;
    return Number.isSafeInteger(data) && data >= 0 ? data : null;
}

async function loadPendingPackChanges(supabase, email, { includePaymentReference = false } = {}) {
    const columns = 'id,amount_cents,paid_at,pack_label:quote->>pack_label';
    const { data, error } = await supabase.from('student_pack_change_orders')
        .select(includePaymentReference ? `${columns},payment_reference` : columns)
        .eq('user_email', email)
        .eq('status', 'paid_pending_review')
        .order('paid_at', { ascending: false });
    // The dashboard also runs while the complement migration is pending.
    if (['42P01', 'PGRST205'].includes(error?.code)) return [];
    if (error) throw error;
    return (data || []).map(({ id, amount_cents, paid_at, pack_label, payment_reference }) => ({
        id, amount_cents, paid_at, pack_label,
        ...(includePaymentReference ? { payment_reference } : {})
    }));
}

module.exports = { isCurrentContract, annotateReservations, drivingLessonUnits, precedingDrivingBookings,
    professionalPaidCourses, loadPendingPackChanges };

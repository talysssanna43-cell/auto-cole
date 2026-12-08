const { isCurrentContract, drivingLessonUnits, precedingDrivingBookings } = require('./lesson-contracts');
const { loadLessonReports, summarizePedagogicalPlan, applyPackFinishRecommendation } = require('./student-journey');
const { getPackFinishContext, getLessonFinishContext, migrationMissing } = require('./pack-finish');
const { refreshSupplementalPlan, attachSupplementalPlan } = require('./supplemental-lesson-integration');
const { annotateLessonAttendance, isAbsent } = require('./lesson-attendance');
const { isComplete } = require('./pending-lesson-reports');

async function loadLessonPreparation(db, user, reservation, slot) {
    const result = await db.from('reservations').select('id,status,lesson_contract_id,slots(start_at,end_at)')
        .ilike('email', String(reservation.email).replace(/[\\%_]/g, '\\$&'));
    if (result.error) throw result.error;
    const reservations = await annotateLessonAttendance(db, result.data || []);
    const bookings = reservations.filter((row) => isCurrentContract(user, row)
        && ['upcoming', 'booked', 'pending', 'done', 'completed'].includes(row.status));
    if (!bookings.some((row) => String(row.id) === String(reservation.id))) throw new Error('LESSON_OUTSIDE_CURRENT_CONTRACT');
    if (isAbsent(bookings.find(row => String(row.id) === String(reservation.id)))) throw new Error('LESSON_MARKED_ABSENT');
    const absentIds = new Set(reservations.filter(isAbsent).map(row => String(row.id)));
    const ids = new Set(bookings.filter(row => !isAbsent(row)).map((row) => String(row.id)));
    const allReports = (await loadLessonReports(db, reservation.email, true, user.id)).filter(report => !absentIds.has(String(report.reservation_id)));
    const reports = allReports.filter((report) => ids.has(String(report.reservation_id))
        && (new Date(report.lesson_date) < new Date(slot.start_at) || String(report.reservation_id) === String(reservation.id)));
    const preceding = precedingDrivingBookings(bookings, reservation.id, slot);
    const now = Date.now();
    const completed = preceding.filter(row => new Date(row.slots?.end_at).getTime() <= now);
    const initialUnits = Math.max(0, Number(user.hours_completed_initial) || 0);
    const countUnits = rows => rows.reduce((sum, row) => sum + drivingLessonUnits(row.slots, user.lesson_unit_minutes), initialUnits);
    const pedagogical = summarizePedagogicalPlan(reports, user, {
        reservationId: reservation.id,
        historyReports: allReports.filter((report) => new Date(report.lesson_date) < new Date(slot.start_at)),
        completedLessons: countUnits(completed),
        courseNumber: Math.floor(countUnits(preceding)) + 1,
        courseCount: drivingLessonUnits(slot, user.lesson_unit_minutes),
        missingReports: completed.filter(row => !reports.some(report => String(report.reservation_id) === String(row.id)
            && isComplete(report))).length
    });
    try {
        const context = await getPackFinishContext(db, reservation.email, { ...user, email: reservation.email });
        if (context.eligible) {
            const finish = await getLessonFinishContext(db, context, slot.id || reservation.slot_id);
            applyPackFinishRecommendation(pedagogical, { ...finish, choice: context.choice, pack: context.pack });
        }
    } catch (error) {
        if (!migrationMissing(error)) throw error;
    }
    const supplemental = await refreshSupplementalPlan(db, reservation.email);
    return attachSupplementalPlan(pedagogical, supplemental, reservation.id);
}

module.exports = { loadLessonPreparation };

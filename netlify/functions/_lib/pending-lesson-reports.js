const { reportObjectiveIds } = require('./student-journey');
const { NOTIFICATION_START } = require('./notification-start');
const { unitAssessmentComplete } = require('./supplemental-unit-assessment');
const { annotateLessonAttendance, isAbsent } = require('./lesson-attendance');
const { trustedInstructorLabels, instructorOwnsSlot } = require('./instructor-identity');

function isComplete(report) {
    if (report?.assessment_source === 'standalone_admin') return false;
    const unitComplete = unitAssessmentComplete(report);
    if (unitComplete === false) return false;
    const ids = reportObjectiveIds(report);
    return Boolean(report?.published && String(report.summary || '').trim()
        && String(report.next_objective || '').trim()
        && (ids.length ? ids.every(id => [1, 3].includes(Number(report.competencies?.[id])))
            : report.supplemental_summary_only === true || unitComplete === true));
}

async function loadTransferredMockSlotIds(supabase, lessons) {
    const emails = [...new Set((lessons || []).map(({ reservation }) => String(reservation?.email || '').trim().toLowerCase()).filter(Boolean))];
    const slots = new Map((lessons || []).map(({ slot, reservation }) => [String(slot?.id), String(reservation?.email || '').trim().toLowerCase()]));
    if (!emails.length) return new Set();
    const result = await supabase.from('student_mock_exam_reports').select('student_email,slot_ids,status,cycle_key')
        .in('student_email', emails).eq('status', 'transferred').overlaps('slot_ids', [...slots.keys()]);
    if (result.error) {
        // Until this optional feature is installed, normal lesson reminders still work.
        if (['42P01', 'PGRST205'].includes(result.error.code)) return new Set();
        throw result.error;
    }
    const transferred = new Set();
    (result.data || []).filter((row) => row.status === 'transferred' && !row.cycle_key?.startsWith('lesson:')).forEach((row) => {
        const owner = String(row.student_email || '').trim().toLowerCase();
        (row.slot_ids || []).forEach((id) => { if (slots.get(String(id)) === owner) transferred.add(String(id)); });
    });
    return transferred;
}

async function loadPendingReports(supabase, instructor) {
    let labels;
    const pending = [];
    const cutoff = new Date().toISOString();
    for (let offset = 0; ; offset += 200) {
        let query = supabase.from('slots')
            .select('id,start_at,end_at,instructor,instructor_id,reservations(id,email,first_name,last_name,status)');
        // Only a database UUID is interpolated; display names never enter filter syntax.
        if (instructor && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(instructor.id))) {
            query = query.or(`instructor_id.eq.${instructor.id},instructor_id.is.null`);
        }
        const { data: slots, error } = await query.gte('end_at', NOTIFICATION_START).lte('end_at', cutoff)
            .order('start_at', { ascending: false }).order('id', { ascending: true }).range(offset, offset + 199);
        if (error) throw error;
        if (instructor && labels === undefined && (slots || []).some(slot => slot.instructor_id == null)) {
            labels = await trustedInstructorLabels(supabase, instructor);
        }
        const ownedSlots = instructor ? (slots || []).filter(slot => instructorOwnsSlot(slot, instructor, labels)) : slots || [];
        let lessons = ownedSlots.flatMap(slot => {
            const reservations = (slot.reservations || []).filter(r => ['upcoming', 'booked', 'pending', 'done', 'completed'].includes(r.status));
            return reservations.length === 1 && reservations[0].email ? [{ slot, reservation: reservations[0] }] : [];
        });
        const attendance = await annotateLessonAttendance(supabase, lessons.map(item => item.reservation));
        const absentIds = new Set(attendance.filter(isAbsent).map(row => String(row.id)));
        lessons = lessons.filter(item => !absentIds.has(String(item.reservation.id)));
        if (lessons.length) {
            const result = await supabase.from('lesson_reports')
                .select('*')
                .in('reservation_id', lessons.map(item => item.reservation.id));
            if (result.error) throw result.error;
            const completed = new Set((result.data || []).filter(isComplete).map(r => String(r.reservation_id)));
            const transferredMocks = await loadTransferredMockSlotIds(supabase, lessons);
            lessons.filter(item => !completed.has(String(item.reservation.id)) && !transferredMocks.has(String(item.slot.id))).forEach(({ slot, reservation }) => pending.push({
                slotId: slot.id, reservationId: reservation.id,
                instructor: slot.instructor || '',
                instructorId: slot.instructor_id || null,
                prenom: reservation.first_name || '', nom: reservation.last_name || '',
                date: slot.start_at
            }));
        }
        if ((slots || []).length < 200) return pending;
    }
}

module.exports = { isComplete, loadPendingReports, loadTransferredMockSlotIds };

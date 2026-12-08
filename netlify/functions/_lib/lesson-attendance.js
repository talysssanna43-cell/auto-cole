const migrationMissing = error => ['42P01','PGRST205','PGRST202','42883'].includes(error?.code)
    && /lesson_attendance/i.test(String(error?.message || error?.details || ''));

function isAbsent(row) {
    return row?.attendance?.status === 'absent' || row?.attendance_status === 'absent';
}

function attendancePayload(row, includeActor = false) {
    if (!row || !['absent','present'].includes(row.status)) return null;
    return { status:row.status, marked_at:row.marked_at || null, actor_role:row.actor_role || null,
        ...(includeActor ? { marked_by:row.marked_by || null } : {}) };
}

async function annotateLessonAttendance(db, reservations = [], { includeActor = false } = {}) {
    const rows = Array.isArray(reservations) ? reservations : [];
    const ids = [...new Set(rows.map(row => row?.id).filter(Boolean))];
    if (!ids.length) return rows.map(row => ({...row,attendance:null,attendance_status:'unrecorded',attendance_storage_ready:true}));
    const current = new Map();
    let ready = true;
    // Keep query URLs short and accommodate histories with more than 1,000 lessons.
    for (let offset=0; offset<ids.length; offset+=100) {
        const result = await db.from('lesson_attendance').select('reservation_id,status,marked_at,marked_by,actor_role')
            .in('reservation_id',ids.slice(offset,offset+100));
        if (result.error) {
            if (!migrationMissing(result.error)) throw result.error;
            ready = false;
            break;
        }
        for (const row of (Array.isArray(result.data) ? result.data : [])) current.set(String(row.reservation_id),row);
    }
    return rows.map(row => {
        const attendance = ready ? attendancePayload(current.get(String(row.id)),includeActor) : null;
        return {...row,attendance,attendance_status:attendance?.status || 'unrecorded',attendance_storage_ready:ready};
    });
}

module.exports = { annotateLessonAttendance, attendancePayload, isAbsent, migrationMissing };

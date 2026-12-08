const TABLE = 'lesson_report_internal_notes';
const HISTORY_LIMIT = 20;
const NOTE_FIELDS = 'reservation_id,author_key,author_name,lesson_date,note,updated_at';
const UNAVAILABLE = { internal_notes_ready: false };

function reservationBelongsToStudent(student, reservation) {
    if (!student?.id || student.account_deleted_at) return false;
    if (reservation.user_id != null) {
        return String(reservation.user_id) === String(student.id);
    }
    const registered = Date.parse(student.created_at);
    const booked = Date.parse(reservation.created_at);
    return Number.isFinite(registered) && Number.isFinite(booked) && booked >= registered;
}

function lessonNoteContext(student, reservation, slot, session, instructor) {
    if (!reservationBelongsToStudent(student, reservation)) return null;
    const admin = session.app_role === 'admin';
    const name = [instructor?.prenom, instructor?.nom].filter(Boolean).join(' ').trim();
    return {
        studentId: student.id,
        reservationId: reservation.id,
        lessonDate: slot.start_at,
        authorKey: admin ? null : `instructor:${instructor.id}`,
        authorName: name || 'Moniteur'
    };
}

async function canOpenLessonNotes(db, slot, instructor) {
    if (!instructor || slot.instructor_id != null) return true;
    // Legacy slots still use a display name. A shared name cannot identify the
    // instructor who is allowed to open the private history for that lesson.
    const { data, error } = await db.from('instructors').select('id,prenom,nom');
    if (error) throw error;
    const matches = (data || []).filter(row => [row.prenom, `${row.prenom || ''} ${row.nom || ''}`.trim()].includes(slot.instructor));
    return matches.length === 1 && String(matches[0].id) === String(instructor.id);
}

async function readRows(db, context) {
    const [lesson, history] = await Promise.all([
        db.from(TABLE).select(NOTE_FIELDS).eq('student_id', context.studentId)
            .eq('reservation_id', context.reservationId).order('author_key'),
        db.from(TABLE).select(NOTE_FIELDS).eq('student_id', context.studentId)
            .neq('reservation_id', context.reservationId).order('lesson_date', { ascending: false })
            .order('reservation_id').order('author_key').limit(HISTORY_LIMIT)
    ]);
    if (lesson.error || history.error) throw lesson.error || history.error;
    const lessonNotes = lesson.data || [];
    return {
        current: lessonNotes.find(item => item.author_key === context.authorKey),
        history: [...lessonNotes.filter(item => item.author_key !== context.authorKey), ...(history.data || [])]
    };
}

function view(current, history) {
    return {
        internal_notes_ready: true,
        internal_note: current?.note || '',
        internal_note_updated_at: current?.updated_at || null,
        internal_notes: history.map(({ note, author_name, lesson_date, updated_at }) => ({ note, author_name, lesson_date, updated_at }))
    };
}

async function loadLessonNotes(db, context, slot, instructor) {
    if (!context) return UNAVAILABLE;
    try {
        if (!await canOpenLessonNotes(db, slot, instructor)) return UNAVAILABLE;
        const { current, history } = await readRows(db, context);
        return view(current, history);
    } catch (error) {
        console.error('lesson-internal-notes:', error?.code || 'UNAVAILABLE');
        return UNAVAILABLE;
    }
}

async function saveLessonNote(db, context, slot, instructor, body) {
    const expected = body.expected_note_updated_at;
    const note = typeof body.internal_note === 'string' ? body.internal_note.trim() : null;
    if (note === null || note.length > 1500 || (expected !== null && (typeof expected !== 'string' || !Number.isFinite(Date.parse(expected))))) {
        throw new Error('INTERNAL_NOTE_INVALID');
    }
    try {
        if (!context || !await canOpenLessonNotes(db, slot, instructor)) throw new Error('INTERNAL_NOTE_UNAVAILABLE');
        const { current, history } = await readRows(db, context);
        if (expected !== (current?.updated_at || null)) throw new Error('INTERNAL_NOTE_CHANGED');
        if (!current && !note) return view(null, history);

        const payload = { note, author_name: context.authorName, lesson_date: context.lessonDate,
            updated_at: new Date(current ? Math.max(Date.now(), Date.parse(expected) + 1) : Date.now()).toISOString() };
        const table = db.from(TABLE);
        let result;
        if (current) {
            const change = note ? table.update(payload) : table.delete();
            result = await change.eq('student_id', context.studentId).eq('reservation_id', context.reservationId)
                .eq('author_key', context.authorKey).eq('updated_at', expected).select(NOTE_FIELDS).maybeSingle();
        } else {
            result = await table.insert({ ...payload, student_id: context.studentId,
                reservation_id: context.reservationId, author_key: context.authorKey }).select(NOTE_FIELDS).single();
        }
        if (result.error?.code === '23505' || (!result.error && !result.data)) throw new Error('INTERNAL_NOTE_CHANGED');
        if (result.error) throw result.error;
        return view(note ? result.data : null, history);
    } catch (error) {
        if (error.message === 'INTERNAL_NOTE_CHANGED') throw error;
        console.error('lesson-internal-notes:', error?.code || 'UNAVAILABLE');
        throw new Error('INTERNAL_NOTE_UNAVAILABLE');
    }
}

module.exports = { reservationBelongsToStudent, lessonNoteContext, loadLessonNotes, saveLessonNote };

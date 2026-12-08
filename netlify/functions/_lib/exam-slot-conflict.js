const { parseIsoDate } = require('./booking-date');

function normalizeName(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

async function findExamSlotConflict(db, { startAt, endAt, instructor }) {
    const start = parseIsoDate(startAt);
    const end = parseIsoDate(endAt);
    if (!start || !end || end <= start || end - start > 12 * 60 * 60 * 1000 || !instructor) {
        throw new Error('INVALID_EXAM_DATE');
    }

    const { data: profiles, error: profileError } = await db.from('instructors')
        .select('id,prenom,nom').limit(100);
    if (profileError) throw profileError;
    const selectedName = normalizeName(instructor);
    const profile = (profiles || []).find(item =>
        normalizeName(item.prenom) === selectedName ||
        normalizeName(`${item.prenom} ${item.nom}`) === selectedName
    );
    const firstName = normalizeName(profile?.prenom || instructor);

    const { data: slots, error: slotsError } = await db.from('slots')
        .select('start_at,end_at,instructor,instructor_id,status')
        .lt('start_at', end.toISOString())
        .gt('end_at', start.toISOString())
        .eq('status', 'permis')
        .limit(500);
    if (slotsError) throw slotsError;

    const conflict = (slots || []).find(slot => {
        const sameInstructor = (profile && slot.instructor_id === profile.id) ||
            normalizeName(slot.instructor) === firstName ||
            normalizeName(slot.instructor) === selectedName;
        if (!sameInstructor || slot.status !== 'permis') return false;
        // The atomic booking function can add a candidate to this exact exam block.
        return new Date(slot.start_at).getTime() !== start.getTime();
    });
    return conflict ? {
        status: conflict.status,
        start_at: conflict.start_at,
        end_at: conflict.end_at
    } : null;
}

module.exports = { findExamSlotConflict };

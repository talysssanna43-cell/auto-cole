const { trustedInstructorLabels, instructorOwnsSlot } = require('./instructor-identity');
function normalizedEmail(value) { return String(value || '').trim().toLowerCase(); }

async function evaluationStudentEmail(supabase, session, query = {}) {
    if (session.app_role === 'student') return normalizedEmail(session.email);
    if (session.app_role === 'admin') {
        const email = normalizedEmail(query.student);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('INVALID_STUDENT');
        return email;
    }
    if (session.app_role !== 'instructor') throw new Error('FORBIDDEN');
    const slotId = String(query.slot_id || '');
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(slotId)) throw new Error('SLOT_REQUIRED');
    const emailPattern = normalizedEmail(session.email).replace(/[\\%_]/g, '\\$&');
    const [profile, slot] = await Promise.all([
        supabase.from('instructors').select('id,prenom,nom').ilike('email', emailPattern).maybeSingle(),
        supabase.from('slots').select('instructor_id,instructor,reservations(email,status)').eq('id', slotId).maybeSingle()
    ]);
    if (profile.error || slot.error) throw profile.error || slot.error;
    const email = normalizedEmail(query.student);
    const reservation = (slot.data?.reservations || []).find((row) =>
        ['upcoming', 'booked', 'pending', 'done', 'completed'].includes(row.status) && normalizedEmail(row.email) === email);
    if (!profile.data || !slot.data || !reservation) throw new Error('FORBIDDEN');
    const labels = slot.data.instructor_id == null ? await trustedInstructorLabels(supabase, profile.data) : [];
    if (!instructorOwnsSlot(slot.data, profile.data, labels)) throw new Error('FORBIDDEN');
    return email;
}

module.exports = { evaluationStudentEmail };


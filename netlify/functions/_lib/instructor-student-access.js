const { trustedInstructorLabels } = require('./instructor-identity');
const emailKey = value => String(value || '').trim().toLowerCase();
const allowedStatuses = new Set(['upcoming', 'booked', 'pending', 'done', 'completed']);

async function instructorStudentAccess(supabase, session) {
    const { data: profile, error } = await supabase.from('instructors').select('id,prenom,nom')
        .ilike('email', emailKey(session.email).replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (error) throw error;
    if (!profile?.id) throw new Error('FORBIDDEN');
    const historicalLabels = await trustedInstructorLabels(supabase, profile);
    const emails = new Set();
    const collect = async build => {
        for (let from = 0; from < 100000; from += 1000) {
            const { data, error } = await build().range(from, from + 999);
            if (error) throw error;
            for (const slot of data || []) for (const row of slot.reservations || [])
                if (allowedStatuses.has(row.status || 'upcoming') && emailKey(row.email)) emails.add(emailKey(row.email));
            if (!data || data.length < 1000) return;
        }
        throw new Error('INSTRUCTOR_SCOPE_TOO_LARGE');
    };
    const fields = 'id,reservations(email,status)';
    await collect(() => supabase.from('slots').select(fields).eq('instructor_id', profile.id).order('id'));
    if (historicalLabels.length) await collect(() => supabase.from('slots').select(fields)
        .is('instructor_id', null).in('instructor', historicalLabels).order('id'));
    return { emails: [...emails], instructor: profile.prenom };
}

module.exports = { instructorStudentAccess };

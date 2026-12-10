function nameKey(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

async function trustedInstructorLabels(supabase, profile) {
    const { data, error } = await supabase.from('instructors').select('id,prenom,nom').limit(1000);
    if (error) throw error;
    if (!Array.isArray(data) || data.length === 1000) throw new Error('INSTRUCTOR_IDENTITY_UNAVAILABLE');
    // Inactive teachers still own their historical records. A recycled first
    // name must never transfer those records to a different account.
    return [...new Set([profile.prenom, `${profile.prenom || ''} ${profile.nom || ''}`.trim()].filter(Boolean))]
        .filter(label => {
            const key = nameKey(label);
            const owners = data.filter(row => [row.prenom, `${row.prenom || ''} ${row.nom || ''}`.trim()]
                .some(name => nameKey(name) === key));
            return owners.length === 1 && owners[0].id === profile.id;
        });
}

function instructorOwnsSlot(slot, profile, trustedLabels = []) {
    if (!slot || !profile?.id) return false;
    if (slot.instructor_id != null) return String(slot.instructor_id) === String(profile.id);
    const label = nameKey(slot.instructor);
    return Boolean(label) && trustedLabels.some(value => nameKey(value) === label);
}

module.exports = { trustedInstructorLabels, nameKey, instructorOwnsSlot };

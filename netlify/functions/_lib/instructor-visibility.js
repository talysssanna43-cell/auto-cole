const RETIRED_INSTRUCTORS = new Set(['daho', 'eric']);

function normalizeInstructorName(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function isRetiredInstructor(value) {
    return RETIRED_INSTRUCTORS.has(normalizeInstructorName(value).split(' ')[0]);
}

function activeInstructorNames(profiles) {
    const registered = new Set(), active = new Set();
    for (const profile of profiles) {
        const names = [normalizeInstructorName(profile.prenom), normalizeInstructorName(`${profile.prenom || ''} ${profile.nom || ''}`)].filter(Boolean);
        for (const name of names) {
            registered.add(name);
            if (profile.is_active === true && !isRetiredInstructor(name)) active.add(name);
        }
    }
    // Operational legacy profiles already supported by the admin planning.
    // An explicitly inactive registered profile must never become a fallback.
    for (const name of ['nail']) if (!registered.has(name)) active.add(name);
    return active;
}

module.exports = { normalizeInstructorName, isRetiredInstructor, activeInstructorNames };

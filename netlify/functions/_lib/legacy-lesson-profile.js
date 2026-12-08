// These historical identifiers predate the 45-minute catalog. Their balances
// are hours; filling a missing format must not convert or reset those balances.
const LEGACY_HOURLY_PACKS = new Set(['boite-auto', '20h', 'chill', 'zen', 'accelere', 'aac']);

function resolveLegacyLessonProfile(profile) {
    const pack = String(profile?.forfait || '').trim().toLowerCase();
    if (!LEGACY_HOURLY_PACKS.has(pack)) return { profile, required: false };
    const unit = profile.lesson_unit_minutes == null ? 120 : Number(profile.lesson_unit_minutes);
    if (![45, 120].includes(unit)) return { profile, required: false };
    const transmission = pack === 'boite-auto' ? 'auto'
        : ['auto', 'manual'].includes(profile.transmission_type) ? profile.transmission_type : 'manual';
    return { profile: { ...profile, lesson_unit_minutes: unit, transmission_type: transmission },
        required: profile.lesson_unit_minutes == null || transmission !== profile.transmission_type };
}

module.exports = { resolveLegacyLessonProfile };

const lessonSchedule = require('../../../assets/js/lesson-schedule');

function normalizeAvailabilitySlots(slots, profile, dateStr = '') {
    if (typeof slots === 'string') {
        try { slots = JSON.parse(slots); } catch { slots = {}; }
    }
    slots = slots && typeof slots === 'object' ? slots : {};
    const unit = Number(profile?.lesson_unit_minutes)
        || (String(profile?.forfait || '').startsWith('tarif-') ? 45 : 120);
    if (unit !== 45) return slots;
    const time = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    const result = {};
    for (const [day, entries] of Object.entries(slots)) {
        const ranges = (Array.isArray(entries) ? entries : []).flatMap((entry) => {
            const match = String(entry).match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
            if (!match) return [];
            const start = Number(match[1]) * 60 + Number(match[2]);
            const end = Number(match[3]) * 60 + Number(match[4]);
            return end > start ? [[start, end]] : [];
        }).sort((a, b) => a[0] - b[0]);
        const merged = [];
        for (const range of ranges) {
            const last = merged[merged.length - 1];
            if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
            else merged.push([...range]);
        }
        const options = [];
        const candidates = dateStr ? lessonSchedule.availabilityRanges(dateStr)
            : Array.from({ length: 16 }, (_, index) => ({ start: time(420 + index * 45), end: time(465 + index * 45) }));
        for (const candidate of candidates) {
            const start = lessonSchedule.minutes(candidate.start), end = lessonSchedule.minutes(candidate.end);
            if (merged.some(([from, to]) => from <= start && to >= end)) {
                options.push(`${candidate.start}-${candidate.end}`);
            }
        }
        if (options.length) result[day] = options;
    }
    return result;
}

module.exports = { normalizeAvailabilitySlots };

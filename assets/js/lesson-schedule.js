(function (root, factory) {
    const schedule = factory();
    if (typeof module === 'object' && module.exports) module.exports = schedule;
    else {
        root.BreteuilLessonSchedule = schedule;
        root.addEventListener?.('storage', event => {
            if (event.key !== 'breteuil-instructor-schedule-updated' || root.document?.hidden) return;
            const refresh = root.refreshInstructorPlanning || root.refreshStudentSchedule || root.refreshPlanning;
            if (refresh) Promise.resolve(refresh({ background: true, force: true })).catch(error => root.console?.warn('Actualisation des horaires:', error));
        });
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const effectiveDate = '2026-11-01';
    const timetableEffectiveDate = '2026-11-02';
    const starts = Object.freeze([
        '07:00', '07:45', '08:30', '09:15', '10:20',
        '11:05', '11:50', '12:35', '13:20', '14:05',
        '14:50', '15:35', '16:40', '17:25', '18:10', '18:55'
    ]);
    const pauseRanges = Object.freeze([
        Object.freeze({ start: '10:00', end: '10:20' }),
        Object.freeze({ start: '16:20', end: '16:40' })
    ]);
    const extraBreakStarts = Object.freeze([
        '07:00', '07:45', '08:30', '09:25', '10:10', '10:55',
        '12:00', '12:45', '13:30', '14:15', '15:00',
        '15:55', '16:40', '17:25', '18:30', '19:15'
    ]);
    const extraBreakRanges = Object.freeze([
        Object.freeze({ start: '09:15', end: '09:25' }),
        Object.freeze({ start: '11:40', end: '12:00' }),
        Object.freeze({ start: '15:45', end: '15:55' }),
        Object.freeze({ start: '18:10', end: '18:30' })
    ]);
    const saidStarts = Object.freeze([
        '07:00', '07:45', '08:30', '09:15', '10:00',
        '10:45', '11:30', '12:15', '13:00', '13:45',
        '14:30', '15:15', '16:10', '16:55', '17:40', '18:25'
    ]);
    const saidPauseRanges = Object.freeze([
        Object.freeze({ start: '16:00', end: '16:10' })
    ]);
    const profiles = new Map();
    function instructorKey(value) {
        const name = value && typeof value === 'object' ? value.prenom || value.name || value.instructor : value;
        return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .trim().toLowerCase().split(/[\s-]+/)[0];
    }
    function setInstructorProfiles(items) {
        profiles.clear();
        for (const profile of items || []) {
            const key = instructorKey(profile);
            if (key) profiles.set(key, profile);
        }
    }
    function preferencesForDate(instructor, dateStr = '') {
        const profile = instructor && typeof instructor === 'object' ? instructor : profiles.get(instructorKey(instructor));
        const history = profile?.break_schedule_history || profile?.breakScheduleHistory || [];
        const upcoming = Array.isArray(history) && dateStr ? history.map((revision,index)=>({revision,index}))
            .filter(({revision}) => /^\d{4}-\d{2}-\d{2}$/.test(revision.effective_date) && dateStr < revision.effective_date)
            .sort((a,b)=>a.revision.effective_date.localeCompare(b.revision.effective_date) || a.index-b.index)[0]?.revision : null;
        return upcoming?.before || profile || {};
    }
    function hasExtraBreaks(instructor, dateStr = '') {
        const key = instructorKey(instructor);
        if (hasNoAutomaticBreaks(instructor, dateStr) || ['said', 'nail', 'jean'].includes(key)
            || dateStr && dateStr < timetableEffectiveDate) return false;
        const profile = preferencesForDate(instructor, dateStr);
        return profile?.extra_ten_minute_breaks === true || profile?.extraTenMinuteBreaks === true;
    }
    function hasNoAutomaticBreaks(instructor, dateStr = '') {
        if (dateStr && dateStr < timetableEffectiveDate) return false;
        const profile = preferencesForDate(instructor, dateStr);
        return profile?.no_automatic_breaks === true || profile?.noAutomaticBreaks === true;
    }
    function minutes(value) {
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''))) return NaN;
        return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    }
    function addMinutes(value, count) {
        const total = minutes(value) + count;
        return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    }
    function usesCourseSchedule(instructor, dateStr = '') {
        return Boolean(dateStr && dateStr >= effectiveDate);
    }
    function usesPauseSchedule(instructor, dateStr = '') {
        const key = instructorKey(instructor);
        return !hasNoAutomaticBreaks(instructor, dateStr) && key !== 'nail' && (!dateStr || usesCourseSchedule(instructor, dateStr))
            && (key !== 'jean' || dateStr && dateStr < timetableEffectiveDate);
    }
    function isDefaultUnavailable(instructor, dateStr, start) {
        return instructorKey(instructor) === 'nail' && usesCourseSchedule(instructor, dateStr)
            && minutes(start) >= 13 * 60;
    }
    function courseStarts(instructor, dateStr = '') {
        if (hasNoAutomaticBreaks(instructor, dateStr)) return continuousStarts();
        if (dateStr && usesCourseSchedule(instructor, dateStr) && dateStr < timetableEffectiveDate) {
            return instructorKey(instructor) === 'nail' ? continuousStarts() : [...extraBreakStarts];
        }
        if (instructorKey(instructor) === 'said' && (!dateStr || dateStr >= timetableEffectiveDate)) return [...saidStarts];
        if (hasExtraBreaks(instructor, dateStr)) return [...extraBreakStarts];
        if (usesPauseSchedule(instructor, dateStr)) return [...starts];
        return continuousStarts();
    }
    function continuousStarts() {
        return Array.from({ length: 16 }, (_, index) => addMinutes('07:00', index * 45));
    }
    function courseRanges(instructor, dateStr = '') {
        return courseStarts(instructor, dateStr).map(start => ({ start, end: addMinutes(start, 45) }));
    }
    function breaks(instructor, dateStr = '') {
        if (hasNoAutomaticBreaks(instructor, dateStr)) return [];
        if (dateStr && usesCourseSchedule(instructor, dateStr) && dateStr < timetableEffectiveDate) {
            return instructorKey(instructor) === 'nail' ? [] : extraBreakRanges.map(pause => ({ ...pause }));
        }
        if (instructorKey(instructor) === 'said' && (!dateStr || dateStr >= timetableEffectiveDate)) {
            return saidPauseRanges.map(pause => ({ ...pause }));
        }
        if (hasExtraBreaks(instructor, dateStr)) return extraBreakRanges.map(pause => ({ ...pause }));
        return usesPauseSchedule(instructor, dateStr) ? pauseRanges.map(pause => ({ ...pause })) : [];
    }
    function dayEnd(instructor, dateStr = '') {
        if (hasNoAutomaticBreaks(instructor, dateStr)) return '19:00';
        if (dateStr && !usesCourseSchedule(instructor, dateStr)) return '19:00';
        if (dateStr && dateStr < timetableEffectiveDate) {
            return instructorKey(instructor) === 'nail' ? '19:00' : '20:00';
        }
        const key = instructorKey(instructor);
        if (['nail', 'jean'].includes(key)) return '19:00';
        return key === 'said' ? '19:10' : hasExtraBreaks(instructor, dateStr) ? '20:00' : '19:40';
    }
    function isCourseRange(instructor, start, end, dateStr = '') {
        const duration = minutes(end) - minutes(start);
        if (![45, 90, 135].includes(duration)) return false;
        const allowed = new Set(courseStarts(instructor, dateStr));
        for (let offset = 0; offset < duration; offset += 45) {
            if (!allowed.has(addMinutes(start, offset))) return false;
        }
        return end <= dayEnd(instructor, dateStr);
    }
    function isPreservedLesson(instructor, dateStr, start, end, slotId) {
        if (instructorKey(instructor) !== 'nail') return false;
        return slotId === '33c35ae4-73fc-4050-b651-8cd8b7f8cc83'
            && dateStr === '2026-11-02' && start === '11:00' && end === '13:00'
            || slotId === '4db68872-ffb4-4319-bbf0-ffcf7fed2246'
            && dateStr === '2026-11-07' && start === '09:00' && end === '11:00';
    }
    // Availability is a declaration of the student's time, not a reservation.
    function availabilityRanges(dateStr = '') {
        return courseRanges('', dateStr);
    }
    function customScheduleForDate(profile, dateStr) {
        const current = profile?.custom_schedule || profile?.customSchedule || null;
        if (!current || !dateStr) return current;
        const preview = profile?._lesson_schedule_preview;
        if (preview?.original_custom_schedule && dateStr < (preview.effectiveDate || effectiveDate)) {
            return preview.original_custom_schedule;
        }
        let schedule = current;
        while (/^\d{4}-\d{2}-\d{2}$/.test(String(schedule?.__lesson_break_schedule?.effective_date || ''))
            && schedule.__lesson_break_schedule.original_custom_schedule
            && dateStr < schedule.__lesson_break_schedule.effective_date) {
            schedule = schedule.__lesson_break_schedule.original_custom_schedule;
        }
        return schedule;
    }
    return Object.freeze({ effectiveDate, timetableEffectiveDate, starts, instructorKey, minutes, addMinutes, setInstructorProfiles, preferencesForDate, hasExtraBreaks, hasNoAutomaticBreaks,
        usesCourseSchedule, usesPauseSchedule, isDefaultUnavailable, courseStarts, courseRanges, breaks, dayEnd, isCourseRange, isPreservedLesson, availabilityRanges,
        customScheduleForDate });
});

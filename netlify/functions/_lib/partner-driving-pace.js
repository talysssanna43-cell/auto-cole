'use strict';

const { minutes } = require('../../../assets/js/lesson-schedule');
const { validDay } = require('../../../assets/js/home-campaign');

const DAY = 86400000;
const MAX_PLANNED_COURSES = 50;
const dayStamp = day => Date.parse(day + 'T12:00:00Z');
const addDays = (day, offset) => new Date(dayStamp(day) + offset * DAY).toISOString().slice(0, 10);
const weekOf = day => addDays(day, -((new Date(dayStamp(day)).getUTCDay() + 6) % 7));

function drivingPaceRules(pack, totalCourses) {
    if (/^tarif-(?:accelere(?:-auto)?|(?:aac|supervisee)(?:-auto)?-accelere)-\d+$/.test(pack?.id)) {
        return {maxPerDay: 3, maxPerWeek: 15, monthDays: 30};
    }
    if (/^tarif-premium(?:-auto)?-\d+$/.test(pack?.id)) {
        return {maxPerDay: null, maxPerWeek: pack.transmission === 'auto' && totalCourses === 13 ? 3 : 4, monthDays: null};
    }
    return null;
}

function validateCourseTotal(pack, totalCourses) {
    if (!Number.isInteger(totalCourses) || totalCourses < pack.courses || totalCourses > MAX_PLANNED_COURSES) {
        throw new Error('INVALID_QUOTE_CALENDAR_COURSES');
    }
}

function slotCapacity(slots) {
    const intervals = [...new Map(slots.map(slot => [slot?.start + '|' + slot?.end,
        {start: minutes(slot?.start), end: minutes(slot?.end)}])).values()]
        .filter(interval => interval.end - interval.start === 45).sort((a, b) => a.end - b.end);
    // At each slot, track the best schedule ending here with a chain of
    // one, two or three adjacent lessons. A genuine gap resets the chain.
    const best = [];
    for (const [i, slot] of intervals.entries()) {
        const endingHere = [1, 0, 0];
        for (let j = 0; j < i && intervals[j].end <= slot.start; j++) {
            if (intervals[j].end < slot.start) endingHere[0] = Math.max(endingHere[0], ...best[j].map(count => count + 1));
            else {
                if (best[j][0]) endingHere[1] = Math.max(endingHere[1], best[j][0] + 1);
                if (best[j][1]) endingHere[2] = Math.max(endingHere[2], best[j][1] + 1);
            }
        }
        best.push(endingHere);
    }
    return Math.max(0, ...best.map(counts => Math.max(...counts)));
}

function availableDays(days, start, maxPerDay) {
    const slotsByDate = new Map();
    for (const day of days) {
        if (!validDay(day?.date) || day.date < start || !Array.isArray(day.slots)) continue;
        const slots = slotsByDate.get(day.date) || [];
        slots.push(...day.slots);
        slotsByDate.set(day.date, slots);
    }
    return [...slotsByDate.entries()].sort(([a],[b]) => a.localeCompare(b))
        .map(([date, slots]) => ({date, capacity: Math.min(maxPerDay ?? Infinity, slotCapacity(slots)), week: weekOf(date)}))
        .filter(day => day.capacity > 0);
}

function earliest(days, desired, maxPerWeek) {
    let remaining = desired, week, usedThisWeek = 0;
    const assigned = [];
    for (const day of days) {
        if (day.week !== week) { week = day.week; usedThisWeek = 0; }
        const courses = Math.min(remaining, day.capacity, maxPerWeek - usedThisWeek);
        if (!courses) continue;
        assigned.push({date: day.date, courses});
        usedThisWeek += courses;
        remaining -= courses;
        if (!remaining) return assigned;
    }
    return [];
}

function weekDistribution(week, pinnedDay) {
    const quantity = week.assigned;
    if (!quantity) return [];
    const days = week.days;
    const used = Math.min(quantity, days.length);
    const chosen = Array(days.length).fill(0);
    if (used === 1) chosen[pinnedDay === days[0].date ? 0 : Math.floor(days.length / 2)] = 1;
    else for (let i = 0; i < used; i++) chosen[Math.round(i * (days.length - 1) / (used - 1))] = 1;
    for (let remaining = quantity - used; remaining > 0;) {
        for (let i = 0; i < days.length && remaining > 0; i++) {
            if (chosen[i] >= days[i].capacity) continue;
            chosen[i]++;
            remaining--;
        }
    }
    return days.flatMap((day, i) => chosen[i] ? [{date: day.date, courses: chosen[i]}] : []);
}

function balanced(days, start, end, totalCourses, maxPerWeek) {
    const byWeek = new Map();
    for (const day of days) {
        if (day.date > end) break;
        if (!byWeek.has(day.week)) byWeek.set(day.week, {days: [], capacity: 0, assigned: 0});
        const week = byWeek.get(day.week);
        week.days.push(day);
        week.capacity = Math.min(maxPerWeek, week.capacity + day.capacity);
    }
    const weeks = [...byWeek.values()];
    if (!weeks.length || weeks.reduce((sum, week) => sum + week.capacity, 0) < totalCourses) return [];
    weeks[0].assigned = 1; // Start on the day explicitly selected.
    const first = dayStamp(start), period = dayStamp(end) - first;
    const middle = week => dayStamp(week.days[0].date) + (dayStamp(week.days.at(-1).date) - dayStamp(week.days[0].date)) / 2;
    for (let assigned = 1; assigned < totalCourses; assigned++) {
        const target = first + period * assigned / (totalCourses - 1);
        const candidates = weeks.filter(week => week.assigned < week.capacity);
        candidates.sort((a, b) => a.assigned / a.days.length - b.assigned / b.days.length
            || Math.abs(target - middle(a)) - Math.abs(target - middle(b)));
        candidates[0].assigned++;
    }
    return weeks.flatMap(week => weekDistribution(week, start));
}

function planDrivingPace(pack, start, totalCourses, days, endLimit) {
    const rules = drivingPaceRules(pack, totalCourses);
    const empty = {min_end_date: null, min_days: null, within_month: null,
        suggested_days: [], recommended_end_date: null, month_end_date: null};
    if (!rules) return empty;
    if (!validDay(start) || (endLimit !== undefined && !validDay(endLimit))) throw new Error('INVALID_QUOTE_TRAINING_DATES');
    validateCourseTotal(pack, totalCourses);
    const remaining = availableDays(days, start, rules.maxPerDay);
    const monthEnd = rules.monthDays ? addDays(start, rules.monthDays - 1) : null;
    empty.month_end_date = monthEnd;
    empty.within_month = monthEnd ? false : null;
    if (remaining[0]?.date !== start) return empty;
    const firstSchedule = earliest(remaining, totalCourses, rules.maxPerWeek);
    const minEnd = firstSchedule.at(-1)?.date ?? null;
    if (!minEnd) return empty;
    const withinMonth = monthEnd ? minEnd <= monthEnd : null;
    const suggestionDeadline = monthEnd && endLimit && endLimit < monthEnd ? endLimit : monthEnd;
    const suggested = monthEnd
        ? (withinMonth && suggestionDeadline >= minEnd ? balanced(remaining, start, suggestionDeadline, totalCourses, rules.maxPerWeek) : [])
        : firstSchedule;
    return {
        min_end_date: minEnd,
        min_days: Math.round((dayStamp(minEnd) - dayStamp(start)) / DAY) + 1,
        within_month: withinMonth,
        suggested_days: suggested,
        recommended_end_date: suggested.at(-1)?.date ?? null,
        month_end_date: monthEnd
    };
}

function assertDrivingPlanEnd(plan, end) {
    if (!validDay(end)) throw new Error('INVALID_QUOTE_TRAINING_DATES');
    let error;
    if (plan.within_month === false || (plan.month_end_date && end > plan.month_end_date)) {
        error = 'QUOTE_DRIVING_MONTH_UNAVAILABLE';
    } else if (!plan.min_end_date) {
        error = 'QUOTE_DRIVING_CAPACITY_UNAVAILABLE';
    } else if (end < plan.min_end_date) {
        error = 'QUOTE_DRIVING_END_TOO_SOON';
    }
    if (error) throw Object.assign(new Error(error), {plan});
}

module.exports = { drivingPaceRules, planDrivingPace, validateCourseTotal, assertDrivingPlanEnd };

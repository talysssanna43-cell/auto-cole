'use strict';

const schedule = require('../../../assets/js/lesson-schedule');
const { easterSunday, parisDate, validDay } = require('../../../assets/js/home-campaign');
const { parseParisLocal } = require('./booking-date');
const { withInstructorColumns } = require('./instructor-profile-columns');
const { normalizeInstructorName, isRetiredInstructor } = require('./instructor-visibility');
const { readPlanningVehicles, vehicleAvailableForRange } = require('./planning-vehicles');
const { drivingPaceRules, planDrivingPace, validateCourseTotal, assertDrivingPlanEnd } = require('./partner-driving-pace');

const DAY = 86400000;
const MINUTE = 60000;
const INSTRUCTOR_FIELDS = ['id', 'prenom', 'nom', 'is_active', 'visible_to_students', 'specialites',
    'work_schedule', 'custom_schedule', 'extra_ten_minute_breaks', 'no_automatic_breaks', 'break_schedule_history'];
const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const FIXED_HOLIDAYS = new Set(['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25']);
const SLOT_STATUSES = ['booked', 'permis', 'indisponible', 'available'];
const VEHICLE_MARKER = /\[vehicle:([a-z0-9][a-z0-9-]{0,63})\]/gi;
const CALENDAR_UNAVAILABLE = 'QUOTE_DRIVING_CALENDAR_UNAVAILABLE';
const START_UNAVAILABLE = 'QUOTE_DRIVING_START_UNAVAILABLE';
const PROJECTION_DAYS_AFTER_START = 112;

const addDays = (date, count) => new Date(Date.parse(date + 'T12:00:00Z') + count * DAY).toISOString().slice(0, 10);
const weekday = date => new Date(date + 'T12:00:00Z').getUTCDay();
const overlaps = (start, end, row) => row.start < end && row.end > start;
const nameKey = profile => normalizeInstructorName(profile.prenom);
const keyOf = profile => profile.id ? 'id:' + profile.id : 'name:' + nameKey(profile);

function planningBounds(now) {
    const today = parisDate(now);
    const monday = addDays(today, -((weekday(today) + 6) % 7));
    // Same horizon as the 45-minute planning in the student area.
    return { today, end: addDays(monday, 13 * 7) };
}

function isHoliday(date) {
    if (FIXED_HOLIDAYS.has(date.slice(5))) return true;
    const easter = easterSunday(Number(date.slice(0, 4)));
    return [1, 39, 50].some(offset => addDays(easter, offset) === date);
}

async function paginated(query) {
    const rows = [];
    for (let offset = 0;; offset += 1000) {
        const { data, error } = await query().range(offset, offset + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) return rows;
    }
}

async function readInstructors(db, bounds) {
    const profiles = await withInstructorColumns(fields => paginated(() => db.from('instructors')
        .select(fields).order('id')), INSTRUCTOR_FIELDS, INSTRUCTOR_FIELDS.slice(4));
    if (profiles.some(profile => schedule.instructorKey(profile) === 'nail')) return profiles;

    // The historic Nail account can have no profile. The student planning
    // and booking rules still recognize an instructor present in the slots.
    const { data, error } = await db.from('slots').select('instructor')
        .eq('instructor', 'Nail').gte('start_at', parseParisLocal(bounds.today, '00:00').toISOString())
        .lt('start_at', parseParisLocal(bounds.end, '00:00').toISOString())
        .in('status', ['available', 'booked', 'permis']).limit(1);
    if (error) throw error;
    if (data?.length) profiles.push({ prenom: 'Nail', is_active: true });
    return profiles;
}

function registry(profiles, transmission) {
    const byId = new Map(), byName = new Map(), firstNameCounts = new Map();
    for (const profile of profiles) {
        if (profile.id) byId.set(String(profile.id), profile);
        for (const name of [nameKey(profile), normalizeInstructorName([profile.prenom, profile.nom].filter(Boolean).join(' '))]) {
            if (!name) continue;
            const existing = byName.get(name);
            if (!byName.has(name)) byName.set(name, profile);
            else if (existing !== profile) byName.set(name, null);
        }
        if (profile.is_active === true) {
            const first = schedule.instructorKey(profile);
            firstNameCounts.set(first, (firstNameCounts.get(first) || 0) + 1);
        }
    }
    const eligible = profile => profile?.is_active === true && profile.visible_to_students !== false
        && nameKey(profile) && !isRetiredInstructor(profile.prenom)
        && firstNameCounts.get(schedule.instructorKey(profile)) === 1
        && (!Array.isArray(profile.specialites) || !profile.specialites.length || profile.specialites.includes(transmission));
    return { byId, byName, eligible };
}

async function loadResources(db, pack, bounds) {
    const [profiles, vehicles] = await Promise.all([readInstructors(db, bounds), readPlanningVehicles(db)]);
    return { profiles, teachers: registry(profiles, pack.transmission),
        vehicles: vehicles.filter(vehicle => vehicle.transmission === pack.transmission) };
}

async function readSlots(db, from, until) {
    const start = parseParisLocal(from, '00:00').toISOString(), end = parseParisLocal(until, '00:00').toISOString();
    return paginated(() => db.from('slots').select('start_at,end_at,status,instructor,instructor_id,notes')
        .gt('end_at', start).lt('start_at', end).in('status', SLOT_STATUSES).order('start_at').order('id'));
}

function planningSlots(rows, teachers) {
    return rows.flatMap(row => {
        const name = normalizeInstructorName(row.instructor);
        const profile = teachers.byId.get(String(row.instructor_id)) || teachers.byName.get(name);
        const start = Date.parse(row.start_at), end = Date.parse(row.end_at);
        if (!(start < end)) return [];
        const note = String(row.notes || '');
        if (row.status === 'available' && !note.includes('[ADMIN_OPEN]')) return [];
        return [{ start, end, status: row.status, teacher: profile ? keyOf(profile) : 'name:' + name,
            profile, instructor: row.instructor,
            vehicleIds: [...note.matchAll(VEHICLE_MARKER)].map(match => match[1].toLowerCase()) }];
    });
}

function availabilityForDay(date, now, resources, rows) {
    const day = weekday(date);
    const midnight = parseParisLocal(date, '00:00');
    const nextMidnight = parseParisLocal(addDays(date, 1), '00:00');
    // All lessons take place after the morning time change. Using the noon
    // offset keeps an exceptional Sunday opening at its displayed Paris time.
    const baseTime = +parseParisLocal(date, '12:00') - 12 * 60 * MINUTE;
    const daily = rows.filter(row => overlaps(+midnight, +nextMidnight, row));
    const occupied = daily.filter(row => row.status !== 'available');
    const cars = resources.vehicles.filter(car => vehicleAvailableForRange(car, midnight));
    if (!cars.length) return [];

    const slots = new Map();
    function consider(instructor, teacher, start, end) {
        const begin = baseTime + schedule.minutes(start) * MINUTE;
        const finish = baseTime + schedule.minutes(end) * MINUTE;
        const key = start + ':' + end;
        if (slots.has(key) || !(begin > now) || !schedule.isCourseRange(instructor, start, end, date)) return;
        const conflicts = occupied.filter(row => overlaps(begin, finish, row));
        if (conflicts.some(row => row.teacher === teacher)) return;
        // A booked session or test with no assigned vehicle blocks all cars,
        // just as available_booking_vehicle does for legacy allocations.
        if (!cars.some(car => conflicts.every(row => row.status === 'indisponible'
            || (row.vehicleIds.length > 0 && !row.vehicleIds.includes(car.id))))) return;
        slots.set(key, { start, end });
    }

    if (day !== 0 && !isHoliday(date)) {
        for (const profile of resources.profiles) {
            if (!resources.teachers.eligible(profile)) continue;
            const hours = schedule.customScheduleForDate(profile, date)?.[WEEKDAYS[day]];
            const workStarts = schedule.minutes(String(hours?.start || '').slice(0, 5));
            const workEnds = schedule.minutes(String(hours?.end || '').slice(0, 5));
            for (const {start, end} of schedule.courseRanges(profile, date)) {
                if (schedule.isDefaultUnavailable(profile, date, start)) continue;
                if (profile.work_schedule === 'part_time'
                    && !(schedule.minutes(start) >= workStarts && schedule.minutes(end) <= workEnds)) continue;
                consider(profile, keyOf(profile), start, end);
            }
        }
    }

    // An explicit opening can override a holiday, a day off or a part-time
    // timetable. It cannot override the selected pack or a competing booking.
    const toTime = instant => schedule.addMinutes('00:00', (instant - baseTime) / MINUTE);
    for (const row of daily) {
        if (row.status !== 'available' || row.start < +midnight || row.end >= +nextMidnight
            || row.end - row.start !== 45 * MINUTE || row.start % MINUTE !== 0) continue;
        if (row.profile ? !resources.teachers.eligible(row.profile)
            : !normalizeInstructorName(row.instructor) || isRetiredInstructor(row.instructor)
                || resources.teachers.byName.has(normalizeInstructorName(row.instructor))) continue;
        consider(row.profile || row.instructor, row.teacher, toTime(row.start), toTime(row.end));
    }
    return [...slots.values()].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
}

function verifyPack(pack) {
    if (!pack || !['manual', 'auto'].includes(pack.transmission) || typeof pack.id !== 'string'
        || !Number.isInteger(pack.courses) || pack.courses <= 0) {
        throw new Error('INVALID_QUOTE_CALENDAR_PACK');
    }
}

function startUnavailable(nextAvailableDate) {
    return Object.assign(new Error(START_UNAVAILABLE), {nextAvailableDate});
}

async function calendarMonth(db, pack, month, now = new Date()) {
    verifyPack(pack);
    if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month) || !validDay(month + '-01')) {
        throw new Error('INVALID_QUOTE_CALENDAR_MONTH');
    }
    const bounds = planningBounds(now), first = month + '-01';
    const nextMonth = new Date(first + 'T12:00:00Z');
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const from = first > bounds.today ? first : bounds.today;
    const until = [nextMonth.toISOString().slice(0, 10), bounds.end].sort()[0];
    if (from >= until) return [];
    try {
        const [resources, rawRows] = await Promise.all([loadResources(db, pack, bounds), readSlots(db, from, until)]);
        if (!resources.vehicles.length) return [];
        const rows = planningSlots(rawRows, resources.teachers);
        const days = [];
        for (let date = from; date < until; date = addDays(date, 1)) {
            const slots = availabilityForDay(date, +now, resources, rows);
            if (slots.length) days.push({date, slots});
        }
        return days;
    } catch (cause) {
        throw new Error(CALENDAR_UNAVAILABLE, {cause});
    }
}

async function validateCalendar(db, pack, {starts_on: start, ends_on: end}, now = new Date()) {
    verifyPack(pack);
    if (!validDay(start) || !validDay(end) || start > end) throw new Error('INVALID_QUOTE_TRAINING_DATES');
    const bounds = planningBounds(now);
    let nextAvailableDate = null;
    try {
        if (start < bounds.end) {
            const resources = await loadResources(db, pack, bounds);
            if (resources.vehicles.length) {
                if (start >= bounds.today) {
                    const rows = planningSlots(await readSlots(db, start, addDays(start, 1)), resources.teachers);
                    if (availabilityForDay(start, +now, resources, rows).length) return;
                }
                for (let from = start < bounds.today ? bounds.today : addDays(start, 1);
                    from < bounds.end && !nextAvailableDate; from = addDays(from, 28)) {
                    const until = [addDays(from, 28), bounds.end].sort()[0];
                    const rows = planningSlots(await readSlots(db, from, until), resources.teachers);
                    for (let date = from; date < until; date = addDays(date, 1)) {
                        if (!availabilityForDay(date, +now, resources, rows).length) continue;
                        nextAvailableDate = date;
                        break;
                    }
                }
            }
        }
    } catch (cause) {
        throw new Error(CALENDAR_UNAVAILABLE, {cause});
    }
    throw startUnavailable(nextAvailableDate);
}

async function planDrivingCalendar(db, pack, start, totalCourses, now = new Date(), endLimit) {
    verifyPack(pack);
    if (!validDay(start) || (endLimit !== undefined && (!validDay(endLimit) || endLimit < start))) {
        throw new Error('INVALID_QUOTE_TRAINING_DATES');
    }
    validateCourseTotal(pack, totalCourses);
    if (!drivingPaceRules(pack, totalCourses)) {
        await validateCalendar(db, pack, {starts_on: start, ends_on: endLimit ?? start}, now);
        return planDrivingPace(pack, start, totalCourses, []);
    }
    const bounds = planningBounds(now);
    if (start >= bounds.end) throw startUnavailable(null);
    const selectable = start >= bounds.today;
    const from = selectable ? start : bounds.today;
    // The start must be selectable in the student horizon. An estimate can
    // project its end further using the available instructors, cars and blocks.
    const until = selectable ? addDays(start, PROJECTION_DAYS_AFTER_START + 1) : bounds.end;
    const days = [];
    let startIsOpen = false, nextAvailableDate = null;
    try {
        const [resources, rawRows] = await Promise.all([loadResources(db, pack, bounds), readSlots(db, from, until)]);
        if (resources.vehicles.length) {
            const rows = planningSlots(rawRows, resources.teachers);
            for (let date = from; date < until; date = addDays(date, 1)) {
                if (!startIsOpen && date >= bounds.end) break;
                const slots = availabilityForDay(date, +now, resources, rows);
                if (!slots.length) continue;
                if (date === start) startIsOpen = true;
                if (!startIsOpen) { nextAvailableDate = date; break; }
                days.push({date, slots});
            }
        }
    } catch (cause) {
        throw new Error(CALENDAR_UNAVAILABLE, {cause});
    }
    if (!startIsOpen) throw startUnavailable(nextAvailableDate);
    return planDrivingPace(pack, start, totalCourses, days, endLimit);
}

async function validateQuoteDrivingPlan(db, pack, calendar, totalCourses, now = new Date()) {
    if (!drivingPaceRules(pack, totalCourses)) {
        await validateCalendar(db, pack, calendar, now);
        return null;
    }
    const { starts_on: start, ends_on: end } = calendar;
    const plan = await planDrivingCalendar(db, pack, start, totalCourses, now, end);
    assertDrivingPlanEnd(plan, end);
    return plan;
}

module.exports = { calendarMonth, validateCalendar, planDrivingCalendar, validateQuoteDrivingPlan };

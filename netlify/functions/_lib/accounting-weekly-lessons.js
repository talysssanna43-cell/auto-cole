const { parseParisLocal } = require('./booking-date');
const { annotateLessonAttendance, isAbsent } = require('./lesson-attendance');
const { isRetiredInstructor, normalizeInstructorName } = require('./instructor-visibility');
const { isComplete } = require('./pending-lesson-reports');
const { getBaseAmount } = require('./catalog');
const { amountBeforeVat } = require('./accounting-pack-revenue');

const parisDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
});
const activeStatuses = new Set(['upcoming', 'booked', 'pending', 'done', 'completed']);
const completedStatuses = new Set(['done', 'completed']);
const excludedSlots = new Set(['permis', 'indisponible', 'cancelled', 'canceled']);
const dayMs = 86400000;

const packNames = {
    chill: 'Chill / Zen', premium: 'Premium', accelere: 'Accéléré',
    aac: 'Conduite accompagnée', supervisee: 'Conduite supervisée'
};

function mondayOf(day) {
    const date = new Date(day + 'T00:00:00Z');
    return date.getTime() - (date.getUTCDay() + 6) % 7 * dayMs;
}

function weekKeys(month) {
    const first = new Date(month + '-01T00:00:00Z');
    const end = new Date(first);
    end.setUTCMonth(end.getUTCMonth() + 1);
    const keys = [];
    for (let date = mondayOf(month + '-01'); date < end; date += 7 * dayMs) {
        keys.push(new Date(date).toISOString().slice(0, 10));
    }
    return keys;
}

function workbookPack(profile) {
    const id = String(profile?.forfait || '').trim().toLowerCase();
    // A legacy hour-based pack can share a name but has no 45-minute rate in this workbook.
    if (!id.startsWith('tarif-') && Number(profile?.lesson_unit_minutes) !== 45) return null;
    const match = /^(?:tarif-)?(chill|zen|premium|accelere|aac|supervisee)(-auto)?(-accelere)?(?:-(\d+))?$/.exec(id);
    if (!match) return null;
    const family = match[1] === 'zen' ? 'chill' : match[1];
    const auto = Boolean(match[2]) || (!id.startsWith('tarif-') && ['auto', 'automatic'].includes(profile.transmission_type));
    const accelerated = Boolean(match[3]);
    const courses = Number(match[4] || profile.hours_goal);
    const guided = ['aac', 'supervisee'].includes(family);
    if (guided && courses !== (auto ? 13 : 20)) return null;
    const packId = `tarif-${family}${auto ? '-auto' : ''}${accelerated ? '-accelere' : ''}-${courses}`;
    const grossCents = getBaseAmount({}, packId);
    if (!grossCents || courses <= 0) return null;
    return {
        label: `${packNames[family]}${accelerated ? ' (accélérée)' : ''} · ${auto ? 'Boîte automatique' : 'Boîte manuelle'} · ${courses} cours`,
        gainPerCourseCents: amountBeforeVat(grossCents) / courses
    };
}

function groupPlannedLessonPeriods(reservations, keys, contracts, users, {
    monthKey, profiles = [], completedReports = new Set(), now = new Date()
} = {}) {
    const profilesById = new Map(profiles.map(profile => [profile.id, profile]));
    const roster = profiles.filter(profile => profile.is_active && profile.prenom && !isRetiredInstructor(profile.prenom));
    const aliases = new Map();
    for (const profile of profiles) {
        for (const alias of new Set([profile.prenom, `${profile.prenom || ''} ${profile.nom || ''}`].map(normalizeInstructorName))) {
            if (alias) aliases.set(alias, aliases.has(alias) ? null : profile);
        }
    }
    const instructorCounts = name => ({ name, lessons: 0, elapsed: 0, confirmed: 0, missing: 0 });
    const createPeriod = key => ({
        key, lessons: 0, upcoming: 0, elapsed: 0, confirmed: 0, missing: 0, gainCents: 0, packs: new Map(),
        instructors: new Map(roster.map(profile => [profile.id, instructorCounts(profile.prenom)]))
    });
    const weeks = new Map(keys.map(key => [key, createPeriod(key)]));
    const month = monthKey ? createPeriod(monthKey) : null;
    const cutoff = now.getTime();
    for (const row of reservations) {
        if (!activeStatuses.has(row.status || 'upcoming') || excludedSlots.has(row.slots?.status) || isAbsent(row)) continue;
        const start = Date.parse(row.slots?.start_at);
        if (!Number.isFinite(start)) continue;
        const day = parisDate.format(start);
        const key = new Date(mondayOf(day)).toISOString().slice(0, 10);
        const week = weeks.get(key);
        if (!week) continue;
        const name = String(row.slots.instructor || '').trim() || 'Moniteur non renseigné';
        const normalizedName = normalizeInstructorName(name);
        const assigned = profilesById.get(row.slots.instructor_id) || aliases.get(normalizedName);
        const instructorKey = assigned?.id || normalizedName;

        const end = Date.parse(row.slots.end_at);
        const upcoming = end > start && end > cutoff;
        const elapsed = end > start && end <= cutoff;
        const confirmed = elapsed && (row.attendance_status === 'present' || completedStatuses.has(row.status)
            || completedStatuses.has(row.slots.status) || completedReports.has(row.id));
        const user = users.get(String(row.email || '').trim().toLowerCase());
        const profile = row.lesson_contract_id ? contracts.get(row.lesson_contract_id) : !user?.active_lesson_contract_id ? user : null;
        const pack = workbookPack(profile);
        const minutes = (end - start) / 60000;
        const unit = Number(row.lesson_unit_minutes ?? profile?.lesson_unit_minutes ?? 45);
        const courses = pack && unit === 45 && minutes > 0 && minutes % 45 === 0 ? minutes / 45 : 0;
        const gain = courses ? pack.gainPerCourseCents * courses : 0;
        const periods = day.slice(0, 7) === month?.key ? [week, month] : [week];
        for (const period of periods) {
            if (!period.instructors.has(instructorKey)) {
                period.instructors.set(instructorKey, instructorCounts(assigned?.prenom || name));
            }
            const instructor = period.instructors.get(instructorKey);
            period.lessons++;
            instructor.lessons++;
            if (upcoming) period.upcoming++;
            if (elapsed) {
                period.elapsed++;
                instructor.elapsed++;
            }
            if (confirmed) {
                period.confirmed++;
                instructor.confirmed++;
            }
            if (!courses) {
                period.missing++;
                instructor.missing++;
                continue;
            }
            if (!period.packs.has(pack.label)) period.packs.set(pack.label, { ...pack, courses: 0, gainCents: 0 });
            const bucket = period.packs.get(pack.label);
            bucket.courses += courses;
            bucket.gainCents += gain;
            period.gainCents += gain;
        }
    }
    const finalizePeriod = period => ({
        ...period, gainCents: Math.round(period.gainCents),
        instructors: [...period.instructors.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr')),
        packs: Array.from(period.packs.values(), pack => ({ ...pack, gainCents: Math.round(pack.gainCents) }))
            .sort((a, b) => b.gainCents - a.gainCents || a.label.localeCompare(b.label, 'fr'))
    });
    return { month: month && finalizePeriod(month), weeks: Array.from(weeks.values(), finalizePeriod) };
}

function groupPlannedLessonGain(reservations, keys, contracts, users, options) {
    return groupPlannedLessonPeriods(reservations, keys, contracts, users, options).weeks;
}

async function loadInBatches(keys, load) {
    const unique = [...new Set(keys.filter(Boolean))];
    const rows = [];
    for (let offset = 0; offset < unique.length; offset += 75) rows.push(...await load(unique.slice(offset, offset + 75)));
    return rows;
}

async function loadPlannedLessonGain(db, fetchAll, month) {
    const monthKey = typeof month === 'string' ? month : parisDate.format(month).slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) throw new TypeError('INVALID_PLANNING_MONTH');
    const keys = weekKeys(monthKey);
    const start = parseParisLocal(keys[0], '00:00');
    const endDay = new Date(Date.parse(keys.at(-1)) + 7 * dayMs).toISOString().slice(0, 10);
    const end = parseParisLocal(endDay, '00:00');
    const reservations = await fetchAll(() => db.from('reservations')
        .select('id,email,status,lesson_contract_id,lesson_unit_minutes,slots!inner(start_at,end_at,status,instructor,instructor_id)')
        .gte('slots.start_at', start.toISOString()).lt('slots.start_at', end.toISOString()).order('id'));
    const active = reservations.filter(row => activeStatuses.has(row.status || 'upcoming') && !excludedSlots.has(row.slots?.status));
    const now = new Date();
    const elapsedIds = active.filter(row => Date.parse(row.slots.end_at) <= now.getTime()).map(row => row.id);
    const [attendance, contracts, users, profiles, reports] = await Promise.all([
        annotateLessonAttendance(db, active),
        loadInBatches(active.map(row => row.lesson_contract_id), ids => fetchAll(() => db.from('lesson_contracts')
            .select('id,forfait,hours_goal,lesson_unit_minutes').in('id', ids).order('id'))),
        loadInBatches(active.filter(row => !row.lesson_contract_id).map(row => String(row.email || '').trim().toLowerCase()), emails =>
            fetchAll(() => db.from('users').select('email,forfait,hours_goal,lesson_unit_minutes,transmission_type,active_lesson_contract_id')
                .in('email', emails).order('email'))),
        fetchAll(() => db.from('instructors').select('id,prenom,nom,is_active').order('id')),
        loadInBatches(elapsedIds, ids => fetchAll(() => db.from('lesson_reports')
            .select('reservation_id,published,summary,next_objective,target_objective_ids,competencies,supplemental_unit_count,supplemental_unit_assessments')
            .eq('published', true).in('reservation_id', ids).order('reservation_id')))
    ]);
    return groupPlannedLessonPeriods(attendance, keys, new Map(contracts.map(row => [row.id, row])),
        new Map(users.map(row => [row.email.toLowerCase(), row])),
        { monthKey, profiles, completedReports: new Set(reports.filter(isComplete).map(row => row.reservation_id)), now });
}

module.exports = { groupPlannedLessonGain, loadPlannedLessonGain, weekKeys };

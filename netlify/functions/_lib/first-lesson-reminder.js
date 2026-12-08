const LIVE_STATUSES = new Set(['upcoming', 'booked', 'pending']);
const COMPLETED_STATUSES = new Set(['done', 'completed']);
const AGGREGATE_FIELDS = [
    'hours_completed_initial', 'confirmed_total_completed', 'total_completed',
    'completed_hours', 'completed_lessons', 'recorded_units'
];

function parisDay(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(date);
    const part = name => parts.find(item => item.type === name)?.value;
    return part('year') + '-' + part('month') + '-' + part('day');
}

function isTomorrowInParis(value, now = new Date()) {
    const today = parisDay(now);
    if (!today) return false;
    const tomorrow = new Date(today + 'T12:00:00Z');
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    return parisDay(value) === tomorrow.toISOString().slice(0, 10);
}

function parisMidnight(day) {
    const wanted = Date.parse(day + 'T00:00:00Z');
    let value = wanted;
    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });
    for (let attempt = 0; attempt < 3; attempt++) {
        const parts = formatter.formatToParts(new Date(value));
        const part = name => parts.find(item => item.type === name)?.value;
        const local = Date.parse(part('year') + '-' + part('month') + '-' + part('day')
            + 'T' + part('hour') + ':' + part('minute') + ':' + part('second') + 'Z');
        value += wanted - local;
    }
    return new Date(value).toISOString();
}

function welcomeCalendarWindow(now = new Date()) {
    const today = parisDay(now);
    if (!today) return { canSend: false, from: '', to: '' };
    const tomorrow = new Date(today + 'T12:00:00Z');
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const dayAfter = new Date(tomorrow);
    dayAfter.setUTCDate(dayAfter.getUTCDate() + 1);
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(now));
    const minutes = Number(parts.find(part => part.type === 'hour')?.value) * 60
        + Number(parts.find(part => part.type === 'minute')?.value);
    return {
        canSend: minutes >= 8 * 60 && minutes <= 23 * 60 + 55,
        from: parisMidnight(tomorrow.toISOString().slice(0, 10)),
        to: parisMidnight(dayAfter.toISOString().slice(0, 10))
    };
}

function cleanEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function escapedEmail(value) {
    return cleanEmail(value).replace(/[\\%_]/g, '\\$&');
}

function aggregateEvidence(state) {
    if (state == null) return { completed: false, uncertain: false };
    if (typeof state !== 'object' || Array.isArray(state)) return { completed: false, uncertain: true };
    let uncertain = false;
    for (const key of AGGREGATE_FIELDS) {
        if (state[key] == null) continue;
        const value = Number(state[key]);
        if (!Number.isFinite(value) || value < 0) uncertain = true;
        else if (value > 0) return { completed: true, uncertain: false };
    }
    return { completed: false, uncertain };
}

function firstLessonEligibility({ user, reservation, slot, reservations = [], contracts = [], reconciliations = [], now = new Date() }) {
    const fail = reason => ({ isFirstLesson: false, reason });
    if (!user || !reservation?.id || !slot?.id) return fail('MISSING_LESSON_CONTEXT');
    const start = Date.parse(slot.start_at);
    const end = Date.parse(slot.end_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start <= Number(now)) return fail('INVALID_LESSON_TIME');
    const evidence = [
        aggregateEvidence(user),
        ...contracts.map(aggregateEvidence),
        ...reconciliations.flatMap(row => [aggregateEvidence(row.before_state), aggregateEvidence(row.after_state)])
    ];
    if (evidence.some(item => item.completed)) return fail('PREVIOUS_DRIVING_AGGREGATE');
    if (contracts.some(contract => ['closed', 'archived', 'completed'].includes(String(contract.status || '').toLowerCase())
        && String(contract.id || '') !== String(user.active_lesson_contract_id || ''))) return fail('PREVIOUS_DRIVING_CONTRACT');
    if (evidence.some(item => item.uncertain)) return fail('UNCERTAIN_DRIVING_HISTORY');

    const live = [];
    for (const row of reservations) {
        if (['permis', 'exam'].includes(String(row.slots?.status || '').toLowerCase())) continue;
        const status = String(row.status || 'upcoming').toLowerCase();
        if (COMPLETED_STATUSES.has(status)) return fail('PREVIOUS_COMPLETED_LESSON');
        if (!LIVE_STATUSES.has(status)) continue;
        const when = Date.parse(row.slots?.start_at);
        const until = Date.parse(row.slots?.end_at);
        if (!Number.isFinite(when) || !Number.isFinite(until) || until <= when) return fail('UNCERTAIN_DRIVING_HISTORY');
        if (until <= Number(now)) return fail('PREVIOUS_ELAPSED_LESSON');
        live.push({ row, when });
    }
    live.sort((a, b) => a.when - b.when || String(a.row.id).localeCompare(String(b.row.id)));
    const first = live[0]?.row;
    if (!first) return fail('EARLIER_LESSON_EXISTS');
    const block = [first];
    let blockEnd = Date.parse(first.slots.end_at);
    const blockStart = Date.parse(first.slots.start_at);
    for (const item of live.slice(1)) {
        if (block.length >= 3 || Date.parse(item.row.slots.start_at) !== blockEnd
            || String(item.row.slots.instructor || '') !== String(first.slots.instructor || '')
            || (item.row.lesson_contract_id || null) !== (first.lesson_contract_id || null)
            || String(item.row.slots.status || '').toLowerCase() !== 'booked'
            || Date.parse(item.row.slots.end_at) - blockStart > 135 * 60000) break;
        block.push(item.row);
        blockEnd = Date.parse(item.row.slots.end_at);
    }
    const current = block.find(row => String(row.id) === String(reservation.id));
    if (!current) return fail('EARLIER_LESSON_EXISTS');
    if (String(current.slot_id || current.slots?.id) !== String(slot.id)
        || Date.parse(current.slots.start_at) !== start || Date.parse(current.slots.end_at) !== end
        || String(current.slots.status || '').toLowerCase() !== 'booked') return fail('LESSON_CHANGED');
    const blockContext = {
        firstReservationId: first.id, blockEndAt: new Date(blockEnd).toISOString(),
        blockReservationIds: block.map(row => row.id),
        blockLessons: block.map(row => ({
            reservationId: row.id, slotId: row.slot_id || row.slots.id,
            startAt: row.slots.start_at, endAt: row.slots.end_at
        }))
    };
    if (String(first.id) !== String(reservation.id)) return {
        ...fail('COVERED_BY_FIRST_LESSON'), ...blockContext, coveredByFirstLesson: true
    };
    return { isFirstLesson: true, reason: 'FIRST_DRIVING_LESSON', ...blockContext };
}

async function fetchHistory(buildQuery, deadlineAt) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
        let query = buildQuery();
        if (Number.isFinite(deadlineAt)) {
            const remaining = deadlineAt - Date.now();
            if (remaining <= 0) throw new Error('MILESTONE_BUDGET_EXHAUSTED');
            if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.max(1, Math.min(5000, remaining))));
        }
        const { data, error } = await query.range(from, from + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) return rows;
    }
}

async function loadFirstLessonHistory(db, email, { deadlineAt } = {}) {
    if (!cleanEmail(email)) throw new Error('STUDENT_EMAIL_REQUIRED');
    const emailPattern = escapedEmail(email);
    const [reservations, contracts, reconciliations] = await Promise.all([
        fetchHistory(() => db.from('reservations')
            .select('id,slot_id,status,lesson_contract_id,slots(id,start_at,end_at,instructor,status)')
            .ilike('email', emailPattern).order('id', { ascending: true }), deadlineAt),
        fetchHistory(() => db.from('lesson_contracts')
            .select('id,hours_completed_initial,status')
            .ilike('user_email', emailPattern).order('id', { ascending: true }), deadlineAt),
        fetchHistory(() => db.from('lesson_contract_reconciliations')
            .select('id,before_state,after_state')
            .ilike('user_email', emailPattern).order('id', { ascending: true }), deadlineAt)
    ]);
    return { reservations, contracts, reconciliations };
}

async function loadKnownDrivingEmails(db, emails, { now = new Date(), deadlineAt } = {}) {
    const known = new Set();
    const unique = [...new Set((emails || []).map(cleanEmail).filter(Boolean))];
    for (let from = 0; from < unique.length; from += 100) {
        const batch = unique.slice(from, from + 100);
        const [reservations, contracts, reconciliations] = await Promise.all([
            fetchHistory(() => db.from('reservations')
                .select('id,email,status,slots(end_at,status)').in('email', batch).order('id', { ascending: true }), deadlineAt),
            fetchHistory(() => db.from('lesson_contracts')
                .select('id,user_email,hours_completed_initial,status').in('user_email', batch).order('id', { ascending: true }), deadlineAt),
            fetchHistory(() => db.from('lesson_contract_reconciliations')
                .select('id,user_email,before_state,after_state').in('user_email', batch).order('id', { ascending: true }), deadlineAt)
        ]);
        for (const row of reservations) {
            if (['permis', 'exam'].includes(String(row.slots?.status || '').toLowerCase())) continue;
            const status = String(row.status || 'upcoming').toLowerCase();
            if (COMPLETED_STATUSES.has(status)
                || (LIVE_STATUSES.has(status) && Number.isFinite(Date.parse(row.slots?.end_at)) && Date.parse(row.slots.end_at) <= Number(now))) {
                known.add(cleanEmail(row.email));
            }
        }
        for (const row of contracts) {
            if (aggregateEvidence(row).completed || ['closed', 'archived', 'completed'].includes(String(row.status || '').toLowerCase())) known.add(cleanEmail(row.user_email));
        }
        for (const row of reconciliations) {
            if (aggregateEvidence(row.before_state).completed || aggregateEvidence(row.after_state).completed) known.add(cleanEmail(row.user_email));
        }
    }
    // The bulk scan only proves prior driving. A miss is never proof of a first
    // lesson: candidates still use the complete case-insensitive history query.
    return known;
}

async function reloadReminderCandidate(db, reservation, slot, { deadlineAt } = {}) {
    let query = db.from('reservations')
        .select('id,email,first_name,last_name,status,notes,slot_id,slots(id,start_at,end_at,instructor,status,notes)')
        .eq('id', reservation.id).ilike('email', escapedEmail(reservation.email));
    if (Number.isFinite(deadlineAt)) {
        const remaining = deadlineAt - Date.now();
        if (remaining <= 0) throw new Error('MILESTONE_BUDGET_EXHAUSTED');
        if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.max(1, Math.min(5000, remaining))));
    }
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    const currentSlot = data?.slots;
    if (!data || !LIVE_STATUSES.has(String(data.status || '').toLowerCase())
        || String(currentSlot?.status || '').toLowerCase() !== 'booked'
        || String(currentSlot?.id) !== String(slot.id)
        || currentSlot?.start_at !== slot.start_at || currentSlot?.end_at !== slot.end_at
        || String(currentSlot?.instructor || '') !== String(slot.instructor || '')) return null;
    return { reservation: data, slot: currentSlot };
}

module.exports = { firstLessonEligibility, loadFirstLessonHistory, loadKnownDrivingEmails, reloadReminderCandidate, isTomorrowInParis, welcomeCalendarWindow };

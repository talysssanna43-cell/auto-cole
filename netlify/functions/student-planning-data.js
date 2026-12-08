const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { withInstructorColumns } = require('./_lib/instructor-profile-columns');
const { isRetiredInstructor } = require('./_lib/instructor-visibility');

function text(value, max = 200) {
    return String(value || '').trim().slice(0, max);
}

function parseDate(value, fallback) {
    const date = new Date(value || fallback);
    return Number.isNaN(date.getTime()) ? new Date(fallback) : date;
}

function clampWeekRange(start, end) {
    const maxSpanMs = 1000 * 60 * 60 * 24 * 10;
    if (end.getTime() <= start.getTime()) {
        const next = new Date(start);
        next.setDate(next.getDate() + 7);
        return next;
    }
    if (end.getTime() - start.getTime() > maxSpanMs) {
        const next = new Date(start);
        next.setTime(start.getTime() + maxSpanMs);
        return next;
    }
    return end;
}

async function fetchAll(buildQuery, maxRows = 3000) {
    const pageSize = 1000;
    const rows = [];
    for (let from = 0; from < maxRows; from += pageSize) {
        const { data, error } = await buildQuery().range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < pageSize) break;
    }
    return rows;
}

function normalizedName(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function firstName(value) {
    return text(String(value || '').split(/\s+/)[0], 80) || 'Moniteur';
}

function safePhotoUrl(value) {
    const url = String(value || '').trim();
    return /^(https:\/\/|assets\/[a-z0-9._/-]+$)/i.test(url) ? url : '';
}

const LOCAL_AVATARS = Object.freeze({
    nail: 'assets/Nail.png',
    daho: 'assets/Daho.png',
    sammy: 'assets/avatar-sammy.png',
    mylene: 'assets/avatar-mylene.png'
});

function localAvatar(name) {
    return LOCAL_AVATARS[normalizedName(name).replace(/\s+/g, '')] || 'assets/moniteur.png';
}

async function loadInstructors(supabase) {
    const profilesPromise = withInstructorColumns(fields => fetchAll(() => supabase
            .from('instructors')
            .select(fields).order('prenom', { ascending: true })),
        'id,prenom,nom,email,telephone,photo_url,is_active,visible_to_students,gender,work_schedule,custom_schedule,extra_ten_minute_breaks,no_automatic_breaks,break_schedule_history,specialites'.split(','),
        ['photo_url', 'work_schedule', 'custom_schedule', 'extra_ten_minute_breaks', 'no_automatic_breaks', 'break_schedule_history', 'specialites']);

    const planningEnd = new Date();
    planningEnd.setDate(planningEnd.getDate() + 120);
    const slotsPromise = fetchAll(() => supabase
        .from('slots')
        .select('instructor,instructor_id,start_at,status')
        .gte('start_at', new Date().toISOString())
        .lte('start_at', planningEnd.toISOString())
        .in('status', ['available', 'booked', 'permis'])
        .order('start_at', { ascending: true }));

    const reviewsPromise = (async () => {
    let examReviews = [];
    try {
        examReviews = await fetchAll(() => supabase
            .from('exam_results')
            .select('instructor,rating,appreciation,exam_date')
            .not('instructor', 'is', null)
            .order('exam_date', { ascending: false }), 1500);
    } catch (error) {
        if (!['42P01', 'PGRST205'].includes(error.code)) throw error;
    }
    return examReviews;
    })();
    const [profiles, slots, examReviews] = await Promise.all([profilesPromise, slotsPromise, reviewsPromise]);

    const profileById = new Map();
    const profileByName = new Map();
    profiles.forEach((profile) => {
        if (profile.id) profileById.set(String(profile.id), profile);
        [profile.prenom, `${profile.prenom || ''} ${profile.nom || ''}`].forEach((name) => {
            const key = normalizedName(name);
            if (key) profileByName.set(key, profile);
        });
    });

    const reviewsByName = new Map();
    examReviews.forEach((review) => {
        const key = normalizedName(review.instructor);
        if (!key || isRetiredInstructor(review.instructor)) return;
        if (!reviewsByName.has(key)) reviewsByName.set(key, { count: 0, sum: 0, comments: [] });
        const aggregate = reviewsByName.get(key);
        const rating = Math.max(0, Math.min(5, Number(review.rating || 0)));
        if (rating) {
            aggregate.count += 1;
            aggregate.sum += rating;
        }
        const comment = text(review.appreciation, 700);
        if (comment && aggregate.comments.length < 3) {
            aggregate.comments.push({ rating, comment, date: review.exam_date || null });
        }
    });

    const plannedByName = new Map();
    slots.forEach((slot) => {
        const key = normalizedName(slot.instructor);
        if (!key || isRetiredInstructor(slot.instructor)) return;
        if (!plannedByName.has(key)) {
            plannedByName.set(key, {
                name: text(slot.instructor, 120),
                instructorId: slot.instructor_id || null,
                slotCount: 0,
                availableCount: 0,
                nextSlotAt: slot.start_at,
                nextAvailableAt: null
            });
        }
        const planned = plannedByName.get(key);
        planned.slotCount += 1;
        if (slot.status === 'available') {
            planned.availableCount += 1;
            if (!planned.nextAvailableAt) planned.nextAvailableAt = slot.start_at;
        }
    });

    // Active profiles remain visible even before their first slot is published.
    profiles.filter((profile) => profile.is_active && profile.visible_to_students !== false && !isRetiredInstructor(profile.prenom)).forEach((profile) => {
        const exists = [...plannedByName.entries()].some(([key, planned]) =>
            String(planned.instructorId || '') === String(profile.id)
            || profileByName.get(key)?.id === profile.id);
        const key = normalizedName(profile.prenom);
        if (!exists && key) plannedByName.set(key, {
            name: profile.prenom, instructorId: profile.id,
            slotCount: 0, availableCount: 0, nextSlotAt: null, nextAvailableAt: null
        });
    });

    const instructors = [...plannedByName.entries()].map(([key, planned]) => {
        const profile = (planned.instructorId && profileById.get(String(planned.instructorId)))
            || profileByName.get(key)
            || profileByName.get(normalizedName(firstName(planned.name)))
            || {};
        if (isRetiredInstructor(planned.name) || isRetiredInstructor(profile.prenom)) return null;
        if (profile.id && (!profile.is_active || profile.visible_to_students === false)) return null;
        const reviewData = reviewsByName.get(key) || reviewsByName.get(normalizedName(profile.prenom)) || { count: 0, sum: 0, comments: [] };
        const givenName = text(profile.prenom, 80) || firstName(planned.name);
        return {
            id: profile.id || planned.instructorId || null,
            prenom: givenName,
            nom: text(profile.nom, 100),
            telephone: text(profile.telephone, 60),
            gender: text(profile.gender, 30),
            work_schedule: profile.work_schedule || 'planning',
            extra_ten_minute_breaks: profile.extra_ten_minute_breaks === true,
            no_automatic_breaks: profile.no_automatic_breaks === true,
            break_schedule_history: profile.break_schedule_history || [],
            custom_schedule: profile.custom_schedule || null,
            specialites: Array.isArray(profile.specialites) ? profile.specialites : [],
            visible_to_students: true,
            photo_url: safePhotoUrl(profile.photo_url) || localAvatar(givenName),
            planning_name: planned.name,
            planning: {
                slot_count: planned.slotCount,
                available_count: planned.availableCount,
                next_slot_at: planned.nextSlotAt,
                next_available_at: planned.nextAvailableAt
            },
            rating_average: reviewData.count ? Number((reviewData.sum / reviewData.count).toFixed(1)) : null,
            review_count: reviewData.count,
            reviews: reviewData.comments
        };
    }).filter(Boolean).sort((a, b) =>
        (a.planning.next_slot_at ? new Date(a.planning.next_slot_at).getTime() : Infinity)
        - (b.planning.next_slot_at ? new Date(b.planning.next_slot_at).getTime() : Infinity)
        || a.prenom.localeCompare(b.prenom, 'fr'));

    return { instructors, bonuses: instructors.map((instructor) => ({ instructor: instructor.prenom })) };
}

async function loadBookedSlots(supabase, params, studentEmail, { month = false } = {}) {
    const instructor = text(params?.instructor, 120);
    let instructors = instructor && !isRetiredInstructor(instructor) ? [instructor] : [];
    if (month && params?.instructors) {
        let names;
        try { names = JSON.parse(params.instructors); } catch { throw new Error('INVALID_PLANNING_RANGE'); }
        if (!Array.isArray(names) || !names.length || names.length > 32
            || names.some(name => typeof name !== 'string' || name.trim().length === 0 || name.length > 120)) {
            throw new Error('INVALID_PLANNING_RANGE');
        }
        instructors = [...new Set(names.map(name => name.trim()))].filter(name => !isRetiredInstructor(name));
    }
    if (!instructors.length) return { items: [], totals: { reservations: 0, blocked: 0 } };

    const now = new Date();
    const defaultStart = new Date(now);
    defaultStart.setDate(defaultStart.getDate() - defaultStart.getDay() + 1);
    defaultStart.setHours(0, 0, 0, 0);
    const defaultEnd = new Date(defaultStart);
    defaultEnd.setDate(defaultEnd.getDate() + 7);

    const start = month ? new Date(params.start || '') : parseDate(params?.start, defaultStart.toISOString());
    const end = month ? new Date(params.end || '') : clampWeekRange(start, parseDate(params?.end, defaultEnd.toISOString()));
    if (month && !(end > start && end - start <= 32 * 24 * 60 * 60 * 1000)) throw new Error('INVALID_PLANNING_RANGE');
    if (!month) end.setHours(23, 59, 59, 999);

    const slots = await fetchAll(() => {
        const query = supabase.from('slots').select('id,start_at,end_at,status,instructor,notes');
        const selected = (instructors.length === 1 ? query.eq('instructor', instructors[0]) : query.in('instructor', instructors))
            .gte('start_at', start.toISOString());
        return (month ? selected.lt('start_at', end.toISOString()) : selected.lte('start_at', end.toISOString()))
            .in('status', ['booked', 'permis', 'indisponible', 'available'])
            .order('start_at', { ascending: true });
    });

    // Calendar availability needs occupation only, regardless of who booked it.
    const slotIds = month ? [] : slots.map((slot) => slot.id).filter(Boolean);
    let reservations = [];
    if (slotIds.length) {
        reservations = await fetchAll(() => supabase
            .from('reservations')
            .select('slot_id,email,status')
            .in('slot_id', slotIds)
            .in('status', ['upcoming', 'completed', 'done', 'booked', 'pending']));
    }

    const reservationBySlot = new Map();
    reservations.forEach((reservation) => {
        if (reservation.slot_id) reservationBySlot.set(reservation.slot_id, reservation);
    });

    const items = slots
        .filter((slot) => {
            if (slot.status === 'available') return String(slot.notes || '').includes('[ADMIN_OPEN]');
            if (slot.status === 'booked' && !month) {
                const reservation = reservationBySlot.get(slot.id);
                return reservation && String(reservation.email || '').toLowerCase() !== studentEmail;
            }
            return true;
        })
        .map((slot) => ({
            id: slot.id,
            start_at: slot.start_at,
            end_at: slot.end_at,
            instructor: slot.instructor,
            status: slot.status,
            // Occupation is shared; staff notes and other candidates are private.
            notes: slot.status === 'available' ? '[ADMIN_OPEN]' : ''
        }));

    return {
        range: { start: start.toISOString(), end: end.toISOString() },
        items,
        totals: { reservations: reservations.length, blocked: items.length }
    };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['student']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const params = event.queryStringParameters || {};
        const type = text(params.type, 80);

        if (type === 'instructors') {
            const data = await loadInstructors(supabase);
            return response(200, { ok: true, ...data });
        }

        if (type === 'booked-slots' || type === 'calendar-month') {
            const data = await loadBookedSlots(supabase, params, String(session.email || '').toLowerCase(), { month: type === 'calendar-month' });
            return response(200, { ok: true, ...data });
        }

        return response(400, { ok: false, error: 'INVALID_TYPE' });
    } catch (error) {
        if (error.message === 'INVALID_PLANNING_RANGE') return response(400, { ok: false, error: 'INVALID_PLANNING_RANGE' });
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'INSCRIPTION_PENDING', 'INSCRIPTION_REJECTED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('student-planning-data:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'STUDENT_PLANNING_DATA_FAILED' });
    }
};

exports._test = { loadInstructors, loadBookedSlots, localAvatar, normalizedName, safePhotoUrl };

const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { createStudentRequest } = require('./_lib/student-requests');
const { normalizeAvailabilitySlots } = require('./_lib/availability-format');
const { mondayKey, validWeek, weeklySlots, cleanWeekSlots, hasPassedExam, disablePassedAvailability } = require('./_lib/weekly-availability');

const ALLOWED_DAYS = new Set(['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']);

function cleanText(value, max = 200) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

function cleanWeeks(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.map((week) => cleanText(week, 40)).filter(Boolean))];
}

function cleanSlots(value) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const slots = {};
    Object.entries(source).forEach(([day, entries]) => {
        const dayKey = cleanText(day, 20).toLowerCase();
        if (!ALLOWED_DAYS.has(dayKey) || !Array.isArray(entries)) return;
        const cleanEntries = [...new Set(entries
            .map((slot) => cleanText(slot, 40))
            .filter((slot) => /^\d{2}:\d{2}-\d{2}:\d{2}$/.test(slot)))];
        if (cleanEntries.length) slots[dayKey] = cleanEntries;
    });
    return slots;
}

async function loadProfile(supabase, email) {
    const { data, error } = await supabase
        .from('users')
        .select('prenom,nom,telephone,forfait,lesson_unit_minutes')
        .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
        .maybeSingle();
    if (error) throw error;
    return data || {};
}

function availabilityMessage(wantsNotifications, weeks, slots) {
    if (!wantsNotifications) {
        return "L'élève ne souhaite plus être contacté lorsqu'un créneau se libère. Ses disponibilités ont été désactivées.";
    }
    const weekText = weeks.length ? weeks.join(', ') : 'toutes les semaines proposées';
    const slotText = Object.entries(slots)
        .map(([day, entries]) => `${day}: ${entries.join(', ')}`)
        .join('\n');
    return `L'élève souhaite être contacté en cas de désistement.\nSemaines : ${weekText}\nCréneaux :\n${slotText || 'non précisés'}`;
}

async function createAvailabilityRequest(supabase, session, profile, wantsNotifications, weeks, slots) {
    const subject = wantsNotifications
        ? 'Disponibilités pour un désistement'
        : 'Arrêt des alertes de désistement';
    return createStudentRequest({
        supabase,
        session,
        category: 'availability',
        subject,
        message: availabilityMessage(wantsNotifications, weeks, slots),
        metadata: {
            wants_cancellation_notifications: wantsNotifications,
            availability_weeks: weeks,
            availability_slots: slots
        },
        dedupePending: true,
        notifyOnRefresh: true,
        sendAdminEmail: false,
        userName: `${profile.prenom || ''} ${profile.nom || ''}`.trim()
    });
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST', 'DELETE'].includes(event.httpMethod)) {
        return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    }

    try {
        const session = verifySession(getBearerToken(event), ['student']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const studentEmail = String(session.email || '').trim().toLowerCase();
        if (!studentEmail) return response(401, { ok: false, error: 'AUTH_REQUIRED' });

        if (await hasPassedExam(supabase, studentEmail)) {
            await disablePassedAvailability(supabase, studentEmail);
            return response(event.httpMethod === 'POST' ? 409 : 200, {
                ok: event.httpMethod !== 'POST', passed: true, error: 'EXAM_ALREADY_PASSED', availability: null
            });
        }

        if (event.httpMethod === 'GET') {
            const { data, error } = await supabase
                .from('student_availability')
                .select('*')
                .ilike('user_email', studentEmail.replace(/[\\%_]/g, '\\$&'))
                .maybeSingle();
            if (error) throw error;
            const profile = await loadProfile(supabase, studentEmail);
            return response(200, { ok: true, availability: data ? {
                ...data,
                weekly_slots: weeklySlots(data, profile),
                needs_confirmation: !data.availability_slots?.__weeks,
                availability_weeks: Object.keys(weeklySlots(data, profile))
            } : null, current_week: mondayKey(), lesson_unit_minutes: profile.lesson_unit_minutes || (profile.forfait?.startsWith('tarif-') ? 45 : 120) });
        }

        if (event.httpMethod === 'DELETE') {
            const profile = await loadProfile(supabase, studentEmail);
            const { error } = await supabase
                .from('student_availability')
                .delete()
                .ilike('user_email', studentEmail.replace(/[\\%_]/g, '\\$&'));
            if (error) throw error;
            const request = await createAvailabilityRequest(supabase, session, profile, false, [], {});
            return response(200, { ok: true, request: request.ticket, email_sent: request.emailSent });
        }

        const body = parseJsonBody(event);
        if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });
        const rate = await consumeRateLimit(event, {
            scope: 'student-availability', identifier: studentEmail, limit: 12,
            windowMs: 24 * 60 * 60 * 1000
        });
        if (!rate.allowed) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS', retryAfter: rate.retryAfter }, { 'Retry-After': String(rate.retryAfter) });

        const profile = await loadProfile(supabase, studentEmail);
        const week = body.week_start;
        if (!validWeek(week)) return response(400, { ok: false, error: 'DATED_WEEK_REQUIRED' });
        const previous = await supabase.from('student_availability').select('*').eq('user_email', studentEmail).maybeSingle();
        if (previous.error) throw previous.error;
        const schedule = weeklySlots(previous.data, profile);
        const selected = cleanWeekSlots(body.availability_slots, profile, week);
        if (Object.values(selected).some((slots) => slots.length)) schedule[week] = selected;
        else delete schedule[week];
        const availabilitySlots = { __weeks: schedule };
        const availabilityWeeks = Object.keys(schedule).sort();
        const wantsNotifications = availabilityWeeks.length > 0;

        const payload = {
            user_email: studentEmail,
            user_name: cleanText(`${profile.prenom || ''} ${profile.nom || ''}`.trim() || body.user_name, 200),
            user_phone: cleanText(profile.telephone || body.user_phone, 60),
            wants_cancellation_notifications: wantsNotifications,
            availability_weeks: availabilityWeeks,
            availability_slots: availabilitySlots,
            updated_at: new Date().toISOString()
        };

        let query = previous.data
            ? supabase.from('student_availability').update(payload).eq('id', previous.data.id)
            : supabase.from('student_availability').insert(payload);
        if (previous.data) query = previous.data.updated_at
            ? query.eq('updated_at', previous.data.updated_at) : query.is('updated_at', null);
        const { data, error } = await query.select('*').maybeSingle();
        if (error?.code === '23505' || (!error && !data)) return response(409, { ok: false, error: 'AVAILABILITY_CHANGED' });
        if (error) throw error;

        const request = await createAvailabilityRequest(
            supabase,
            session,
            profile,
            wantsNotifications,
            [week],
            selected
        );

        if (await hasPassedExam(supabase, studentEmail)) {
            await disablePassedAvailability(supabase, studentEmail);
            return response(409, { ok: false, error: 'EXAM_ALREADY_PASSED' });
        }

        return response(200, {
            ok: true,
            availability: { ...data, weekly_slots: schedule },
            request: request.ticket,
            email_sent: request.emailSent
        });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'INSCRIPTION_PENDING', 'INSCRIPTION_REJECTED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('student-availability:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'STUDENT_AVAILABILITY_FAILED' });
    }
};

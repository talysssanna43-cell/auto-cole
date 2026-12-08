const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { trustedInstructorLabels } = require('./_lib/instructor-identity');
const { isLessonBirthday } = require('./_lib/lesson-birthday');
const { planningSlotWithReservations } = require('./_lib/planning-booking-state');
const { withInstructorColumns } = require('./_lib/instructor-profile-columns');
const { annotateLessonAttendance } = require('./_lib/lesson-attendance');
const { instructorStudentView } = require('./_lib/instructor-student-privacy');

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

async function fetchAll(buildQuery, maxRows = 5000) {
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

function firstReservation(slot) {
    return Array.isArray(slot.reservations) ? slot.reservations[0] : slot.reservations;
}

async function loadInstructor(supabase, email) {
    return withInstructorColumns(async fields => {
        const { data, error } = await supabase.from('instructors').select(fields)
            .ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
        if (error) throw error;
        return data;
    }, 'id,prenom,nom,email,is_active,extra_ten_minute_breaks,no_automatic_breaks,break_schedule_history'.split(','),
    ['extra_ten_minute_breaks', 'no_automatic_breaks', 'break_schedule_history']);
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['instructor']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const email = String(session.email || '').toLowerCase();
        const instructorRow = await loadInstructor(supabase, email);
        if (!instructorRow || instructorRow.is_active === false) {
            return response(403, { ok: false, error: 'ACCOUNT_DISABLED' });
        }

        const now = new Date();
        const defaultStart = new Date(now);
        defaultStart.setDate(defaultStart.getDate() - defaultStart.getDay() + 1);
        defaultStart.setHours(0, 0, 0, 0);
        const defaultEnd = new Date(defaultStart);
        defaultEnd.setDate(defaultEnd.getDate() + 7);

        const params = event.queryStringParameters || {};
        const start = parseDate(params.start, defaultStart.toISOString());
        const end = clampWeekRange(start, parseDate(params.end, defaultEnd.toISOString()));
        end.setHours(23, 59, 59, 999);

        const instructorNames = Array.from(new Set([
            instructorRow.prenom,
            `${instructorRow.prenom || ''} ${instructorRow.nom || ''}`.trim()
        ].filter(Boolean)));
        if (params.instructor && !instructorNames.includes(text(params.instructor, 120))) {
            return response(403, { ok: false, error: 'FORBIDDEN' });
        }
        const safeLabels = await trustedInstructorLabels(supabase, instructorRow);

        if (['messages', 'cancellations'].includes(params.type)) {
            const fields = params.type === 'messages'
                ? 'id,subject,content,is_read,created_at,reservations(first_name,last_name)'
                : 'id,slot_id,reason,created_at,reservations(first_name,last_name)';
            const result = await supabase.from(params.type).select(fields)
                .in('instructor', safeLabels)
                .order('created_at', { ascending: false }).limit(30);
            if (result.error) throw result.error;
            return response(200, { ok: true, [params.type]: instructorStudentView(result.data || []) });
        }

        const slots = await fetchAll(() => supabase
            .from('slots')
            .select('id,start_at,end_at,status,notes,instructor,instructor_id,reservations(id,email,first_name,last_name,status,phone)')
            .in('instructor', instructorNames)
            .gte('start_at', start.toISOString())
            .lte('start_at', end.toISOString())
            .order('start_at', { ascending: true }));

        const visibleSlots = (slots || []).filter((slot) => {
            if (slot.instructor_id && slot.instructor_id !== instructorRow.id) return false;
            if (!slot.instructor_id && !safeLabels.includes(slot.instructor)) return false;
            return true;
        }).map(slot => planningSlotWithReservations(slot)).filter((slot) => {
            if (slot.status === 'available' && String(slot.notes || '').includes('[ADMIN_OPEN]')) return true;
            if (slot.status === 'permis' || slot.status === 'indisponible') return true;
            if (!['booked', 'done', 'completed'].includes(slot.status)) return false;
            const reservation = firstReservation(slot);
            return Boolean(reservation?.id);
        });

        const emails = Array.from(new Set(
            visibleSlots
                .map((slot) => firstReservation(slot)?.email)
                .filter(Boolean)
                .map((value) => String(value).toLowerCase())
        ));

        const birthDates = new Map();
        const packMap = new Map();
        const transmissionMap = new Map();
        const studentPhones = new Map();
        if (emails.length) {
            const [inscriptions, users] = await Promise.all([
                fetchAll(() => supabase
                    .from('inscription_notifications')
                    .select('user_email,pack,transmission_type,created_at')
                    .in('user_email', emails)
                    .order('created_at', { ascending: false })),
                fetchAll(() => supabase
                    .from('users')
                    .select('email,forfait,transmission_type,date_nais,telephone')
                    .in('email', emails))
            ]);
            inscriptions.forEach((inscription) => {
                const studentEmail = String(inscription.user_email || '').toLowerCase();
                if (!studentEmail || packMap.has(studentEmail)) return;
                packMap.set(studentEmail, inscription.pack || '');
                transmissionMap.set(studentEmail, inscription.transmission_type || null);
            });

            users.forEach((user) => {
                const studentEmail = String(user.email || '').toLowerCase();
                if (!studentEmail) return;
                birthDates.set(studentEmail, user.date_nais);
                if (user.telephone) studentPhones.set(studentEmail, user.telephone);
                if (user.forfait && !packMap.has(studentEmail)) packMap.set(studentEmail, user.forfait);
                if (user.transmission_type) transmissionMap.set(studentEmail, user.transmission_type);
            });
        }

        const attendanceRows = await annotateLessonAttendance(supabase,visibleSlots.flatMap(slot => slot.reservations || []),{includeActor:true});
        const attendanceById = new Map(attendanceRows.map(row => [String(row.id),row]));
        const items = visibleSlots.map((slot) => {
            const reservation = firstReservation(slot);
            const studentEmail = String(reservation?.email || '').toLowerCase();
            return {
                ...slot,
                birthday_on_lesson: isLessonBirthday(slot.start_at, birthDates.get(studentEmail), attendanceById.get(String(reservation?.id))?.attendance_status),
                reservations:(slot.reservations || []).map(row => attendanceById.get(String(row.id)) || row),
                attendance:attendanceById.get(String(reservation?.id))?.attendance || null,
                attendance_status:attendanceById.get(String(reservation?.id))?.attendance_status || 'unrecorded',
                attendance_storage_ready:attendanceById.get(String(reservation?.id))?.attendance_storage_ready !== false,
                pack: studentEmail ? packMap.get(studentEmail) || null : null,
                transmission_type: studentEmail ? transmissionMap.get(studentEmail) || null : null
            };
        });

        return response(200, {
            ok: true,
            instructor: instructorRow.prenom,
            extra_ten_minute_breaks: instructorRow.extra_ten_minute_breaks === true,
            no_automatic_breaks: instructorRow.no_automatic_breaks === true,
            break_schedule_history: instructorRow.break_schedule_history || [],
            range: { start: start.toISOString(), end: end.toISOString() },
            slots: instructorStudentView(items).map((slot, index) => ({
                ...slot,
                // Only contacts of this instructor's visible reservations are restored.
                reservations: (slot.reservations || []).map(row => ({
                    ...row,
                    telephone: studentPhones.get(String(row.email || '').toLowerCase())
                        || (items[index].reservations || []).find(original => String(original.id) === String(row.id))?.phone || ''
                }))
            }))
        });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('instructor-planning-data:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'INSTRUCTOR_PLANNING_FAILED' });
    }
};

exports._test = { loadInstructor };

const { assertSessionActive, getBearerToken, getSupabaseAdmin, hashPassword, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { readPlanningVehicles,vehicleAvailableForRange } = require('./_lib/planning-vehicles');
const { isRetiredInstructor } = require('./_lib/instructor-visibility');
const BREAK_PREFERENCES = ['no_automatic_breaks', 'extra_ten_minute_breaks'];
const INSTRUCTOR_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const PREVIEW_TOKEN = /^[a-f0-9]{64}$/;

function text(value, max = 200) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

function email(value) {
    return text(value, 254).toLowerCase();
}

function bool(value) {
    return value === true;
}

function money(value, fallback = 2200) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? Number(number.toFixed(2)) : fallback;
}

function dateOnly(value) {
    const candidate = text(value, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(candidate) ? candidate : null;
}

function isMissingColumnError(error) {
    const message = String(error?.message || '').toLowerCase();
    return error?.code === 'PGRST204'
        || message.includes('monthly_salary_charges')
        || message.includes('teaching_authorization_')
        || message.includes('extra_ten_minute_breaks')
        || message.includes('no_automatic_breaks')
        || message.includes('preferred_automatic_vehicle_id')
        || message.includes('schema cache');
}

function arrayOfText(value) {
    if (!Array.isArray(value)) return [];
    return value.map((item) => text(item, 40)).filter(Boolean).slice(0, 10);
}

function sanitizeSchedule(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
    const output = {};
    days.forEach((day) => {
        const item = value[day] || {};
        output[day] = {
            start: text(item.start, 5) || null,
            end: text(item.end, 5) || null
        };
    });
    return output;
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

function buildInstructorData(body, isUpdate = false) {
    const prenom = text(body.prenom, 100);
    const nom = text(body.nom, 100);
    const instructorEmail = email(body.email);
    const password = String(body.password || '');
    const workSchedule = text(body.work_schedule, 30) === 'part_time' ? 'part_time' : 'full_time';
    const authorizationNumber = text(body.teaching_authorization_number, 120);
    const authorizationDate = dateOnly(body.teaching_authorization_date);
    for (const field of BREAK_PREFERENCES) {
        if (Object.hasOwn(body, field) && typeof body[field] !== 'boolean') {
            const error = new Error('INVALID_INSTRUCTOR_BREAK_PREFERENCE');
            error.statusCode = 400;
            throw error;
        }
    }
    if (body.no_automatic_breaks === true && body.extra_ten_minute_breaks === true) {
        const error = new Error('INVALID_INSTRUCTOR_BREAK_PREFERENCE');
        error.statusCode = 400;
        throw error;
    }
    const automaticVehicle = body.preferred_automatic_vehicle_id;
    if (Object.hasOwn(body, 'preferred_automatic_vehicle_id')
        && automaticVehicle !== null && automaticVehicle !== ''
        && (typeof automaticVehicle!=='string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(automaticVehicle))) {
        const error = new Error('INVALID_INSTRUCTOR_AUTOMATIC_VEHICLE');
        error.statusCode = 400;
        throw error;
    }

    if (!prenom || !nom || !instructorEmail) {
        const error = new Error('INVALID_INSTRUCTOR_DATA');
        error.statusCode = 400;
        throw error;
    }
    if (isRetiredInstructor(prenom) && (bool(body.is_active) || bool(body.visible_to_students))) {
        const error = new Error('INSTRUCTOR_RETIRED');
        error.statusCode = 409;
        throw error;
    }
    if (!isUpdate && password.length < 6) {
        const error = new Error('PASSWORD_REQUIRED');
        error.statusCode = 400;
        throw error;
    }
    if (bool(body.is_active) && (!authorizationNumber || !authorizationDate)) {
        const error = new Error('INSTRUCTOR_AUTHORIZATION_REQUIRED');
        error.statusCode = 400;
        throw error;
    }

    const data = {
        prenom,
        nom,
        gender: text(body.gender, 20) === 'female' ? 'female' : 'male',
        email: instructorEmail,
        telephone: text(body.telephone, 30) || null,
        teaching_authorization_number: authorizationNumber || null,
        teaching_authorization_date: authorizationDate,
        monthly_salary_charges: money(body.monthly_salary_charges),
        specialites: arrayOfText(body.specialites),
        is_active: bool(body.is_active),
        visible_to_students: bool(body.visible_to_students),
        work_schedule: workSchedule,
        extra_ten_minute_breaks: bool(body.extra_ten_minute_breaks),
        no_automatic_breaks: bool(body.no_automatic_breaks),
        preferred_automatic_vehicle_id: automaticVehicle || null,
        custom_schedule: workSchedule === 'part_time' ? sanitizeSchedule(body.custom_schedule) : null
    };
    // An older edit form must not reset preferences it has not loaded.
    if (isUpdate) for (const field of ['extra_ten_minute_breaks', 'no_automatic_breaks', 'preferred_automatic_vehicle_id']) {
        if (!Object.hasOwn(body, field)) delete data[field];
    }
    if (password) data.password_hash = hashPassword(password);
    return data;
}

async function validateAutomaticVehicle(supabase, instructorData) {
    if (instructorData.preferred_automatic_vehicle_id) {
        const vehicles=await readPlanningVehicles(supabase);
        const selected=vehicles.find(vehicle=>vehicle.id===instructorData.preferred_automatic_vehicle_id);
        if (!selected || selected.transmission!=='auto' || !vehicleAvailableForRange(selected,new Date())) {
            const error=new Error('INVALID_INSTRUCTOR_AUTOMATIC_VEHICLE'); error.statusCode=400; throw error;
        }
    }
}

async function writeInstructor(supabase, id, instructorData) {
    await validateAutomaticVehicle(supabase, instructorData);
    let existingSchedule;
    if (id && instructorData.work_schedule === 'part_time') {
        const existing = await supabase.from('instructors').select('custom_schedule').eq('id', id).maybeSingle();
        if (existing.error) throw existing.error;
        if (!existing.data) {
            const error = new Error('INSTRUCTOR_NOT_FOUND');
            error.statusCode = 404;
            throw error;
        }
        existingSchedule = existing.data.custom_schedule ?? null;
        const transition = existingSchedule?.__lesson_break_schedule;
        if (transition) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(transition.effective_date || ''))
                || !transition.original_custom_schedule || typeof transition.original_custom_schedule !== 'object'
                || Array.isArray(transition.original_custom_schedule) || !instructorData.custom_schedule) {
                const error = new Error('INSTRUCTOR_SCHEDULE_TRANSITION_REQUIRES_REVIEW');
                error.statusCode = 409;
                throw error;
            }
            instructorData.custom_schedule.__lesson_break_schedule = JSON.parse(JSON.stringify(transition));
        }
    }
    const write = (payload) => {
        if (id) {
            let query = supabase.from('instructors').update(payload).eq('id', id);
            if (existingSchedule !== undefined) {
                query = existingSchedule === null ? query.is('custom_schedule', null)
                    : query.eq('custom_schedule', JSON.stringify(existingSchedule));
            }
            return query.select('*').single();
        }
        return supabase
            .from('instructors')
            .insert(payload)
            .select('*')
            .single();
    };

    let result = await write(instructorData);
    if (String(result.error?.message || '').includes('INVALID_INSTRUCTOR_AUTOMATIC_VEHICLE')) {
        const error=new Error('INVALID_INSTRUCTOR_AUTOMATIC_VEHICLE'); error.statusCode=400; throw error;
    }
    if (existingSchedule !== undefined && result.error?.code === 'PGRST116') {
        const error = new Error('INSTRUCTOR_PROFILE_CHANGED');
        error.statusCode = 409;
        throw error;
    }
    if (result.error && isMissingColumnError(result.error)) {
        const message = String(result.error.message || '').toLowerCase();
        const error = new Error(message.includes('preferred_automatic_vehicle_id')
            ? 'INSTRUCTOR_AUTOMATIC_VEHICLE_COLUMN_MISSING'
            : message.includes('extra_ten_minute_breaks') || message.includes('no_automatic_breaks')
            ? 'INSTRUCTOR_BREAK_PREFERENCE_COLUMN_MISSING'
            : message.includes('teaching_authorization_')
                ? 'INSTRUCTOR_AUTHORIZATION_COLUMNS_MISSING'
                : 'INSTRUCTOR_SALARY_COLUMN_MISSING');
        error.statusCode = 424;
        throw error;
    }
    if (String(result.error?.message || '').includes('INSTRUCTOR_BREAK_PREFERENCE_HAS_FUTURE_SLOTS')) {
        const error = new Error('INSTRUCTOR_RESCHEDULE_NOT_INSTALLED');
        error.statusCode = 424;
        throw error;
    }
    if (/^INSTRUCTOR_RESCHEDULE_/.test(String(result.error?.message || ''))
        || result.error?.message === 'CONTRACT_EARLY_START_CONSENT_REQUIRED') {
        const error = new Error(result.error.message);
        error.statusCode = 409;
        throw error;
    }
    if (result.error?.code === '23514') {
        const constraint = String(result.error.message || '');
        const reason = constraint.includes('instructors_break_preferences_consistent')
            ? 'INVALID_INSTRUCTOR_BREAK_PREFERENCE'
            : constraint.includes('instructors_automatic_vehicle_valid')
                ? 'INVALID_INSTRUCTOR_AUTOMATIC_VEHICLE' : null;
        if (reason) {
            const error = new Error(reason);
            error.statusCode = 400;
            throw error;
        }
    }
    return result;
}

function plannerError(code, statusCode) {
    return Object.assign(new Error(code), { statusCode });
}

async function callBreakPlanner(supabase, id, p_profile, session, token = null) {
    if (!INSTRUCTOR_ID.test(id)) throw plannerError('INVALID_INSTRUCTOR_ID', 400);
    const p_actor = email(session.email);
    const rpc = token === null ? 'admin_preview_instructor_break_change' : 'admin_apply_instructor_break_change';
    await validateAutomaticVehicle(supabase, p_profile);
    const { data, error } = await supabase.rpc(rpc, { p_instructor_id: id, p_profile, p_actor,
        ...(token === null ? {} : { p_preview_token: token }) });
    if (error) {
        const message = String(error.message || '');
        if (['PGRST202', '42883'].includes(error.code) || message === 'INSTRUCTOR_BREAK_PREFERENCE_HAS_FUTURE_SLOTS') {
            throw plannerError('INSTRUCTOR_RESCHEDULE_NOT_INSTALLED', 424);
        }
        if (message === 'INSTRUCTOR_NOT_FOUND') throw plannerError(message, 404);
        if (message === 'INVALID_INSTRUCTOR_BREAK_PREFERENCE') throw plannerError(message, 400);
        if (message === 'FORBIDDEN' || message === 'ACCOUNT_DISABLED') throw plannerError(message, 403);
        if (/^INSTRUCTOR_RESCHEDULE_/.test(message) || ['AMBIGUOUS_INSTRUCTOR', 'INSTRUCTOR_PROFILE_CHANGED',
            'INSTRUCTOR_SCHEDULE_TRANSITION_REQUIRES_REVIEW', 'CONTRACT_EARLY_START_CONSENT_REQUIRED'].includes(message)) {
            throw plannerError(message, 409);
        }
        throw error;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw plannerError('INSTRUCTOR_RESCHEDULE_UNAVAILABLE', 503);
    return data;
}

function breakPlanResult(plan) {
    return { effective_date: plan.effective_date, moved_count: plan.moved_count, kept_count: plan.kept_count,
        retired_count: plan.retired_count, moves: plan.moves, retained: plan.retained, retired: plan.retired, conflicts: plan.conflicts };
}

async function saveReviewedBreakChange(supabase, id, instructorData, session, token) {
    if (token === null) {
        const preview = await callBreakPlanner(supabase, id, instructorData, session);
        const counts = [preview.moved_count, preview.kept_count, preview.retired_count];
        if (preview.can_apply !== true || counts.some(count => count !== 0)
            || preview.conflicts?.length || preview.retained?.length || preview.retired?.length || preview.moves?.length) {
            return response(409, { ok: false, error: 'INSTRUCTOR_RESCHEDULE_PREVIEW_REQUIRED' });
        }
        token = preview.preview_token;
    }
    if (typeof token !== 'string' || !PREVIEW_TOKEN.test(token)) throw plannerError('INVALID_INSTRUCTOR_RESCHEDULE_PREVIEW_TOKEN', 400);
    const plan = await callBreakPlanner(supabase, id, instructorData, session, token);
    if (plan.applied !== true || !plan.instructor || String(plan.instructor.id).toLowerCase() !== id.toLowerCase()) {
        throw plannerError('INSTRUCTOR_RESCHEDULE_UNAVAILABLE', 503);
    }
    const { password_hash: _passwordHash, ...instructor } = plan.instructor;
    return response(200, { ok: true, instructor, break_change: breakPlanResult(plan) });
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;

    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        if (event.httpMethod === 'GET') {
            const id = text(event.queryStringParameters?.id, 80);
            if (id) {
                const { data, error } = await supabase
                    .from('instructors')
                    .select('*')
                    .eq('id', id)
                    .maybeSingle();
                if (error) throw error;
                return response(200, { ok: true, instructor: data || null });
            }

            const instructors = await fetchAll(() => supabase
                .from('instructors')
                .select('*')
                .order('created_at', { ascending: false }));
            return response(200, { ok: true, instructors: instructors.filter(instructor => !isRetiredInstructor(instructor.prenom)) });
        }

        if (event.httpMethod === 'POST') {
            const body = parseJsonBody(event);
            if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });

            const id = text(body.id, 80);
            const instructorData = buildInstructorData(body, Boolean(id));
            const action = body.action;
            const token = Object.hasOwn(body, 'break_change_preview_token') ? body.break_change_preview_token : null;
            if (action === 'preview_break_change') {
                const plan = await callBreakPlanner(supabase, id, instructorData, session);
                if (plan.can_apply === true && (typeof plan.preview_token !== 'string' || !PREVIEW_TOKEN.test(plan.preview_token))) {
                    throw plannerError('INSTRUCTOR_RESCHEDULE_UNAVAILABLE', 503);
                }
                return response(200, { ok: true, preview: { ...breakPlanResult(plan), can_apply: plan.can_apply === true,
                    preview_token: plan.preview_token } });
            }
            if (action != null) return response(400, { ok: false, error: 'INVALID_ACTION' });
            if (token !== null) return await saveReviewedBreakChange(supabase, id, instructorData, session, token);
            if (id && BREAK_PREFERENCES.some(field => Object.hasOwn(instructorData, field))) {
                const { data: current, error } = await supabase.from('instructors')
                    .select(BREAK_PREFERENCES.join(',')).eq('id', id).maybeSingle();
                if (['42703', 'PGRST204'].includes(error?.code)) throw plannerError('INSTRUCTOR_BREAK_PREFERENCE_COLUMN_MISSING', 424);
                if (error) throw error;
                if (!current) throw plannerError('INSTRUCTOR_NOT_FOUND', 404);
                const changesBreak = BREAK_PREFERENCES.some(field => Object.hasOwn(instructorData, field)
                    && instructorData[field] !== bool(current[field]));
                if (changesBreak) return await saveReviewedBreakChange(supabase, id, instructorData, session, null);
                for (const field of BREAK_PREFERENCES) delete instructorData[field];
            }
            const result = await writeInstructor(supabase, id, instructorData);
            if (result.error) throw result.error;
            return response(200, { ok: true, instructor: result.data });
        }

        if (event.httpMethod === 'DELETE') {
            const id = text(event.queryStringParameters?.id, 80);
            if (!id) return response(400, { ok: false, error: 'ID_REQUIRED' });
            const { error } = await supabase
                .from('instructors')
                // Retain identity history so recycled names cannot inherit old records.
                .update({ is_active: false })
                .eq('id', id);
            if (error) throw error;
            return response(200, { ok: true });
        }

        return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = error.statusCode || (authErrors.includes(error.message) ? 401 : 500);
        console.error('admin-instructors:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : (error.message || 'ADMIN_INSTRUCTORS_FAILED') });
    }
};

const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROFILE_FIELDS = 'id,email,prenom,nom,is_admin,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,transmission_type,active_lesson_contract_id';
const SNAPSHOT_FIELDS = ['forfait', 'hours_goal', 'hours_completed_initial', 'lesson_unit_minutes', 'transmission_type', 'active_lesson_contract_id'];
const ACTIVE_STATUSES = new Set(['upcoming', 'booked', 'pending', 'done', 'completed']);
const norm = value => String(value || '').trim().toLowerCase();
const nonDriving = pack => ['code', 'code-etudiant', 'code-classique', 'am'].includes(norm(pack));

function snapshot(user) {
    return { forfait: user.forfait ?? null, hours_goal: user.hours_goal == null ? null : Number(user.hours_goal),
        hours_completed_initial: user.hours_completed_initial == null ? null : Number(user.hours_completed_initial),
        lesson_unit_minutes: user.lesson_unit_minutes == null ? null : Number(user.lesson_unit_minutes),
        transmission_type: user.transmission_type ?? null, active_lesson_contract_id: user.active_lesson_contract_id || null };
}

function publicStudent(user) {
    const { is_admin, ...student } = user;
    return { ...student, ...snapshot(user) };
}

function validExpected(expected) {
    return expected && typeof expected === 'object' && !Array.isArray(expected)
        && Object.keys(expected).length === SNAPSHOT_FIELDS.length && SNAPSHOT_FIELDS.every(field => Object.hasOwn(expected, field))
        && (expected.forfait === null || typeof expected.forfait === 'string')
        && typeof expected.hours_goal === 'number' && Number.isFinite(expected.hours_goal) && expected.hours_goal >= 0
        && (expected.hours_completed_initial === null || typeof expected.hours_completed_initial === 'number' && Number.isFinite(expected.hours_completed_initial) && expected.hours_completed_initial >= 0)
        && (expected.lesson_unit_minutes === null || [45, 120].includes(expected.lesson_unit_minutes))
        && (expected.transmission_type === null || typeof expected.transmission_type === 'string')
        && (expected.active_lesson_contract_id === null || typeof expected.active_lesson_contract_id === 'string');
}

async function loadReview(db, email) {
    const result = await db.from('users').select(PROFILE_FIELDS)
        .ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (result.error) throw result.error;
    const user = result.data;
    if (!user) throw Error('STUDENT_NOT_FOUND');
    if (user.is_admin) throw Error('NON_STUDENT_PROFILE');
    if (nonDriving(user.forfait)) throw Error('NON_DRIVING_PROFILE');
    const records = [];
    for (let offset = 0; ; offset += 200) {
        let query = db.from('reservations').select('id,status,lesson_unit_minutes,slots(start_at,end_at)')
            .ilike('email', norm(user.email).replace(/[\\%_]/g, '\\$&'));
        query = user.active_lesson_contract_id ? query.eq('lesson_contract_id', user.active_lesson_contract_id) : query.is('lesson_contract_id', null);
        const page = await query.order('id').range(offset, offset + 199);
        if (page.error) throw page.error;
        records.push(...(page.data || []));
        if ((page.data || []).length < 200) break;
    }
    let contract = null;
    if (user.active_lesson_contract_id) {
        const result = await db.from('lesson_contracts').select('id,user_email,status,lesson_unit_minutes')
            .eq('id', user.active_lesson_contract_id).maybeSingle();
        if (result.error) throw result.error;
        contract = result.data;
    }
    const activeRecords = records.filter(row => ACTIVE_STATUSES.has(row.status || 'upcoming'));
    const durations = new Map(), formats = new Map();
    let missingFormat = 0, invalidDates = 0;
    for (const row of records) {
        if (row.lesson_unit_minutes == null) missingFormat++;
        else formats.set(Number(row.lesson_unit_minutes), (formats.get(Number(row.lesson_unit_minutes)) || 0) + 1);
    }
    const durationSeconds = activeRecords.map(row => {
        const slot = Array.isArray(row.slots) ? row.slots[0] : row.slots;
        const seconds = slot?.start_at && slot?.end_at ? (new Date(slot.end_at) - new Date(slot.start_at)) / 1000 : NaN;
        if (!Number.isFinite(seconds) || seconds <= 0) invalidDates++;
        else durations.set(seconds / 60, (durations.get(seconds / 60) || 0) + 1);
        return seconds;
    });
    const options = [45, 120].map(minutes => {
        let reason = null;
        if ([...formats.keys()].some(value => value !== minutes)) reason = 'RESERVATION_FORMAT_CONFLICT';
        else if (invalidDates || durationSeconds.some(seconds => !Number.isInteger(seconds) || seconds % (minutes === 45 ? 2700 : 3600) !== 0)) reason = 'HISTORICAL_DURATION_MISMATCH';
        else if (user.active_lesson_contract_id && (!contract || norm(contract.user_email) !== norm(user.email)
            || contract.status !== 'active' || Number(contract.lesson_unit_minutes) !== minutes)) reason = 'CONTRACT_FORMAT_IMMUTABLE';
        else if (minutes === 45 && ![Number(user.hours_goal), Number(user.hours_completed_initial || 0)].every(Number.isSafeInteger)) reason = 'CONTRACT_BALANCE_MISMATCH';
        else if (minutes === 120 && [Number(user.hours_goal), Number(user.hours_completed_initial || 0)].some(value => {
            const seconds = value * 3600, rounded = Math.round(seconds);
            return !Number.isSafeInteger(rounded) || Math.abs(seconds - rounded) >= 0.0001;
        })) reason = 'CONTRACT_BALANCE_MISMATCH';
        return { minutes, compatible: !reason, reason };
    });
    const transmission = user.transmission_type;
    const transmissionNeedsReview = transmission != null && String(transmission).trim() !== '' && !['manual', 'auto'].includes(transmission);
    const invalidBalance = user.hours_goal == null || !Number.isFinite(Number(user.hours_goal)) || Number(user.hours_goal) < 0
        || !Number.isFinite(Number(user.hours_completed_initial || 0)) || Number(user.hours_completed_initial || 0) < 0;
    return { ok: true, student: publicStudent(user), expected: snapshot(user), evidence: {
        reservation_count: records.length, active_reservation_count: activeRecords.length,
        duration_minutes: [...durations].sort((a, b) => a[0] - b[0]).map(([minutes, count]) => ({ minutes, count })),
        explicit_formats: [...formats].sort((a, b) => a[0] - b[0]).map(([minutes, count]) => ({ minutes, count })),
        missing_format_count: missingFormat, invalid_date_count: invalidDates,
        contract_format: contract?.lesson_unit_minutes ?? null
    }, format_options: options,
    can_confirm: user.lesson_unit_minutes == null && !transmissionNeedsReview && !invalidBalance && options.some(option => option.compatible),
    unavailable_reason: user.lesson_unit_minutes != null ? 'LESSON_FORMAT_ALREADY_CONFIRMED'
        : transmissionNeedsReview ? 'TRANSMISSION_REVIEW_REQUIRED' : invalidBalance ? 'CONTRACT_BALANCE_MISMATCH' : null };
}

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const body = event.httpMethod === 'GET' ? event.queryStringParameters || {} : parseJsonBody(event);
        const email = norm(body?.email);
        if (!email || !email.includes('@') || email.length > 254) return response(400, { ok: false, error: 'EMAIL_REQUIRED' });
        if (event.httpMethod === 'GET') return response(200, await loadReview(db, email));
        const evidence = typeof body?.evidence === 'string' ? body.evidence.trim() : '';
        if (body?.confirmed !== true || !UUID.test(body.request_id || '') || ![45, 120].includes(body.lesson_unit_minutes)
            || !['manual', 'auto'].includes(body.transmission_type) || evidence.length < 30 || evidence.length > 1000
            || !validExpected(body.expected)) return response(400, { ok: false, error: 'INVALID_FORMAT_CONFIRMATION' });
        const result = await db.rpc('admin_confirm_student_lesson_format_atomic', {
            p_email: email, p_expected: body.expected, p_minutes: body.lesson_unit_minutes,
            p_transmission: body.transmission_type, p_evidence: evidence, p_actor: session.email,
            p_request_id: body.request_id.toLowerCase()
        });
        if (result.error && ['42883', 'PGRST202'].includes(result.error.code)) return response(409, { ok: false, error: 'FORMAT_CONFIRMATION_NOT_INSTALLED' });
        if (result.error) throw result.error;
        if (result.data?.ok !== true || !result.data.student) throw Error('INVALID_FORMAT_CONFIRMATION_RESPONSE');
        return response(200, result.data);
    } catch (error) {
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message);
        const known = ['STUDENT_NOT_FOUND', 'NON_STUDENT_PROFILE', 'NON_DRIVING_PROFILE', 'STALE_LESSON_FORMAT_REVIEW',
            'LESSON_FORMAT_ALREADY_CONFIRMED', 'RESERVATION_FORMAT_CONFLICT', 'HISTORICAL_DURATION_MISMATCH',
            'CONTRACT_FORMAT_IMMUTABLE', 'TRANSMISSION_CHANGE_NOT_ALLOWED', 'TRANSMISSION_REVIEW_REQUIRED',
            'INVALID_FORMAT_CONFIRMATION', 'REQUEST_ID_REUSED', 'CONTRACT_BALANCE_MISMATCH'].includes(error.message);
        return response(auth ? 401 : error.message === 'STUDENT_NOT_FOUND' ? 404 : known ? 409 : 500,
            { ok: false, error: auth ? 'AUTH_REQUIRED' : known ? error.message : 'LESSON_FORMAT_REVIEW_UNAVAILABLE' });
    }
};

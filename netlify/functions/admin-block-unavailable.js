const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { parseParisLocal } = require('./_lib/booking-date');
const { readConfirmedPlanningSlot } = require('./_lib/planning-slot-response');

function normalize(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

async function resolveInstructor(db, value) {
    const normalized = normalize(value);
    const { data, error } = await db
        .from('instructors')
        .select('id,prenom,nom,is_active')
        .eq('is_active', true)
        .limit(300);
    if (error) throw error;
    const matches = (data || []).filter((instructor) => {
        const full = normalize([instructor.prenom, instructor.nom].filter(Boolean).join(' '));
        return normalize(instructor.prenom) === normalized || full === normalized;
    });
    if (matches.length > 1) throw new Error('AMBIGUOUS_INSTRUCTOR');
    if (matches.length === 1) {
        const instructor = matches[0];
        return {
            id: instructor.id,
            label: String(instructor.prenom || value || '').trim()
        };
    }

    // The historical planning still uses some teachers whose account row is no
    // longer in `instructors`. Accept only an existing planning label; this
    // preserves those schedules without allowing arbitrary names to be added.
    const instructorPattern = String(value || '').trim().replace(/[\\%_]/g, '\\$&');
    const { data: plannedRows, error: plannedError } = await db
        .from('slots')
        .select('instructor')
        .ilike('instructor', instructorPattern)
        .limit(20);
    if (plannedError) throw plannedError;
    const labels = [...new Set((plannedRows || [])
        .map((row) => String(row?.instructor || '').trim())
        .filter(Boolean))];
    const legacyMatches = labels.filter((label) => normalize(label) === normalized);
    if (legacyMatches.length === 1) {
        return { id: null, label: legacyMatches[0] };
    }
    if (legacyMatches.length > 1) throw new Error('AMBIGUOUS_INSTRUCTOR');
    throw new Error('INSTRUCTOR_NOT_FOUND');
}

async function blockUnavailable(db, { start, end, instructor, reason }) {
    if (end.getTime() <= Date.now()) throw new Error('SLOT_IN_PAST');
    // The same transaction resolves instructor aliases, checks reservations and
    // splits an existing available range. Separate REST writes could leave half
    // a block or collide with the unique (start_at, instructor) index.
    const { data, error } = await db.rpc('admin_block_unavailable', {
        p_start_at: start.toISOString(),
        p_end_at: end.toISOString(),
        p_instructor: instructor,
        p_reason: reason
    });
    if (error?.code === 'PGRST202') throw new Error('UNAVAILABLE_BLOCK_NOT_INSTALLED');
    if (error) throw error;
    if (!data?.ok || !data.slot_id) throw new Error('BLOCK_UNAVAILABLE_FAILED');
    const slot = await readConfirmedPlanningSlot(db, data, { expectedStatuses: ['indisponible'] });
    return { ok: true, slot_id: data.slot_id, already_blocked: Boolean(data.already_blocked), slot,
        removedSlotIds: Array.isArray(data.removedSlotIds) ? data.removedSlotIds : [] };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['admin','secretary']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const body = parseJsonBody(event);
        const start = parseParisLocal(body?.date, body?.start_time);
        const end = parseParisLocal(body?.date, body?.end_time);
        const instructor = String(body?.instructor || '').trim();
        const reason = String(body?.reason || 'Indisponible').replace(/[<>]/g, '').trim();
        if (!start || !end || end <= start || !instructor || instructor.length > 120 || reason.length > 500) {
            return response(400, { ok: false, error: 'INVALID_SLOT_DATA' });
        }
        const result = await blockUnavailable(db, { start, end, instructor, reason });
        return response(200, result);
    } catch (error) {
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message);
        const conflict = ['SLOT_NOT_AVAILABLE', 'RESERVATION_EXISTS', 'SLOT_HAS_RESERVATIONS', 'INSTRUCTOR_NOT_FOUND', 'AMBIGUOUS_INSTRUCTOR', 'SLOT_IN_PAST'].includes(error.message);
        const invalid = ['INVALID_SLOT_DATA', 'INVALID_SLOT_DURATION'].includes(error.message);
        console.error('admin-block-unavailable:', error.code || error.message);
        if (error.message === 'UNAVAILABLE_BLOCK_NOT_INSTALLED') return response(503, {
            ok: false, error: error.message
        });
        return response(auth ? 401 : invalid ? 400 : conflict ? 409 : 500, { ok: false,
            error: auth ? 'AUTH_REQUIRED' : conflict || invalid ? error.message : 'BLOCK_UNAVAILABLE_FAILED' });
    }
};

exports._test = { blockUnavailable, resolveInstructor };

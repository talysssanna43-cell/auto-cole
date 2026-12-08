'use strict';

const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { UUID } = require('./_lib/partner-portal');
const { dateOnly, parisDate } = require('./_lib/vehicle-registry');
const { assignmentLink } = require('./_lib/friday-code-assignment');

const HOURS = [14, 15, 16];
const ACTIONS = {
    admin: ['set_sessions', 'assign', 'admin_add', 'remove'],
    partner: ['request', 'update', 'remove'],
    student: ['remove']
};
const errors = {
    INVALID_FRIDAY_CODE_WEEK: 400,
    INVALID_FRIDAY_CODE_ACTION: 400,
    INVALID_FRIDAY_CODE_SESSION: 400,
    INVALID_FRIDAY_CODE_REQUEST: 400,
    FRIDAY_CODE_CANDIDATE_NOT_FOUND: 404,
    FRIDAY_CODE_REQUEST_NOT_FOUND: 404,
    FRIDAY_CODE_SESSION_CLOSED: 409,
    FRIDAY_CODE_SESSION_FULL: 409,
    FRIDAY_CODE_SESSION_OCCUPIED: 409,
    FRIDAY_CODE_DUPLICATE_REQUEST: 409
};
const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];

function fridayWeek(value, now = new Date()) {
    if (value !== undefined && value !== null && value !== '') {
        const valid = dateOnly(value);
        if (!valid || valid.startsWith('0000-') || new Date(valid + 'T12:00:00Z').getUTCDay() !== 5) throw Error('INVALID_FRIDAY_CODE_WEEK');
        return valid;
    }
    const friday = new Date(parisDate(now) + 'T12:00:00Z');
    friday.setUTCDate(friday.getUTCDate() + (5 - friday.getUTCDay() + 7) % 7);
    return friday.toISOString().slice(0, 10);
}

function payloadFor(body, role) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') throw Error('INVALID_FRIDAY_CODE_ACTION');
    const action = body.action;
    if (!Object.values(ACTIONS).some(actions => actions.includes(action))) throw Error('INVALID_FRIDAY_CODE_ACTION');
    if (!ACTIONS[role]?.includes(action)) throw Error('FORBIDDEN');
    const payload = { action };
    if (action === 'set_sessions') {
        if (!Array.isArray(body.hours) || body.hours.length > 3 || new Set(body.hours).size !== body.hours.length
            || !body.hours.every(hour => HOURS.includes(hour))) throw Error('INVALID_FRIDAY_CODE_SESSION');
        payload.hours = body.hours;
        return payload;
    }
    if (['remove', 'assign', 'update'].includes(action) || (action === 'request' && body.id != null)) {
        if (typeof body.id !== 'string' || !UUID.test(body.id)) throw Error('INVALID_FRIDAY_CODE_REQUEST');
        payload.id = body.id;
    }
    if (action === 'remove') return payload;
    if (action === 'assign') {
        if (body.hour !== null && !HOURS.includes(body.hour)) throw Error('INVALID_FRIDAY_CODE_SESSION');
        payload.hour = body.hour;
        return payload;
    }
    if (body.preferred_hour != null && !HOURS.includes(body.preferred_hour)) throw Error('INVALID_FRIDAY_CODE_SESSION');
    if (!['sure', 'to_confirm'].includes(body.certainty)) throw Error('INVALID_FRIDAY_CODE_REQUEST');
    payload.preferred_hour = body.preferred_hour ?? null;
    payload.certainty = body.certainty;
    if (action === 'admin_add') {
        if (body.identity_kind === 'candidate') {
            if (typeof body.candidate_id !== 'string' || !UUID.test(body.candidate_id)) throw Error('INVALID_FRIDAY_CODE_REQUEST');
            payload.candidate_id = body.candidate_id;
            payload.identity_kind = 'candidate';
        } else {
            const id = body.student_id;
            if (!(typeof id === 'string' && /^[1-9]\d{0,14}$/.test(id)) && !(Number.isSafeInteger(id) && id > 0)) throw Error('INVALID_FRIDAY_CODE_REQUEST');
            payload.student_id = String(id);
        }
        if (body.hour != null && !HOURS.includes(body.hour)) throw Error('INVALID_FRIDAY_CODE_SESSION');
        payload.hour = body.hour ?? null;
    } else if (action === 'request' && !payload.id) {
        if (typeof body.candidate_id !== 'string' || !UUID.test(body.candidate_id)
            || !['candidate', 'submission'].includes(body.identity_kind)) throw Error('INVALID_FRIDAY_CODE_REQUEST');
        payload.candidate_id = body.candidate_id;
        payload.identity_kind = body.identity_kind;
    }
    return payload;
}

async function rpc(db, name, args) {
    const result = await db.rpc(name, args);
    if (result.error) throw result.error;
    return result.data;
}

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['admin', 'partner', 'student']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const role = session.app_role;
        const organization = role === 'partner' ? session.profile?.id : null;
        if (role === 'partner' && !UUID.test(organization || '')) throw Error('FORBIDDEN');

        if (event.httpMethod === 'GET') {
            const query = event.queryStringParameters || {};
            if (query.view === 'count') {
                if (role !== 'admin') throw Error('FORBIDDEN');
                const pending = await rpc(db, 'friday_code_pending_count', { p_week: fridayWeek(query.week) });
                return response(200, { ok: true, pending_count: pending });
            }
            if (query.search !== undefined) {
                if (role === 'student') throw Error('FORBIDDEN');
                const search = String(query.search || '').trim().replace(/\s+/g, ' ').slice(0, 80);
                const candidates = search.length >= 2 ? await rpc(db, 'friday_code_search', {
                    p_query: search, p_organization_id: organization
                }) : [];
                return response(200, { ok: true, candidates });
            }
            const overview = await rpc(db, 'friday_code_overview', {
                p_week: fridayWeek(query.week), p_role: role, p_organization_id: organization,
                p_student_email: role === 'student' ? String(session.email).trim().toLowerCase() : null,
                p_automatic: role === 'student' && !query.week
            });
            if (role === 'partner') {
                for (const row of overview.requests || []) {
                    row.student_link = assignmentLink(row.id, overview.week);
                }
            }
            return response(200, overview);
        }

        const body = parseJsonBody(event);
        const payload = payloadFor(body, role);
        const id = await rpc(db, 'friday_code_update', {
            p_week: fridayWeek(body.week), p_role: role, p_organization_id: organization,
            p_actor: session.email, p_payload: payload
        });
        return response(200, { ok: true, id });
    } catch (error) {
        const code = error?.message;
        if (authErrors.includes(code)) return response(403, { ok: false, error: 'AUTH_REQUIRED' });
        if (Object.hasOwn(errors, code)) return response(errors[code], { ok: false, error: code });
        if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error?.code)) {
            return response(424, { ok: false, error: 'FRIDAY_CODE_MIGRATION_REQUIRED' });
        }
        console.error('friday-code-sessions:', error?.code || 'FRIDAY_CODE_UNAVAILABLE');
        return response(503, { ok: false, error: 'FRIDAY_CODE_UNAVAILABLE' });
    }
};

exports.fridayWeek = fridayWeek;
exports.payloadFor = payloadFor;

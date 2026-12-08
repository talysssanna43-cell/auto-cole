'use strict';

const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { UUID } = require('./_lib/partner-portal');
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const roles = ['admin', 'instructor'];

const conflicts = new Set([
    'FUNDED_CASE_REQUIRED', 'FUNDED_LESSON_NOT_ENDED', 'FUNDED_LESSON_MARKED_ABSENT',
    'FUNDED_LESSON_ALREADY_ASSESSED', 'FUNDED_EVIDENCE_LOCKED', 'FUNDED_EVIDENCE_CONFLICT'
]);
const notFound = new Set(['FUNDED_LESSON_NOT_FOUND', 'FUNDED_CASE_NOT_FOUND']);

function evidenceInput(body, operation, role) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('INVALID_FUNDED_EVIDENCE');
    const data = {
        case_id: body.case_id || null,
        reservation_id: body.reservation_id || body.reservationId || null,
        slot_id: body.slot_id || body.slotId || null,
        delivery_mode: body.delivery_mode || 'driving'
    };
    if (![data.case_id, data.reservation_id, data.slot_id].every(value => value === null || (typeof value === 'string' && UUID.test(value)))) {
        throw new Error('INVALID_FUNDED_EVIDENCE');
    }
    if (data.delivery_mode === 'distance') {
        if (role !== 'admin') throw new Error('FORBIDDEN');
        if (operation !== 'save' || !data.case_id || data.reservation_id || data.slot_id ||
            typeof body.occurred_on !== 'string' || !dateOnly.test(body.occurred_on)) {
            throw new Error('INVALID_FUNDED_EVIDENCE');
        }
        data.occurred_on = body.occurred_on;
        data.activity_reference = typeof body.activity_reference === 'string' ? body.activity_reference.trim() : '';
        data.activity_label = typeof body.activity_label === 'string' ? body.activity_label.trim() : '';
        if (data.activity_reference.length < 3 || data.activity_reference.length > 300 ||
            data.activity_label.length < 3 || data.activity_label.length > 180) throw new Error('INVALID_FUNDED_EVIDENCE');
        data.attendance = 'present';
    } else {
        if (data.delivery_mode !== 'driving' || (!data.reservation_id && !data.slot_id)) throw new Error('INVALID_FUNDED_EVIDENCE');
        if (operation === 'save') data.attendance = body.attendance;
    }
    if (operation === 'save') {
        data.duration_minutes = body.duration_minutes;
        if (!Number.isInteger(data.duration_minutes) || !['present', 'absent'].includes(data.attendance) ||
            (data.attendance === 'present' && (data.duration_minutes < 1 || data.duration_minutes > 1440)) ||
            (data.attendance === 'absent' && data.duration_minutes !== 0)) throw new Error('INVALID_FUNDED_EVIDENCE');
    }
    return data;
}

function createHandler({
    getDb = getSupabaseAdmin,
    authenticate = async (event, db) => assertSessionActive(verifySession(getBearerToken(event), roles), db)
} = {}) {
    return async event => {
        const preflight = handleOptions(event);
        if (preflight) return preflight;
        if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        try {
            const db = getDb();
            const session = await authenticate(event, db);
            if (!roles.includes(session?.app_role)) throw new Error('FORBIDDEN');
            const operation = event.httpMethod === 'POST' ? 'save' : 'read';
            const body = operation === 'save' ? parseJsonBody(event) : event.queryStringParameters || {};
            const data = evidenceInput(body, operation, session.app_role);
            const result = await db.rpc('manage_funded_training_evidence', {
                p_actor_email: session.email,
                p_actor_role: session.app_role,
                p_operation: operation,
                p_data: data
            });
            if (result.error) throw result.error;
            if (!result.data) return response(503, { ok: false, error: 'FUNDED_EVIDENCE_UNAVAILABLE' });
            const payload = { ...result.data };
            if (session.app_role === 'instructor' && payload.evidence) {
                const { id, delivery_mode, occurred_on, attendance, duration_minutes, validated_at } = payload.evidence;
                payload.evidence = { id, delivery_mode, occurred_on, attendance, duration_minutes, validated_at };
            }
            return response(200, { ok: true, ...payload });
        } catch (error) {
            const message = error.message || '';
            if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'ACCOUNT_DISABLED'].includes(message)) {
                return response(401, { ok: false, error: 'AUTH_REQUIRED' });
            }
            if (message === 'FORBIDDEN') return response(403, { ok: false, error: message });
            if (notFound.has(message)) return response(404, { ok: false, error: message });
            if (conflicts.has(message)) return response(409, { ok: false, error: message });
            if (message === 'INVALID_FUNDED_EVIDENCE' || ['22007', '22008', '22P02'].includes(error.code)) {
                return response(400, { ok: false, error: 'INVALID_FUNDED_EVIDENCE' });
            }
            if (['42P01', 'PGRST202', 'PGRST205', '42883'].includes(error.code) && /funded_training/.test(message)) {
                return response(503, { ok: false, error: 'FUNDED_EVIDENCE_MIGRATION_REQUIRED' });
            }
            return response(503, { ok: false, error: 'FUNDED_EVIDENCE_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports.createHandler = createHandler;

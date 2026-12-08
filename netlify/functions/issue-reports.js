'use strict';

const { randomUUID } = require('node:crypto');
const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { isRetiredInstructor } = require('./_lib/instructor-visibility');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { attachment, privateFile, MAX_FILE_BYTES } = require('./_lib/issue-report-files');

const ROLES = ['student', 'instructor', 'admin'];
const CATEGORIES = ['tool', 'planning', 'dossier', 'formation', 'agency', 'other'];
const STATUSES = ['new', 'in_progress', 'resolved'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUTH_ERRORS = new Set(['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED',
    'INSCRIPTION_REJECTED', 'INSCRIPTION_PENDING']);
const STATUS_BY_ERROR = {
    INVALID_BODY: 400, INVALID_ISSUE_REPORT: 400, INVALID_ATTACHMENT: 400, INVALID_ASSIGNEE: 400,
    ATTACHMENT_TOO_LARGE: 413, ISSUE_REPORT_NOT_FOUND: 404, ISSUE_REPORT_FORBIDDEN: 403, ISSUE_REPORT_RETRY_CONFLICT: 409
};
const PAGE_SIZE = 100;

function email(value) {
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function text(value, limit) {
    if (typeof value !== 'string' || !value.isWellFormed()) throw new Error('INVALID_ISSUE_REPORT');
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > limit || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(trimmed)) throw new Error('INVALID_ISSUE_REPORT');
    return trimmed;
}

function identity(session) {
    const role = session.app_role;
    const address = email(session.email);
    const key = session.profile?.id != null ? `id:${session.profile.id}` : (role === 'admin' ? `email:${address}` : '');
    if (!ROLES.includes(role) || !address || !key) throw new Error('INVALID_SESSION');
    const name = `${session.profile?.prenom || ''} ${session.profile?.nom || ''}`.trim() ||
        (role === 'admin' ? 'Administration' : role === 'instructor' ? 'Moniteur' : 'Élève');
    return { p_actor_role: role, p_actor_key: key, name: name.slice(0, 120) };
}

async function assignees(db, configuredAdmin) {
    const [admins, instructors] = await Promise.all([
        db.from('users').select('id,email,prenom,nom,account_deleted_at').eq('is_admin', true),
        db.from('instructors').select('id,email,prenom,nom,is_active')
    ]);
    if (admins.error || instructors.error) throw admins.error || instructors.error;
    const active = [];
    for (const [role, rows] of [['admin', admins.data], ['instructor', instructors.data]]) {
        for (const row of rows || []) {
            const address = email(row.email);
            if (row.id == null || !EMAIL.test(address) || row.account_deleted_at || row.is_active === false
                || (role === 'instructor' && isRetiredInstructor(row.prenom))) continue;
            active.push({ email: address, key: `id:${row.id}`, role,
                name: (`${row.prenom || ''} ${row.nom || ''}`.trim() || (role === 'admin' ? 'Administration' : 'Moniteur')).slice(0, 120) });
        }
    }
    const configured = email(configuredAdmin());
    if (EMAIL.test(configured) && !active.some(item => item.email === configured && item.role === 'admin')) {
        active.unshift({ email: configured, key: `email:${configured}`, role: 'admin', name: 'Administration' });
    }
    const unique = new Map();
    for (const item of active) if (!unique.has(item.email)) unique.set(item.email, item);
    return [...unique.values()].sort((left, right) => left.name.localeCompare(right.name, 'fr'));
}

async function call(db, action, args) {
    const { data, error } = await db.rpc(`issue_report_${action}`, args);
    if (error) throw error;
    return data;
}

function createHandler({ verify = verifySession, active = assertSessionActive, getDb = getSupabaseAdmin,
    rate = consumeRateLimit, configuredAdmin = () => getEnv('ADMIN_EMAIL') } = {}) {
    return async event => {
        const options = handleOptions(event);
        if (options) return options;
        const method = event.httpMethod;
        if (!['GET', 'POST', 'PATCH'].includes(method)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        try {
            const session = await verify(getBearerToken(event), ROLES);
            const db = getDb();
            await active(session, db);
            const { name, ...actor } = identity(session);
            const query = event.queryStringParameters || {};
            const { id } = query;
            if ((id && !UUID.test(id)) || (query.attachment && !UUID.test(query.attachment))) {
                throw new Error('ISSUE_REPORT_NOT_FOUND');
            }

            if (method === 'GET') {
                if (query.action === 'assignees') {
                    if (actor.p_actor_role !== 'admin') throw new Error('ISSUE_REPORT_FORBIDDEN');
                    const rows = await assignees(db, configuredAdmin);
                    return response(200, { ok: true, assignees: rows.map(({ key, ...row }) => row) });
                }
                if (query.attachment) {
                    const result = await call(db, 'file', { ...actor, p_file_id: query.attachment });
                    if (!result) throw new Error('ISSUE_REPORT_NOT_FOUND');
                    return privateFile(result);
                }
                if (id) {
                    const result = await call(db, 'get', { ...actor, p_report_id: id });
                    if (!result) throw new Error('ISSUE_REPORT_NOT_FOUND');
                    return response(200, { ok: true, ...result });
                }
                const offset = Number(query.offset ?? 0);
                if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000) throw new Error('INVALID_ISSUE_REPORT');
                const rows = await call(db, 'list', { ...actor, p_offset: offset });
                return response(200, { ok: true, reports: rows.slice(0, PAGE_SIZE),
                    next_offset: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null });
            }

            if (method === 'PATCH' && (actor.p_actor_role !== 'admin' || !id)) throw new Error('ISSUE_REPORT_FORBIDDEN');
            if ((event.body?.length || 0) > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 32_000) throw new Error('ATTACHMENT_TOO_LARGE');
            const body = parseJsonBody(event);
            if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('INVALID_BODY');

            if (method === 'PATCH') {
                const assign = Object.hasOwn(body, 'assigned_email');
                const status = Object.hasOwn(body, 'status') ? body.status : null;
                if ((!assign && status == null) || (status !== null && !STATUSES.includes(status))) throw new Error('INVALID_ISSUE_REPORT');
                let relay = null;
                if (assign && body.assigned_email !== null) {
                    const requested = email(body.assigned_email);
                    if (!EMAIL.test(requested)) throw new Error('INVALID_ASSIGNEE');
                    relay = (await assignees(db, configuredAdmin)).find(item => item.email === requested);
                    if (!relay) throw new Error('INVALID_ASSIGNEE');
                }
                await call(db, 'update', { ...actor, p_report_id: id, p_status: status, p_assign: assign, p_relay: relay });
                return response(200, { ok: true, id });
            }

            const requestId = body.request_id ?? randomUUID();
            if (typeof requestId !== 'string' || !UUID.test(requestId)
                || (Object.hasOwn(body, 'internal') && typeof body.internal !== 'boolean')) throw new Error('INVALID_ISSUE_REPORT');
            if (body.internal && (!id || actor.p_actor_role === 'student')) throw new Error('ISSUE_REPORT_FORBIDDEN');
            const gate = await rate(event, { scope: id ? 'issue-report-reply' : 'issue-report-create', identifier: session.email,
                limit: id ? 60 : 8, windowMs: 24 * 60 * 60 * 1000 });
            if (!gate.allowed) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS' }, { 'Retry-After': String(gate.retryAfter) });

            const params = { ...actor, p_actor_name: name, p_request_id: requestId,
                p_message: text(body.message, 4000), p_attachment: attachment(body.attachment) };
            if (id) {
                await call(db, 'reply', { ...params, p_report_id: id, p_internal: body.internal === true });
                return response(201, { ok: true, id });
            }
            if (!CATEGORIES.includes(body.category)) throw new Error('INVALID_ISSUE_REPORT');
            const newId = await call(db, 'create', { ...params, p_category: body.category, p_subject: text(body.subject, 120) });
            return response(201, { ok: true, id: newId });
        } catch (error) {
            if (AUTH_ERRORS.has(error.message)) return response(401, { ok: false, error: 'AUTH_REQUIRED' });
            const status = Object.hasOwn(STATUS_BY_ERROR, error.message) ? STATUS_BY_ERROR[error.message] : null;
            if (status) return response(status, { ok: false, error: error.message });
            if (['PGRST202', '42883'].includes(error.code)) return response(503, { ok: false, error: 'ISSUE_REPORTS_UNAVAILABLE' });
            console.error('issue-reports:', error.code || 'REQUEST_FAILED');
            return response(500, { ok: false, error: 'ISSUE_REPORTS_FAILED' });
        }
    };
}

exports.handler = createHandler();
exports.createHandler = createHandler;

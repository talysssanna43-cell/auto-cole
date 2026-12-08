const { getSupabaseAdmin, getBearerToken, verifySession, assertSessionActive } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');

// Compatibility for the few remaining SDK reads. Authentication and row scope
// stay on the server; neither app JWTs nor anonymous clients get table grants.
const TABLES = new Set(['users', 'instructors', 'slots', 'reservations', 'driving_exam_dates',
    'exam_results', 'inscription_notifications', 'referrals', 'instructor_bonuses', 'payments', 'invoices']);
const SECRET = /password|passwd|credential|secret|token|hash|salt|api_key/i;
const FILTERS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'is', 'in', 'like', 'ilike']);
const OWN_COLUMNS = {
    users: 'id,email,prenom,nom,telephone,forfait,hours_goal,hours_completed,hours_completed_initial,lesson_unit_minutes,transmission_type',
    reservations: 'id,email,status,slot_id,lesson_contract_id,created_at,slots(id,start_at,end_at,instructor,instructor_id,status)',
    driving_exam_dates: 'id,student_email,exam_date,instructor,location,result',
    exam_results: 'id,student_email,exam_date,result,instructor',
    instructors: 'id,prenom,nom,is_active',
    payments: '*',
    invoices: '*'
};
const OWN_FILTERS = Object.fromEntries(Object.entries(OWN_COLUMNS).filter(([table]) => table !== 'reservations')
    .map(([table, columns]) => [table, new Set(columns.split(','))]));
OWN_FILTERS.reservations = new Set(['id', 'email', 'status', 'slot_id', 'lesson_contract_id', 'created_at',
    'slots.id', 'slots.start_at', 'slots.end_at', 'slots.instructor', 'slots.instructor_id', 'slots.status']);
for (const table of ['payments', 'invoices']) OWN_FILTERS[table] = new Set(['id', 'user_email', 'invoice_number', 'payment_date', 'created_at', 'status', 'source', 'pack_id']);
const SECRETARY_SLOT_FILTERS = new Set(['id', 'start_at', 'end_at', 'instructor', 'instructor_id', 'status',
    'transmission_type', 'date', 'start_time', 'end_time']);
function invalid() { throw new Error('INVALID_PRIVATE_QUERY'); }
function safeColumn(value) {
    return typeof value === 'string' && /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/i.test(value)
        && !SECRET.test(value) && (!value.includes('.') || TABLES.has(value.split('.')[0]));
}
function safeProjection(value) {
    if (typeof value !== 'string' || value.length > 2000 || SECRET.test(value)
        || !/^[a-z0-9_\s,:!().*]+$/i.test(value)) invalid();
    for (const match of value.matchAll(/([a-z_][a-z0-9_]*)(?:![a-z_][a-z0-9_]*)?\s*\(/ig)) {
        if (!TABLES.has(match[1])) invalid();
    }
    return value;
}
function redact(value) {
    if (Array.isArray(value)) return value.map(redact);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => !SECRET.test(key))
        .map(([key, item]) => [key, redact(item)]));
}
function validScalar(value) {
    return value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
        || (typeof value === 'string' && value.length <= 2000);
}
function validateFilters(filters, allowedColumns = null) {
    if (!Array.isArray(filters) || filters.length > 25) invalid();
    for (const [method, column, value] of filters) {
        if (method === 'or') {
            if (typeof column !== 'string' || column.length > 1200) invalid();
            for (const clause of column.split(',')) {
                const match = /^([a-z_][a-z0-9_]*)\.(eq|neq|ilike|like|is)\.([^(),]+)$/i.exec(clause);
                if (!match || !safeColumn(match[1]) || allowedColumns && !allowedColumns.has(match[1])) invalid();
            }
        } else if (!FILTERS.has(method) || !safeColumn(column) || allowedColumns && !allowedColumns.has(column)
            || (method === 'in' ? !Array.isArray(value) || value.length > 200 || !value.every(validScalar) : !validScalar(value))) invalid();
    }
}
function applyFilters(query, filters) {
    for (const [method, column, value] of filters) query = method === 'or' ? query.or(column) : query[method](column, value);
    return query;
}
function validateWrite(body) {
    const { table, action, values, filters } = body;
    const has = (column, value) => filters.some(([method, field, item]) => method === 'eq' && field === column && (value === undefined || item === value));
    if (table === 'users' && action === 'update' && values && Object.keys(values).length === 1
        && Object.hasOwn(values, 'notes_admin') && (values.notes_admin === null || typeof values.notes_admin === 'string' && values.notes_admin.length <= 20000)
        && (has('email') || has('id'))) return;
    if (table !== 'slots') invalid();
    if (action === 'delete') {
        if (has('id') && has('status', 'permis')) return;
        if (has('instructor') && has('status', 'indisponible')
            && filters.some(([method, field, value]) => method === 'like' && field === 'notes' && value === '%CONGÉS%')) return;
        invalid();
    }
    const rows = action === 'insert' ? (Array.isArray(values) ? values : [values]) : [values];
    if (!rows.length || rows.length > 100) invalid();
    for (const row of rows) {
        if (!row || typeof row !== 'object' || Object.keys(row).some(key => !['status', 'notes', 'end_at', ...(action === 'insert' ? ['start_at', 'instructor'] : [])].includes(key))) invalid();
        if (row.status !== 'indisponible' || typeof row.notes !== 'string' || row.notes.length > 5000 || !Number.isFinite(Date.parse(row.end_at))) invalid();
        if (action === 'insert' && (typeof row.instructor !== 'string' || !row.instructor.trim() || row.instructor.length > 160
            || !Number.isFinite(Date.parse(row.start_at)) || Date.parse(row.end_at) <= Date.parse(row.start_at)
            || Date.parse(row.end_at) - Date.parse(row.start_at) > 86400000)) invalid();
    }
    if (action !== 'insert' && !(action === 'update' && has('id'))) invalid();
}

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { error: { code: 'METHOD_NOT_ALLOWED' } });
    try {
        const session = verifySession(getBearerToken(event), ['admin', 'student', 'instructor', 'secretary']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        if ((event.body || '').length > 128000) invalid();
        const body = parseJsonBody(event);
        if (!body || !TABLES.has(body.table)) invalid();
        const action = body.action || 'select';
        const filters = body.filters || [];
        validateFilters(filters);
        let projection = safeProjection(body.select || '*');
        const admin = session.app_role === 'admin';
        const secretary = session.app_role === 'secretary';
        const examDelete = action === 'delete' && body.table === 'slots'
            && filters.some(([op, key, value]) => op === 'eq' && key === 'status' && value === 'permis');
        if (secretary) {
            if (body.table !== 'slots' || !filters.some(([op, key, value]) => op === 'eq' && key === 'id' && value)
                || !(action === 'select' || examDelete)) throw new Error('FORBIDDEN');
            if (examDelete) validateWrite({ ...body, action, filters });
            else projection = '*';
        } else if (!admin) {
            if (action !== 'select' || !OWN_COLUMNS[body.table] || session.app_role === 'instructor' && body.table !== 'instructors') throw new Error('FORBIDDEN');
            projection = OWN_COLUMNS[body.table];
        } else if (action !== 'select') validateWrite({ ...body, action, filters });
        const allowedColumns = admin ? null : secretary ? SECRETARY_SLOT_FILTERS : OWN_FILTERS[body.table];
        if (allowedColumns) validateFilters(filters, allowedColumns);
        if (examDelete && (admin || secretary)) {
            const id = filters.find(([op, key]) => op === 'eq' && key === 'id')?.[2];
            if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) invalid();
            const { error } = await db.rpc('cancel_exam_block_atomic', { p_slot_id: id });
            if (error) return response(409, { data: null, error: { code: 'EXAM_CANCEL_FAILED', message: 'Cet examen ne peut pas être supprimé.' } });
            return response(200, { data: [{ id }], error: null });
        }
        let query = db.from(body.table);
        if (action === 'select') query = query.select(projection);
        else if (action === 'update') query = query.update(body.values).select(projection);
        else if (action === 'insert') query = query.insert(body.values).select(projection);
        else if (action === 'delete') query = query.delete().select(projection);
        else invalid();
        query = applyFilters(query, filters);
        if (!admin && !secretary && body.table !== 'instructors') {
            const column = ['exam_results', 'driving_exam_dates'].includes(body.table) ? 'student_email'
                : ['payments', 'invoices'].includes(body.table) ? 'user_email' : 'email';
            query = query.ilike(column, String(session.email).trim().replace(/[\\%_]/g, '\\$&'));
        }
        if (action === 'update' && body.table === 'slots') query = query.in('status', ['available', 'indisponible']);
        for (const order of body.order || []) {
            if (!safeColumn(order.column) || allowedColumns && !allowedColumns.has(order.column)) invalid();
            query = query.order(order.column, { ascending: order.ascending !== false });
        }
        const limit = Math.max(1, Math.min(1000, Math.floor(Number(body.limit) || 1000)));
        if (body.range) {
            const [from, to] = body.range;
            if (!Number.isInteger(from) || from < 0 || !Number.isInteger(to) || to < from || to - from >= 1000 || from > 100000) invalid();
            query = query.range(from, to);
        } else query = query.limit(limit);
        if (body.single === 'maybe') query = query.maybeSingle();
        else if (body.single === 'one') query = query.single();
        const { data, error } = await query;
        if (error) return response(400, { data: null, error: { code: 'PRIVATE_QUERY_FAILED', message: 'Chargement ou enregistrement impossible.' } });
        const safeData = redact(data);
        if (secretary) for (const row of Array.isArray(safeData) ? safeData : [safeData]) if (row) delete row.notes;
        return response(200, { data: safeData, error: null });
    } catch (error) {
        const code = error.message || '';
        return response(code === 'INVALID_PRIVATE_QUERY' ? 400 : /AUTH_REQUIRED|INVALID_SESSION|SESSION_EXPIRED/.test(code) ? 401 : 403,
            { data: null, error: { code: code === 'INVALID_PRIVATE_QUERY' ? code : 'ACCESS_DENIED', message: 'Accès refusé ou requête invalide.' } });
    }
};
exports._test = { redact, safeProjection, validateFilters, validateWrite };

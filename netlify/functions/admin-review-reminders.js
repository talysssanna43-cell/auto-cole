const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { parseJsonBody, response } = require('./_lib/http');

const PAGE_SIZE = 100;
const ROW_FIELDS = 'id,exam_result_id,student_email,student_name,started_at,next_due_at,status,send_count,first_attempted_at,updated_at';
const ACTIVE_STATUSES = ['pending', 'sending'];
const REVIEW_STATUSES = ['review'];
const HISTORY_STATUSES = ['completed', 'optout', 'replied', 'cancelled', 'exhausted'];
const STOP_REASONS = ['replied', 'completed', 'optout'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function publicAdminRow(row) {
    return Object.fromEntries(ROW_FIELDS.split(',').map((key) => [key, row[key]]));
}

function createHandler({ verify = verifySession, active = assertSessionActive, getDb = getSupabaseAdmin } = {}) {
    return async (event) => {
        if (!['GET', 'POST'].includes(event.httpMethod)) {
            return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        }

        try {
            // Verify the signed admin session before creating a service-role database client.
            const session = verify(getBearerToken(event), ['admin']);
            const db = getDb();
            await active(session, db);

            if (event.httpMethod === 'GET') {
                const view = String(event.queryStringParameters?.view || 'active');
                const offsetText = String(event.queryStringParameters?.offset || '0');
                if (!['active', 'review', 'history'].includes(view) || !/^(0|[1-9]\d{0,4})$/.test(offsetText)) {
                    return response(400, { ok: false, error: 'INVALID_REQUEST' });
                }
                const offset = Number(offsetText);
                const statuses = view === 'active' ? ACTIVE_STATUSES
                    : view === 'review' ? REVIEW_STATUSES : HISTORY_STATUSES;
                const { data, error } = await db.from('review_reminder_campaigns')
                    .select(ROW_FIELDS)
                    .in('status', statuses)
                    .order('started_at', { ascending: false })
                    .order('id', { ascending: false })
                    .range(offset, offset + PAGE_SIZE);
                if (error) throw error;
                const rows = data || [];
                return response(200, { ok: true, items: rows.slice(0, PAGE_SIZE).map(publicAdminRow), has_more: rows.length > PAGE_SIZE });
            }

            const body = parseJsonBody(event);
            const id = String(body?.id || '');
            const reason = String(body?.reason || '');
            if (!UUID.test(id) || !STOP_REASONS.includes(reason)) {
                return response(400, { ok: false, error: 'INVALID_REQUEST' });
            }
            const { data, error } = await db.rpc('review_reminder_admin_stop', {
                p_campaign_id: id,
                p_reason: reason
            });
            if (error) throw error;
            if (data !== true) return response(409, { ok: false, error: 'STATUS_CHANGED' });
            return response(200, { ok: true });
        } catch (error) {
            const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
            if (authErrors.includes(error.message)) return response(401, { ok: false, error: 'AUTH_REQUIRED' });
            console.error('admin-review-reminders:', error.code || 'REQUEST_FAILED');
            return response(503, { ok: false, error: 'TEMPORARILY_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

'use strict';

const { getSupabaseAdmin } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { readAssignmentTicket } = require('./_lib/friday-code-assignment');

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const body = parseJsonBody(event);
        const ticket = readAssignmentTicket(body?.ticket);
        if (!ticket) return response(404, { ok: false, error: 'FRIDAY_CODE_ASSIGNMENT_NOT_FOUND' });
        if (body.action !== undefined && body.action !== 'remove') {
            return response(400, { ok: false, error: 'INVALID_FRIDAY_CODE_ACTION' });
        }
        const db = getSupabaseAdmin();
        if (body.action === 'remove') {
            const { error } = await db.rpc('friday_code_update', {
                p_week: ticket.week,
                p_role: 'assignment_ticket',
                p_organization_id: null,
                p_actor: null,
                p_payload: { action: 'remove', id: ticket.id }
            });
            if (error?.message === 'FRIDAY_CODE_REQUEST_NOT_FOUND') {
                return response(404, { ok: false, error: 'FRIDAY_CODE_ASSIGNMENT_NOT_FOUND' });
            }
            if (error) throw error;
            return response(200, { ok: true, cancelled: true });
        }
        const { data, error } = await db.from('friday_code_requests')
            .select('week,assigned_hour,waiting_since,removed_at')
            .eq('id', ticket.id).eq('week', ticket.week)
            .maybeSingle();
        if (error) throw error;
        if (!data) return response(404, { ok: false, error: 'FRIDAY_CODE_ASSIGNMENT_NOT_FOUND' });
        if (data.removed_at) return response(200, { ok: true, cancelled: true });
        return response(200, { ok: true, week: data.week, assigned_hour: data.assigned_hour,
            status: data.assigned_hour != null ? 'assigned' : data.waiting_since ? 'waiting' : 'pending' });
    } catch (error) {
        console.error('friday-code-assignment:', error?.code || error?.message);
        return response(503, { ok: false, error: 'FRIDAY_CODE_UNAVAILABLE' });
    }
};

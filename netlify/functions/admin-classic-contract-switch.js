'use strict';

const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { UUID } = require('./_lib/professional-contract-stripe');
const { switchRpc, switchError, reasonText } = require('./_lib/classic-contract-switch');

function adminView(item) {
    return {
        id: item.id, email: item.email, state: item.state, reason: item.reason, decline_reason: item.decline_reason,
        personal_choice: item.personal_choice, approval_source: item.approval_source,
        total_cents: item.total_cents, paid_cents: item.paid_cents, remaining_cents: item.remaining_cents,
        original_contract_id: item.original_contract_id, new_contract_id: item.new_contract_id,
        completed_courses: item.completed_courses, reserved_courses: item.reserved_courses, signed: item.signed === true
    };
}

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const db = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['admin']), db);
        const email = session.email;
        if (event.httpMethod === 'GET') {
            const { requests } = await switchRpc(db, 'list', email);
            return response(200, { ok: true, requests: requests.map(adminView) });
        }
        const body = parseJsonBody(event);
        const reason = reasonText(body?.reason);
        if (body?.action !== 'decline' || !UUID.test(body.id) || reason.length < 5 || reason.length > 1000) {
            return response(400, { ok: false, error: 'INVALID_DECISION', message: 'Indique le motif de la clôture de la demande.' });
        }
        const closed = await switchRpc(db, 'decline', email, body.id, { reason });
        return response(200, { ok: true, switch: adminView(closed) });
    } catch (error) {
        return switchError(error);
    }
};

exports._test = { adminView };

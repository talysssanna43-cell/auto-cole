const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['admin','secretary']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);
        const slotId = String(parseJsonBody(event)?.slot_id || '').trim();
        if (!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(slotId)) return response(400, { ok: false, error: 'INVALID_SLOT_ID' });
        const { data, error } = await supabase.rpc('cancel_exam_block_atomic', { p_slot_id: slotId });
        if (error) throw error;
        return response(200, data);
    } catch (error) {
        console.error('admin-cancel-exam-block:', error.message);
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message);
        const conflict = ['EXAM_SLOT_NOT_FOUND', 'SLOT_IS_NOT_EXAM', 'EXAM_NOTES_REQUIRE_REVIEW', 'SLOT_HAS_RESERVATIONS', 'EXAM_RESULT_ALREADY_RECORDED'].includes(error.message);
        return response(auth ? 401 : conflict ? 409 : 500, { ok: false, error: auth ? 'AUTH_REQUIRED' : conflict ? error.message : 'EXAM_CANCEL_FAILED' });
    }
};

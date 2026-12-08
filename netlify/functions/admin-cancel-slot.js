const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { bookingFailure } = require('./_lib/booking-rpc');

function text(value, max = 200) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

function parseUuid(value) {
    const slotId = text(value, 80);
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slotId)
        ? slotId
        : '';
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['admin','secretary']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const body = parseJsonBody(event);
        const slotId = parseUuid(body?.slot_id);
        if (!slotId) return response(400, { ok: false, error: 'SLOT_ID_REQUIRED' });
        const reservationId = parseUuid(body?.reservation_id);
        if (!reservationId) return response(409, { ok: false, error: 'RESERVATION_REFRESH_REQUIRED' });

        const { data, error } = await supabase.rpc('cancel_lesson_atomic', {
            p_actor_role: 'admin', p_actor_email: session.email,
            p_reservation_id: reservationId, p_slot_id: slotId
        });
        if (error) throw error;
        if (!data?.ok) throw new Error(data?.error || 'INVALID_CANCELLATION_RESPONSE');
        return response(200, data);
    } catch (error) {
        return bookingFailure(error, 'ADMIN_CANCEL_SLOT_FAILED');
    }
};

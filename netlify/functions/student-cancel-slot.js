const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { bookingFailure } = require('./_lib/booking-rpc');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['student']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);
        const body = parseJsonBody(event);
        const reservationId = body?.reservation_id;
        if (typeof reservationId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reservationId)) {
            return response(400, { ok: false, error: 'INVALID_CANCELLATION_REQUEST' });
        }
        // Identity, ownership, deadline and balance are enforced server-side.
        const { data, error } = await supabase.rpc('cancel_lesson_atomic', {
            p_actor_role: 'student', p_actor_email: session.email,
            p_reservation_id: reservationId, p_slot_id: null
        });
        if (error) throw error;
        if (!data?.ok) throw new Error(data?.error || 'INVALID_CANCELLATION_RESPONSE');
        return response(200, data);
    } catch (error) {
        return bookingFailure(error, 'STUDENT_CANCEL_SLOT_FAILED');
    }
};

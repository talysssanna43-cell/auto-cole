const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { bookingFailure } = require('./_lib/booking-rpc');

function text(value, max = 200) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

function parseUuid(value) {
    const id = text(value, 80);
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
        ? id
        : '';
}

function cleanDataUrl(value) {
    const raw = String(value || '');
    if (!/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,/i.test(raw)) return '';
    return raw.length <= 7 * 1024 * 1024 ? raw : '';
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['student']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const body = parseJsonBody(event);
        if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });

        const studentEmail = String(session.email || '').trim().toLowerCase();
        const reservationId = parseUuid(body.reservation_id);
        const reason = text(body.reason, 1000);
        const justificationFile = cleanDataUrl(body.justification_file);
        const justificationFilename = text(body.justification_filename, 180);

        if (!studentEmail || !reservationId || !reason || !justificationFile || !justificationFilename) {
            return response(400, { ok: false, error: 'INVALID_CANCELLATION_REQUEST' });
        }

        const { data, error } = await supabase.rpc('request_lesson_cancellation', {
            p_email: studentEmail, p_reservation_id: reservationId, p_reason: reason,
            p_file: justificationFile, p_filename: justificationFilename
        });
        if (error) throw error;
        if (!data?.ok) throw new Error(data?.error || 'INVALID_CANCELLATION_RESPONSE');
        return response(200, data);
    } catch (error) {
        return bookingFailure(error, 'STUDENT_CANCELLATION_REQUEST_FAILED');
    }
};

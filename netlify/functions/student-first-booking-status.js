const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { firstBookingEvaluationStatus } = require('./_lib/first-booking-evaluation');
const { studentContractBookingStatus } = require('./_lib/student-contract-gate');
const { studentPaymentBookingStatus } = require('./_lib/student-payment-gate');
const { optionalStatus, optionsFor } = require('./_lib/post-signature-early-start');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['student']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);
        const [bookingGate, contractGate, paymentGate, earlyStartState] = await Promise.all([
            firstBookingEvaluationStatus(supabase, session.email),
            studentContractBookingStatus(supabase, session.email),
            studentPaymentBookingStatus(supabase, session.email),
            optionalStatus(supabase, session.email)
        ]);
        return response(200, { ok: true, bookingGate, contractGate, paymentGate,
            earlyStart: contractGate.blocked ? null : optionsFor(earlyStartState) });
    } catch (error) {
        if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED',
            'INSCRIPTION_PENDING', 'INSCRIPTION_REJECTED', 'ACCOUNT_NOT_APPROVED'].includes(error?.message)) {
            return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        }
        if (error?.message === 'STUDENT_NOT_FOUND') return response(404, { ok: false, error: 'STUDENT_NOT_FOUND' });
        console.error('student-first-booking-status:', error?.cause?.code || error?.message);
        if (error?.message === 'STUDENT_PAYMENT_STATUS_UNAVAILABLE') return response(503, {
            ok: false, error: 'STUDENT_PAYMENT_STATUS_UNAVAILABLE',
            message: 'La vérification de ton paiement est indisponible. Réessaie dans un instant.'
        });
        if (error?.message === 'STUDENT_CONTRACT_STATUS_UNAVAILABLE') return response(503, {
            ok: false, error: 'STUDENT_CONTRACT_STATUS_UNAVAILABLE',
            message: 'La vérification de ton contrat est indisponible. Réessaie dans un instant.'
        });
        return response(503, { ok: false, error: 'INITIAL_EVALUATION_STATUS_UNAVAILABLE',
            message: 'La vérification de ta fiche est indisponible. Réessaie dans un instant.' });
    }
};

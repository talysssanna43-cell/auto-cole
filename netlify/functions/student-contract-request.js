const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { createStudentRequest } = require('./_lib/student-requests');

const SUBJECT = 'Demande de copie de mon contrat';
const MESSAGE = "L'élève demande que la copie de son contrat individuel de formation soit déposée dans son espace élève.";

async function createRequest(supabase, session) {
    return createStudentRequest({
        supabase,
        session,
        category: 'contract',
        subject: SUBJECT,
        message: MESSAGE,
        dedupePending: true
    });
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const supabase = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student']), supabase);
        const body = parseJsonBody(event);
        const rate = await consumeRateLimit(event, {
            scope: body?.action === 'confirm-personal-pack' ? 'student-pack-contract-details' : 'student-contract-request', identifier: session.email, limit: 3,
            windowMs: 24 * 60 * 60 * 1000
        });
        if (!rate.allowed) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS', retryAfter: rate.retryAfter }, { 'Retry-After': String(rate.retryAfter) });

        if (body?.action === 'confirm-personal-pack') {
            const birthPlace = typeof body.birth_place === 'string' ? body.birth_place.trim() : '';
            if (body.confirmed !== true || birthPlace.length < 2 || birthPlace.length > 180) {
                return response(400, { ok: false, error: 'PACK_CONTRACT_DETAILS_REQUIRED', message: 'Confirme les conditions de ton nouveau forfait et indique ton lieu de naissance.' });
            }
            const { data, error } = await supabase.rpc('confirm_personal_pack_contract_details', {
                p_email: session.email, p_birth_place: birthPlace
            });
            if (error) throw error;
            if (data !== true) return response(409, { ok: false, error: 'PACK_CONTRACT_DETAILS_CHANGED', message: 'Le dossier a changé. Actualise Mon contrat ou contacte l’agence.' });
            return response(200, { ok: true });
        }

        const created = await createRequest(supabase, session);

        return response(created.duplicate ? 200 : 201, {
            ok: true, duplicate: created.duplicate, email_sent: created.emailSent, request: created.ticket
        });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('student-contract-request:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'CONTRACT_REQUEST_FAILED' });
    }
};

exports._test = { SUBJECT, MESSAGE, createRequest };

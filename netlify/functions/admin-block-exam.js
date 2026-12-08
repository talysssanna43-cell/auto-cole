const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { parseIsoDate, parseParisLocal } = require('./_lib/booking-date');
const { readConfirmedPlanningSlot } = require('./_lib/planning-slot-response');
const { isRetiredInstructor } = require('./_lib/instructor-visibility');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const body = parseJsonBody(event);
        const start = body?.date ? parseParisLocal(body.date, body.start_time) : parseIsoDate(body?.start_at);
        const end = body?.date ? parseParisLocal(body.date, body.end_time) : parseIsoDate(body?.end_at);
        if (!body || !start || !end || !Array.isArray(body.candidates) || body.candidates.length > 12) {
            return response(400, { ok: false, error: 'INVALID_EXAM_DATE' });
        }
        const clean = (value, max) => String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
        const instructor = clean(body.instructor, 120);
        if (isRetiredInstructor(instructor)) throw new Error('INSTRUCTOR_NOT_AVAILABLE');
        const candidates = body.candidates.map(candidate => ({
            name: clean(candidate?.name, 180), email: clean(candidate?.email, 254).toLowerCase(),
            phone: clean(candidate?.phone, 30), transmission: clean(candidate?.transmission, 2)
        }));
        for(const candidate of candidates) {
            if(!candidate.email.includes('@')) return response(400,{ok:false,error:'INVALID_EXAM_CANDIDATE'});
            const profile = await db.from('users').select('email')
                .ilike('email', candidate.email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
            if (profile.error) throw profile.error;
            if (!profile.data) throw Object.assign(new Error('STUDENT_NOT_FOUND'), {
                statusCode: 404, publicMessage: 'Un candidat est introuvable. Sélectionne des élèves existants.'
            });
        }
        // Admin scheduling is a deliberate decision, independent of pack guarantees
        // or missing assessments. The atomic RPC still checks exam and candidate conflicts.
        const { data, error } = await db.rpc('book_exam_block_atomic', {
            p_start_at: start.toISOString(), p_end_at: end.toISOString(),
            p_instructor: instructor, p_location: clean(body.location, 60),
            p_candidates: candidates, p_actor_email: session.email
        });
        if (error) throw error;
        if (!data?.ok || !data.slot_id) throw new Error('INVALID_RPC_RESPONSE');
        const slot = await readConfirmedPlanningSlot(db, data, { expectedStatuses: ['permis'] });
        return response(200, { ...data, slot });
    } catch (error) {
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message);
        const conflict = ['EXAM_SLOT_ALREADY_BOOKED', 'EXAM_LOCATION_CONFLICT', 'EXAM_NOTES_REQUIRE_REVIEW', 'EXAM_VEHICLE_NOT_CONFIGURED', 'VEHICLE_TIME_CONFLICT', 'STUDENT_EXAM_CONFLICT', 'STUDENT_TIME_CONFLICT', 'SLOT_NOT_AVAILABLE', 'INSTRUCTOR_NOT_AVAILABLE'].includes(error.message);
        const invalid = ['INVALID_EXAM_DATE', 'INVALID_EXAM_CANDIDATE'].includes(error.message);
        return response(auth ? 401 : conflict ? 409 : invalid ? 400 : error.statusCode || 500, {
            ok: false, error: auth ? 'AUTH_REQUIRED' : conflict || invalid || error.publicMessage ? error.message : 'EXAM_BLOCK_FAILED', message:error.publicMessage
        });
    }
};

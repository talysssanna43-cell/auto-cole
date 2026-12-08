const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { migrationMissing } = require('./_lib/lesson-attendance');
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

function createHandler({ getDb = getSupabaseAdmin,
    authenticate = async (event,db) => assertSessionActive(verifySession(getBearerToken(event),['admin','instructor']),db) } = {}) {
    return async event => {
        const options = handleOptions(event); if (options) return options;
        if (!['GET','POST'].includes(event.httpMethod)) return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
        try {
            const db = getDb(), session = await authenticate(event,db);
            // Defense in depth for alternative authenticators as well as the default JWT guard.
            if (!['admin','instructor'].includes(session?.app_role)) return response(403,{ok:false,error:'FORBIDDEN'});
            const body = event.httpMethod === 'POST' ? parseJsonBody(event) : event.queryStringParameters || {};
            if (!body || typeof body !== 'object' || Array.isArray(body)) return response(400,{ok:false,error:'INVALID_REQUEST'});
            const reservationId = body.reservationId || body.reservation_id || null;
            const slotId = body.slotId || body.slot_id || null;
            if ((!reservationId && !slotId) || (reservationId && !uuid(reservationId)) || (slotId && !uuid(slotId))) {
                return response(400,{ok:false,error:'INVALID_LESSON'});
            }
            const action = event.httpMethod === 'POST' ? body.action : null;
            if (event.httpMethod === 'POST' && !['absent','undo'].includes(action)) return response(400,{ok:false,error:'INVALID_ACTION'});
            const result = await db.rpc('record_lesson_attendance',{
                p_reservation_id:reservationId,p_slot_id:slotId,p_actor_email:String(session.email || '').trim().toLowerCase(),
                p_actor_role:session.app_role,p_action:action
            });
            if (result.error) throw result.error;
            if (!result.data) return response(404,{ok:false,error:'LESSON_NOT_FOUND'});
            return response(200,{ok:true,...result.data});
        } catch (error) {
            if (migrationMissing(error)) return response(503,{ok:false,error:'ATTENDANCE_MIGRATION_REQUIRED',storage_ready:false});
            const auth = ['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','ACCOUNT_DISABLED'].includes(error.message);
            const status = auth ? 401 : error.message === 'FORBIDDEN' ? 403 : error.message === 'LESSON_NOT_FOUND' ? 404
                : ['LESSON_NOT_STARTED','LESSON_ALREADY_ASSESSED','LESSON_ALREADY_ATTESTED','LESSON_NOT_BOOKED','ATTENDANCE_CHANGED_RELOAD'].includes(error.message) ? 409
                    : ['INVALID_ACTION','INVALID_LESSON'].includes(error.message) ? 400 : 500;
            console.error('lesson-attendance:',error?.code || error?.message || 'UNAVAILABLE');
            return response(status,{ok:false,error:status===500 ? 'ATTENDANCE_SAVE_FAILED' : auth ? 'AUTH_REQUIRED' : error.message});
        }
    };
}
exports.handler = createHandler();
exports.createHandler = createHandler;

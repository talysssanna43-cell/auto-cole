const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const reply = (status, body) => response(status, body, { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
function payloadFor(event, role) {
    if (Buffer.byteLength(event.body || '', 'utf8') > 4000) throw Error('INVALID_FEEDBACK_REQUEST');
    const body = event.httpMethod === 'GET' ? event.queryStringParameters || {} : parseJsonBody(event);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('INVALID_FEEDBACK_REQUEST');
    if (event.httpMethod === 'GET') {
        const offset = body.offset == null ? 0 : Number(body.offset);
        const state = body.state || 'all';
        if (!Number.isInteger(offset) || offset < 0 || offset > 10000 || !['all','unread','improve'].includes(state)) throw Error('INVALID_FEEDBACK_REQUEST');
        return { action: 'list', payload: { offset, state: role === 'student' ? 'all' : state } };
    }
    if (!uuid(body.reservation_id)) throw Error('INVALID_FEEDBACK_REQUEST');
    if (event.httpMethod === 'PATCH') {
        if (!['admin','instructor'].includes(role)) throw Error('FORBIDDEN');
        return { action: 'review', payload: { reservation_id: body.reservation_id } };
    }
    if (role !== 'student') throw Error('FORBIDDEN');
    if (!Number.isInteger(body.feeling) || body.feeling < 1 || body.feeling > 3
        || (body.comment != null && typeof body.comment !== 'string')) throw Error('INVALID_FEEDBACK_REQUEST');
    const comment = (body.comment || '').trim();
    if (comment.length > 500 || comment.includes('\u0000')) throw Error('INVALID_FEEDBACK_REQUEST');
    // Actor, teacher, lesson time and review state always come from verified
    // session/database facts, never from browser-supplied identity fields.
    return { action: 'submit', payload: { reservation_id: body.reservation_id, feeling: body.feeling, comment } };
}
function migrationMissing(error) {
    return ['42P01','42883','PGRST202','PGRST205'].includes(error?.code)
        && /lesson_feedback|manage_lesson_feedback/i.test(String(error.message || error.details || ''));
}
function createHandler({ getDb = getSupabaseAdmin, verify = token => verifySession(token, ['student','instructor','admin']),
    active = assertSessionActive, rateLimit = consumeRateLimit } = {}) {
    return async event => {
        const options = handleOptions(event); if (options) return options;
        if (!['GET','POST','PATCH'].includes(event.httpMethod)) return reply(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
        try {
            const session = verify(getBearerToken(event));
            if (!['student','instructor','admin'].includes(session?.app_role) || !session.email) throw Error('FORBIDDEN');
            const { action, payload } = payloadFor(event, session.app_role);
            const db = getDb();
            await active(session, db);
            const email = session.email.trim().toLowerCase();
            if (action !== 'list' && !(await rateLimit(event,{scope:'lesson-feedback',identifier:email,limit:30,windowMs:3600000})).allowed) {
                return reply(429,{ok:false,error:'TOO_MANY_REQUESTS'});
            }
            const result = await db.rpc('manage_lesson_feedback',{
                p_actor_email:email,p_actor_role:session.app_role,p_action:action,p_payload:payload
            });
            if (result.error) throw result.error;
            if (!result.data) throw Error('FEEDBACK_UNAVAILABLE');
            return reply(200,{ok:true,...result.data});
        } catch (error) {
            if (migrationMissing(error)) return reply(503,{ok:false,error:'FEEDBACK_NOT_AVAILABLE',storage_ready:false});
            const message = String(error?.message || '');
            const auth = ['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','ACCOUNT_DISABLED','INSCRIPTION_PENDING','INSCRIPTION_REJECTED'].includes(message);
            const status = auth ? 401 : message === 'FORBIDDEN' ? 403 : message === 'INVALID_FEEDBACK_REQUEST' || error?.code === '22P02' ? 400
                : ['LESSON_NOT_ELIGIBLE','FEEDBACK_NOT_FOUND'].includes(message) ? 404 : 503;
            if (status === 503) console.error('lesson-feedback:', error?.code || 'UNAVAILABLE');
            return reply(status,{ok:false,error:auth?'AUTH_REQUIRED':status===503?'FEEDBACK_UNAVAILABLE':status===400?'INVALID_FEEDBACK_REQUEST':message});
        }
    };
}
exports.handler = createHandler();
exports.createHandler = createHandler;
exports._test = { payloadFor, migrationMissing };

const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { CHAT_ENABLED } = require('./_lib/chat-availability');
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const sequence = value => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
const peerId = value => typeof value === 'string' && (value === 'a:school' || value.startsWith('s:') && sequence(value.slice(2)) || /^i:/i.test(value) && uuid(value.slice(2)));
const migrationMissing = error => ['42P01','PGRST205','PGRST202','42883'].includes(error?.code)
    && /student_instructor_(?:chat|conversation|message)|student_admin_|school_chat|instructor_birthday_reminders/i.test(String(error?.message || error?.details || ''));

function requestPayload(event) {
    if (Buffer.byteLength(event.body || '', 'utf8') > 16000) throw Error('MESSAGE_TOO_LONG');
    const input = event.httpMethod === 'POST' ? parseJsonBody(event) : event.queryStringParameters || {};
    const action = String(input.action || 'contacts');
    if (!(event.httpMethod === 'GET' ? ['contacts','thread','birthdays','unread','history_contacts','history_thread'] : ['send','read']).includes(action)) throw Error('INVALID_ACTION');
    const payload = {};
    for (const key of ['conversation_id','client_message_id']) if (input[key] != null) {
        if (!uuid(input[key])) throw Error('INVALID_CHAT_REQUEST');
        payload[key] = input[key];
    }
    if (input.peer_id != null) { if (!peerId(input.peer_id)) throw Error('INVALID_CHAT_REQUEST'); payload.peer_id = input.peer_id; }
    if (input.student_id != null) { if (!sequence(String(input.student_id))) throw Error('INVALID_CHAT_REQUEST'); payload.student_id = String(input.student_id); }
    if (input.search != null) {
        if (typeof input.search !== 'string' || input.search.length > 100) throw Error('INVALID_CHAT_REQUEST');
        payload.search = input.search.trim();
    }
    if (input.student_email != null) {
        const email = String(input.student_email).trim().toLowerCase();
        if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error('INVALID_CHAT_REQUEST');
        payload.student_email = email;
    }
    for (const key of ['before','after','last_read_message_id']) if (input[key] != null) {
        const value = String(input[key]); if (!sequence(value)) throw Error('INVALID_CHAT_REQUEST'); payload[key] = value;
    }
    if (payload.before && payload.after) throw Error('INVALID_CHAT_REQUEST');
    if (action === 'send') {
        if (typeof input.body !== 'string' || !input.body.trim()) throw Error('MESSAGE_REQUIRED');
        if (input.body.includes('\u0000')) throw Error('INVALID_CHAT_REQUEST');
        if (input.body.trim().length > 2000) throw Error('MESSAGE_TOO_LONG');
        if (!payload.client_message_id) throw Error('INVALID_CHAT_REQUEST');
        payload.body = input.body.trim();
    }
    if (action === 'read' && (!payload.conversation_id || !payload.last_read_message_id)) throw Error('INVALID_CHAT_REQUEST');
    if (action.startsWith('history_') && (!payload.student_id || action === 'history_thread' && !payload.conversation_id)) throw Error('INVALID_CHAT_REQUEST');
    if (['thread','send'].includes(action) && !payload.conversation_id && !payload.peer_id && !payload.student_email) throw Error('INVALID_CHAT_REQUEST');
    return {action,payload};
}
function createHandler({getDb = getSupabaseAdmin, enabled = CHAT_ENABLED,
    authenticate = async (event,db) => assertSessionActive(verifySession(getBearerToken(event),['student','instructor','admin']),db)} = {}) {
    return async event => {
        const options = handleOptions(event); if (options) return options;
        if (!['GET','POST'].includes(event.httpMethod)) return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
        if (!enabled) return response(503,{ok:false,error:'CHAT_PAUSED'});
        try {
            const db = getDb(), session = await authenticate(event,db);
            if (!['student','instructor','admin'].includes(session?.app_role)) return response(403,{ok:false,error:'FORBIDDEN'});
            const {action,payload} = requestPayload(event);
            const actorEmail = String(session.email || '').trim().toLowerCase();
            if (action === 'birthdays' && session.app_role !== 'instructor') return response(403,{ok:false,error:'FORBIDDEN'});
            if ((action === 'unread' || action.startsWith('history_')) && session.app_role !== 'admin') return response(403,{ok:false,error:'FORBIDDEN'});
            const result = action === 'birthdays'
                ? await db.rpc('instructor_birthday_reminders', { p_actor_email: actorEmail })
                : await db.rpc('school_chat',{p_actor_email:actorEmail,p_actor_role:session.app_role,p_action:action,p_payload:payload});
            if (result.error) throw result.error;
            if (!result.data) return response(404,{ok:false,error:'CHAT_NOT_FOUND'});
            return response(200,{ok:true,...result.data});
        } catch (error) {
            if (migrationMissing(error)) return response(503,{ok:false,error:'CHAT_MIGRATION_REQUIRED',storage_ready:false});
            const auth = ['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','ACCOUNT_DISABLED','INSCRIPTION_PENDING','INSCRIPTION_REJECTED'].includes(error.message);
            const code = error.message;
            const status = auth ? 401 : ['FORBIDDEN','CHAT_NOT_ALLOWED'].includes(code) ? 403
                : code === 'CHAT_NOT_FOUND' ? 404 : code === 'MESSAGE_RATE_LIMIT' ? 429
                    : code === 'MESSAGE_ID_REUSED' ? 409
                        : ['INVALID_ACTION','INVALID_CHAT_REQUEST','MESSAGE_REQUIRED','MESSAGE_TOO_LONG'].includes(code) ? 400 : 500;
            console.error('student-instructor-chat:',status === 500 ? 'CHAT_UNAVAILABLE' : code);
            return response(status,{ok:false,error:auth ? 'AUTH_REQUIRED' : status === 500 ? 'CHAT_UNAVAILABLE' : code});
        }
    };
}
exports.handler = createHandler();
exports.createHandler = createHandler;
exports._test = {requestPayload,migrationMissing};

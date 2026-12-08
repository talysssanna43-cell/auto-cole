const { getEnv, getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { response } = require('./_lib/http');
const { processChatEmailJobs } = require('./_lib/chat-message-email');
const { CHAT_ENABLED } = require('./_lib/chat-availability');

function createHandler({getDb = getSupabaseAdmin,processQueue = processChatEmailJobs,
    enabled = () => CHAT_ENABLED && getEnv('CHAT_EMAIL_NOTIFICATIONS_ENABLED') === 'true'} = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        if (!enabled()) return response(200,{ok:true,active:false,checked:0,sent:0,failed:0,skipped:0,needs_review:0});
        try {
            const result = await processQueue(getDb(),{deadlineAt:Date.now()+20000});
            return response(200,{ok:true,active:true,...result});
        } catch {
            console.error('chat-message-emails: QUEUE_FAILED');
            return response(500,{ok:false,error:'CHAT_EMAIL_QUEUE_FAILED'});
        }
    };
}

exports.handler = createHandler();
exports.config = {schedule:'*/5 * * * *'};
exports._test = {createHandler};

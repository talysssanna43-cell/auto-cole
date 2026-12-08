const { getSupabaseAdmin } = require('./_lib/auth');
const { response } = require('./_lib/http');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { processInstructorBreakChangeEmails } = require('./_lib/instructor-break-change-email');

function createHandler({ getDb = getSupabaseAdmin, processQueue = processInstructorBreakChangeEmails } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        try {
            return response(200, { ok: true, ...await processQueue(getDb()) });
        } catch {
            console.error('instructor-break-change-emails: QUEUE_FAILED');
            return response(500, { ok: false, error: 'INSTRUCTOR_BREAK_CHANGE_EMAIL_QUEUE_FAILED' });
        }
    };
}

exports.handler = createHandler();
exports.config = { schedule: '*/5 * * * *' };
exports._test = { createHandler };

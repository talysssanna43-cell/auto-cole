const { getSupabaseAdmin } = require('./_lib/auth');
const { response } = require('./_lib/http');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { processAgencyInstallmentNotReceivedEmails } = require('./_lib/agency-installment-not-received-email');

function createHandler({ getDb = getSupabaseAdmin, processQueue = processAgencyInstallmentNotReceivedEmails } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        try {
            return response(200, { ok: true, ...await processQueue(getDb()) });
        } catch {
            console.error('agency-installment-not-received-emails: QUEUE_FAILED');
            return response(500, { ok: false, error: 'AGENCY_INSTALLMENT_EMAIL_QUEUE_FAILED' });
        }
    };
}

exports.handler = createHandler();
exports.config = { schedule: '* * * * *' };
exports._test = { createHandler };

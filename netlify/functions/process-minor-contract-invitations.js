const { getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { response } = require('./_lib/http');
const { sendMinorSignatureInvitation } = require('./_lib/minor-contract-invitation');

function createHandler({ getDb = getSupabaseAdmin, processQueue = sendMinorSignatureInvitation } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        try {
            const { claimed, sent, failed, pending } = await processQueue(getDb(), { deadlineAt: Date.now() + 20000 });
            return response(200, { ok: true, claimed, sent, failed, pending });
        } catch {
            console.error('minor-contract-invitations: DELIVERY_QUEUE_FAILED');
            return response(500, { ok: false, error: 'MINOR_INVITATION_QUEUE_FAILED' });
        }
    };
}

exports.handler = createHandler();
exports.config = { schedule: '*/5 * * * *' };
exports._test = { createHandler };

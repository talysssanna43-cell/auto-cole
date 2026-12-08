const { getSupabaseAdmin } = require('./_lib/auth');
const { response } = require('./_lib/http');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { processSignedContractDeliveries } = require('./_lib/signed-contract-delivery');

function createHandler({ getDb = getSupabaseAdmin, processQueue = processSignedContractDeliveries } = {}) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;
        try {
            const result = await processQueue(getDb(), { deadlineAt: Date.now() + 20000 });
            return response(200, { ok: true, ...result });
        } catch {
            console.error('process-signed-contract-deliveries: QUEUE_FAILED');
            return response(503, { ok: false, error: 'SIGNED_CONTRACT_DELIVERY_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports.config = { schedule: '*/5 * * * *' };
exports._test = { createHandler };

const { getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { response } = require('./_lib/http');

function createHandler(getDb = getSupabaseAdmin) {
    return async event => {
        const denied = requireScheduledInvocation(event);
        if (denied) return denied;

        try {
            const { data, error } = await getDb().rpc('release_unpaid_bank_transfer_lessons');
            if (error) throw error;
            if (data?.ok !== true || !Number.isSafeInteger(data.released_count) || data.released_count < 0) {
                throw new Error('INVALID_BANK_TRANSFER_RELEASE_RESULT');
            }
            return response(200, { ok: true, released_count: data.released_count });
        } catch (error) {
            console.error('release-unpaid-bank-transfer-lessons:', error.code || error.message);
            return response(503, { ok: false, error: 'BANK_TRANSFER_LESSON_RELEASE_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports.config = { schedule: '* * * * *' };
exports._test = { createHandler };

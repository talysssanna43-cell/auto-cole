const { getSupabaseAdmin } = require('./_lib/auth');
const { response } = require('./_lib/http');
const { rpc } = require('./_lib/image-consent');
const { requireScheduledInvocation } = require('./_lib/scheduled');

function createHandler({ getDb = getSupabaseAdmin } = {}) {
    return async event => {
        // Scheduled functions cannot be invoked by a visitor through their URL.
        if (event.httpMethod) return response(404, { ok: false, error: 'NOT_FOUND' });
        const rejected = requireScheduledInvocation(event);
        if (rejected) return rejected;
        try {
            const count = await rpc(getDb(), 'purge_student_image_consents', {});
            return response(200, { ok: true, deleted: Number(count || 0) });
        } catch (error) {
            console.error('purge-image-consents:', error.code || 'PURGE_FAILED');
            return response(503, { ok: false, error: 'PURGE_UNAVAILABLE' });
        }
    };
}
exports.handler = createHandler();
exports._test = { createHandler };

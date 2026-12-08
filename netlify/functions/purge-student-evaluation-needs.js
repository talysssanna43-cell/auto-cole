const { getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');

exports.config = { schedule: '0 3 * * *' };

exports.handler = async (event) => {
    const denied = requireScheduledInvocation(event);
    if (denied) return denied;
    try {
        const result = await getSupabaseAdmin().from('student_evaluation_needs').delete()
            .lt('expires_at', new Date().toISOString());
        if (result.error) throw result.error;
        return { statusCode: 200, body: 'OK' };
    } catch (error) {
        console.error('purge-student-evaluation-needs:', error.message);
        return { statusCode: 500, body: 'PURGE_FAILED' };
    }
};

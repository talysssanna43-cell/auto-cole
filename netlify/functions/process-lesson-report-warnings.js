const { getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { notifyLessonReportWarnings } = require('./_lib/lesson-report-warnings');
const { response } = require('./_lib/http');

exports.handler = async event => {
    const denied = requireScheduledInvocation(event);
    if (denied) return denied;
    try {
        const result = await notifyLessonReportWarnings(getSupabaseAdmin());
        console.log('lesson-report-warnings:', JSON.stringify(result));
        return response(result.failed ? 500 : 200, { ok: !result.failed, ...result });
    } catch (error) {
        console.error('lesson-report-warnings:', error.code || 'SWEEP_FAILED');
        return response(500, { ok: false, error: 'LESSON_REPORT_WARNINGS_FAILED' });
    }
};

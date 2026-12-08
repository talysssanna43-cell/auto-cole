const { getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { sendSatisfactionInvitations, isMissingSatisfactionStorage } = require('./_lib/satisfaction');
const { response } = require('./_lib/http');
exports.handler = async (event) => {
    const blocked = requireScheduledInvocation(event);
    if (blocked) return blocked;
    try {
        const supabase = getSupabaseAdmin();
        // The optional survey schema may deliberately remain uninstalled. Check it
        // without writes, then claim before cleanup so a missing RPC never deletes data.
        const probe = await supabase.from('satisfaction_surveys').select('id').limit(0);
        if (probe.error) throw probe.error;
        const sent = await sendSatisfactionInvitations(supabase, null, { beforeDelivery: async () => {
            // Private feedback is kept for at most two years, invitations for 90 days without a response.
            const cutoff = new Date();
            cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 2);
            const { error } = await supabase.from('satisfaction_surveys').delete()
                .or(`answered_at.lt.${cutoff.toISOString()},and(answered_at.is.null,expires_at.lt.${new Date().toISOString()})`);
            if (error) throw error;
        } });
        return response(200, { ok: true, active: true, sent });
    } catch (error) {
        if (isMissingSatisfactionStorage(error)) {
            return response(200, { ok: true, active: false, paused: true, reason: 'storage_not_installed', sent: 0 });
        }
        console.error('satisfaction worker:', error?.code || 'REQUEST_FAILED');
        return response(500, { ok: false, error: 'SATISFACTION_UNAVAILABLE' });
    }
};

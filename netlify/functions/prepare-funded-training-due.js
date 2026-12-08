'use strict';

const { getSupabaseAdmin } = require('./_lib/auth');
const { response } = require('./_lib/http');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { fundingAction } = require('./_lib/funded-training');

exports.config = { schedule: '23 5 * * *' };

exports.handler = async event => {
    const denied = requireScheduledInvocation(event);
    if (denied) return denied;
    try {
        const db = getSupabaseAdmin(), actor = 'preparation-factures@autoecolebreteuil.com';
        const { case_ids: cases } = await fundingAction(db, actor, 'list_due_cases');
        let failures = 0;
        for (let offset = 0; offset < cases.length; offset += 5) {
            const settled = await Promise.allSettled(cases.slice(offset, offset + 5)
                .map(case_id => fundingAction(db, actor, 'refresh_due', { case_id })));
            failures += settled.filter(result => result.status === 'rejected').length;
        }
        return response(failures ? 500 : 200, { ok: !failures, processed_cases: cases.length - failures, failures });
    } catch (error) {
        if (['42P01', 'PGRST202', 'PGRST205'].includes(error?.code)) {
            return response(424, { ok: false, error: 'FUNDED_TRAINING_MIGRATION_REQUIRED' });
        }
        return response(503, { ok: false, error: 'FUNDED_TRAINING_UNAVAILABLE' });
    }
};

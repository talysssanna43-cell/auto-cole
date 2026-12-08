const Stripe = require('stripe');
const { getEnv, getSupabaseAdmin } = require('./_lib/auth');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { reconcileDrivingCreditOrder, sendCreditInvoiceIfNeeded } = require('./_lib/driving-credit');

exports.handler = async event => {
    const blocked = requireScheduledInvocation(event);
    if (blocked) return blocked;
    const secret = getEnv('STRIPE_SECRET_KEY');
    if (!secret) return { statusCode: 503, body: JSON.stringify({ error: 'STRIPE_NOT_CONFIGURED' }) };
    const db = getSupabaseAdmin(), stripe = new Stripe(secret);
    const cutoff = new Date(Date.now() - 65 * 60000).toISOString();
    const load = attached => {
        let query = db.from('student_driving_credit_topup_orders').select('*').in('status', ['creating', 'checkout']).lte('created_at', cutoff);
        query = attached ? query.not('checkout_session_id', 'is', null) : query.is('checkout_session_id', null);
        return query.order('last_reconciled_at', { ascending: true, nullsFirst: true }).order('created_at', { ascending: true }).limit(10);
    };
    const groups = await Promise.all([load(true), load(false)]);
    for (const group of groups) if (group.error) {
        if (['42P01', 'PGRST205'].includes(group.error.code)) return { statusCode: 200, body: JSON.stringify({ available: false, processed: 0 }) };
        throw group.error;
    }
    const results = [];
    for (const order of groups.flatMap(group => group.data || [])) {
        try {
            // Reconciliation only reads existing Stripe sessions. It cannot
            // create a second payment, even after the provider's key expires.
            const result = await reconcileDrivingCreditOrder(db, stripe, order);
            if (result.completed) await sendCreditInvoiceIfNeeded(db, result.result);
            results.push({ order_id: order.id, ok: true, completed: Boolean(result.completed), released: Boolean(result.released) });
        } catch (error) {
            console.error('driving credit reconciliation:', order.id, error.message);
            results.push({ order_id: order.id, ok: false, error: error.message });
        } finally {
            const touched = await db.rpc('mark_driving_credit_topup_checked', { p_order_id: order.id });
            if (touched.error) throw touched.error;
        }
    }
    return { statusCode: 200, body: JSON.stringify({ processed: results.length, results }) };
};

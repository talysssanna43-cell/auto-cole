const { getSupabaseAdmin } = require('./_lib/auth');
const { sendInvoiceIfNeeded } = require('./_lib/payment-processing');
const { requireScheduledInvocation } = require('./_lib/scheduled');

exports.handler = async (event) => {
    const blocked = requireScheduledInvocation(event);
    if (blocked) return blocked;
    const supabase = getSupabaseAdmin();
    const staleClaim = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const pending = includeCredit => {
        let query = supabase.from('invoices').select(includeCredit ? 'id,stripe_payment_intent_id,driving_credit_order_id,user_email' : 'stripe_payment_intent_id,user_email')
            .eq('confirmation_email_sent', false);
        query = includeCredit ? query.or('stripe_payment_intent_id.not.is.null,driving_credit_order_id.not.is.null') : query.not('stripe_payment_intent_id', 'is', null);
        return query.or(`confirmation_email_claimed_at.is.null,confirmation_email_claimed_at.lt.${staleClaim}`)
            .order('payment_date', { ascending: true }).limit(20);
    };
    let lookup = await pending(true);
    if (lookup.error && ['42703', 'PGRST204'].includes(lookup.error.code)) lookup = await pending(false);
    if (lookup.error) throw lookup.error;
    const invoices = lookup.data;

    const results = [];
    for (const invoice of invoices || []) {
        try {
            const { data: user, error: userError } = await supabase
                .from('users')
                .select('hours_goal, lesson_unit_minutes')
                .ilike('email', invoice.user_email.replace(/[\\%_]/g, '\\$&'))
                .maybeSingle();
            if (userError) throw userError;
            await sendInvoiceIfNeeded(supabase, invoice.stripe_payment_intent_id, Number(user?.hours_goal || 0), invoice.driving_credit_order_id ? { invoiceId: invoice.id } : {});
            results.push({ payment: invoice.stripe_payment_intent_id || invoice.id, ok: true });
        } catch (emailError) {
            console.error('payment email retry:', invoice.stripe_payment_intent_id, emailError.message);
            results.push({ payment: invoice.stripe_payment_intent_id, ok: false });
        }
    }

    return { statusCode: 200, body: JSON.stringify({ processed: results.length, results }) };
};

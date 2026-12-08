const Stripe = require('stripe');
const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { recordPackPayment } = require('./_lib/pack-purchase');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { enabled: paypalEnabled, blocksLocalLivePayment, request: paypalRequest } = require('./_lib/paypal-checkout');
const { orderPattern, findPayPalPackOrder, matchesPayPalPack, finalizePayPalPack } = require('./_lib/paypal-pack-purchase');
const { withCheckoutLease, checkoutReplacementMessage } = require('./_lib/pack-checkout-replacement');

function confirmation(result) {
    const paid = result.installment ? 'Première échéance confirmée.' : 'Paiement confirmé.';
    return response(200, {
        ...result, ok: true,
        message: result.pack_contract_required ? `${paid} Consulte Mon parcours → Mon contrat. Le nouveau forfait doit être signé par les deux parties avant la réservation.`
            : result.activation_status === 'active' ? `${paid} Ton nouveau pack est actif.${Number(result.carried_courses) > 0 ? ` Tes ${Number(result.carried_courses)} cours supplémentaires restants sont conservés.` : ''} Tes anciens cours et tes factures restent dans ton historique.`
            : `${paid} L’activation de ton nouveau forfait doit être vérifiée. Ne paie pas une seconde fois.`
    });
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = verifySession(getBearerToken(event), ['student']);
        await assertSessionActive(session, supabase);
        const body = parseJsonBody(event);
        if (body?.simulateLocal === true) return response(403, { ok: false, error: 'SIMULATION_DISABLED' });
        const email = String(session.email || '').trim().toLowerCase();
        if (body?.paypalOrderId) {
            const id = String(body.paypalOrderId);
            if (!orderPattern.test(id)) return response(400, { ok: false, error: 'INVALID_ORDER_ID' });
            if (!paypalEnabled() || blocksLocalLivePayment(event)) return response(503, { ok: false, error: 'PAYPAL_UNAVAILABLE' });
            return await withCheckoutLease(supabase, email, async () => {
                const purchase = await findPayPalPackOrder(supabase, id);
                if (!purchase || purchase.user_email !== email) return response(403, { ok: false, error: 'PAYMENT_OWNER_MISMATCH' });
                let order = await paypalRequest('/v2/checkout/orders/' + id);
                if (!matchesPayPalPack(order, purchase)) return response(409, { ok: false, error: 'PAYMENT_NOT_VERIFIED' });
                if (order.status === 'APPROVED' && purchase.status === 'awaiting_payment'
                    && (purchase.paypal_capture_started_at || Date.parse(purchase.expires_at) > Date.now())) {
                    const attempt = { p_order_id: purchase.id, p_email: email, p_provider_order_id: id };
                    const started = await supabase.rpc('set_paypal_pack_capture_started', { ...attempt, p_started: true });
                    if (started.error) throw started.error;
                    if (started.data !== true) return response(409, { ok: false, error: 'PAYMENT_NOT_COMPLETED' });
                    try {
                        await paypalRequest('/v2/checkout/orders/' + id + '/capture', 'POST', {}, 'capture-' + id);
                    } catch (error) {
                        if (error.paypalIssue === 'INSTRUMENT_DECLINED') {
                            const cleared = await supabase.rpc('set_paypal_pack_capture_started', { ...attempt, p_started: false });
                            if (cleared.error) throw cleared.error;
                            return response(409, { ok: false, error: 'PAYPAL_INSTRUMENT_DECLINED',
                                message: 'Le paiement a été refusé. Réessaie ou choisis un autre moyen de paiement.' });
                        }
                        if (error.paypalName !== 'UNPROCESSABLE_ENTITY') throw error;
                    }
                    order = await paypalRequest('/v2/checkout/orders/' + id);
                }
                const result = await finalizePayPalPack(supabase, order, purchase);
                return result ? confirmation(result) : response(409, { ok: false, error: 'PAYMENT_NOT_COMPLETED' });
            });
        }
        const checkoutId = String(body?.checkoutSessionId || '').trim();
        if (!/^cs_(test_|live_)?[a-zA-Z0-9_]+$/.test(checkoutId)) {
            return response(400, { ok: false, error: 'MISSING_CHECKOUT_SESSION' });
        }
        const secret = getEnv('STRIPE_SECRET_KEY');
        if (!secret) return response(503, { ok: false, error: 'STRIPE_NOT_CONFIGURED' });
        const stripe = new Stripe(secret);
        const checkout = await stripe.checkout.sessions.retrieve(checkoutId);
        const metadata = checkout.metadata || {};
        if (checkout.payment_status !== 'paid' || !['pack_purchase', 'pack_upgrade', 'pack_change'].includes(metadata.source)) {
            return response(409, { ok: false, error: 'PAYMENT_NOT_COMPLETED' });
        }
        if (String(metadata.customer_email || '').trim().toLowerCase() !== email) {
            return response(403, { ok: false, error: 'PAYMENT_OWNER_MISMATCH' });
        }
        let installmentDetails = {};
        if (metadata.pack_payment_method === 'stripe_card_installment') {
            const intent = await stripe.paymentIntents.retrieve(checkout.payment_intent);
            if (intent.status !== 'succeeded' || intent.amount_received !== checkout.amount_total
                || intent.metadata?.pack_order_id !== metadata.pack_order_id
                || intent.metadata?.pack_payment_method !== metadata.pack_payment_method) {
                return response(409, { ok: false, error: 'PAYMENT_NOT_COMPLETED' });
            }
            installmentDetails = { packPaymentMethod: metadata.pack_payment_method,
                stripeCustomerId: intent.customer, stripePaymentMethodId: intent.payment_method };
        }
        const result = await recordPackPayment(supabase, {
            source: metadata.source, orderId: metadata.pack_order_id,
            email, amount: Number(checkout.amount_total) / 100, currency: checkout.currency,
            paymentReference: String(checkout.payment_intent || ''),
            eventId: 'checkout-return:' + checkout.id, packId: metadata.new_pack || metadata.pack_id,
            expressRequestId: metadata.express_request_id, ...installmentDetails
        });
        return confirmation(result);
    } catch (error) {
        const replacementMessage = checkoutReplacementMessage(error.message);
        if (replacementMessage) return response(409, { ok: false, error: error.message, message: replacementMessage });
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('confirm-pack-upgrade:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'PACK_UPGRADE_CONFIRMATION_FAILED' });
    }
};

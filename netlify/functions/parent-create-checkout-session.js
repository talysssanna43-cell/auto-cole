const Stripe = require('stripe');
const { getBearerToken, getEnv, getSupabaseAdmin } = require('./_lib/auth');
const { getHourlyPriceCents } = require('./_lib/catalog');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { acceptedTerms, termsMetadata } = require('./_lib/legal-acceptance');
const { verifyParentAccess } = require('./_lib/parent-access');
const { getPaymentContract } = require('./_lib/payment-contract');
const { createDrivingCreditCheckout, sendCreditInvoiceIfNeeded } = require('./_lib/driving-credit');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    const body = parseJsonBody(event);
    const quantity = Number(body?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 40) return response(400, { ok: false, error: 'INVALID_QUANTITY' });
    if (!acceptedTerms(body)) return response(400, { ok: false, error: 'TERMS_ACCEPTANCE_REQUIRED' });
    const secret = getEnv('STRIPE_SECRET_KEY');
    if (!secret) return response(503, { ok: false, error: 'STRIPE_NOT_CONFIGURED' });
    try {
        const supabase = getSupabaseAdmin();
        const { access } = await verifyParentAccess(getBearerToken(event), supabase);
        if (!Array.isArray(access.scopes) || !access.scopes.includes('purchase')) return response(403, { ok: false, error: 'PURCHASE_NOT_AUTHORIZED' });
        const studentEmail = String(access.student_email || '').toLowerCase();
        const { data: user, error } = await supabase.from('users').select('transmission_type')
            .ilike('email', studentEmail.replace(/[\\%_]/g, '\\$&')).maybeSingle();
        if (error) throw error;
        if (!user || !['manual', 'auto'].includes(user.transmission_type)) return response(409, { ok: false, error: 'CONTRACT_RECONCILIATION_REQUIRED' });
        const transmission = user.transmission_type;
        const contract = await getPaymentContract(supabase, studentEmail, transmission);
        const unitAmount = getHourlyPriceCents(transmission);
        const label = `${quantity} cours de conduite - boîte ${transmission === 'auto' ? 'automatique' : 'manuelle'}`;
        const metadata = { source: 'additional_hours', customer_email: studentEmail, payer_email: access.parent_email,
            parent_access_id: access.id, hours: String(quantity), unit_price_cents: String(unitAmount), transmission, pack_id: 'heures-conduite',
            pack_label: label, ...contract, ...termsMetadata() };
        const requestedOrigin = event.headers?.origin || event.headers?.Origin || '';
        const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(requestedOrigin);
        if (local && /^sk_live_/.test(secret)) return response(409, { ok: false, error: 'LIVE_PAYMENT_IN_LOCAL_TEST' });
        const origin = local && /^sk_test_/.test(secret) ? requestedOrigin : (getEnv('URL', ['SITE_URL']) || 'https://autoecolebreteuil.com');
        const stripe = new Stripe(secret);
        const credited = await createDrivingCreditCheckout({ db: supabase, stripe, origin, parent: true, input: { request_id: body.request_id,
            email: studentEmail, quantity, unit_amount_cents: unitAmount, transmission,
            contract_id: contract.lesson_contract_id === 'legacy' ? null : contract.lesson_contract_id,
            lesson_unit_minutes: Number(contract.lesson_unit_minutes), payer_email: String(access.parent_email || '').toLowerCase(),
            parent_access_id: access.id, pack_label: label, terms_metadata: termsMetadata() } });
        if (credited) { if (credited.completed) await sendCreditInvoiceIfNeeded(supabase, credited.result); return response(200, credited); }
        const checkout = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            line_items: [{ price_data: { currency: 'eur', product_data: { name: 'Cours de conduite pour un élève Auto-École Breteuil', description: label }, unit_amount: unitAmount }, quantity }],
            mode: 'payment',
            expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
            success_url: `${origin}/espace-parent.html?parent_payment=success&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${origin}/espace-parent.html?parent_payment=cancelled`,
            customer_email: access.parent_email,
            client_reference_id: access.id,
            metadata,
            payment_intent_data: { metadata }
        });
        return response(200, { ok: true, url: checkout.url, checkout_session_id: checkout.id });
    } catch (error) {
        const frameworkFailure = require('./_lib/contract-framework-errors').contractFrameworkFailure(error);
        if (frameworkFailure) return response(409, frameworkFailure);
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'PARENT_ACCESS_REVOKED'].includes(error.message);
        if (error.message === 'CONTRACT_RECONCILIATION_REQUIRED') return response(409, { ok: false, error: error.message });
        if (/^DRIVING_CREDIT_/.test(error.message)) return response(409, { ok: false, error: error.message });
        console.error('parent-create-checkout-session:', error.message);
        return response(auth ? 401 : 500, { ok: false, error: auth ? 'AUTH_REQUIRED' : 'CHECKOUT_FAILED' });
    }
};

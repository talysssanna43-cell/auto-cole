const Stripe = require('stripe');
const { acceptedTerms, packOrderTermsParameters, packOrderTermsMetadata } = require('./_lib/legal-acceptance');
const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { getPack } = require('./_lib/pack-change');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { getInstallmentSchedule, isExpressPack, INSTALLMENT_SURCHARGE_PERCENT } = require('./_lib/catalog');
const { checkApproval } = require('./_lib/express-approval');
const { enabled: paypalEnabled, blocksLocalLivePayment, request: paypalRequest } = require('./_lib/paypal-checkout');
const { assertStudentStandardCheckoutAllowed } = require('./_lib/professional-training-contract');
const { prepareProfessionalRenewal, professionalPackCapabilities, professionalRenewalFailure } = require('./_lib/professional-pack-renewal');
const { readProfessionalOnboarding } = require('./_lib/professional-onboarding');
const { prepareReplaceableCheckout, checkoutReplacementMessage } = require('./_lib/pack-checkout-replacement');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    let intent;
    try {
        const supabase = getSupabaseAdmin();
        const session = verifySession(getBearerToken(event), ['student']);
        await assertSessionActive(session, supabase);
        const body = parseJsonBody(event);
        intent = body?.intent;
        const nextPack = getPack(body?.new_pack);
        if (!nextPack) return response(400, { ok: false, error: 'INVALID_PACK' });
        if (intent === 'review') {
            return response(409, { ok: false, error: 'PACK_MANUAL_REQUEST_REMOVED',
                message: 'Recharge ton espace élève et choisis de payer le complément ou d’acheter un nouveau forfait.' });
        }
        if (!['purchase', 'professional_contract', 'upgrade'].includes(intent)) {
            return response(400, { ok: false, error: 'PACK_INTENT_REQUIRED',
                message: 'Recharge ton espace élève pour choisir le parcours de ton nouveau forfait.' });
        }
        const email = String(session.email || '').trim().toLowerCase();
        const { data: student, error } = await supabase.from('users')
            .select('id,email,prenom,nom,forfait,lesson_unit_minutes,hours_goal,transmission_type,active_lesson_contract_id,contract_student_details')
            .ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
        if (error) throw error;
        if (!student) return response(404, { ok: false, error: 'STUDENT_NOT_FOUND' });
        const onboarding = await readProfessionalOnboarding(supabase, student, email);
        if (onboarding) return response(409, {
            ok: false, error: 'PROFESSIONAL_ONBOARDING_REQUIRED', professional_onboarding: onboarding,
            message: 'Retrouve le forfait de ton inscription et la prochaine étape dans « Mon contrat ».'
        });
        const packFramework = await professionalPackCapabilities(supabase, student, email, { evaluate: false });
        const professionalReview = packFramework.review;
        if (body.intent === 'professional_contract') {
            if (getEnv('PACK_PURCHASES_ENABLED') === 'false') return response(409, { ok: false, error: 'PACK_PURCHASES_PAUSED',
                message: 'Le renouvellement en ligne est temporairement suspendu.' });
            if (!professionalReview) return response(409, { ok: false, error: 'PROFESSIONAL_RENEWAL_REVIEW_REQUIRED',
                message: 'L’agence doit vérifier le cadre du contrat choisi. Aucun paiement n’a été créé.' });
            if (isExpressPack(nextPack.id)) {
                return response(409, { ok: false, error: 'PROFESSIONAL_RENEWAL_REVIEW_REQUIRED',
                    message: 'L’agence doit vérifier les disponibilités et les conditions du forfait Express avant de préparer le contrat de formation.' });
            }
            return response(202, await prepareProfessionalRenewal(supabase, email, nextPack));
        }
        if (['purchase','upgrade'].includes(body.intent) && !professionalReview) await assertStudentStandardCheckoutAllowed(supabase, email, student);
        if(body.intent==='upgrade'&&!professionalReview){
            return response(200,await require('./_lib/student-pack-change').createStudentPackChangeCheckout(supabase,student,email,body,event,Stripe));
        }
        if (isExpressPack(nextPack.id) && !professionalReview
            && (body.intent !== 'purchase' || !await checkApproval(supabase, body, nextPack.id, email))) {
            return response(403, { ok: false, error: 'EXPRESS_APPROVAL_REQUIRED', message: 'Le paiement Express exige une demande acceptée pour ce compte et ce pack.' });
        }
        if (professionalReview) {
            return response(409, { ok: false, error: 'PROFESSIONAL_PACK_REVIEW_REQUIRED',
                message: 'Retrouve la prochaine étape de ton dossier dans « Mon contrat ».' });
        }
        if (!nextPack.id.startsWith('tarif-')) return response(400, { ok: false, error: 'PACK_REQUIRES_AGENCY_REVIEW' });
        if (!acceptedTerms(body)) return response(400, { ok: false, error: 'TERMS_ACCEPTANCE_REQUIRED', message: 'Consulte et accepte les CGV avant de payer. Recharge la page si nécessaire.' });
        if (getEnv('PACK_PURCHASES_ENABLED') === 'false') {
            return response(409, { ok: false, error: 'PACK_PURCHASES_PAUSED',
                message: "Le renouvellement en ligne est temporairement suspendu pour verifier les anciens releves. Contactez l'agence. Aucun paiement effectue." });
        }
        const method = body.payment_method ?? 'stripe_checkout';
        if (!['stripe_checkout', 'stripe_card_installment', 'paypal'].includes(method)) {
            return response(400, { ok: false, error: 'INVALID_PAYMENT_METHOD' });
        }
        if (isExpressPack(nextPack.id) && method !== 'stripe_checkout') {
            return response(400, { ok: false, error: 'EXPRESS_PAYMENT_IN_FULL_REQUIRED' });
        }
        const baseCents = Math.round(nextPack.price * 100);
        const installment = method === 'stripe_card_installment';
        const amountCents = installment ? Math.round(baseCents * (1 + INSTALLMENT_SURCHARGE_PERCENT / 100)) : baseCents;
        const schedule = installment ? getInstallmentSchedule({
            amount: amountCents, hours: nextPack.courses, transmission: nextPack.transmission, installments: 2
        }, nextPack.id) : null;
        if (installment && (body.installmentMandate !== true || !schedule || body.installmentTotalCents !== amountCents)) {
            return response(400, { ok: false, error: 'INSTALLMENT_CONSENT_REQUIRED',
                message: 'Vérifie le total et confirme ton autorisation pour la deuxième échéance.' });
        }
        if (method === 'paypal' && (!paypalEnabled() || blocksLocalLivePayment(event) || baseCents < 3000 || baseCents > 200000)) {
            return response(503, { ok: false, error: 'PAYPAL_UNAVAILABLE', message: 'Le 4 fois PayPal est indisponible pour cet achat.' });
        }
        const secret = getEnv('STRIPE_SECRET_KEY');
        if (method !== 'paypal' && !secret) return response(503, { ok: false, error: 'STRIPE_NOT_CONFIGURED' });
        const headers = event.headers || {};
        const requestedOrigin = headers.origin || headers.Origin || '';
        const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(requestedOrigin);
        const localHost = event.localPreview === true || /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(headers.host || headers.Host || '');
        if (method !== 'paypal' && (local || localHost) && /^sk_live_/.test(secret)) {
            return response(409, { ok: false, error: 'STRIPE_LIVE_BLOCKED_ON_LOCALHOST', message: 'Paiements reels interdits en test local.' });
        }
        const eligibility = await supabase.rpc('check_pack_purchase_eligibility', { p_email: email });
        if (eligibility.error) throw eligibility.error;
        if (!eligibility.data?.ready) {
            const reason = eligibility.data?.reason;
            const message = reason === 'BASE_PACK_NOT_COMPLETED'
                ? "Ton pack initial est encore en cours. Pour changer de formule, choisis « Changer mon forfait · payer le complément »."
                : reason === 'LESSON_FORMAT_REQUIRED'
                    ? "L’agence doit confirmer le format de tes anciens cours pour conserver exactement ton solde. Aucun paiement n’a été effectué."
                    : "Le relevé contient une information à vérifier par l’agence avant l’achat. Aucun paiement n’a été effectué.";
            return response(409, { ok: false, error: 'CONTRACT_RECONCILIATION_REQUIRED', reason, message });
        }
        const carriedCourses = Number(eligibility.data.carried_courses || 0);
        if (carriedCourses > 0 && student.transmission_type !== nextPack.transmission) {
            return response(409, { ok: false, error: 'CARRYOVER_TRANSMISSION_REQUIRES_REVIEW',
                message: 'Tes cours restants sont associés à ta boîte actuelle. Choisis un forfait avec la même boîte pour les conserver.' });
        }
        // Never use an arbitrary client origin for payment return URLs.
        const origin = local && /^sk_test_/.test(secret) ? requestedOrigin
            : String(getEnv('URL', ['SITE_URL']) || 'https://autoecolebreteuil.com').replace(/\/$/, '');
        const termsParameters = packOrderTermsParameters();
        const stripe = secret && (!(local || localHost) || /^sk_test_/.test(secret)) ? new Stripe(secret) : null;
        const result = await prepareReplaceableCheckout(supabase, email, {
            kind: 'pack_purchase', packId: nextPack.id, paymentMethod: method, amountCents,
            termsSha256: termsParameters.p_terms_sha256
        }, () => supabase.rpc('prepare_pack_purchase', {
            p_email: email, p_pack_id: nextPack.id, p_pack_label: nextPack.label,
            p_amount_cents: amountCents, p_courses: nextPack.courses, p_transmission: nextPack.transmission,
            ...termsParameters,
            ...(method !== 'stripe_checkout' ? { p_payment_method: method } : {})
        }), async order => {
            if (!order?.id) throw new Error('PACK_ORDER_NOT_CREATED');
            const terms = packOrderTermsMetadata(order);
            const change = { to_pack: nextPack.id, amount_due: order.amount_cents / 100,
                carried_courses: Number(order.carried_courses ?? carriedCourses) };
            if (method === 'paypal') {
                if (order.provider_order_id) return { ok: true, orderId: order.provider_order_id, change };
                const paypalOrder = await paypalRequest('/v2/checkout/orders', 'POST', {
                    intent: 'CAPTURE',
                    purchase_units: [{
                        custom_id: order.id, description: order.pack_label,
                        amount: { currency_code: 'EUR', value: (order.amount_cents / 100).toFixed(2) }
                    }]
                }, order.id);
                const binding = await supabase.rpc('bind_pack_paypal_order', {
                    p_order_id: order.id, p_email: email, p_provider_order_id: paypalOrder.id
                });
                if (binding.error || binding.data !== true) throw binding.error || new Error('PAYPAL_PACK_ORDER_NOT_BOUND');
                return { ok: true, orderId: paypalOrder.id, change };
            }
            const metadata = { source: 'pack_purchase', pack_order_id: order.id, pack_id: nextPack.id, customer_email: email,
                ...(installment ? { pack_payment_method: method } : {}),
                ...(isExpressPack(nextPack.id) ? { express_request_id: String(body.expressRequest) } : {}), ...terms };
            const checkout = await stripe.checkout.sessions.create({
                payment_method_types: ['card'], mode: 'payment', customer_email: email,
                client_reference_id: String(student.id), metadata,
                ...(installment ? { customer_creation: 'always' } : {}),
                payment_intent_data: { metadata, ...(installment ? { setup_future_usage: 'off_session' } : {}) },
                expires_at: Math.floor(new Date(order.expires_at).getTime() / 1000),
                line_items: [{ price_data: { currency: 'eur', unit_amount: schedule?.amounts[0] ?? order.amount_cents,
                    // Preserve the published payload for retries of an existing Stripe idempotency key.
                    product_data: { name: installment ? `${order.pack_label} · échéance 1 sur 2` : order.pack_label,
                        description: installment ? `Deuxième échéance de ${(schedule.amounts[1] / 100).toFixed(2)} € le mois suivant.`
                            : "Nouveau pack. Activation apres paiement et verification du solde precedent. Historique conserve." } }, quantity: 1 }],
                success_url: origin + '/espace-eleve.html?pack_upgrade_success=true&session_id={CHECKOUT_SESSION_ID}',
                cancel_url: origin + '/espace-eleve.html?pack_upgrade_success=false'
            }, { idempotencyKey: 'pack-purchase:' + order.id });
            return { ok: true, url: checkout.url, change };
        }, { stripe, paypalRequest: paypalEnabled() && !blocksLocalLivePayment(event) ? paypalRequest : null });
        return response(200, result);
    } catch (error) {
        const replacementMessage = checkoutReplacementMessage(error.message);
        if (replacementMessage) return response(409, { ok: false, error: error.message, message: replacementMessage });
        if(intent==='upgrade'){
            const detail=require('./_lib/student-pack-change').failure(error);
            if(detail)return response(409,{ok:false,...detail});
        }
        const renewalFailure = intent === 'professional_contract' && professionalRenewalFailure(error);
        if (renewalFailure) return response(renewalFailure.status, renewalFailure.body);
        const frameworkFailure = require('./_lib/contract-framework-errors').contractFrameworkFailure(error);
        if (frameworkFailure) return response(409, frameworkFailure);
        if (['PACK_RENEWAL_NOT_READY', 'CARRYOVER_TRANSMISSION_REQUIRES_REVIEW'].includes(error.message)) {
            return response(409, { ok: false, error: error.message,
                message: 'Ton forfait a changé pendant la préparation. Recharge ton profil pour vérifier le solde et le pack choisi. Aucun paiement créé.' });
        }
        if (error.message === 'PACK_CHECKOUT_ALREADY_OPEN') return response(409, { ok: false, error: error.message,
            message: 'Un paiement est deja ouvert. Reprenez le pack choisi ou attendez son expiration avant de changer de pack. Aucun nouveau paiement cree.' });
        if (error.message === 'PACK_TERMS_ORDER_CHANGED') return response(409, { ok: false, error: error.message,
            message: 'Les CGV ont changé depuis la préparation du paiement. Reprends le paiement ouvert ou attends son expiration.' });
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 503;
        console.error('create-pack-upgrade-checkout:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'PACK_PURCHASE_UNAVAILABLE',
            message: "Aucun forfait modifie. Achat indisponible pour le moment : contactez l'agence." });
    }
};

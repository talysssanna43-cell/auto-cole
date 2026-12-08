const Stripe = require('stripe');
const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { getHourlyPriceCents, getPackDefinition, normalizeTransmission } = require('./_lib/catalog');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { getPaymentContract } = require('./_lib/payment-contract');
const { acceptedTerms, termsMetadata } = require('./_lib/legal-acceptance');
const { loadWindow, messages } = require('./_lib/exam-window');
const { createDrivingCreditCheckout, sendCreditInvoiceIfNeeded } = require('./_lib/driving-credit');

function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { message: 'Méthode non autorisée.' });

    const secret = getEnv('STRIPE_SECRET_KEY');
    if (!secret) return response(503, { message: 'Stripe n’est pas configuré côté serveur.' });

    const payload = parseJsonBody(event);
    if (!acceptedTerms(payload)) return response(400, { error: 'TERMS_ACCEPTANCE_REQUIRED', message: 'Consulte et accepte les CGV avant de payer. Recharge la page si nécessaire.' });
    const packId = String(payload?.packId || 'heures-conduite');
    const services = {
        'carte-rdv': 'Rendez-vous préalable ou pédagogique',
        'carte-accompagnement-manual': 'Accompagnement examen pratique - boîte manuelle',
        'carte-accompagnement-auto': 'Accompagnement examen pratique - boîte automatique'
    };
    const service = services[packId];
    const quantity = Number(payload?.quantity);
    const transmission = normalizeTransmission(payload?.gearboxType);
    if ((!service && packId !== 'heures-conduite') || (!service && (!Number.isInteger(quantity) || quantity < 1 || quantity > 40)) || (service && payload?.quantity != null && quantity !== 1)) {
        return response(400, { message: 'Prestation ou quantité invalide.' });
    }
    const definition = service ? getPackDefinition(packId) : null;
    if (service && !definition?.transmissions.includes(transmission)) return response(400, { message: 'Boîte incompatible avec cette prestation.' });

    try {
        const sessionUser = verifySession(getBearerToken(event), ['student']);
        const db = getSupabaseAdmin();
        await assertSessionActive(sessionUser, db);
        const customerEmail = normalizeEmail(sessionUser.email);
        if (payload.customerEmail && normalizeEmail(payload.customerEmail) !== customerEmail) {
            return response(403, { message: 'Compte de paiement incorrect.' });
        }

        if (service) await require('./_lib/professional-training-contract').assertServiceCheckoutAllowed(db, customerEmail);
        const contract = service ? {} : await getPaymentContract(db, customerEmail, transmission);
        if(!service) {
            const window=await loadWindow(db,customerEmail);
            if(window.status==='expired') return response(409,{error:window.reason,message:messages[window.reason]});
        }
        const unitLabel = contract.lesson_unit_minutes === '45' ? 'cours de 45 minutes' : 'heure(s)';
        const label = service || `${quantity} ${unitLabel} de conduite`;
        const metadata = { source: service ? 'a_la_carte' : 'additional_hours', customer_email: customerEmail, hours: String(service ? 0 : quantity), transmission,
            pack_id: packId, pack_label: label, ...contract, ...termsMetadata() };
        const unitAmount = service ? definition.amounts[0] : getHourlyPriceCents(transmission);
        const stripe = new Stripe(secret);
        const requestedOrigin = event.headers?.origin || event.headers?.Origin || '';
        const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(requestedOrigin);
        if (local && /^sk_live_/.test(secret)) return response(409, { message: 'Paiements reels interdits en test local.' });
        const origin = local && /^sk_test_/.test(secret) ? requestedOrigin : (getEnv('URL', ['SITE_URL']) || 'https://autoecolebreteuil.com');
        if (!service) {
            const credited = await createDrivingCreditCheckout({ db, stripe, origin, input: { request_id: payload.request_id, email: customerEmail,
                quantity, unit_amount_cents: unitAmount, transmission, contract_id: contract.lesson_contract_id === 'legacy' ? null : contract.lesson_contract_id,
                lesson_unit_minutes: Number(contract.lesson_unit_minutes), payer_email: customerEmail, parent_access_id: null, pack_label: label,
                terms_metadata: termsMetadata() } });
            if (credited) { if (credited.completed) await sendCreditInvoiceIfNeeded(db, credited.result); return response(200, credited); }
        }
        const checkout = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            line_items: [{
                price_data: {
                    currency: 'eur',
                    product_data: {
                        name: service || `Conduite - Boîte ${transmission === 'auto' ? 'automatique' : 'manuelle'}`,
                        description: label
                    },
                    unit_amount: unitAmount
                },
                quantity: service ? 1 : quantity
            }],
            mode: 'payment',
            success_url: `${origin}/espace-eleve.html?payment_success=true&session_id={CHECKOUT_SESSION_ID}&purchase=${service ? 'service' : 'hours'}#tab-profile`,
            cancel_url: `${origin}/espace-eleve.html?payment_success=false&purchase=${service ? 'service' : 'hours'}#tab-profile`,
            customer_email: customerEmail,
            client_reference_id: customerEmail,
            metadata,
            payment_intent_data: { metadata }
        });
        return response(200, { url: checkout.url, checkout_session_id: checkout.id });
    } catch (error) {
        const frameworkFailure = require('./_lib/contract-framework-errors').contractFrameworkFailure(error);
        if (frameworkFailure) return response(409, frameworkFailure);
        const status = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED'].includes(error.message) ? 401
            : /^DRIVING_CREDIT_|^CONTRACT_RECONCILIATION_REQUIRED$/.test(error.message) ? 409 : 500;
        console.error('create-checkout-session:', error.message);
        return response(status, { error: status === 409 ? error.message : undefined, message: status === 401 ? 'Reconnecte-toi avant de payer.'
            : error.message === 'DRIVING_CREDIT_REQUIRES_REVIEW' ? 'Ton avoir reste réservé pour cet achat. Contacte l’agence pour vérifier la session de paiement.'
            : status === 409 ? 'Ton achat avec avoir doit être actualisé. Recharge ton espace avant de réessayer.' : 'Création de la session impossible.' });
    }
};

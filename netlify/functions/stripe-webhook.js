const Stripe = require('stripe');
const { getEnv } = require('./_lib/auth');
const { processSuccessfulPayment } = require('./_lib/payment-processing');
const { getSupabaseAdmin } = require('./_lib/auth');
const { recordPackPayment } = require('./_lib/pack-purchase');
const { settleVerifiedCreditPayment, releaseExpiredCreditCheckout, sendCreditInvoiceIfNeeded } = require('./_lib/driving-credit');
const { SOURCE: PROFESSIONAL_CONTRACT_SOURCE, processContractStripeEvent } = require('./_lib/professional-contract-stripe');
const { SOURCE: CLASSIC_SWITCH_SOURCE, handleStripeEvent: handleClassicSwitchStripeEvent } = require('./_lib/classic-contract-switch');

function metadataPayment(event) {
    if (event.type === 'payment_intent.succeeded') {
        const intent = event.data.object;
        return {
            eventId: event.id,
            paymentReference: intent.id,
            email: intent.metadata.customer_email || intent.receipt_email,
            amount: intent.amount_received / 100,
            source: intent.metadata.source || 'registration',
            currency: intent.currency,
            orderId: intent.metadata.pack_order_id,
            packPaymentMethod: intent.metadata.pack_payment_method,
            expressRequestId: intent.metadata.express_request_id,
            contractId: intent.metadata.lesson_contract_id,
            lessonUnitMinutes: intent.metadata.lesson_unit_minutes,
            packId: intent.metadata.pack_id,
            packLabel: intent.metadata.pack_label,
            hours: Number(intent.metadata.hours || 0),
            transmission: intent.metadata.transmission,
            installments: Number(intent.metadata.installments_count || 0) || null,
            planReference: intent.metadata.installment_plan_reference,
            installmentNumber: Number(intent.metadata.installment_number || 0),
            stripeCustomerId: String(intent.customer || ''),
            stripePaymentMethodId: String(intent.payment_method || ''),
            studentName: intent.metadata.student_name,
            paymentMethod: intent.metadata.installments_count
                ? `stripe_card_installment_${intent.metadata.installment_number || '1'}_of_${intent.metadata.installments_count}`
                : 'stripe_card'
        };
    }

    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
        const session = event.data.object;
        if (session.payment_status !== 'paid') return null;
        // The PaymentIntent event carries the card and customer for the second charge.
        if (session.metadata?.source === 'pack_purchase' && session.metadata.pack_payment_method === 'stripe_card_installment') return null;
        return {
            eventId: event.id,
            paymentReference: String(session.payment_intent || session.id),
            email: session.metadata?.customer_email || session.customer_details?.email || session.customer_email,
            amount: session.amount_total / 100,
            source: session.metadata?.source || 'additional_hours',
            currency: session.currency,
            orderId: session.metadata?.pack_order_id,
            expressRequestId: session.metadata?.express_request_id,
            contractId: session.metadata?.lesson_contract_id,
            lessonUnitMinutes: session.metadata?.lesson_unit_minutes,
            packId: session.metadata?.pack_id || 'heures-conduite',
            packLabel: session.metadata?.pack_label || 'Heures de conduite',
            hours: Number(session.metadata?.hours || 0),
            transmission: session.metadata?.transmission,
            studentName: session.customer_details?.name || '',
            paymentMethod: 'stripe_checkout'
        };
    }

    return null;
}

exports.handler = async (event) => {
    const stripeSecret = getEnv('STRIPE_SECRET_KEY');
    const webhookSecret = getEnv('STRIPE_WEBHOOK_SECRET');
    if (!stripeSecret || !webhookSecret) {
        return { statusCode: 503, body: JSON.stringify({ error: 'STRIPE_WEBHOOK_NOT_CONFIGURED' }) };
    }

    let stripeEvent;
    let stripe;
    try {
        stripe = new Stripe(stripeSecret);
        const signature = event.headers?.['stripe-signature'] || event.headers?.['Stripe-Signature'];
        const payload = event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body;
        stripeEvent = stripe.webhooks.constructEvent(payload, signature, webhookSecret);
    } catch (error) {
        console.error('stripe-webhook signature:', error.message);
        return { statusCode: 400, body: JSON.stringify({ error: 'INVALID_SIGNATURE' }) };
    }

    const source = stripeEvent.data.object.metadata?.source;
    if (source === CLASSIC_SWITCH_SOURCE) {
        try {
            const result = await handleClassicSwitchStripeEvent(getSupabaseAdmin(), stripe, stripeEvent);
            return { statusCode: 200, body: JSON.stringify({ received: true, result }) };
        } catch (error) {
            console.error('stripe-webhook classic contract balance:', error.code || error.type || error.message);
            return { statusCode: 500, body: JSON.stringify({ error: 'CLASSIC_SWITCH_PAYMENT_PROCESSING_FAILED' }) };
        }
    }

    if (source === PROFESSIONAL_CONTRACT_SOURCE) {
        try {
            const result = await processContractStripeEvent(getSupabaseAdmin(), stripe, stripeEvent);
            return { statusCode: 200, body: JSON.stringify({ received: true, result }) };
        } catch (error) {
            console.error('stripe-webhook professional installment:', error.code || error.type || error.message);
            return { statusCode: 500, body: JSON.stringify({ error: 'CONTRACT_PAYMENT_PROCESSING_FAILED' }) };
        }
    }

    if (stripeEvent.type === 'checkout.session.expired' && stripeEvent.data.object.metadata?.source === 'driving_credit_topup') {
        try {
            const result = await releaseExpiredCreditCheckout(getSupabaseAdmin(), stripeEvent.data.object);
            return { statusCode: 200, body: JSON.stringify({ received: true, result }) };
        } catch (error) {
            console.error('stripe-webhook credit expiration:', error.message);
            return { statusCode: 500, body: JSON.stringify({ error: 'CREDIT_RELEASE_FAILED' }) };
        }
    }
    const payment = metadataPayment(stripeEvent);
    if (!payment) return { statusCode: 200, body: JSON.stringify({ received: true, ignored: true }) };

    try {
        if (payment.source === 'driving_credit_topup') {
            const object = stripeEvent.data.object;
            const isIntent = stripeEvent.type === 'payment_intent.succeeded';
            const result = await settleVerifiedCreditPayment(getSupabaseAdmin(), { orderId: object.metadata.driving_credit_order_id,
                metadata: object.metadata, email: payment.email, currency: payment.currency,
                amountCents: isIntent ? object.amount_received : object.amount_total, paymentReference: payment.paymentReference,
                checkoutId: isIntent ? null : object.id, checkoutExpiresAt: isIntent ? null : object.expires_at, eventId: stripeEvent.id });
            await sendCreditInvoiceIfNeeded(getSupabaseAdmin(), result);
            return { statusCode: 200, body: JSON.stringify({ received: true, result }) };
        }
        const result = ['pack_purchase', 'pack_upgrade', 'pack_change'].includes(payment.source)
            ? await recordPackPayment(getSupabaseAdmin(), payment)
            : await processSuccessfulPayment(payment);
        return { statusCode: 200, body: JSON.stringify({ received: true, result }) };
    } catch (error) {
        if (error.code === 'REGISTRATION_SUPERSEDED') return { statusCode: 200, body: JSON.stringify({ received: true, reviewRequired: true }) };
        console.error('stripe-webhook processing:', error.message);
        return { statusCode: 500, body: JSON.stringify({ error: 'PAYMENT_PROCESSING_FAILED' }) };
    }
};

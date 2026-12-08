const { createStudentRequest } = require('./student-requests');
const { packContractRpc } = require('./pack-contract-rpc');

async function recordPackPayment(supabase, payment) {
    const email = String(payment.email || '').trim().toLowerCase();
    const cents = Math.round(Number(payment.amount) * 100);
    const paypal = payment.paymentMethod === 'paypal' && payment.source === 'pack_purchase';
    const referencePattern = paypal ? /^paypal_[A-Z0-9]{10,25}$/ : /^pi_[a-zA-Z0-9]+$/;
    if (!email || !referencePattern.test(payment.paymentReference || '') ||
        !Number.isSafeInteger(cents) || cents <= 0 || payment.currency !== 'eur') {
        throw new Error('INVALID_PACK_PAYMENT');
    }
    if (payment.source === 'pack_purchase') {
        if (!/^[0-9a-f-]{36}$/i.test(payment.orderId || '')) throw new Error('INVALID_PACK_ORDER');
        const { data, error } = await supabase.rpc('record_paid_pack_purchase', {
            p_order_id: payment.orderId, p_email: email,
            p_payment_reference: payment.paymentReference,
            p_event_id: payment.eventId || '', p_amount_cents: cents, p_currency: payment.currency,
            ...(payment.packPaymentMethod === 'stripe_card_installment' ? {
                p_stripe_customer: payment.stripeCustomerId || null,
                p_stripe_payment_method: payment.stripePaymentMethodId || null
            } : {})
        });
        if (error) throw error;
        if (!data?.ok) throw new Error('PACK_PAYMENT_NOT_RECORDED');
        const activation = await packContractRpc(supabase, 'activate_paid_pack_purchase', { p_order_id: payment.orderId, p_email: email });
        if (activation.error) throw activation.error;
        if (!activation.data?.ok || !['active','pending_review'].includes(activation.data.activation_status)) throw new Error('ACTIVATION_NOT_CONFIRMED');
        await require('./express-approval').markApprovalPaid(supabase, payment.expressRequestId, payment.packId, email, payment.paymentReference);
        return { ...data, ...activation.data, ...(payment.packPaymentMethod === 'stripe_card_installment' ? { installment: true } : {}) };
    }
    if(payment.source==='pack_change'){
        if(!/^[0-9a-f-]{36}$/i.test(payment.orderId||''))throw Error('INVALID_PACK_ORDER');
        const {data,error}=await supabase.rpc('record_paid_student_pack_change',{p_order_id:payment.orderId,p_email:email,p_reference:payment.paymentReference,p_amount_cents:cents,p_currency:payment.currency,p_event_id:payment.eventId||''});
        if(error)throw error;if(!data?.ok)throw Error('PACK_PAYMENT_NOT_RECORDED');
        if(data.activation_status==='pending_review')await createStudentRequest({supabase,session:{email},category:'pack_change',subject:'Complément payé — vérification du relevé',message:'Le paiement est confirmé. Le relevé a changé pendant le paiement : vérifier le changement avant activation. Aucun historique remplacé.',metadata:{payment_reference:payment.paymentReference,amount_paid:cents/100,order_id:payment.orderId,activation_status:'pending_review'},sourceReference:'pack-payment:'+payment.paymentReference});
        return data;
    }
    // Old difference-price checkouts never authorize replacing a contract or
    // reinterpreting historical driving hours. Keep the verified payment for review.
    if (payment.source !== 'pack_upgrade') throw new Error('INVALID_PACK_PAYMENT_SOURCE');
    const result = await createStudentRequest({
        supabase, session: { email }, category: 'pack_change',
        subject: 'Complement paye - rapprochement du forfait requis',
        message: `Paiement Stripe confirme : ${(cents / 100).toFixed(2)} EUR. Ancien lien de changement de formule. Verifier le contrat et le releve avant toute activation. Aucun solde ni forfait modifie.`,
        metadata: {
            payment_status: 'paid', activation_status: 'pending_review',
            payment_reference: payment.paymentReference, amount_paid: cents / 100,
            to_pack: String(payment.packId || ''), legacy_checkout: true
        },
        sourceReference: `pack-payment:${payment.paymentReference}`
    });
    return { ok: true, activation_status: 'pending_review', request: result.ticket };
}

module.exports = { recordPackPayment };

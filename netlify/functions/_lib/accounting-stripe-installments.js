const Stripe = require('stripe');
const { getEnv } = require('./auth');

const intentPattern = /^pi_[a-zA-Z0-9_]+$/;
const firstSources = new Set(['registration', 'pack_purchase']);
const linkCache = new Map();
const normalizeEmail = email => String(email || '').trim().toLowerCase();

function ledgerCharge(row) {
    const amountCents = Math.round(Number(row.amount) * 100);
    const date = Date.parse(row.created_at);
    if (!intentPattern.test(row.payment_reference) || !Number.isSafeInteger(amountCents)
        || amountCents <= 0 || !Number.isFinite(date)) return null;
    return { reference: row.payment_reference, owner: normalizeEmail(row.user_email), amountCents, date: new Date(date).toISOString() };
}

function linkFromMetadata(metadata) {
    const planReference = metadata?.installment_plan_reference;
    const number = Number(metadata?.installment_number);
    return intentPattern.test(planReference) && Number.isInteger(number) && number >= 2 ? { planReference, number } : null;
}

function reconcileInstallmentCharges(plans, ledger, links, { start, cutoff, current }) {
    const byReference = new Map();
    for (const plan of plans) {
        const totalCents = Number(plan.total_amount_cents);
        const installmentCount = Number(plan.installment_count);
        const created = Date.parse(plan.created_at);
        const owner = normalizeEmail(plan.user_email);
        if (!intentPattern.test(plan.initial_payment_intent_id) || !Number.isSafeInteger(totalCents) || totalCents <= 0
            || ![2, 3].includes(installmentCount) || !owner || !Number.isFinite(created) || created >= cutoff) continue;
        byReference.set(plan.initial_payment_intent_id, {
            plan, totalCents, installmentCount, owner, charges: []
        });
    }

    const unlinked = [];
    const seen = new Set();
    for (const entry of ledger) {
        const charge = ledgerCharge(entry);
        if (!charge || seen.has(charge.reference) || Date.parse(charge.date) >= cutoff) continue;
        seen.add(charge.reference);
        const first = byReference.get(charge.reference);
        const link = first && firstSources.has(entry.source)
            ? { planReference: charge.reference, number: 1 }
            : entry.source === 'installment_payment' ? links.get(charge.reference) : null;
        const ownerPlan = link ? byReference.get(link.planReference) : null;
        if (ownerPlan && charge.owner === ownerPlan.owner && link.number <= ownerPlan.installmentCount) {
            ownerPlan.charges.push({ ...charge, number: link.number });
        } else if (entry.source === 'installment_payment') {
            unlinked.push(charge);
        }
    }

    const latestUnlinkedByOwner = new Map();
    for (const charge of unlinked) {
        const date = Date.parse(charge.date);
        latestUnlinkedByOwner.set(charge.owner, Math.max(latestUnlinkedByOwner.get(charge.owner) ?? -Infinity, date));
    }
    const rows = [];
    for (const { plan, owner, totalCents, installmentCount, charges } of byReference.values()) {
        const receivedCents = charges.reduce((sum, charge) => sum + charge.amountCents, 0);
        const created = Date.parse(plan.created_at);
        const createdInPeriod = created >= start;
        const collectedInPeriodCents = charges.filter(charge => Date.parse(charge.date) >= start)
            .reduce((sum, charge) => sum + charge.amountCents, 0);
        const knownReceipts = new Set(charges.map(charge => charge.number));
        const unconfirmed = knownReceipts.size === 0;
        const stateKnownAtCutoff = current || Date.parse(plan.updated_at) < cutoff;
        const cancelled = stateKnownAtCutoff && plan.status === 'cancelled';
        const processingFailed = stateKnownAtCutoff && receivedCents < totalCents
            && String(plan.last_error || '').startsWith('PROCESSING_FAILED:');
        const hasRecordedActivity = stateKnownAtCutoff && (
            Number(plan.paid_installments) > 0 || ['active', 'past_due', 'completed'].includes(plan.status)
        );

        const expectedAmounts = plan.installment_amounts_cents || [];
        const discrepancies = processingFailed || charges.length !== knownReceipts.size
            || (!knownReceipts.has(1) && (!unconfirmed || hasRecordedActivity))
            || charges.some(charge => expectedAmounts[charge.number - 1] != null
                && Number(expectedAmounts[charge.number - 1]) !== charge.amountCents)
            || (receivedCents >= totalCents && (receivedCents !== totalCents || knownReceipts.size !== installmentCount))
            || (stateKnownAtCutoff && Number(plan.paid_installments) > knownReceipts.size)
            || (!unconfirmed && receivedCents < totalCents && latestUnlinkedByOwner.get(owner) >= created);
        const balanceCents = discrepancies || unconfirmed || cancelled ? null : Math.max(0, totalCents - receivedCents);
        const status = cancelled ? 'cancelled' : discrepancies ? 'review' : unconfirmed ? 'unconfirmed'
            : balanceCents === 0 ? 'paid' : current && (plan.status === 'past_due' || Date.parse(plan.next_charge_at) < cutoff)
                ? 'overdue' : 'open';
        if (!createdInPeriod && !collectedInPeriodCents && status !== 'review' && !(balanceCents > 0)) continue;

        rows.push({
            reference: plan.initial_payment_intent_id,
            customer: owner,
            pack: plan.pack_label || plan.pack_id,
            totalCents,
            receivedCents,
            collectedInPeriodCents,
            balanceCents,
            installmentCount,
            status,
            nextChargeAt: current && ['open', 'overdue'].includes(status) ? plan.next_charge_at : null,
            charges: charges.sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference))
                .map(({ owner: _owner, ...charge }) => charge)
        });
    }
    rows.sort((a, b) => a.status.localeCompare(b.status) || b.collectedInPeriodCents - a.collectedInPeriodCents);
    const unlinkedInPeriod = unlinked.filter(charge => Date.parse(charge.date) >= start);
    const collectedInPeriodCents = rows.reduce((sum, plan) => sum + plan.collectedInPeriodCents, 0)
        + unlinkedInPeriod.reduce((sum, charge) => sum + charge.amountCents, 0);
    return {
        asOf: new Date(cutoff).toISOString(),
        collectedInPeriodCents,
        outstandingCents: rows.reduce((sum, plan) => sum + (plan.balanceCents || 0), 0),
        reviewCount: rows.filter(plan => plan.status === 'review').length,
        rows,
        unlinkedCharges: unlinkedInPeriod
    };
}

async function loadInBatches(values, load) {
    const results = [];
    for (let offset = 0; offset < values.length; offset += 100) {
        results.push(...await load(values.slice(offset, offset + 100)));
    }
    return results;
}

async function completeLegacyLinks(entries, links) {
    const missing = [];
    for (const entry of entries) {
        const charge = ledgerCharge(entry);
        if (!charge || links.has(charge.reference)) continue;
        const key = charge.reference;
        const cached = linkCache.get(key);
        if (cached && cached.expiresAt > Date.now() && cached.owner === charge.owner && cached.amountCents === charge.amountCents) {
            links.set(key, cached.link);
        } else {
            missing.push(charge);
        }
    }
    const secret = getEnv('STRIPE_SECRET_KEY');
    if (!secret || !missing.length) return;
    const stripe = new Stripe(secret, { timeout: 1200, maxNetworkRetries: 0 });
    const bounded = missing.slice(0, 24);
    for (let offset = 0; offset < bounded.length; offset += 6) {
        await Promise.all(bounded.slice(offset, offset + 6).map(async charge => {
            try {
                const intent = await stripe.paymentIntents.retrieve(charge.reference);
                const link = linkFromMetadata(intent.metadata);
                if (intent.id !== charge.reference || intent.status !== 'succeeded' || intent.currency !== 'eur'
                    || intent.amount_received !== charge.amountCents || intent.metadata?.source !== 'installment_payment'
                    || normalizeEmail(intent.metadata?.customer_email) !== charge.owner || !link) return;
                if (linkCache.size >= 250) linkCache.delete(linkCache.keys().next().value);
                linkCache.set(charge.reference, { ...charge, link, expiresAt: Date.now() + 60 * 60 * 1000 });
                links.set(charge.reference, link);
            } catch (_) {
                // The verified charge stays visible, with the plan linkage unresolved.
            }
        }));
    }
}

async function loadStripeInstallmentTracking(db, fetchAll, start, end, now) {
    const cutoff = Math.min(end.getTime(), now.getTime());
    const asOf = new Date(cutoff).toISOString();
    const plans = await fetchAll(() => db.from('installment_plans')
        .select('initial_payment_intent_id,user_email,pack_id,pack_label,total_amount_cents,installment_count,installment_amounts_cents,paid_installments,next_charge_at,status,last_error,created_at,updated_at')
        .lt('created_at', asOf).order('created_at').order('id'));
    const ledgerFields = 'payment_reference,user_email,amount,source,created_at';
    const [first, subsequent] = await Promise.all([
        loadInBatches(plans.map(plan => plan.initial_payment_intent_id), references =>
            fetchAll(() => db.from('stripe_payment_ledger').select(ledgerFields)
                .in('payment_reference', references).lt('created_at', asOf).order('payment_reference'))),
        fetchAll(() => db.from('stripe_payment_ledger').select(ledgerFields)
            .eq('source', 'installment_payment').lt('created_at', asOf).order('created_at', { ascending: false }).order('payment_reference'))
    ]);
    if (plans.length >= 10000 || subsequent.length >= 10000) throw new Error('INSTALLMENT_HISTORY_LIMIT_REACHED');
    const receipts = await loadInBatches(subsequent.map(row => row.payment_reference), references =>
        fetchAll(() => db.from('payments').select('stripe_payment_intent_id,metadata')
            .in('stripe_payment_intent_id', references).order('stripe_payment_intent_id')));
    const links = new Map();
    for (const receipt of receipts) {
        const link = linkFromMetadata(receipt.metadata);
        if (link) links.set(receipt.stripe_payment_intent_id, link);
    }
    await completeLegacyLinks(subsequent, links);
    return reconcileInstallmentCharges(plans, [...first, ...subsequent], links, { start: start.getTime(), cutoff, current: cutoff === now.getTime() });
}

module.exports = { loadStripeInstallmentTracking, reconcileInstallmentCharges };

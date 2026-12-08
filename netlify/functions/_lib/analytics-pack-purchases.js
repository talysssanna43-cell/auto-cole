const { createHash } = require('node:crypto');
const { buildPackDetail } = require('./analytics-pack-details');
const { needsPaymentEvidence } = require('./invoice-access');

const FAMILIES = new Set(['chill', 'premium', 'accelere', 'express', 'aac', 'supervisee',
    'aac-accelere', 'supervisee-accelere', 'second-chance']);
const PAID = new Set(['paid', 'completed', 'succeeded']);
const SOURCES = new Set(['registration', 'pack_purchase', 'admin_pack_renewal']);
const TOPUPS = new Set(['student_pack', 'additional_hours', 'contract_topup_review', 'driving_credit_topup']);
const BAD = new Set(['failed', 'refunded', 'cancelled', 'canceled', 'refused']);
const parisDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
});
const norm = value => String(value || '').trim().toLowerCase();
const packName = value => norm(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const opaqueId = value => 'pack-purchase:' + createHash('sha256').update(value).digest('hex').slice(0, 24);
const list = value => Array.isArray(value) ? value.filter(row => row && typeof row === 'object') : [];
const reference = row => String(row.stripe_payment_intent_id || row.payment_reference || row.payment_id || '').trim();
const owner = row => norm(row.user_email || row.customer_email);
const metadata = row => row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
const amount = row => Number(row.amount_eur ?? row.amount_paid ?? row.amount ?? 0);
const positive = row => Number.isFinite(amount(row)) && amount(row) > 0;
const approved = row => ['approved', 'accepted', 'confirmed'].includes(norm(row.status));
const agencyInstallmentInvoice = row => /^agency_cash_installment_[12]$/.test(row.invoice_kind || '');

function agencyInstallmentSaleCents(row) {
    const info = metadata(row);
    const planId = String(info.agency_cash_installment_id || '');
    const paidCents = Math.round(amount(row) * 100);
    const total = info.installment_plan_total_cents;
    const method = norm(row.payment_method);
    return ['cash', 'cheque', 'virement'].includes(method)
        && PAID.has(norm(row.payment_status)) && Number(row.installments_count) === 2
        && ['registration', 'admin_pack_renewal'].includes(info.source) && info.installment_number === 1
        && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(planId)
        && row.payment_id === `${method}:installment:${planId}:1`
        && Number.isSafeInteger(total) && total > paidCents && paidCents > 0 ? total : null;
}

function dateOf(row, kind) {
    const value = kind === 'order' ? row.paid_at
        : kind === 'invoice' ? row.payment_date || row.created_at : row.created_at;
    const date = new Date(value || 'invalid');
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function descriptor(row, kind) {
    return {
        pack: packName(row.pack || row.pack_id || row.forfait),
        hours_purchased: kind === 'order' ? row.courses : row.hours_purchased,
        lesson_unit_minutes: row.lesson_unit_minutes,
        transmission_type: row.transmission_type || row.transmission
    };
}

function isDrivingPack(row, kind, includeDrivingAm) {
    const record = descriptor(row, kind), detail = buildPackDetail(record);
    if (FAMILIES.has(detail.family) && ['manual', 'auto'].includes(detail.category)) return true;
    if (includeDrivingAm && detail.family === 'am' && detail.volume && ['courses', 'hours'].includes(detail.unit)) return true;
    // A verified order may name a retired pack absent from today's catalogue.
    // Standalone services and non-driving products remain outside this graph.
    return kind === 'order' && record.pack && detail.family === 'unknown'
        && !/^(?:code|am|young|heures?-conduite|carte-|heure-|ajout|solde|balance|evaluation|rdv|accompagnement)/.test(record.pack.replace(/^tarif-/, ''));
}

function dayIdentity(row, kind) {
    const email = owner(row), pack = descriptor(row, kind).pack, date = dateOf(row, kind);
    if (!email || !pack || !date) return null;
    return JSON.stringify([email, pack, parisDate.format(new Date(date))]);
}

function legacyKey(row, kind) {
    const identity = dayIdentity(row, kind);
    const cents = Math.round(amount(row) * 100);
    if (!identity || !Number.isSafeInteger(cents)) return null;
    // The date and recorded amount are part of the identity. A later renewal,
    // a different provider reference, or two positive recorded amounts remain
    // distinct. Zero means the registration did not record an amount.
    return JSON.stringify([identity, positive(row) ? cents : null]);
}

function sameLegacyIdentity(a, aKind, b, bKind) {
    const identity = dayIdentity(a, aKind);
    if (!identity || identity !== dayIdentity(b, bKind)) return false;
    return !positive(a) || !positive(b) || legacyKey(a, aKind) === legacyKey(b, bKind);
}

function isLaterInstallment(row, plans) {
    const info = metadata(row), ref = reference(row);
    const initial = plans.some(plan => plan.initial_payment_intent_id === ref);
    const number = Number(info.installment_number || row.installment_number || 0);
    const method = packName(row.payment_method);
    const match = method.match(/installment[_ -](\d+)[_ -]of[_ -]\d+/);
    if (number > 1 || (match && Number(match[1]) > 1)) return true;
    const planReference = info.installment_plan_reference || info.plan_reference;
    if (planReference && ref && planReference !== ref) return true;
    return /installment|echeance/.test(method) && !initial && number !== 1 && !(match && Number(match[1]) === 1);
}

/**
 * Build purchase events from complete context, then apply the requested range.
 * Payment collections and invoice documents are evidence for an event, not
 * additional events. Internal matching keys never leave this helper.
 */
function buildPackPurchases(input = {}) {
    const drivingPack = (row, kind) => isDrivingPack(row, kind, input.includeDrivingAm === true);
    const notifications = list(input.notifications), receipts = list(input.receipts);
    const invoices = list(input.invoices), orders = list(input.orders);
    const ledger = list(input.ledger), plans = list(input.plans);
    const start = input.start == null ? -Infinity : Date.parse(input.start);
    const end = input.end == null ? Infinity : Date.parse(input.end);
    const inRange = date => date && Date.parse(date) >= start && Date.parse(date) < end;
    const summary = { total: 0, changes: 0, missing_evidence: 0, missing_identity: 0,
        ambiguous: 0, deduplicated: 0, exclusions: {
            non_pack: 0, unsuccessful: 0, installments: 0, topups: 0, amendments: 0
        }, evidence: {}, warnings: [] };
    const warningKeys = new Set(), changes = new Set();
    function warn(row, kind, reason) {
        const date = dateOf(row, kind);
        if (date && !inRange(date)) return;
        const key = `${kind}:${row.id || reference(row) || legacyKey(row, kind) || date}:${reason}`;
        if (warningKeys.has(key)) return;
        warningKeys.add(key);
        summary[reason === 'ambiguous_legacy_identity' ? 'ambiguous' : reason]++;
        summary.warnings.push({ created_at: date, reason });
    }
    function exclude(row, kind, reason) {
        if (inRange(dateOf(row, kind))) summary.exclusions[reason]++;
    }
    function amendment(row, kind) {
        if (norm(metadata(row).source) !== 'admin_pack_amendment' && row.invoice_kind !== 'pack_amendment') return false;
        exclude(row, kind, 'amendments');
        if (inRange(dateOf(row, kind))) changes.add(String(metadata(row).operation_id || row.admin_operation_id || reference(row) || row.id));
        return true;
    }

    const blocked = new Set();
    for (const row of receipts) {
        const source = norm(metadata(row).source), ref = reference(row);
        if (ref && (BAD.has(norm(row.payment_status)) || TOPUPS.has(source)
            || ['installment_payment', 'admin_pack_amendment'].includes(source) || isLaterInstallment(row, plans))) blocked.add(ref);
    }
    for (const row of ledger) {
        if (reference(row) && (TOPUPS.has(norm(row.source))
            || ['installment_payment', 'admin_pack_amendment'].includes(norm(row.source)))) blocked.add(reference(row));
    }
    for (const row of invoices) if (row.invoice_kind === 'pack_amendment' && reference(row)) blocked.add(reference(row));

    const context = [...notifications.map(row => ({ row, kind: 'notification' })),
        ...invoices.map(row => ({ row, kind: 'invoice' }))];
    function matchingContext(row, kind) {
        const ref = reference(row), key = legacyKey(row, kind), pack = descriptor(row, kind).pack;
        const matches = context.filter(item => {
            if (owner(row) && owner(item.row) && owner(row) !== owner(item.row)) return false;
            const itemPack = descriptor(item.row, item.kind).pack;
            if (pack && itemPack && pack !== itemPack) return false;
            const otherRef = reference(item.row);
            if (ref && otherRef) return ref === otherRef;
            return key && sameLegacyIdentity(row, kind, item.row, item.kind);
        });
        const explicitRefs = new Set(matches.map(item => reference(item.row)).filter(Boolean));
        if (key) for (const item of [...receipts, ...notifications]) {
            if (sameLegacyIdentity(row, kind, item, item.pack_id ? 'receipt' : 'notification') && reference(item)) explicitRefs.add(reference(item));
        }
        // A missing reference cannot be assigned to one of multiple payments.
        if (explicitRefs.size > 1) return matches.filter(item => ref && reference(item.row) === ref);
        if (!positive(row) && !ref) {
            const pricedIdentities = new Set(matches.filter(item => positive(item.row)).map(item => legacyKey(item.row, item.kind)));
            if (pricedIdentities.size > 1) return matches.filter(item => !positive(item.row) && !reference(item.row));
        }
        return matches;
    }

    const candidates = [];
    function add(row, kind, evidence, priority, related = matchingContext(row, kind)) {
        const record = descriptor(row, kind);
        for (const item of related) {
            if (item.row.invoice_kind === 'pack_amendment') continue;
            const extra = descriptor(item.row, item.kind);
            if (record.pack && extra.pack && record.pack !== extra.pack) continue;
            for (const field of ['pack', 'hours_purchased', 'lesson_unit_minutes', 'transmission_type']) {
                if (field === 'hours_purchased') {
                    const known = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= 1000;
                    if (!known(record[field]) && known(extra[field])) record[field] = extra[field];
                } else if (field === 'lesson_unit_minutes') {
                    const missing = record[field] == null || record[field] === ''
                        || !Number.isFinite(Number(record[field])) || Number(record[field]) <= 0;
                    if (missing && [45, 60, 120].includes(Number(extra[field]))) record[field] = extra[field];
                } else if (record[field] == null || record[field] === '') record[field] = extra[field];
            }
        }
        const date = dateOf(row, kind);
        if (!date) { warn(row, kind, 'missing_identity'); return; }
        const tags = [];
        const ref = reference(row);
        if (ref) tags.push('reference:' + ref);
        if (row.id) tags.push(`${kind}:${row.id}`);
        if (kind === 'order') tags.push('order:' + row.id);
        if (metadata(row).order_id) tags.push('order:' + metadata(row).order_id);
        if (metadata(row).invoice_id) tags.push('invoice:' + metadata(row).invoice_id);
        for (const item of related) {
            // Context without a reference can enrich metadata. Its record ID
            // must not join two distinct provider references before the unique
            // legacy identity check below.
            if (ref && reference(item.row) !== ref) continue;
            // A record with no amount is joined after checking how many
            // purchases share this day, instead of connecting priced records.
            if (positive(row) && !positive(item.row) && !reference(item.row)) continue;
            if (item.row.id) tags.push(`${item.kind}:${item.row.id}`);
            if (reference(item.row)) tags.push('reference:' + reference(item.row));
        }
        const key = legacyKey(row, kind);
        if (!tags.length && !key) { warn(row, kind, 'missing_identity'); return; }
        candidates.push({ row, kind, record, date, evidence, priority, tags, key,
            dayIdentity: dayIdentity(row, kind), missingAmount: !positive(row), explicit: !!ref });
    }

    for (const row of orders) {
        if (!['paid_pending_review', 'active'].includes(norm(row.status)) || !reference(row) || !row.paid_at
            || blocked.has(reference(row))) {
            exclude(row, 'order', 'unsuccessful'); continue;
        }
        if (!drivingPack(row, 'order')) { exclude(row, 'order', 'non_pack'); continue; }
        add(row, 'order', 'paid_order', 0);
    }
    const orderReferences = new Set(candidates.flatMap(item => item.tags));
    for (const row of receipts) {
        if (amendment(row, 'receipt')) continue;
        const source = norm(metadata(row).source), ref = reference(row);
        if (TOPUPS.has(source)) { exclude(row, 'receipt', 'topups'); continue; }
        if (source === 'installment_payment' || isLaterInstallment(row, plans)) { exclude(row, 'receipt', 'installments'); continue; }
        if (!drivingPack(row, 'receipt')) { exclude(row, 'receipt', 'non_pack'); continue; }
        if (!positive(row) || (row.currency && norm(row.currency) !== 'eur') || BAD.has(norm(row.payment_status))) {
            exclude(row, 'receipt', 'unsuccessful'); continue;
        }
        const related = matchingContext(row, 'receipt');
        const linkedLedger = ledger.some(item => reference(item) === ref && ref && positive(item)
            && (!owner(item) || !owner(row) || owner(item) === owner(row)) && amount(item) === amount(row)
            && !TOPUPS.has(norm(item.source)) && !['installment_payment', 'admin_pack_amendment'].includes(norm(item.source)));
        const supportedLegacy = related.some(item => item.kind === 'notification'
            ? approved(item.row) && positive(item.row) && !blocked.has(reference(item.row))
            : positive(item.row) && amount(item.row) === amount(row) && norm(item.row.payment_method) !== 'admin'
                && !needsPaymentEvidence(item.row)
                && item.row.invoice_kind !== 'pack_amendment');
        const orderLinked = orderReferences.has('reference:' + ref)
            || orderReferences.has('order:' + metadata(row).order_id);
        const paid = PAID.has(norm(row.payment_status));
        if (!orderLinked && ((!paid && (norm(row.payment_status) || !linkedLedger && !supportedLegacy))
            || (source && !SOURCES.has(source)) || blocked.has(ref))) {
            warn(row, 'receipt', 'missing_evidence'); continue;
        }
        add(row, 'receipt', source === 'registration' ? 'registration_payment'
            : source === 'pack_purchase' ? 'pack_payment' : source === 'admin_pack_renewal' ? 'admin_renewal' : 'legacy_payment', 1, related);
    }
    for (const row of invoices) amendment(row, 'invoice');
    for (const row of ledger) {
        const source = norm(row.source), ref = reference(row);
        if (!ref || !positive(row) || blocked.has(ref) || TOPUPS.has(source)
            || ['installment_payment', 'admin_pack_amendment'].includes(source)) continue;
        if (source && !SOURCES.has(source)) continue;
        const related = matchingContext(row, 'ledger');
        const packRecord = related.find(item => drivingPack(item.row, item.kind));
        const orderLinked = orderReferences.has('reference:' + ref);
        if (!packRecord && !orderLinked) continue;
        const enriched = { ...row, ...(packRecord ? descriptor(packRecord.row, packRecord.kind) : {}) };
        if (!orderLinked && !drivingPack(enriched, 'ledger')) continue;
        add(enriched, 'ledger', 'verified_ledger', 2, related);
    }
    for (const row of notifications) {
        if (!approved(row)) continue;
        // The first receipt is the only sale event, even when its payment date
        // precedes the approval date or falls in a different reporting month.
        if (norm(row.payment_method) === 'cash_installment') continue;
        if (amendment(row, 'notification')) continue;
        const source = norm(metadata(row).source);
        if (TOPUPS.has(source)) { exclude(row, 'notification', 'topups'); continue; }
        if (source === 'installment_payment') { exclude(row, 'notification', 'installments'); continue; }
        if (!drivingPack(row, 'notification')) { exclude(row, 'notification', 'non_pack'); continue; }
        if (blocked.has(reference(row))) { exclude(row, 'notification', 'unsuccessful'); continue; }
        // Approval records the pack registration. The registration amount may
        // be zero for an agency-created profile; it is not a payment ledger.
        add(row, 'notification', 'approved_registration', 3);
    }
    if (input.includeRevenue) {
        for (const row of invoices) {
            // A dated agency receipt can be the only record of a cash sale.
            const method = packName(row.payment_method);
            if (!/^(cash|especes?|cheque|virement|bank_transfer)$/.test(method)
                || !row.payment_date || !row.invoice_number || !owner(row) || !positive(row)
                || row.invoice_kind === 'pack_amendment' || agencyInstallmentInvoice(row) || blocked.has(reference(row))
                || needsPaymentEvidence(row) || !drivingPack(row, 'invoice')) continue;
            add(row, 'invoice', 'agency_invoice', 4);
        }
    }

    // Merge exact references/record links first. Distinct explicit references
    // survive even if their purchases occur on the same day at the same price.
    const parents = candidates.map((_, index) => index);
    const find = index => parents[index] === index ? index : (parents[index] = find(parents[index]));
    const union = (a, b) => { parents[find(b)] = find(a); };
    const byTag = new Map();
    candidates.forEach((item, index) => item.tags.forEach(tag => {
        if (byTag.has(tag)) union(index, byTag.get(tag)); else byTag.set(tag, index);
    }));
    const byLegacyKey = new Map();
    candidates.forEach((item, index) => {
        if (!item.key) return;
        if (!byLegacyKey.has(item.key)) byLegacyKey.set(item.key, []);
        byLegacyKey.get(item.key).push(index);
    });
    const ambiguous = new Set();
    for (const indexes of byLegacyKey.values()) {
        const explicit = new Set(indexes.filter(index => candidates[index].explicit).map(find));
        const legacy = indexes.filter(index => !candidates[index].explicit);
        if (explicit.size > 1) {
            for (const index of legacy) {
                if (explicit.has(find(index))) continue;
                ambiguous.add(index); warn(candidates[index].row, candidates[index].kind, 'ambiguous_legacy_identity');
            }
            continue;
        }
        const target = explicit.size ? [...explicit][0] : legacy[0];
        for (const index of legacy) union(target, index);
    }
    // An approved registration without a recorded amount can be joined to one
    // purchase for the same student, exact pack and Paris day. If multiple
    // distinct payments exist, leave the registration out of the total and
    // flag the ambiguity instead of inventing which payment it represents.
    const byDayIdentity = new Map();
    candidates.forEach((item, index) => {
        if (!item.dayIdentity) return;
        if (!byDayIdentity.has(item.dayIdentity)) byDayIdentity.set(item.dayIdentity, []);
        byDayIdentity.get(item.dayIdentity).push(index);
    });
    for (const indexes of byDayIdentity.values()) {
        const unlinked = indexes.filter(index => !candidates[index].explicit && candidates[index].missingAmount && !ambiguous.has(index));
        const supported = new Set(indexes.filter(index => !candidates[index].missingAmount || candidates[index].explicit).map(find));
        if (supported.size > 1) {
            for (const index of unlinked) {
                if (supported.has(find(index))) continue;
                ambiguous.add(index); warn(candidates[index].row, candidates[index].kind, 'ambiguous_legacy_identity');
            }
            continue;
        }
        if (supported.size === 1) {
            const target = [...supported][0];
            for (const index of unlinked) union(target, index);
        }
    }
    const groups = new Map();
    candidates.forEach((item, index) => {
        if (ambiguous.has(index)) return;
        const root = find(index);
        if (!groups.has(root)) groups.set(root, []);
        groups.get(root).push(item);
    });
    const purchases = [];
    const plansByReference = new Map(plans.map(plan => [plan.initial_payment_intent_id, plan]));
    for (const items of groups.values()) {
        items.sort((a, b) => a.priority - b.priority || Date.parse(a.date) - Date.parse(b.date));
        const primary = items[0];
        if (!inRange(primary.date)) continue;
        const packDetail = buildPackDetail(primary.record);
        const identity = primary.tags.find(tag => tag.startsWith('order:'))
            || primary.tags.find(tag => tag.startsWith('reference:')) || primary.key || primary.tags[0];
        const purchase = { id: opaqueId(identity), created_at: primary.date, purchased_at: primary.date,
            pack: primary.record.pack, category: packDetail.category, pack_detail: packDetail, evidence: primary.evidence };
        if (input.includeFulfillment) {
            const contractIds = new Set(items.map(item => item.row.lesson_contract_id).filter(Boolean));
            purchase.fulfillment = {
                email: owner(primary.row),
                contractId: contractIds.size === 1 ? [...contractIds][0] : null,
                conflictingContracts: contractIds.size > 1
            };
        }
        if (input.includeRevenue) {
            const plan = items.map(item => plansByReference.get(reference(item.row))).find(Boolean);
            const agencySaleCents = items.map(item => item.kind === 'receipt' && agencyInstallmentSaleCents(item.row)).find(Boolean);
            const installment = items.some(item => Number(item.row.installments_count || metadata(item.row).installments_count) > 1
                || /installment|echeance/.test(packName(item.row.payment_method)));
            const cents = primary.kind === 'order' ? Number(primary.row.amount_cents)
                : plan ? Number(plan.total_amount_cents)
                    : agencySaleCents ?? (installment ? null : Math.round(amount(primary.row) * 100));
            purchase.sale_amount_cents = Number.isSafeInteger(cents) && cents > 0 ? cents : null;
        }
        purchases.push(purchase);
        summary.deduplicated += items.length - 1;
        summary.evidence[primary.evidence] = (summary.evidence[primary.evidence] || 0) + 1;
    }
    purchases.sort((a, b) => Date.parse(a.purchased_at) - Date.parse(b.purchased_at) || a.id.localeCompare(b.id));
    summary.total = purchases.length;
    summary.changes = changes.size;
    summary.warnings.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.reason.localeCompare(b.reason));
    return { purchases, summary };
}

module.exports = { buildPackPurchases };

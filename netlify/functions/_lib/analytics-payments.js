function paymentChannel(method) {
    const value = String(method || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (/stripe|card|carte|paypal|oney|alma/.test(value)) return 'card';
    if (/cash|admin|espece|cheque|virement/.test(value)) return 'cash';
    return 'other';
}

const PAID = new Set(['completed', 'succeeded', 'paid']);
const BAD = new Set(['failed', 'refunded', 'cancelled', 'canceled', 'refused', 'rejected']);
const parisDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
});
const norm = value => String(value || '').trim().toLowerCase();
const owner = row => norm(row.user_email || row.customer_email);
const pack = row => norm(row.pack || row.pack_id || row.forfait);
const metadata = row => row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
const references = row => [...new Set([row.stripe_payment_intent_id, row.payment_id,
    row.payment_reference].map(value => String(value || '').trim()).filter(Boolean))];
const cents = value => {
    const number = Number(value);
    const rounded = Math.round(number * 100);
    return Number.isFinite(number) && number > 0 && Number.isSafeInteger(rounded) && rounded > 0 ? rounded : null;
};
function day(value) {
    const date = new Date(value || 'invalid');
    return Number.isFinite(date.getTime()) ? parisDay.format(date) : null;
}
function date(row, kind) {
    return kind === 'invoice' ? row.payment_date || row.created_at : row.created_at;
}
function legacyKey(entry) {
    const email = owner(entry.row), exactPack = pack(entry.row), calendarDay = day(date(entry.row, entry.kind));
    if (!email || !exactPack || !calendarDay || !entry.cents) return null;
    return JSON.stringify([email, exactPack, calendarDay, entry.cents, paymentChannel(entry.row.payment_method)]);
}
function links(row, kind) {
    const info = metadata(row), tags = references(row).map(ref => 'reference:' + ref);
    if (row.id) tags.push(kind + ':' + row.id);
    if (kind === 'invoice' && row.invoice_number) tags.push('invoice-number:' + norm(row.invoice_number));
    if (kind === 'invoice' && row.admin_operation_id) tags.push('operation:' + row.admin_operation_id);
    if (info.invoice_id) tags.push('invoice:' + info.invoice_id);
    if (info.invoice_number) tags.push('invoice-number:' + norm(info.invoice_number));
    if (info.operation_id) tags.push('operation:' + info.operation_id);
    return tags;
}

/**
 * Return collections and historical agency declarations, once per recorded
 * payment. Linked receipts only provide context: they must not move a payment
 * into the month of a later registration or invoice.
 */
function buildAnalyticsPayments(notifications = [], receipts = [], invoices = [], linkedReceipts = []) {
    const entries = [];
    function add(row, kind, value, evidence, inRange = true, extraLinks = []) {
        entries.push({ row, kind, cents: cents(value), evidence, inRange,
            tags: [...links(row, kind), ...extraLinks], explicit: references(row).length > 0,
            index: entries.length });
    }
    // Include every receipt as context, even a failed or undated legacy row.
    // Its explicit links prevent a fallback document from creating revenue.
    for (const row of receipts) add(row, 'receipt', row.amount_eur ?? row.amount, 'receipt');
    for (const row of linkedReceipts) add(row, 'receipt', row.amount_eur ?? row.amount, 'receipt', false);
    for (const row of invoices) add(row, 'invoice', row.amount,
        norm(row.payment_method) === 'admin' ? 'declared_agency_invoice' : 'cash_invoice');
    for (const row of notifications) {
        if (!['approved', 'accepted', 'confirmed'].includes(norm(row.status))) continue;
        // The cash plan's cumulative registration amount is not another receipt.
        if (norm(row.payment_method) === 'cash_installment') continue;
        let value = row.amount_paid, evidence = 'declared_registration', extraLinks = [];
        if (!cents(value) && paymentChannel(row.payment_method) === 'cash') {
            const matches = invoices.filter(item => owner(item) && owner(item) === owner(row)
                && pack(item) === pack(row) && paymentChannel(item.payment_method) === 'cash'
                && day(date(item, 'invoice')) && day(date(item, 'invoice')) === day(row.created_at)
                && cents(item.amount));
            // Do not arbitrarily assign an unpriced registration to one of
            // several differently priced payments on the same day.
            if (new Set(matches.map(item => cents(item.amount))).size === 1) {
                const invoice = matches[0];
                value = invoice.amount;
                evidence = 'declared_agency_invoice';
                extraLinks = links(invoice, 'invoice');
            }
        }
        if (cents(value)) add(row, 'notification', value, evidence, true, extraLinks);
    }

    const parents = entries.map((_, index) => index);
    const find = index => parents[index] === index ? index : (parents[index] = find(parents[index]));
    const union = (a, b) => { parents[find(b)] = find(a); };
    const byTag = new Map();
    entries.forEach((entry, index) => entry.tags.forEach(tag => {
        if (byTag.has(tag)) union(index, byTag.get(tag)); else byTag.set(tag, index);
    }));

    // A strict fingerprint removes imported copies without collapsing two
    // payments that have distinct explicit provider or cash references.
    const byLegacyKey = new Map(), ambiguous = new Set();
    entries.forEach((entry, index) => {
        const key = legacyKey(entry);
        if (!key) return;
        if (!byLegacyKey.has(key)) byLegacyKey.set(key, []);
        byLegacyKey.get(key).push(index);
    });
    for (const indexes of byLegacyKey.values()) {
        const explicitRoots = new Set(indexes.filter(index => entries[index].explicit).map(find));
        const unreferenced = indexes.filter(index => !entries[index].explicit);
        if (explicitRoots.size > 1) {
            for (const index of unreferenced) if (!explicitRoots.has(find(index))) ambiguous.add(find(index));
            continue;
        }
        const target = explicitRoots.size ? [...explicitRoots][0] : unreferenced[0];
        for (const index of unreferenced) union(target, index);
    }
    const groups = new Map();
    entries.forEach((entry, index) => {
        const root = find(index);
        if (!groups.has(root)) groups.set(root, []);
        groups.get(root).push(entry);
    });
    const ambiguousRoots = new Set([...ambiguous].map(find));
    const rows = [];
    for (const [root, group] of groups) {
        if (ambiguousRoots.has(root)) continue;
        const groupReceipts = group.filter(entry => entry.kind === 'receipt');
        if (groupReceipts.some(entry => BAD.has(norm(entry.row.payment_status)))) continue;
        let selected;
        if (groupReceipts.length) {
            // A successful receipt remains authoritative even when its amount
            // is smaller than the pack price or it was collected last month.
            selected = groupReceipts.find(entry => entry.inRange && entry.cents
                && PAID.has(norm(entry.row.payment_status))
                && (!entry.row.currency || norm(entry.row.currency) === 'eur'));
            // Some imported receipts predate payment statuses. A positive
            // approved registration can still supply its declared historical
            // amount; an unproven NULL-status receipt cannot supply one alone.
            if (!selected && groupReceipts.every(entry => entry.inRange && !norm(entry.row.payment_status))) {
                selected = group.find(entry => entry.kind === 'notification'
                    && entry.evidence === 'declared_registration' && entry.cents);
            }
            if (!selected) continue;
        } else {
            selected = group.find(entry => entry.kind === 'notification' && entry.cents)
                || group.find(entry => entry.kind === 'invoice' && entry.cents
                    && paymentChannel(entry.row.payment_method) === 'cash');
            if (!selected) continue;
        }
        const row = selected.row;
        rows.push({ order: ({ notification: 0, receipt: 1, invoice: 2 }[selected.kind] * entries.length) + selected.index,
            row: { ...row, ...(selected.kind === 'receipt' ? { pack: row.pack_id || row.pack }
            : selected.kind === 'invoice' ? { pack: row.forfait, created_at: date(row, 'invoice') } : {}),
            amount_eur: selected.cents / 100, payment_method: paymentChannel(row.payment_method),
            analytics_evidence: selected.evidence } });
    }
    return rows.sort((a, b) => a.order - b.order).map(item => item.row);
}

module.exports = { paymentChannel, buildAnalyticsPayments };

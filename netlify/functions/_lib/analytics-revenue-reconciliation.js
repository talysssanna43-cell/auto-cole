const { buildPackDetail } = require('./analytics-pack-details');

const DRIVING_FAMILIES = new Set(['chill', 'premium', 'accelere', 'express', 'aac',
    'supervisee', 'aac-accelere', 'supervisee-accelere', 'second-chance']);
const TOPUP_SOURCES = new Set(['additional_hours', 'student_pack', 'contract_topup_review', 'driving_credit_topup']);
const monthFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit'
});

function buildRevenueReconciliation(payments = []) {
    const months = new Map();
    for (const row of payments) {
        const date = new Date(row.created_at || 'invalid');
        const cents = Math.round(Number(row.amount_eur) * 100);
        if (!Number.isFinite(date.getTime()) || !Number.isSafeInteger(cents) || cents <= 0) continue;
        const parts = monthFormatter.formatToParts(date);
        const month = parts.find(part => part.type === 'year').value + '-'
            + parts.find(part => part.type === 'month').value;
        if (!months.has(month)) months.set(month, { month, pack_cents: 0, other_cents: 0,
            online_cents: 0, agency_cents: 0, unknown_cents: 0, total_cents: 0, declared_cents: 0 });
        const totals = months.get(month);
        const detail = buildPackDetail(row);
        const source = String(row.metadata?.source || '').toLowerCase();
        const drivingPack = DRIVING_FAMILIES.has(detail.family)
            && ['auto', 'manual'].includes(detail.category) && !TOPUP_SOURCES.has(source);
        totals[drivingPack ? 'pack_cents' : 'other_cents'] += cents;
        totals[row.payment_method === 'card' ? 'online_cents'
            : row.payment_method === 'cash' ? 'agency_cents' : 'unknown_cents'] += cents;
        totals.total_cents += cents;
        if (row.analytics_evidence !== 'receipt') totals.declared_cents += cents;
    }
    return { basis: 'recorded_collections', months: [...months.values()]
        .sort((a, b) => a.month.localeCompare(b.month)).map(month => ({ ...month,
            balanced: month.pack_cents + month.other_cents === month.total_cents
                && month.online_cents + month.agency_cents + month.unknown_cents === month.total_cents })) };
}

module.exports = { buildRevenueReconciliation };

const parisDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
});
function amountBeforeVat(cents) {
    return cents * 100 / 120;
}

function periodKeys(date) {
    const day = parisDay.format(new Date(date));
    const monday = new Date(day + 'T00:00:00Z');
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    return { day, week: monday.toISOString().slice(0, 10), month: day.slice(0, 7) };
}

function totals() {
    return { sales: 0, grossCents: 0, htCents: 0, grossCentsWithDuration: 0, minutes: 0, missingPrice: 0, missingDuration: 0 };
}

function addSale(bucket, sale) {
    bucket.sales++;
    if (!Number.isSafeInteger(sale.grossCents) || sale.grossCents <= 0) {
        bucket.missingPrice++;
        return;
    }
    bucket.grossCents += sale.grossCents;
    bucket.htCents += Math.round(amountBeforeVat(sale.grossCents));
    if (sale.minutes > 0) {
        bucket.grossCentsWithDuration += sale.grossCents;
        bucket.minutes += sale.minutes;
    } else {
        bucket.missingDuration++;
    }
}

function publicTotals(bucket) {
    const { grossCentsWithDuration, ...values } = bucket;
    return { ...values, hourlyGainCents: bucket.minutes ? Math.round(amountBeforeVat(grossCentsWithDuration) * 60 / bucket.minutes) : null };
}

function groupPackRevenue(purchases) {
    const buckets = { day: new Map(), week: new Map(), month: new Map() };
    const total = totals();
    for (const purchase of purchases) {
        const detail = purchase.pack_detail;
        const unitMinutes = detail.unit === 'courses' ? 45 : detail.unit === 'hours' ? 60 : 0;
        const sale = { grossCents: purchase.sale_amount_cents, minutes: unitMinutes * Number(detail.volume || 0) };
        addSale(total, sale);
        for (const [granularity, key] of Object.entries(periodKeys(purchase.purchased_at))) {
            const periods = buckets[granularity];
            if (!periods.has(key)) periods.set(key, { total: totals(), packs: new Map() });
            const period = periods.get(key);
            addSale(period.total, sale);
            if (!period.packs.has(detail.key)) period.packs.set(detail.key, { label: detail.label, total: totals() });
            addSale(period.packs.get(detail.key).total, sale);
        }
    }
    const periods = Object.fromEntries(Object.entries(buckets).map(([granularity, values]) => [
        granularity, [...values].sort(([a], [b]) => a.localeCompare(b)).map(([key, period]) => ({
            key, ...publicTotals(period.total),
            packs: [...period.packs.values()].sort((a, b) => b.total.htCents - a.total.htCents || a.label.localeCompare(b.label, 'fr'))
                .map(pack => ({ label: pack.label, ...publicTotals(pack.total) }))
        }))
    ]));
    return { ...publicTotals(total), periods };
}

module.exports = { amountBeforeVat, groupPackRevenue };

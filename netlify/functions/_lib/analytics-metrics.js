function packCategory(record = {}) {
    const pack = String(record.pack || record.forfait || '').toLowerCase();
    if (pack === 'am' || /(?:^|-)young(?:-|$)/.test(pack)) return 'am';
    if (/^code(?:-|$)/.test(pack)) return 'code';
    if (pack.includes('auto') || record.transmission_type === 'auto') return 'auto';
    if (record.transmission_type === 'manual' || /^tarif-/.test(pack)
        || ['chill', 'zen', 'premium', 'accelere', 'aac', 'supervisee', '20h', 'second-chance', 'heure-conduite-manual'].includes(pack)) return 'manual';
    return 'unknown';
}

function isFinishedSlot(slot, nowMs) {
    const start = Date.parse(slot.start_at);
    const end = Date.parse(slot.end_at);
    return ['booked', 'done', 'completed'].includes(slot.status)
        && Number.isFinite(start) && Number.isFinite(end) && end > start && end <= nowMs;
}

function globalProfitability(rows, vehicles) {
    const sum = (items, key) => items.reduce((total, row) => total + Number(row[key] || 0), 0);
    const round = (value) => Math.round(value * 100) / 100;
    const revenue = sum(rows, 'revenue');
    // Instructor totals already contain every entered expense. Vehicle cards are
    // another view of those expenses, not a second source of revenue or costs.
    const vehicleCosts = vehicles.reduce((total, row) => total + (Number.isFinite(row.costsNotInLedger)
        ? row.costsNotInLedger : Number(row.insurance || 0)), 0);
    const expenses = sum(rows, 'totalCharges') - sum(rows, 'vehicleInsurance') + vehicleCosts;
    return { hours: round(sum(rows, 'hours')), revenue: round(revenue),
        expenses: round(expenses), profitability: round(revenue - expenses) };
}

module.exports = { packCategory, isFinishedSlot, globalProfitability };

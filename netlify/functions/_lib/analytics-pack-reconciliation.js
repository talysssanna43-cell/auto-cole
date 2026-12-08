const { buildPackDetail } = require('./analytics-pack-details');

const DRIVING_FAMILIES = new Set(['chill', 'premium', 'accelere', 'express', 'aac',
    'supervisee', 'aac-accelere', 'supervisee-accelere', 'second-chance']);
const parisMonth = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit'
});

function isRegistrationNotification(row = {}) {
    if (!['approved', 'accepted', 'confirmed'].includes(String(row.status || '').toLowerCase())) return false;
    const pack = String(row.pack || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (/ajout.*solde/.test(pack)) return false;
    // These operations credit an existing account or buy a standalone service;
    // they are not a registration, even when recorded in the notification table.
    return !['lessons', 'evaluation', 'meeting', 'accompaniment'].includes(buildPackDetail(row).family);
}

function buildRegistrationReconciliation(notifications = []) {
    const months = new Map();
    for (const row of notifications) {
        if (!['approved', 'accepted', 'confirmed'].includes(String(row.status || '').toLowerCase())) continue;
        const date = new Date(row.created_at || 'invalid');
        if (!Number.isFinite(date.getTime())) continue;
        const parts = parisMonth.formatToParts(date);
        const month = parts.find(part => part.type === 'year').value + '-'
            + parts.find(part => part.type === 'month').value;
        if (!months.has(month)) months.set(month, { month, registrations: 0,
            driving_packs: 0, balance_additions: 0, code: 0, other: 0 });
        const totals = months.get(month);
        const pack = String(row.pack || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const detail = buildPackDetail(row);
        const bucket = /ajout.*solde/.test(pack) ? 'balance_additions'
            : detail.family === 'code' ? 'code'
                : DRIVING_FAMILIES.has(detail.family) && ['manual', 'auto'].includes(detail.category)
                    ? 'driving_packs' : 'other';
        totals.registrations++;
        totals[bucket]++;
    }
    return { basis: 'approved_registrations_and_paid_renewals',
        months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)) };
}

module.exports = { buildRegistrationReconciliation, isRegistrationNotification };

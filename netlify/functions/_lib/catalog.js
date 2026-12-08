const { getPriceCents } = require('../../../assets/js/seasonal-pack-offer');

const PACK_PRICES_CENTS = Object.freeze({
    code: 0,
    'code-etudiant': 1500,
    'code-classique': 2000,
    am: 35000,
    'boite-auto': 56500,
    '20h': { 5: 24500, 10: 49500, 20: 79900, 25: 99900 },
    chill: { 5: 24500, 10: 49500, 20: 79900, 25: 99900 },
    zen: { 5: 24500, 10: 49500, 20: 79900, 25: 99900 },
    accelere: { 5: 49500, 10: 74500, 20: 96500, 25: 119900 },
    aac: { 20: 88900, 30: 99900 },
    supervisee: { 20: 88900, 30: 99900 },
    'carte-rdv': 8000,
    'carte-evaluation': 8000,
    'carte-accompagnement-manual': 6500,
    'carte-accompagnement-auto': 8000
});

const TARIF_PACK_PRICES_CENTS = Object.freeze({
    express: { 5: 69900, 8: 99900, 10: 119900, 13: 129900, 20: 179900 },
    'express-auto': { 5: 79900, 8: 109900, 10: 129900, 13: 139900 },
    chill: { 5: 24500, 10: 49500, 20: 79900, 25: 99900 },
    zen: { 5: 24500, 10: 49500, 20: 79900, 25: 99900 },
    premium: { 5: 38900, 10: 59500, 20: 82900, 25: 109500 },
    accelere: { 5: 49500, 10: 74500, 20: 96500, 25: 119900 },
    'chill-auto': { 5: 26900, 10: 53500, 13: 56500 },
    'zen-auto': { 5: 26900, 10: 53500, 13: 56500 },
    'premium-auto': { 5: 37900, 10: 59500, 13: 59900 },
    'accelere-auto': { 5: 49900, 10: 64500, 13: 77500 },
    aac: { 20: 88900, 30: 99900 },
    supervisee: { 20: 88900, 30: 99900 },
    'aac-accelere': { 20: 99900 },
    'supervisee-accelere': { 20: 99900 },
    'aac-auto': { 13: 63900 },
    'supervisee-auto': { 13: 63900 },
    'aac-auto-accelere': { 13: 73900 },
    'supervisee-auto-accelere': { 13: 73900 }
});

const PACK_HOURS = Object.freeze({
    'boite-auto': [13],
    code: [0],
    'code-etudiant': [0],
    'code-classique': [0],
    'carte-rdv': [0],
    'carte-evaluation': [0],
    'carte-accompagnement-manual': [0],
    'carte-accompagnement-auto': [0],
    am: [8],
    '20h': [20],
    zen: [5, 10, 20, 25],
    'zen-auto': [5, 10, 13],
    chill: [5, 10, 20, 25],
    'chill-auto': [5, 10, 13],
    premium: [5, 10, 20, 25],
    accelere: [5, 10, 20, 25],
    aac: [20, 30],
    supervisee: [20, 30],
    'aac-auto-accelere': [13],
    'supervisee-auto-accelere': [13]
});

const HOURLY_PRICES_CENTS = Object.freeze({ manual: 5000, auto: 6000 });
const INSTALLMENT_SURCHARGE_PERCENT = 3;

function normalizeTransmission(value) {
    return ['auto', 'automatic'].includes(value) ? 'auto' : 'manual';
}

function getBaseAmount(payload, packId) {
    const hours = Number(payload.hours || 0);
    const transmission = normalizeTransmission(payload.transmission || payload.gearboxType);

    if (packId === 'heures-conduite' || packId?.startsWith('heure-conduite')) {
        if (!Number.isInteger(hours) || hours < 1 || hours > 40) return null;
        return hours * HOURLY_PRICES_CENTS[transmission];
    }

    if (packId?.startsWith('tarif-')) {
        const withoutPrefix = packId.slice('tarif-'.length);
        const lastDash = withoutPrefix.lastIndexOf('-');
        if (lastDash === -1) return null;
        const basePack = withoutPrefix.slice(0, lastDash);
        const selectedHours = Number(withoutPrefix.slice(lastDash + 1));
        return TARIF_PACK_PRICES_CENTS[basePack]?.[selectedHours] || null;
    }

    const expected = PACK_PRICES_CENTS[packId];
    if (Array.isArray(expected)) return expected;
    if (expected && typeof expected === 'object') return expected[hours] || null;
    return expected || null;
}

function getOfficialHours(packId, payload = {}) {
    if (packId === 'heures-conduite' || packId?.startsWith('heure-conduite')) {
        const hours = Number(payload.hours || 0);
        return Number.isInteger(hours) && hours >= 1 && hours <= 40 ? [hours] : [];
    }

    if (packId?.startsWith('tarif-')) {
        const withoutPrefix = packId.slice('tarif-'.length);
        const lastDash = withoutPrefix.lastIndexOf('-');
        if (lastDash === -1) return [];
        const selectedHours = Number(withoutPrefix.slice(lastDash + 1));
        return Number.isInteger(selectedHours) ? [selectedHours] : [];
    }

    return PACK_HOURS[packId] || [];
}

function getPurchaseBaseAmount(payload, packId, { offerAt } = {}) {
    const baseAmount = getBaseAmount(payload, packId);
    if (offerAt === undefined || !baseAmount) return baseAmount;
    return getPriceCents(packId, offerAt) ?? baseAmount;
}

function getAllowedAmounts(payload, packId, pricing) {
    if (isExpressPack(packId) && payload.installments) return [];
    const expected = getPurchaseBaseAmount(payload, packId, pricing);
    const amounts = (Array.isArray(expected) ? expected : [expected]).filter(Boolean);
    return payload.installments
        ? amounts.map((amount) => Math.round(amount * (1 + INSTALLMENT_SURCHARGE_PERCENT / 100)))
        : amounts;
}

function splitInstallmentAmount(totalAmount, installmentCount) {
    const baseAmount = Math.floor(totalAmount / installmentCount);
    const remainder = totalAmount - (baseAmount * installmentCount);
    return Array.from({ length: installmentCount }, (_, index) => baseAmount + (index < remainder ? 1 : 0));
}

function getInstallmentSchedule(payload, packId, pricing) {
    const installmentCount = Number(payload.installments || 0);
    const totalAmount = Number(payload.amount || 0);
    if (installmentCount !== 2 || !Number.isInteger(totalAmount)) return null;

    const allowedTotals = getAllowedAmounts({ ...payload, installments: installmentCount }, packId, pricing);
    if (!allowedTotals.includes(totalAmount)) return null;
    return {
        installmentCount,
        totalAmount,
        amounts: splitInstallmentAmount(totalAmount, installmentCount)
    };
}

function getHourlyPriceCents(transmission) {
    return HOURLY_PRICES_CENTS[normalizeTransmission(transmission)];
}

function getPackDefinition(packId) {
    const id = String(packId || '').trim();
    if (!id || id === 'heures-conduite' || id.startsWith('heure-conduite')) return null;

    if (id.startsWith('tarif-')) {
        const withoutPrefix = id.slice('tarif-'.length);
        const lastDash = withoutPrefix.lastIndexOf('-');
        if (lastDash === -1) return null;
        const basePack = withoutPrefix.slice(0, lastDash);
        const hours = Number(withoutPrefix.slice(lastDash + 1));
        const amount = TARIF_PACK_PRICES_CENTS[basePack]?.[hours] || null;
        if (!amount || !Number.isInteger(hours)) return null;
        const transmission = basePack.includes('-auto') ? 'auto' : 'manual';
        return {
            id,
            basePack,
            hours,
            amounts: [amount],
            transmissions: [transmission]
        };
    }

    const expected = PACK_PRICES_CENTS[id];
    if (expected == null) return null;
    const hours = getOfficialHours(id, { hours: 0 })[0] || 0;
    const amount = Array.isArray(expected)
        ? expected[0]
        : typeof expected === 'object'
            ? expected[hours]
            : expected;
    if (!amount && id !== 'code') return null;

    let transmissions = ['manual'];
    if (id === 'boite-auto' || id === 'am' || id.includes('-auto')) transmissions = ['auto'];
    if (id === 'carte-accompagnement-auto') transmissions = ['auto'];
    if (['carte-evaluation', 'carte-rdv'].includes(id)) transmissions = ['manual', 'auto'];
    if (['aac', 'supervisee', 'accelere'].includes(id)) transmissions = ['manual', 'auto'];

    return {
        id,
        hours,
        amounts: id === 'code' ? [0] : Array.isArray(expected) ? expected : [amount].filter(Boolean),
        transmissions
    };
}

function isExpressPack(packId) {
    return /^tarif-express(?:-auto)?-\d+$/.test(String(packId || ''));
}

function isExpressEligible(profile, now = new Date()) {
    if (!profile || profile.code_obtained !== true) return false;
    const value = String(profile.date_nais || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const birth = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(birth.getTime()) || birth.toISOString().slice(0, 10) !== value) return false;
    const cutoff = new Date(Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate()));
    return birth <= cutoff;
}

function validatePurchase(payload, packId, pricing) {
    // Keep the historical definition for settled payments and signed contracts.
    if (packId === 'carte-evaluation') return false;
    const amount = Number(payload.amount || 0);
    const hours = Number(payload.hours || 0);
    if (!Number.isInteger(amount) || !Number.isInteger(hours)) return false;
    const allowedAmounts = getAllowedAmounts(payload, packId, pricing);
    const allowedHours = getOfficialHours(packId, payload);
    const definition = getPackDefinition(packId);
    const transmission = normalizeTransmission(payload.transmission || payload.gearboxType);
    const transmissionAllowed = !definition || definition.transmissions.includes(transmission);
    return allowedAmounts.includes(amount) && allowedHours.includes(hours) && transmissionAllowed;
}

module.exports = {
    isExpressPack,
    isExpressEligible,
    getAllowedAmounts,
    getBaseAmount,
    getPurchaseBaseAmount,
    getInstallmentSchedule,
    getHourlyPriceCents,
    getPackDefinition,
    getOfficialHours,
    validatePurchase,
    normalizeTransmission,
    PACK_PRICES_CENTS,
    TARIF_PACK_PRICES_CENTS,
    INSTALLMENT_SURCHARGE_PERCENT
};

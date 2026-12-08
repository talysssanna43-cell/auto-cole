(function (root, factory) {
    'use strict';

    const catalog = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = catalog;
    } else {
        root.AEBFinancedPackPrices = catalog;
    }
}(typeof globalThis === 'object' ? globalThis : this, function () {
    'use strict';

    const prices = new Map([
        ['chill', {
            manual: { 10: 595, 20: 1095, 25: 1395, 40: 2095 },
            auto: { 13: 895, 20: 1295, 25: 1595 }
        }],
        ['premium', {
            manual: { 10: 795, 20: 1295, 25: 1595, 40: 2295 },
            auto: { 13: 1095, 20: 1495, 25: 1695 }
        }],
        ['accelere', {
            manual: { 10: 995, 20: 1595, 25: 1795 },
            auto: { 13: 1295, 20: 1595, 25: 1995 }
        }]
    ]);

    function getFinancedPackBasePrice(tier, transmission, count) {
        if (transmission !== 'manual' && transmission !== 'auto') return null;
        const courses = Number(count);
        if (!Number.isInteger(courses) || courses < 1) return null;
        const normalizedTier = String(tier || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return prices.get(normalizedTier)?.[transmission][courses] ?? null;
    }

    function listFinancedPacks() {
        return Array.from(prices, ([tier, transmissions]) => (
            Object.entries(transmissions).flatMap(([transmission, volumes]) => (
                Object.entries(volumes).map(([courses, price]) => ({
                    tier, transmission, courses: Number(courses), price
                }))
            ))
        )).flat();
    }

    const financedExamFees = Object.freeze({ code: 36, accompaniment: Object.freeze({ manual: 65, auto: 80 }) });

    return { getFinancedPackBasePrice, listFinancedPacks, financedExamFees };
}));

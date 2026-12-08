(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.partnerQuotePlan = factory();
})(typeof window === 'object' ? window : {}, function () {
    'use strict';

    const volumes = {
        manual: [5, 10, 20, 25, 30, 35, 40, 45, 50],
        auto: [5, 10, 13, 20, 25, 30, 35, 40, 45, 50]
    };

    function matchingPacks(offers, selection) {
        const { path, transmission, trainingWithinMonth, examWithinMonth } = selection ?? {};
        if (!Array.isArray(offers) || !['standard', 'aac', 'supervisee'].includes(path)
            || !['manual', 'auto'].includes(transmission)) return [];

        const gearbox = transmission === 'auto' ? '-auto' : '';
        const accelerated = trainingWithinMonth === true;
        const plan = path === 'standard'
            ? (accelerated ? 'accelere' : examWithinMonth === true ? 'premium' : 'chill')
            : path;
        const suffix = path !== 'standard' && accelerated ? '-accelere' : '';
        const prefix = 'tarif-' + plan + gearbox + suffix + '-';

        return offers.filter(pack => pack && pack.transmission === transmission && Number.isInteger(pack.courses)
            && pack.courses > 0 && pack.id === prefix + pack.courses);
    }

    function courseOptions(offers, selection) {
        const packs = matchingPacks(offers, selection);
        if (!packs.length) return [];
        const minimum = Math.min(...packs.map(pack => pack.courses));
        return volumes[selection.transmission].filter(courses => courses >= minimum);
    }

    function resolve(offers, selection) {
        const { courses, transmission } = selection ?? {};
        if (!['manual', 'auto'].includes(transmission) || !volumes[transmission].includes(courses)) return null;

        const pack = matchingPacks(offers, selection)
            .filter(offer => offer.courses <= courses)
            .sort((a, b) => b.courses - a.courses)[0];
        return pack ? { pack, additionalLessons: courses - pack.courses } : null;
    }

    function defaultCourses(transmission) {
        if (transmission === 'manual') return 20;
        if (transmission === 'auto') return 13;
        return null;
    }

    return { resolve, courseOptions, defaultCourses };
});

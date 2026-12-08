const parisDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
});

// Regular Bouches-du-Rhône postal codes outside Marseille, from La Poste's
// base officielle des codes postaux (data.gouv.fr, November 2026). Other 13xxx
// codes can be CEDEX or incomplete and cannot establish an arrondissement.
const outsideMarseilleInDepartment = new Set([
    '13080', '13090', '13100', '13103', '13104', '13105', '13109', '13110', '13111', '13112',
    '13113', '13114', '13115', '13116', '13117', '13118', '13119', '13120', '13121', '13122',
    '13123', '13124', '13126', '13127', '13129', '13130', '13140', '13150', '13160', '13170',
    '13180', '13190', '13200', '13210', '13220', '13230', '13240', '13250', '13260', '13270',
    '13280', '13290', '13300', '13310', '13320', '13330', '13340', '13350', '13360', '13370',
    '13380', '13390', '13400', '13410', '13420', '13430', '13440', '13450', '13460', '13470',
    '13480', '13490', '13500', '13510', '13520', '13530', '13540', '13550', '13560', '13570',
    '13580', '13590', '13600', '13610', '13620', '13630', '13640', '13650', '13660', '13670',
    '13680', '13690', '13700', '13710', '13720', '13730', '13740', '13750', '13760', '13770',
    '13780', '13790', '13800', '13810', '13820', '13821', '13830', '13840', '13850', '13860',
    '13870', '13880', '13890', '13910', '13920', '13930', '13940', '13950', '13960', '13980', '13990'
]);

function postalBucket(row) {
    const postalCode = String(row.user_code_postal ?? '').trim();
    if (/^130(?:0[1-9]|1[0-6])$/.test(postalCode)) return Number(postalCode.slice(-2));
    if (!/^\d{5}$/.test(postalCode) || /\bmarseille\b/i.test(String(row.user_ville || ''))) return 'missing';
    if (postalCode.startsWith('13')) return outsideMarseilleInDepartment.has(postalCode) ? 'outsideMarseille' : 'missing';
    const prefix = Number(postalCode.slice(0, 2));
    return (prefix >= 1 && prefix <= 95) || prefix === 97 || prefix === 98 ? 'outsideMarseille' : 'missing';
}

function ageAtSignup(birthDate, signupDay) {
    if (typeof birthDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || birthDate > signupDay) return null;
    const date = new Date(`${birthDate}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== birthDate) return null;
    const years = Number(signupDay.slice(0, 4)) - Number(birthDate.slice(0, 4));
    return years - (signupDay.slice(5) < birthDate.slice(5) ? 1 : 0);
}

function buildSignupGeography(signups) {
    const months = {};
    for (const signup of signups) {
        const date = new Date(signup.created_at || 'invalid');
        if (!Number.isFinite(date.getTime())) continue;
        const { year, month, day } = Object.fromEntries(parisDate.formatToParts(date).map(part => [part.type, part.value]));
        const monthKey = `${year}-${month}`;
        const totals = months[monthKey] ??= {
            total: 0,
            districts: Array.from({ length: 16 }, (_, index) => ({ arrondissement: index + 1, count: 0 })),
            outsideMarseille: 0,
            missing: 0,
            ages: {}
        };
        const bucket = postalBucket(signup);
        if (typeof bucket === 'number') totals.districts[bucket - 1].count++;
        else totals[bucket]++;
        totals.total++;
        const age = ageAtSignup(signup.user_date_naissance, `${monthKey}-${day}`);
        if (age !== null) {
            for (const key of [bucket, 'total']) {
                const ageCounts = totals.ages[key] ??= {};
                ageCounts[age] = (ageCounts[age] || 0) + 1;
            }
        }
    }
    return { months };
}

module.exports = { buildSignupGeography };

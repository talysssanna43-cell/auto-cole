function startOfMonth(date) {
    const d = new Date(date);
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
}

function startOfYear(date) {
    const d = new Date(date);
    d.setMonth(0, 1);
    d.setHours(0, 0, 0, 0);
    return d;
}

function addMonths(date, delta) {
    const d = new Date(date);
    d.setMonth(d.getMonth() + delta);
    return d;
}

function formatMonthLabel(date) {
    return date.toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
}

function setFeedback(el, text, type) {
    if (!el) return;
    el.textContent = text || '';
    el.className = `feedback${type ? ` ${type}` : ''}`;
}

const analyticsDataCache = new Map();

function fetchAnalyticsData(rangeStart, rangeEnd, purpose = '') {
    const token = window.authSession?.getToken();
    if (!token) throw new Error('AUTH_REQUIRED');

    const start = rangeStart.toISOString();
    const end = rangeEnd.toISOString();
    const key = `${token}|${start}|${end}|${purpose}`;
    if (analyticsDataCache.has(key)) return analyticsDataCache.get(key);

    const request = fetch(`/.netlify/functions/admin-analytics-data?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}${purpose === 'pack-comparison' ? '&comparison=packs' : ''}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store'
    }).then(async (response) => {
        const payload = await response.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
        if (window.authSession?.getToken() !== token) throw new Error('AUTH_REQUIRED');
        if (!response.ok || !payload.ok) throw new Error(payload.error || 'ANALYTICS_LOAD_FAILED');
        return payload;
    }).finally(() => {
        if (analyticsDataCache.get(key) === request) analyticsDataCache.delete(key);
    });

    analyticsDataCache.set(key, request);
    return request;
}

async function fetchProfitabilityData(rangeStart, rangeEnd, hourlyRate) {
    const token = window.authSession?.getToken();
    if (!token) throw new Error('AUTH_REQUIRED');

    const start = rangeStart.toISOString();
    const end = rangeEnd.toISOString();
    const rate = Number(hourlyRate || 45);
    const request = await fetch(`/.netlify/functions/admin-profitability-data?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&hourlyRate=${encodeURIComponent(rate)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store'
    });
    const payload = await request.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
    if (window.authSession?.getToken() !== token) throw new Error('AUTH_REQUIRED');
    if (!request.ok || !payload.ok) throw new Error(payload.error || 'PROFITABILITY_LOAD_FAILED');
    return payload;
}

async function fetchMonthlyReturn(month, token) {
    const response = await fetch(`/.netlify/functions/admin-accounting-data?roiMonth=${encodeURIComponent(month)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store'
    });
    const payload = await response.json();
    if (!response.ok || !payload.ok || !payload.monthlyReturn) throw new Error('MONTHLY_RETURN_LOAD_FAILED');
    return payload.monthlyReturn;
}

async function saveProfitabilitySettings(data) {
    const token = window.authSession?.getToken();
    if (!token) throw new Error('AUTH_REQUIRED');
    const request = await fetch('/.netlify/functions/admin-profitability-settings', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(data)
    });
    const payload = await request.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
    if (window.authSession?.getToken() !== token) throw new Error('AUTH_REQUIRED');
    if (!request.ok || !payload.ok) throw new Error(payload.error || 'PROFITABILITY_SETTINGS_FAILED');
    analyticsDataCache.clear();
    return payload.setting;
}

function requireAdmin() {
    const raw = localStorage.getItem('ae_user') || sessionStorage.getItem('ae_user');
    if (!raw) return { ok: false, error: new Error('NOT_AUTHENTICATED') };
    try {
        const user = JSON.parse(raw);
        if (!user.is_admin) return { ok: false, error: new Error('NOT_AUTHORIZED') };
        return { ok: true, email: user.email };
    } catch (e) {
        return { ok: false, error: new Error('NOT_AUTHENTICATED') };
    }
}

function logout() {
    localStorage.removeItem('ae_user');
    localStorage.removeItem('ae_access_token');
    sessionStorage.removeItem('ae_user');
    sessionStorage.removeItem('ae_access_token');
    window.location.href = 'connexion.html';
}

function buildMonthBuckets(rangeStart, monthsCount) {
    const months = [];
    for (let i = 0; i < monthsCount; i += 1) {
        const mStart = startOfMonth(addMonths(rangeStart, i));
        const mEnd = startOfMonth(addMonths(mStart, 1));
        months.push({
            start: mStart,
            end: mEnd,
            label: formatMonthLabel(mStart),
            key: `${mStart.getFullYear()}-${String(mStart.getMonth() + 1).padStart(2, '0')}`
        });
    }
    return months;
}

function bucketByMonth(items, getDate, months, getMonthKey) {
    const map = new Map(months.map((m) => [m.key, 0]));
    items.forEach((it) => {
        const d = getDate(it);
        if (!d || Number.isNaN(d.getTime())) return;
        const key = getMonthKey ? getMonthKey(d) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        if (!map.has(key)) return;
        map.set(key, (map.get(key) || 0) + 1);
    });
    return months.map((m) => map.get(m.key) || 0);
}

const analyticsParisDayFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
});
const calendarDayMs = 86400000;

function analyticsParisDayKey(date) {
    const parts = analyticsParisDayFormatter.formatToParts(date);
    return `${parts.find(part => part.type === 'year').value}-${parts.find(part => part.type === 'month').value}-${parts.find(part => part.type === 'day').value}`;
}

function analyticsParisMonthKey(date) {
    return analyticsParisDayKey(date).slice(0, 7);
}

function currentMetricMonth(now = new Date()) {
    const today = analyticsParisDayKey(now);
    const monthStart = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    const nextMonthStart = new Date(monthStart);
    nextMonthStart.setUTCMonth(monthStart.getUTCMonth() + 1);
    const parisMidnight = window.BreteuilSeasonalOffer?.parisMidnight;
    const days = [];
    for (let day = monthStart.getTime(); day < nextMonthStart.getTime(); day += calendarDayMs) {
        const key = new Date(day).toISOString().slice(0, 10);
        days.push({ key, label: String(Number(key.slice(-2))), elapsed: key <= today });
    }
    return {
        key: today.slice(0, 7), today, days,
        label: monthStart.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', month: 'long', year: 'numeric' }),
        start: new Date(parisMidnight ? parisMidnight(days[0].key) : monthStart.getTime() - calendarDayMs),
        end: new Date(parisMidnight ? parisMidnight(nextMonthStart.toISOString().slice(0, 10)) : nextMonthStart.getTime())
    };
}

function bucketByCalendarDay(items, getDate, days, getValue = () => 1) {
    const totals = new Map(days.map(day => [day.key, day.elapsed ? 0 : null]));
    for (const item of items) {
        const date = getDate(item);
        if (!date || !Number.isFinite(date.getTime())) continue;
        const key = analyticsParisDayKey(date);
        const total = totals.get(key);
        const value = getValue(item);
        if (total != null && Number.isFinite(value)) totals.set(key, total + value);
    }
    return [...totals.values()];
}

function bucketMoneyByDay(items, days) {
    return bucketByCalendarDay(items, row => new Date(row.created_at), days, row => {
        const cents = Math.round(Number(row.amount_eur || 0) * 100);
        return Number.isSafeInteger(cents) ? cents : 0;
    });
}

function buildRevenueDatasets(payments, days) {
    const cents = bucketMoneyByDay(payments, days);
    const euros = values => values.map(value => value === null ? null : value / 100);
    const series = rows => euros(bucketMoneyByDay(rows, days));
    const other = payments.filter(row => !['card', 'cash'].includes(row.payment_method));
    return { cents, datasets: [
        lineDataset('CA total', euros(cents), 'rgba(240,0,120,0.9)', true),
        lineDataset('CA en ligne', series(payments.filter(row => row.payment_method === 'card')), 'rgba(34, 197, 94, 0.9)'),
        lineDataset('CA cash / agence', series(payments.filter(row => row.payment_method === 'cash')), 'rgba(255, 149, 0, 0.9)'),
        ...(other.length ? [lineDataset('Paiement non renseigné', series(other), 'rgba(110, 110, 115, 0.9)')] : [])
    ] };
}

function drivingSlotHours(slot) {
    const diff = (Date.parse(slot.end_at) - Date.parse(slot.start_at)) / 3600000;
    return Number.isFinite(diff) && diff > 0 ? diff : 0;
}

function buildDrivingHoursDatasets(slots, days) {
    const hours = rows => bucketByCalendarDay(rows, row => new Date(row.start_at), days, drivingSlotHours);
    const unknown = slots.filter(row => !['manual', 'auto', 'am'].includes(row.category));
    return [
        lineDataset('Total', hours(slots), 'rgba(240,0,120,0.9)', true),
        lineDataset('Boîte manuelle', hours(slots.filter(row => row.category === 'manual')), transmissionColors.manual),
        lineDataset('Boîte auto', hours(slots.filter(row => row.category === 'auto')), transmissionColors.auto),
        lineDataset('Sans permis', hours(slots.filter(row => row.category === 'am')), 'rgba(168, 85, 247, 0.9)'),
        ...(unknown.length ? [lineDataset('Non classé', hours(unknown), 'rgba(190, 18, 60, 0.9)')] : [])
    ];
}

const signupSources = [
    { key: 'google', label: 'Google', color: 'rgba(37, 99, 235, 0.9)' },
    { key: 'word_of_mouth', label: 'Bouche à oreille', color: 'rgba(245, 158, 11, 0.9)' },
    { key: 'social_media', label: 'Réseaux sociaux', color: 'rgba(240,0,120,0.9)' },
    { key: 'artificial_intelligence', label: 'Intelligence artificielle', color: 'rgba(139, 92, 246, 0.9)' },
    { key: 'other', label: 'Autre', color: 'rgba(13, 148, 136, 0.9)' },
    { key: 'unknown', label: 'Non renseigné', color: 'rgba(100, 116, 139, 0.9)' }
];

function signupSourceKey(signup) {
    const key = String(signup.discovery_source || '').trim().toLowerCase();
    return signupSources.some(source => source.key === key) ? key : 'unknown';
}

function buildSignupSourceSeries(signups, months) {
    return signupSources.map(source => {
        const rows = signups.filter(signup => signupSourceKey(signup) === source.key);
        const otherDetails = months.map(() => new Map());
        if (source.key === 'other') for (const row of rows) {
            const date = new Date(row.created_at);
            if (!Number.isFinite(date.getTime())) continue;
            const key = analyticsParisMonthKey(date);
            const index = months.findIndex(month => month.key === key);
            if (index < 0) continue;
            const text = typeof row.discovery_source_detail === 'string'
                ? row.discovery_source_detail.trim().slice(0, 200) : '';
            const answer = text || 'Précision non renseignée';
            otherDetails[index].set(answer, (otherDetails[index].get(answer) || 0) + 1);
        }
        return { ...source, values: bucketByMonth(rows, signup => new Date(signup.created_at), months, analyticsParisMonthKey),
            otherDetails: source.key === 'other'
                ? otherDetails.map(answers => Array.from(answers, ([text, count]) => ({ text, count }))) : [] };
    });
}

function hideSignupOtherTooltip() {
    const tooltip = document.getElementById('signupOtherTooltip');
    if (tooltip) { tooltip.hidden = true; tooltip.replaceChildren(); }
    document.querySelector('[data-source-key="other"]')?.setAttribute('aria-expanded', 'false');
}

function showSignupOtherTooltip(series, months, monthKey) {
    const tooltip = document.getElementById('signupOtherTooltip');
    const monthIndex = months.findIndex(month => month.key === monthKey);
    if (!tooltip || monthIndex < 0) return;
    const other = series.find(source => source.key === 'other');
    tooltip.replaceChildren();
    const heading = document.createElement('strong');
    heading.textContent = `Autre · ${months[monthIndex].start.toLocaleDateString('fr-FR', { month:'long', year:'numeric' })}`;
    const close = document.createElement('button');
    close.type = 'button'; close.textContent = '×'; close.setAttribute('aria-label', 'Fermer les précisions Autre');
    close.addEventListener('click', hideSignupOtherTooltip);
    tooltip.append(heading, close);
    const list = document.createElement('ul');
    for (const answer of other?.otherDetails?.[monthIndex] || []) {
        const item = document.createElement('li');
        item.textContent = answer.text + (answer.count > 1 ? ` (${answer.count})` : '');
        list.append(item);
    }
    if (!list.childElementCount) {
        const item = document.createElement('li');
        item.textContent = other?.values?.[monthIndex] > 0
            ? 'Précision non renseignée' : 'Aucune inscription « Autre » ce mois-ci.';
        list.append(item);
    }
    tooltip.append(list); tooltip.hidden = false;
    document.querySelector('[data-source-key="other"]')?.setAttribute('aria-expanded', 'true');
}

function signupOtherPointLines(series, dataIndex, width) {
    const answers = series.find(source => source.key === 'other')?.otherDetails?.[dataIndex] || [];
    const max = width < 500 ? 32 : 58;
    return answers.flatMap(answer => {
        const text = '• ' + answer.text + (answer.count > 1 ? ` (${answer.count})` : '');
        const lines = [];
        for (let offset = 0; offset < text.length; offset += max) lines.push(text.slice(offset, offset + max));
        return lines;
    });
}

function renderSignupSourceSummary(container, totalElement, series, months, monthKey, handlers = {}) {
    if (!container || !totalElement) return;
    const monthIndex = months.findIndex(month => month.key === monthKey);
    if (monthIndex < 0) return;
    const total = series.reduce((sum, source) => sum + source.values[monthIndex], 0);
    totalElement.textContent = total
        ? `${total} inscription${total > 1 ? 's' : ''} en ${months[monthIndex].start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`
        : 'Aucune inscription validée ce mois-ci.';
    container.replaceChildren();
    for (const source of series) {
        const count = source.values[monthIndex];
        const item = document.createElement('li');
        const label = document.createElement('span');
        const swatch = document.createElement('span');
        swatch.className = 'source-swatch';
        swatch.style.backgroundColor = source.color;
        swatch.setAttribute('aria-hidden', 'true');
        label.append(swatch, document.createTextNode(source.label));
        const value = document.createElement('strong');
        value.textContent = String(count);
        const button = document.createElement('button');
        button.type = 'button'; button.dataset.sourceKey = source.key;
        button.append(label);
        if (source.key === 'other') {
            button.setAttribute('aria-controls', 'signupOtherTooltip');
            button.setAttribute('aria-expanded', 'false');
            for (const event of ['mouseenter', 'focus', 'click']) button.addEventListener(event, () => handlers.showOther?.());
            button.addEventListener('mouseleave', event => {
                if (!document.getElementById('signupOtherTooltip')?.contains(event.relatedTarget)) hideSignupOtherTooltip();
            });
        } else {
            button.setAttribute('aria-pressed', String(handlers.visible?.(source.key) !== false));
            button.addEventListener('mouseenter', hideSignupOtherTooltip);
            button.addEventListener('click', () => {
                const visible = handlers.toggle?.(source.key);
                if (typeof visible === 'boolean') button.setAttribute('aria-pressed', String(visible));
            });
        }
        item.append(button, value);
        container.append(item);
    }
}

function packPurchaseDate(purchase) {
    return new Date(purchase.purchased_at || purchase.created_at);
}

function renderPackPurchaseWarning(element, warnings, month, scope = 'month') {
    if (!element) return;
    const count = Array.isArray(warnings) ? warnings.filter(warning => {
        const date = new Date(warning.created_at);
        return warning.reason === 'missing_evidence' && month && Number.isFinite(date.getTime())
            && date >= month.start && date < month.end;
    }).length : (Number.isSafeInteger(warnings) && warnings > 0 ? warnings : 0);
    element.hidden = count === 0;
    const period = scope === 'year' ? ' de l’année' : '';
    element.textContent = count ? `${count} autre${count > 1 ? 's' : ''} enregistrement${count > 1 ? 's' : ''}${period} à rapprocher · non ajouté${count > 1 ? 's' : ''} au graphique` : '';
}

function formatAnalyticsEuro(value) {
    return Number(value).toLocaleString('fr-FR', {
        style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2
    });
}

function drivingPackPurchases(purchases) {
    return purchases.filter(purchase => !['am', 'code'].includes(purchase.category || purchase.pack_detail?.category));
}

// Colors of the BA and BM badges on the admin planning page.
const transmissionColors = { auto: '#0071e3', manual: '#ff9500' };

function buildPackPurchaseDatasets(purchases, months) {
    const rows = drivingPackPurchases(purchases);
    const category = purchase => purchase.category || purchase.pack_detail?.category || 'unknown';
    const unknown = rows.filter(purchase => !['auto', 'manual'].includes(category(purchase)));
    return [
        lineDataset('Total', bucketByMonth(rows, packPurchaseDate, months), 'rgba(240,0,120,0.9)'),
        lineDataset('Boîte automatique', bucketByMonth(rows.filter(purchase => category(purchase) === 'auto'), packPurchaseDate, months), transmissionColors.auto),
        lineDataset('Boîte manuelle', bucketByMonth(rows.filter(purchase => category(purchase) === 'manual'), packPurchaseDate, months), transmissionColors.manual),
        ...(unknown.length ? [lineDataset('Non classé', bucketByMonth(unknown, packPurchaseDate, months), 'rgba(190, 18, 60, 0.9)')] : [])
    ];
}

function buildSignupDatasets(signups, days) {
    const counts = rows => bucketByCalendarDay(rows, row => new Date(row.created_at), days);
    const datasets = [
        lineDataset('Total', counts(signups), 'rgba(240,0,120,0.9)', true),
        lineDataset('Boîte automatique', counts(signups.filter(row => row.category === 'auto')), transmissionColors.auto),
        lineDataset('Boîte manuelle', counts(signups.filter(row => row.category === 'manual')), transmissionColors.manual)
    ];
    for (const [category, label, color] of [
        ['code', 'Code seul', 'rgba(147, 51, 234, 0.9)'],
        ['am', 'Sans permis', 'rgba(240,0,120,0.9)'],
        ['unknown', 'Non classé', 'rgba(110, 110, 115, 0.9)']
    ]) {
        const values = counts(signups.filter(row => (row.category || 'unknown') === category));
        if (values.some(value => value > 0)) datasets.push(lineDataset(label, values, color));
    }
    return datasets;
}

function summarizeSignupGeography(geography, months) {
    if (!geography?.months || typeof geography.months !== 'object' || Array.isArray(geography.months)) return null;
    const counts = new Map();
    const summary = { total: 0, outsideMarseille: 0, missing: 0, districts: [], ages: new Map() };
    for (const month of months) {
        const report = geography.months[month.key];
        if (!report) continue;
        if (!Array.isArray(report.districts)) return null;
        summary.total += report.total;
        summary.outsideMarseille += report.outsideMarseille;
        summary.missing += report.missing;
        for (const { arrondissement, count } of report.districts) {
            if (count > 0) counts.set(arrondissement, (counts.get(arrondissement) || 0) + count);
        }
        for (const [key, ageCounts] of Object.entries(report.ages || {})) {
            if (!ageCounts || typeof ageCounts !== 'object') continue;
            if (!summary.ages.has(key)) summary.ages.set(key, new Map());
            const combined = summary.ages.get(key);
            for (const [age, count] of Object.entries(ageCounts)) {
                if (!/^\d+$/.test(age) || !Number.isSafeInteger(count) || count <= 0) continue;
                const years = Number(age);
                combined.set(years, (combined.get(years) || 0) + count);
            }
        }
    }
    summary.districts = Array.from(counts, ([arrondissement, count]) => ({ arrondissement, count }))
        .sort((a, b) => b.count - a.count || a.arrondissement - b.arrondissement);
    return summary;
}

function medianSignupAge(sortedAges, total) {
    const middleLeft = Math.floor((total - 1) / 2);
    const middleRight = Math.floor(total / 2);
    let cumulative = 0;
    let left;
    for (const [years, count] of sortedAges) {
        cumulative += count;
        if (cumulative > middleLeft && left === undefined) left = years;
        if (cumulative > middleRight) return (left + years) / 2;
    }
}

const signupRingColors = ['#22b96b', '#fb923c', '#f00078', '#437fda', '#0d9488', '#ad670f', '#8565cc', '#d9495b',
    '#5c8c34', '#f00078', '#387d95', '#dc8d14', '#5e6ab1', '#bf6951', '#397967', '#80548c'];
const signupCountFormat = new Intl.NumberFormat('fr-FR');
const signupShareFormat = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 2 });

function renderSignupRing(container, segments, total, centerValue, centerLabel) {
    const graphic = document.createElement('div');
    graphic.className = 'signup-ring-graphic';
    const svgNamespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNamespace, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('aria-hidden', 'true');
    const center = document.createElement('div');
    center.className = 'signup-ring-center';
    const value = document.createElement('strong');
    value.textContent = centerValue;
    const label = document.createElement('span');
    label.textContent = centerLabel;
    center.append(value, label);
    graphic.append(svg, center);

    const legend = document.createElement('div');
    legend.className = 'signup-ring-legend';
    const primary = document.createElement('ul');
    const more = document.createElement('ul');
    legend.append(primary);
    let offset = 0;
    segments.forEach(({ label, count, color = signupRingColors[0] }, index) => {
        const fraction = count / total;
        const arc = document.createElementNS(svgNamespace, 'circle');
        for (const [key, val] of Object.entries({ cx: 50, cy: 50, r: 39, pathLength: 100,
            transform: 'rotate(-90 50 50)', stroke: color, 'stroke-dasharray': `${fraction * 100} 100`, 'stroke-dashoffset': -offset })) {
            arc.setAttribute(key, String(val));
        }
        offset += fraction * 100;
        const numbers = `${signupCountFormat.format(count)} · ${signupShareFormat.format(fraction)}`;
        const title = document.createElementNS(svgNamespace, 'title');
        title.textContent = `${label} ${numbers}`;
        arc.append(title);
        svg.append(arc);

        const item = document.createElement('li');
        const dot = document.createElement('i');
        dot.setAttribute('aria-hidden', 'true');
        dot.style.backgroundColor = color;
        const text = document.createElement('span');
        const amount = document.createElement('strong');
        amount.textContent = numbers;
        text.append(`${label} `, amount);
        item.append(dot, text);
        (index < 4 ? primary : more).append(item);
    });
    if (more.children.length) {
        const details = document.createElement('details');
        const toggle = document.createElement('summary');
        toggle.textContent = 'Voir la suite';
        details.append(toggle, more);
        legend.append(details);
    }
    container.replaceChildren(graphic, legend);
}

function renderSignupGeography(summary, periodLabel = '', statusText = 'Répartition des inscriptions indisponible pour le moment.') {
    const status = document.getElementById('signupGeographyStatus');
    if (!status) return;
    const charts = document.getElementById('signupGeographyCharts');
    const districtRing = document.getElementById('signupDistrictRing');
    const ageRing = document.getElementById('signupAgeRing');
    const location = document.getElementById('signupAgeLocation');
    districtRing.replaceChildren();
    ageRing.replaceChildren();
    location.onchange = null;
    const hasSignups = summary?.total > 0;
    location.disabled = !hasSignups;
    charts.hidden = !hasSignups;
    if (!summary) { status.textContent = statusText; return; }
    if (!hasSignups) { status.textContent = `Aucune inscription validée · ${periodLabel}`; return; }

    const totalLabel = signupCountFormat.format(summary.total);
    status.textContent = `${totalLabel} inscription${summary.total === 1 ? '' : 's'} validée${summary.total === 1 ? '' : 's'} · ${periodLabel}`;
    const places = [
        ...summary.districts.map(({ arrondissement, count }, index) => ({ key: String(arrondissement), count,
            label: `${arrondissement}${arrondissement === 1 ? 'er' : 'e'} arrondissement`, color: signupRingColors[index] })),
        { key: 'outsideMarseille', label: 'Hors Marseille', count: summary.outsideMarseille, color: '#55657a' },
        { key: 'missing', label: 'Code postal inconnu', count: summary.missing, color: '#a1aab6' }
    ].filter(place => place.count > 0);
    renderSignupRing(districtRing, places, summary.total, totalLabel, summary.total === 1 ? 'inscrit' : 'inscrits');

    const selectedPlace = location.value;
    const all = { key: 'total', label: 'Tous les inscrits', count: summary.total };
    const options = [all, ...places];
    const selectedKey = places.some(place => place.key === selectedPlace) ? selectedPlace : all.key;
    location.replaceChildren();
    for (const place of options) {
        const option = document.createElement('option');
        option.value = place.key;
        option.textContent = place.label;
        option.selected = place.key === selectedKey;
        location.append(option);
    }
    function drawAgeRing() {
        const place = options.find(item => item.key === location.value) || all;
        const sortedAges = Array.from(summary.ages.get(place.key) || []).sort(([a], [b]) => a - b);
        const known = sortedAges.reduce((total, [, count]) => total + count, 0);
        const median = known ? `${medianSignupAge(sortedAges, known).toLocaleString('fr-FR')} ans` : '—';
        const ages = sortedAges.map(([age, count]) => ({ label: `${age} ans`, count }))
            .sort((a, b) => b.count - a.count)
            .map((item, index) => ({ ...item, color: signupRingColors[index % signupRingColors.length] }));
        if (known < place.count) ages.push({ label: 'Âge inconnu', count: place.count - known, color: '#a1aab6' });
        renderSignupRing(ageRing, ages, place.count, median, 'Âge médian');
    }
    location.onchange = drawAgeRing;
    drawAgeRing();
}

function chartMonthBounds(months) {
    const monthStarts = months.map(month => `${month.key}-01`);
    const nextMonth = new Date(monthStarts.at(-1));
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const rangeStart = monthStarts[0];
    const rangeEnd = nextMonth.toISOString().slice(0, 10);
    monthStarts.push(rangeEnd);
    return { rangeStart, rangeEnd, monthPosition(day) {
        if (day === rangeEnd) return months.length;
        const index = months.findIndex(month => month.key === day.slice(0, 7));
        const start = Date.parse(monthStarts[index]);
        return index + (Date.parse(day) - start) / (Date.parse(monthStarts[index + 1]) - start);
    } };
}

function signupOfferPeriods(months, calendar = window.BreteuilHomeCampaign, seasonal = window.BreteuilSeasonalOffer) {
    if (!months.length || !calendar || !seasonal) return [];
    const { rangeStart, rangeEnd, monthPosition } = chartMonthBounds(months);

    // Use the site's actual offer selector at every change in the shared calendar.
    const boundaries = new Set([rangeStart, rangeEnd]);
    for (let year = Number(rangeStart.slice(0, 4)); year <= Number(rangeEnd.slice(0, 4)); year++) {
        for (const { start, end } of calendar.windowsForYear(year)) {
            const afterEnd = new Date(Date.parse(end) + 86400000).toISOString().slice(0, 10);
            for (const day of [start, afterEnd]) {
                if (rangeStart < day && day < rangeEnd) boundaries.add(day);
            }
        }
    }
    const days = [...boundaries].sort();
    const periods = [];
    for (let index = 0; index < days.length - 1; index++) {
        const start = days[index];
        const end = days[index + 1];
        const offer = seasonal.getOffer(new Date(`${start}T12:00:00Z`));
        if (!offer) continue;
        const previous = periods.at(-1);
        if (previous?.id === offer.id && previous.end === start) {
            previous.end = end;
            previous.right = monthPosition(end);
        } else {
            periods.push({ id: offer.id, title: offer.title, start, end,
                left: monthPosition(start), right: monthPosition(end) });
        }
    }
    return periods;
}

const schoolHolidayTitles = {
    toussaint: 'Toussaint', noel: 'Noël', hiver: 'Hiver', printemps: 'Printemps', ete: 'Été'
};

function schoolHolidayPeriods(months, calendar = window.BreteuilSchoolCalendar) {
    if (!months.length || calendar?.zone !== 'B' || !calendar.periods?.length) return [];
    const { rangeStart, rangeEnd, monthPosition } = chartMonthBounds(months);
    return calendar.periods.filter(({ kind, start, resume }) =>
        Object.hasOwn(schoolHolidayTitles, kind) && start < rangeEnd && resume > rangeStart && resume > start)
        .map(({ kind, start, resume }) => ({ start, end: resume, title: schoolHolidayTitles[kind],
            left: monthPosition(start < rangeStart ? rangeStart : start),
            right: monthPosition(resume > rangeEnd ? rangeEnd : resume) }));
}

function dailyHatchingPeriods(periods, month) {
    const first = Date.parse(month.days[0].key);
    const position = key => Math.min(month.days.length, Math.max(0, (Date.parse(key) - first) / calendarDayMs));
    return periods.map(period => ({ ...period, left: position(period.start), right: position(period.end) }));
}

const monthlyHatching = {
    id: 'monthlyHatching',
    beforeDraw({ ctx, chartArea, data }, _args, { periods = [] } = {}) {
        if (!periods.length || !chartArea || !data.labels.length) return;
        const { left, right, top, bottom } = chartArea;
        const bucketWidth = (right - left) / data.labels.length;
        const height = bottom - top;
        ctx.save();
        ctx.beginPath();
        for (const period of periods) {
            ctx.rect(left + period.left * bucketWidth, top, (period.right - period.left) * bucketWidth, height);
        }
        ctx.clip();
        ctx.fillStyle = 'rgba(190, 18, 45, 0.04)';
        ctx.fillRect(left, top, right - left, height);
        ctx.strokeStyle = 'rgba(190, 18, 45, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = left; x < right + height; x += 6) {
            ctx.moveTo(x, top);
            ctx.lineTo(x - height, bottom);
        }
        ctx.stroke();
        ctx.restore();
    }
};

function hatchedChartOptions(periods, caption) {
    const options = lineOptions({ compact: true });
    if (periods.length) {
        options.scales.x.offset = true;
        options.plugins.monthlyHatching = { periods };
        options.plugins.tooltip = { callbacks: {
            afterBody: items => {
                const index = items[0]?.dataIndex;
                const titles = periods.filter(period => period.left < index + 1 && period.right > index)
                    .map(period => period.title);
                return titles.length ? `${caption} · ${[...new Set(titles)].join(', ')}` : '';
            }
        } };
    }
    return options;
}

function signupChartOptions(periods = []) {
    const options = hatchedChartOptions(periods, 'Offres au calendrier');
    options.scales.y.ticks.precision = 0;
    return options;
}

function dailyMetricChartOptions(options, month) {
    options.plugins.tooltip ||= {};
    options.plugins.tooltip.callbacks ||= {};
    options.plugins.tooltip.callbacks.title = items => items.length ? `${items[0].label} ${month.label}` : '';
    return options;
}

function packPurchaseChartOptions() {
    const options = lineOptions();
    options.scales.y.ticks.precision = 0;
    options.scales.y.title = { display: true, text: 'Packs achetés' };
    return options;
}

function buildPackPurchaseCounts(purchases, catalog, month) {
    const counts = new Map((catalog || []).map(pack => [pack.key, { ...pack, count: 0 }]));
    for (const purchase of drivingPackPurchases(purchases)) {
        const date = packPurchaseDate(purchase);
        if (!Number.isFinite(date.getTime()) || date < month.start || date >= month.end) continue;
        const pack = purchase.pack_detail || {
            key: `unknown:${purchase.category || 'unknown'}`,
            label: 'Pack non renseigné', category: purchase.category || 'unknown', family: 'unknown'
        };
        if (!counts.has(pack.key)) counts.set(pack.key, { ...pack, count: 0 });
        counts.get(pack.key).count += 1;
    }
    return [...counts.values()];
}

const packFormulaLabels = {
    chill: 'Chill', premium: 'Premium', accelere: 'Accéléré', express: 'Express',
    aac: 'Accompagnée', supervisee: 'Supervisée',
    'aac-accelere': 'Accompagnée accélérée', 'supervisee-accelere': 'Supervisée accélérée',
    lessons: 'À la carte', evaluation: 'Évaluation', meeting: 'Rendez-vous pédagogique',
    accompaniment: 'Accompagnement examen', 'second-chance': 'Seconde chance', unknown: 'Non renseignée'
};

const packFormulaChoices = {
    all: 'Chill, Premium et Accéléré', aac: 'Conduite accompagnée',
    supervisee: 'Conduite supervisée', express: 'Express'
};

function buildSignupPackBarSeries(rows, category = 'all', family = 'all') {
    const categoryRows = rows.filter(pack => !['am', 'code'].includes(pack.category)
        && (category === 'all' || pack.category === category));
    const selectedFamily = Object.hasOwn(packFormulaChoices, family) ? family : 'all';
    const coreFamilies = ['chill', 'premium', 'accelere'];
    const families = selectedFamily === 'all' ? coreFamilies : [selectedFamily,
        ...(['aac', 'supervisee'].includes(selectedFamily)
            && categoryRows.some(pack => pack.family === `${selectedFamily}-accelere` && pack.count > 0)
            ? [`${selectedFamily}-accelere`] : [])];
    const visible = categoryRows.filter(pack => ['auto', 'manual'].includes(pack.category) && families.includes(pack.family));
    const isCoursePack = pack => pack.unit === 'courses' && Number.isSafeInteger(pack.volume) && pack.volume > 0;
    const fixedVolumes = [5, 10, 13, 20, 25];
    const modern = visible.filter(pack => isCoursePack(pack)
        && (selectedFamily !== 'all' || fixedVolumes.includes(pack.volume)));
    const modernKeys = new Set(modern.map(pack => pack.key));
    const legacy = visible.filter(pack => !modernKeys.has(pack.key));
    const selectableFamilies = [...coreFamilies, 'aac', 'aac-accelere', 'supervisee', 'supervisee-accelere', 'express'];
    const other = categoryRows.filter(pack => !['auto', 'manual'].includes(pack.category) || !selectableFamilies.includes(pack.family));
    const groups = families.map(key => {
        const packs = modern.filter(pack => pack.family === key);
        const volumes = selectedFamily === 'all' ? fixedVolumes
            : [...new Set(packs.map(pack => pack.volume))].sort((a, b) => a - b);
        const volumeMap = new Map(volumes.map(volume => [volume, { volume, count: 0, auto: null, manual: null }]));
        for (const pack of packs) {
            const volume = volumeMap.get(pack.volume);
            volume.count += pack.count;
            volume[pack.category] = (volume[pack.category] || 0) + pack.count;
        }
        return { family: key, label: packFormulaLabels[key], volumes: [...volumeMap.values()] };
    });
    return { groups, family: selectedFamily, legacy, other, total: visible.reduce((sum, pack) => sum + pack.count, 0),
        courseTotal: modern.reduce((sum, pack) => sum + pack.count, 0) };
}

function packComparisonTotal(rows, category, family, scope) {
    if (scope === 'selection') return buildSignupPackBarSeries(rows, category, family).total;
    return rows.reduce((sum, pack) => sum + pack.count, 0);
}

const monthlyPackCourseGoal = 560;
const monthlyPackRevenueGoal = 25000;

function summarizePackCourses(rows) {
    const counts = { auto: 0, manual: 0 };
    let total = 0;
    let hasUncountedVolume = false;
    for (const pack of rows) {
        if (!pack.count) continue;
        if (pack.unit !== 'courses' || !Number.isSafeInteger(pack.volume) || pack.volume <= 0) {
            hasUncountedVolume = true;
            continue;
        }
        const courses = pack.count * pack.volume;
        total += courses;
        if (Object.hasOwn(counts, pack.category)) counts[pack.category] += courses;
    }
    return { total, counts, hasUncountedVolume };
}

function renderSignupPackMonthTotal(element, rows, month, courses = summarizePackCourses(rows)) {
    if (!element || !month) return;
    const total = rows.reduce((sum, pack) => sum + pack.count, 0);
    const label = document.createElement('span');
    label.textContent = `Total du mois · ${month.start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`;
    const metrics = document.createElement('span');
    metrics.className = 'pack-month-metrics';
    const value = document.createElement('strong');
    value.textContent = `${signupCountFormat.format(total)} pack${total > 1 ? 's' : ''} vendu${total > 1 ? 's' : ''}`;
    const courseValue = document.createElement('strong');
    courseValue.textContent = `${signupCountFormat.format(courses.total)} cours vendu${courses.total > 1 ? 's' : ''}`;
    metrics.append(value, courseValue);
    const goal = document.createElement('span');
    goal.textContent = `Repère mensuel · environ ${signupCountFormat.format(monthlyPackCourseGoal)} cours pour ${signupCountFormat.format(monthlyPackRevenueGoal)} € de CA`;
    element.replaceChildren(label, metrics, goal);
    if (courses.hasUncountedVolume) {
        const note = document.createElement('span');
        note.textContent = 'Volumes en heures ou non renseignés exclus du total des cours.';
        element.append(note);
    }
}

function renderTwoPartRing(arc, firstLabel, secondLabel, firstCount, secondCount, unit = '') {
    const firstShare = firstCount / (firstCount + secondCount);
    const firstTenths = Math.round(firstShare * 1000);
    const percent = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 });
    const firstPercent = percent.format(firstTenths / 1000);
    arc.setAttribute('stroke-dasharray', `${firstShare * 100} 100`);
    firstLabel.textContent = `${firstPercent} · ${signupCountFormat.format(firstCount)}${unit}`;
    secondLabel.textContent = `${percent.format((1000 - firstTenths) / 1000)} · ${signupCountFormat.format(secondCount)}${unit}`;
    return firstPercent;
}

function renderPackCourseShare(courses) {
    const section = document.getElementById('packCourseShare');
    if (!section) return;
    const { counts } = courses;
    const total = counts.auto + counts.manual;
    const content = document.getElementById('packCourseShareContent');
    content.hidden = !total;
    section.hidden = false;
    const note = document.getElementById('packCourseShareNote');
    note.hidden = total > 0 && total === courses.total;
    note.textContent = total
        ? `${signupCountFormat.format(total)} cours avec une boîte identifiée.`
        : 'Aucun cours vendu dans un pack avec une boîte identifiée pour ce mois.';
    if (!total) return;
    renderTwoPartRing(document.getElementById('packCourseShareAutoArc'),
        document.getElementById('packCourseShareAuto'), document.getElementById('packCourseShareManual'),
        counts.auto, counts.manual, ' cours');
}

function packSalesEvolution(current, previous) {
    if (![current, previous].every(value => Number.isSafeInteger(value) && value >= 0)) return null;
    if (previous === 0) return { direction: current === 0 ? 'stable' : 'up', percent: current === 0 ? 0 : null };
    const percent = (current - previous) / previous * 100;
    return { direction: percent > 0 ? 'up' : percent < 0 ? 'down' : 'stable', percent };
}

function packComparisonMonths(months, selectedMonth) {
    if (!Number.isSafeInteger(months) || months < 1 || months > 12) return null;
    const start = startOfMonth(selectedMonth);
    if (!Number.isFinite(start.getTime())) return null;
    const previousStart = startOfMonth(addMonths(start, -months));
    return {
        current: { start, end: startOfMonth(addMonths(start, 1)) },
        previous: { start: previousStart, end: startOfMonth(addMonths(previousStart, 1)) }
    };
}

function formatPackPeriod(period) {
    const lastMonth = startOfMonth(addMonths(period.end, -1));
    const label = date => date.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return period.start.getTime() === lastMonth.getTime()
        ? label(period.start) : `${label(period.start)} à ${label(lastMonth)}`;
}

function renderPackSalesEvolution(element, current, previous, month, comparison, scope = 'total') {
    if (!element || !month || !comparison) return;
    const evolution = packSalesEvolution(current, previous);
    if (!evolution) { element.textContent = 'Comparaison indisponible.'; return; }
    const badge = document.createElement('strong');
    badge.className = `pack-sales-change ${evolution.direction}`;
    const arrow = document.createElement('span');
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = { up:'↑', down:'↓', stable:'→' }[evolution.direction];
    const value = document.createElement('span');
    value.textContent = evolution.percent === null ? 'Nouvelles ventes'
        : `${evolution.percent > 0 ? '+' : ''}${evolution.percent.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`;
    badge.append(arrow, value);
    const explanation = document.createElement('span');
    explanation.className = 'pack-sales-comparison-note';
    const direction = { up:'Hausse', down:'Baisse', stable:'Stable' }[evolution.direction];
    const scopeLabel = scope === 'selection' ? 'dans la formule et la boîte sélectionnées' : 'pour tous les packs vendus';
    explanation.textContent = `${direction} sur ${formatPackPeriod(comparison.current)} par rapport à ${formatPackPeriod(comparison.previous)} · ${current} contre ${previous} pack${previous > 1 ? 's' : ''} ${scopeLabel}.${evolution.percent === null ? ' Pourcentage non calculable : aucune vente sur le mois de référence.' : ''}`;
    if (previous > 0) {
        const coefficient = (current / previous).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
        explanation.textContent += ` Coefficient ×${coefficient} (${current} ÷ ${previous}).`;
    }
    const currentMonth = startOfMonth(new Date());
    if (month.start.getTime() === currentMonth.getTime()) explanation.textContent += ' Mois en cours : résultat provisoire.';
    element.replaceChildren(badge, explanation);
}

function renderSignupPackDetails(container, totalElement, rows, category = 'all', family = 'all') {
    if (!container || !totalElement) return;
    const series = buildSignupPackBarSeries(rows, category, family);
    const formulaControl = document.getElementById('signupPackFormula');
    if (formulaControl) {
        formulaControl.replaceChildren();
        for (const [key, label] of Object.entries(packFormulaChoices)) {
            const option = document.createElement('option'); option.value = key;
            option.textContent = label;
            option.selected = key === series.family; formulaControl.append(option);
        }
    }
    const chartHeading = document.getElementById('signupPackChartTitle');
    if (chartHeading) chartHeading.textContent = packFormulaChoices[series.family];
    const total = series.total;
    totalElement.textContent = `${total} pack${total > 1 ? 's' : ''} dans cette sélection`;
    container.replaceChildren();
    const legacyDetails = document.getElementById('signupPackLegacy');
    const legacyList = document.getElementById('signupPackLegacyList');
    const legacySummary = document.getElementById('signupPackLegacySummary');
    const legacyTotal = series.legacy.reduce((sum, pack) => sum + pack.count, 0);
    if (legacyDetails) legacyDetails.hidden = legacyTotal === 0;
    if (legacySummary) legacySummary.textContent = `Autres volumes et anciennes données : ${legacyTotal} achat${legacyTotal > 1 ? 's' : ''}`;
    legacyList?.replaceChildren();
    for (const pack of series.legacy.filter(pack => pack.count > 0)) {
        if (!legacyList) break;
        const item = document.createElement('li');
        item.textContent = `${pack.label} : ${pack.count}`;
        legacyList.append(item);
    }
    const otherDetails = document.getElementById('signupPackOther');
    const otherList = document.getElementById('signupPackOtherList');
    const otherSummary = document.getElementById('signupPackOtherSummary');
    const otherTotal = series.other.reduce((sum, pack) => sum + pack.count, 0);
    if (otherDetails) otherDetails.hidden = otherTotal === 0;
    if (otherSummary) otherSummary.textContent = `Autres achats de packs : ${otherTotal}`;
    otherList?.replaceChildren();
    for (const pack of series.other.filter(pack => pack.count > 0)) {
        if (!otherList) break;
        const item = document.createElement('li'); item.textContent = `${pack.label} : ${pack.count}`;
        otherList.append(item);
    }
    container.dataset.courseTotal = String(series.courseTotal);
    const scrollNote = document.getElementById('signupPackScrollNote');
    if (scrollNote) scrollNote.hidden = true;
    const volumes = series.groups.flatMap(group => group.volumes);
    if (!volumes.length) {
        const empty = document.createElement('p'); empty.className = 'source-note';
        empty.textContent = 'Le volume de cours de ces achats n’est pas renseigné.';
        container.append(empty); return;
    }
    const largestCount = Math.max(1, ...volumes.flatMap(volume => [volume.auto || 0, volume.manual || 0]));
    const roughStep = largestCount / 4;
    const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, roughStep)));
    const step = Math.max(1, ([1, 2, 5, 10].find(value => value >= roughStep / magnitude) || 10) * magnitude);
    const maximum = Math.ceil(largestCount / step) * step;
    const availableWidth = Math.round(container.clientWidth || 720);
    const width = Math.max(series.family === 'all' ? 720 : series.groups.length * 320, availableWidth);
    if (scrollNote) scrollNote.hidden = width <= availableWidth;
    const compact = width < 800;
    const height = compact ? 280 : 320;
    const left = 36, right = 12, top = 48, bottom = 48;
    const baseline = height - bottom, plotHeight = baseline - top;
    const familyGap = series.groups.length > 1 ? 18 : 0;
    const familyWidth = (width - left - right - familyGap * (series.groups.length - 1)) / series.groups.length;
    const svgElement = (name, attributes = {}, text) => {
        const element = document.createElementNS('http://www.w3.org/2000/svg', name);
        for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
        if (text !== undefined) element.textContent = text;
        return element;
    };
    const svg = svgElement('svg', { class: 'pack-column-chart', viewBox: `0 0 ${width} ${height}`, role: 'img',
        'aria-label': `${chartHeading?.textContent || 'Achats de packs par volume de cours'} : ${series.courseTotal} achats de packs` });
    svg.style.width = `${width}px`;
    svg.append(svgElement('title', {}, 'Achats de packs par volume : BA orange, BM vert'),
        svgElement('desc', {}, series.groups.map(group => `${group.label} : ${group.volumes.map(volume =>
            `${volume.volume} cours : BA ${volume.auto ?? 'non proposée'}, BM ${volume.manual ?? 'non proposée'}`).join('. ')}`).join('. ')));
    for (const [index] of series.groups.entries()) {
        if (series.groups.length > 1) svg.append(svgElement('rect', {
            x: left + index * (familyWidth + familyGap), y: top - 12, width: familyWidth, height: plotHeight + 42,
            rx: 8, class: 'pack-family-background'
        }));
    }
    svg.append(svgElement('text', { x: left, y: 14, class: 'pack-axis-label' }, 'Achats'));
    for (let value = 0; value <= maximum; value += step) {
        const y = baseline - value / maximum * plotHeight;
        svg.append(svgElement('line', { x1: left, x2: width - right, y1: y, y2: y, class: 'pack-column-grid' }),
            svgElement('text', { x: left - 8, y: y + 4, 'text-anchor': 'end', class: 'pack-axis-label pack-y-tick' }, value));
    }
    svg.append(svgElement('line', { x1: left, x2: left, y1: top, y2: baseline, class: 'pack-column-axis' }),
        svgElement('line', { x1: left, x2: width - right, y1: baseline, y2: baseline, class: 'pack-column-axis' }));
    for (const [familyIndex, familyGroup] of series.groups.entries()) {
        const familyStart = left + familyIndex * (familyWidth + familyGap);
        const groupWidth = familyWidth / Math.max(1, familyGroup.volumes.length);
        const familyElement = svgElement('g', { class: 'pack-family-group', 'data-family': familyGroup.family });
        familyElement.append(svgElement('text', { x: familyStart + familyWidth / 2, y: 24,
            'text-anchor': 'middle', class: 'pack-family-label' }, familyGroup.label));
        for (const [index, volume] of familyGroup.volumes.entries()) {
            const group = svgElement('g', { class: 'pack-volume-group', 'data-volume': volume.volume, 'data-total': volume.count });
            const center = familyStart + groupWidth * (index + 0.5);
            const categories = ['auto', 'manual'].filter(key => volume[key] !== null);
            const barWidth = Math.min(series.family === 'all' ? 26 : 46, groupWidth * 0.34);
            const gap = series.family === 'all' ? 3 : 6;
            const start = center - (categories.length * barWidth + (categories.length - 1) * gap) / 2;
            categories.forEach((transmission, barIndex) => {
                const count = volume[transmission], barHeight = count / maximum * plotHeight;
                const x = start + barIndex * (barWidth + gap), y = baseline - barHeight;
                const bar = svgElement('rect', { class: `pack-bar ${transmission}`, x, y, width: barWidth, height: barHeight, rx: 3,
                    'data-category': transmission, 'data-count': count });
                bar.append(svgElement('title', {}, `${familyGroup.label} · ${volume.volume} cours · ${transmission === 'auto' ? 'BA' : 'BM'} : ${count} achat${count > 1 ? 's' : ''}`));
                group.append(bar);
            });
            group.append(svgElement('text', { x: center, y: baseline + 22, 'text-anchor': 'middle', class: 'pack-axis-label pack-x-label' }, volume.volume));
            familyElement.append(group);
        }
        svg.append(familyElement);
    }
    svg.append(svgElement('text', { x: (left + width - right) / 2, y: height - 5, 'text-anchor': 'middle', class: 'pack-axis-label' }, 'Nombre de cours'));
    container.append(svg);
}

async function fetchSignups(rangeStart, rangeEnd) {
    const payload = await fetchAnalyticsData(rangeStart, rangeEnd);
    return payload.signups || [];
}

async function fetchCodeRousseauPayments(rangeStart, rangeEnd) {
    const payload = await fetchAnalyticsData(rangeStart, rangeEnd);
    return payload.codeRousseauPayments || [];
}

async function fetchPayments(rangeStart, rangeEnd) {
    const payload = await fetchAnalyticsData(rangeStart, rangeEnd);
    return payload.payments || [];
}

async function fetchDoneHours(rangeStart, rangeEnd) {
    const payload = await fetchAnalyticsData(rangeStart, rangeEnd);
    return payload.doneSlots || [];
}

let analyticsChartLibraryRequest = null;

function loadAnalyticsChartLibrary() {
    if (typeof Chart === 'function') return Promise.resolve(Chart);
    if (analyticsChartLibraryRequest) return analyticsChartLibraryRequest;

    analyticsChartLibraryRequest = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js';
        script.async = true;
        script.dataset.analyticsCharts = 'true';
        const timeout = setTimeout(() => finish(new Error('CHART_LIBRARY_TIMEOUT')), 15000);

        function finish(error) {
            clearTimeout(timeout);
            script.onload = null;
            script.onerror = null;
            if (error) {
                script.remove();
                reject(error);
            } else {
                resolve(Chart);
            }
        }

        script.onload = () => finish(typeof Chart === 'function' ? null : new Error('CHART_LIBRARY_INVALID'));
        script.onerror = () => finish(new Error('CHART_LIBRARY_LOAD_FAILED'));
        document.head.appendChild(script);
    }).catch(error => {
        analyticsChartLibraryRequest = null;
        throw error;
    });
    return analyticsChartLibraryRequest;
}

function createOrUpdateChart(existing, canvas, config) {
    if (existing) {
        existing.data = config.data;
        existing.options = config.options;
        existing.update();
        return existing;
    }
    return new Chart(canvas, config);
}

function formatEuro(value) {
    return `${Math.round(Number(value || 0)).toLocaleString('fr-FR')}\u20ac`;
}

function lineDataset(label, data, color, fill = false) {
    return {
        label,
        data,
        tension: 0.25,
        borderColor: color,
        backgroundColor: color.replace('0.9', '0.08'),
        pointBackgroundColor: color,
        fill,
        pointRadius: 0,
        pointHoverRadius: 4,
        borderWidth: fill ? 2.5 : 1.7
    };
}

const compactAxisNumber = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 });

function lineOptions({ euro = false, compact = false } = {}) {
    return {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
            legend: {
                display: true,
                position: 'bottom',
                labels: { usePointStyle: true, boxWidth: 6, boxHeight: 6, padding: 10, color: '#57575d', font: { size: 11 } }
            }
        },
        scales: {
            x: {
                border: { display: false },
                grid: { display: false },
                ticks: { color: '#626269', maxTicksLimit: compact ? 5 : 12, maxRotation: 0, font: { size: 11 } }
            },
            y: {
                beginAtZero: true,
                border: { display: false },
                grid: { color: '#ededf0', drawTicks: false },
                ticks: {
                    color: '#626269', maxTicksLimit: compact ? 4 : 6, padding: 6, font: { size: 11 },
                    callback(value) {
                        const label = compactAxisNumber.format(value);
                        return euro ? `${label} €` : label;
                    }
                }
            }
        }
    };
}

function profitabilityLevel(row) {
    if (row?.costsComplete === false || !Number.isFinite(row?.profitability)) {
        return { color: 'gray', label: 'Coûts à compléter' };
    }
    if (row.profitability < 0) return { color: 'red', label: 'Marge négative' };
    if (row.profitability > 0) return { color: 'green', label: 'Marge positive' };
    return { color: 'orange', label: 'À l’équilibre' };
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function buildProfitabilityScale(items) {
    const values = (items || [])
        .filter(item => item.costsComplete !== false && Number.isFinite(item.profitability))
        .map(item => Math.abs(item.profitability));
    const limit = Math.max(250, Math.ceil(Math.max(0, ...values) * 1.1 / 100) * 100);
    return { min: -limit, max: limit };
}

function renderGauge(row, scale, label) {
    const { profitability: value } = row;
    const level = profitabilityLevel(row);
    if (level.color === 'gray') return '';
    const rotation = clamp(value / scale.max, -1, 1) * 90;
    return `
        <div class="profitability-gauge" role="meter" aria-label="${escapeProfitabilityText(label)}"
             aria-valuemin="${scale.min}" aria-valuemax="${scale.max}" aria-valuenow="${value}" aria-valuetext="${formatAnalyticsEuro(value)}">
            <div class="profitability-gauge-arc" aria-hidden="true"></div>
            <span class="profitability-needle ${level.color}" aria-hidden="true" style="transform: translateX(-50%) rotate(${rotation.toFixed(2)}deg);"></span>
            <span class="profitability-hub" aria-hidden="true"></span>
            <span class="profitability-gauge-zero" aria-hidden="true">0 €</span>
            <span class="profitability-gauge-labels" aria-hidden="true">
                <span>${formatEuro(scale.min)}</span>
                <span>${formatEuro(scale.max)}</span>
            </span>
        </div>
    `;
}

function startOfSelectedMonth(value) {
    const now = new Date();
    const match = String(value || '').match(/^(\d{4})-(\d{2})$/);
    if (!match) return new Date(now.getFullYear(), now.getMonth(), 1);
    return new Date(Number(match[1]), Number(match[2]) - 1, 1);
}

function selectedMonthRange() {
    const input = document.getElementById('profitabilityMonth');
    const start = startOfSelectedMonth(input?.value);
    const end = new Date(start);
    end.setMonth(end.getMonth() + 1);
    return { start, end };
}

function setDefaultProfitabilityMonth() {
    const input = document.getElementById('profitabilityMonth');
    if (!input || input.value) return;
    const now = new Date();
    input.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function todayInputValue() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function ensureProfitabilityModal() {
    let modal = document.getElementById('profitabilitySettingsModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'profitabilitySettingsModal';
    modal.className = 'profitability-modal-backdrop';
    modal.innerHTML = `
        <div class="profitability-modal" role="dialog" aria-modal="true" aria-labelledby="profitabilityModalTitle">
            <div class="profitability-modal-header">
                <div>
                    <h3 id="profitabilityModalTitle">Données moniteur</h3>
                    <p>Les heures et les frais fixes suivent la date choisie. Le salaire courant provient de Postes et s’y met à jour si la date choisie est passée ou aujourd’hui, dans le mois en cours.</p>
                </div>
                <button type="button" class="profitability-modal-close" aria-label="Fermer" onclick="closeProfitabilitySettings()">x</button>
            </div>
            <form id="profitabilitySettingsForm">
                <input type="hidden" id="profitabilityInstructorName">
                <div class="profitability-form-grid">
                    <label>Date d'effet
                        <input type="date" id="profitabilityEffectiveDate" required>
                    </label>
                    <label>Heures max / jour
                        <input type="number" id="profitabilityHoursPerDay" min="0" step="0.25" required>
                    </label>
                    <label>Salaire chargé / mois
                        <input type="number" id="profitabilitySalaryCharges" min="0" step="0.01" required>
                    </label>
                    <label>Autres charges du moniteur / mois
                        <input type="number" id="profitabilityExtraCharges" min="0" step="0.01">
                    </label>
                </div>
                <div class="profitability-modal-actions">
                    <button type="button" class="secondary" onclick="closeProfitabilitySettings()">Annuler</button>
                    <button type="submit" class="primary">Enregistrer</button>
                </div>
            </form>
        </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('#profitabilitySettingsForm').addEventListener('submit', submitProfitabilitySettings);
    modal.addEventListener('click', (event) => {
        if (event.target === modal) closeProfitabilitySettings();
    });
    return modal;
}

function openProfitabilitySettings(encodedName) {
    const instructor = decodeURIComponent(encodedName);
    const row = (window.currentProfitabilityRows || []).find((item) => item.instructor === instructor);
    const modal = ensureProfitabilityModal();
    modal.querySelector('#profitabilityModalTitle').textContent = `Données · ${instructor}`;
    modal.querySelector('#profitabilityInstructorName').value = instructor;
    modal.querySelector('#profitabilityEffectiveDate').value = todayInputValue();
    modal.querySelector('#profitabilityHoursPerDay').value = row?.hoursPerDay ?? '';
    modal.querySelector('#profitabilitySalaryCharges').value = row?.salaryMissing ? '' : row?.salaryAndSocialCharges ?? '';
    modal.querySelector('#profitabilityExtraCharges').value = row?.extraFixedCharges ?? 0;
    modal.classList.add('open');
}

function closeProfitabilitySettings() {
    document.getElementById('profitabilitySettingsModal')?.classList.remove('open');
}

async function submitProfitabilitySettings(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('.primary');
    button.disabled = true;
    button.textContent = 'Enregistrement...';
    try {
        const saved = await saveProfitabilitySettings({
            instructor_name: form.querySelector('#profitabilityInstructorName').value,
            effective_date: form.querySelector('#profitabilityEffectiveDate').value,
            hours_per_day: Number(form.querySelector('#profitabilityHoursPerDay').value),
            salary_and_social_charges: form.querySelector('#profitabilitySalaryCharges').value,
            vehicle_insurance: 0,
            extra_fixed_charges: Number(form.querySelector('#profitabilityExtraCharges').value || 0)
        });
        closeProfitabilitySettings();
        if (saved?.partial) {
            alert("Le salaire du moniteur a ete mis a jour. Pour garder l'historique par date, installe aussi la migration SQL de rentabilite.");
        }
        await window.refreshAnalytics?.();
    } catch (error) {
        console.error(error);
        if (error.message === 'INVALID_SALARY') {
            alert('Renseigne le salaire chargé, avec 0 € si aucun salaire ne doit être compté.');
        } else if (error.message === 'PROFITABILITY_SETTINGS_TABLE_MISSING') {
            alert("La table des donnees de rentabilite doit etre installee dans Supabase. Execute le fichier sql/instructor-profitability-settings.sql.");
        } else if (error.message === 'INSTRUCTOR_SALARY_COLUMN_MISSING') {
            alert("La colonne salaire des moniteurs manque dans Supabase. Execute la migration sql/profitability-storage.sql.");
        } else {
            alert("Impossible d'enregistrer ces donnees pour le moment.");
        }
    } finally {
        button.disabled = false;
        button.textContent = 'Enregistrer';
    }
}

window.openProfitabilitySettings = openProfitabilitySettings;
window.closeProfitabilitySettings = closeProfitabilitySettings;

function escapeProfitabilityText(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

function vehicleCostLabel(vehicle, field, value) {
    return vehicle.missingCostFields?.includes(field) ? 'À renseigner' : formatEuro(value || 0);
}

function renderMarginResult(row, scale, label) {
    const { color } = profitabilityLevel(row);
    return `
        <div class="profitability-gauge-row${color === 'gray' ? ' incomplete' : ''}">
            ${renderGauge(row, scale, label)}
            <div class="profitability-result">
                <span>Marge estimée</span>
                <strong class="${color}">${color === 'gray' ? 'À compléter' : formatAnalyticsEuro(row.profitability)}</strong>
            </div>
        </div>`;
}

function renderProfitabilityTotal(label, value, incomplete, featured = false) {
    const { color } = profitabilityLevel({ profitability: value, costsComplete: !incomplete });
    return `<div class="profitability-total-card${featured ? ' total' : ''}">
        <span>${label}</span>
        <strong class="${color}">${color === 'gray' ? 'Coûts à compléter' : formatAnalyticsEuro(value)}</strong>
    </div>`;
}

function renderFinancialRows(container, entries) {
    if (!container) return;
    const rows = entries.filter(([, amount]) => Number.isFinite(amount));
    container.hidden = rows.length === 0;
    container.innerHTML = rows.map(([label, amount]) => `<div><dt>${escapeProfitabilityText(label)}</dt><dd>${formatAnalyticsEuro(amount)}</dd></div>`).join('');
}

function profitabilityActivityShare(value) {
    return Number.isFinite(value) ? `${value.toLocaleString('fr-FR')} % de la capacité` : 'Capacité à renseigner';
}

function profitabilityHours(row) {
    const done = Number.isFinite(row.hours) ? `${row.hours.toLocaleString('fr-FR')} h` : '—';
    return Number.isFinite(row.capacityHours) ? `${done} / ${row.capacityHours.toLocaleString('fr-FR')} h` : done;
}

const monthlyReturnPercent = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 });
const monthlyReturnReasons = {
    fixed_expenses_unavailable: 'La base des charges fixes doit être mise à jour.',
    staff_costs_missing: 'Des salaires chargés sont à renseigner dans Postes.',
    no_operating_costs: 'Aucune charge à utiliser pour ce calcul.',
    future_month: 'Ce mois n’a pas encore commencé.'
};

function renderMonthlyReturn(monthlyReturn, feedback = '') {
    const value = document.getElementById('monthlyReturnValue');
    if (!value) return;
    const status = document.getElementById('monthlyReturnStatus');
    const details = document.getElementById('monthlyReturnDetails');
    const { percent, receipts, operatingCosts, result, breakdown, period, reasons = [], incomplete } = monthlyReturn || {};
    const available = Number.isFinite(percent) && !incomplete;
    value.textContent = available ? monthlyReturnPercent.format(percent / 100) : '—';
    value.className = available ? profitabilityLevel({ profitability: percent }).color : 'gray';

    const warnings = reasons.map(reason => monthlyReturnReasons[reason]).filter(Boolean);
    if (period === 'current') warnings.push('Encaissements à ce jour et charges fixes du mois entier.');
    status.textContent = feedback || warnings.join(' ') || (!available ? 'ROI indisponible pour ce mois.' : '');
    details.hidden = ![receipts, operatingCosts, result].some(Number.isFinite);
    renderFinancialRows(document.getElementById('monthlyReturnBreakdown'), [
        ['Encaissements HT estimés', receipts],
        ['Salaires chargés', breakdown?.staff],
        ['Charges fixes', breakdown?.fixed],
        ['Dépenses ponctuelles', breakdown?.oneOff],
        ['Primes', breakdown?.bonuses],
        ['TVA déductible estimée', breakdown?.estimatedDeductibleVat > 0 ? -breakdown.estimatedDeductibleVat : null],
        [incomplete ? 'Charges d’exploitation connues' : 'Charges d’exploitation', operatingCosts],
        [incomplete ? 'Résultat sur les coûts connus' : 'Résultat d’exploitation estimé', result]
    ]);
}

function renderProfitability(payload) {
    const container = document.getElementById('profitabilityList');
    const vehicleContainer = document.getElementById('vehicleProfitabilityList');
    const totalContainer = document.getElementById('profitabilityTotal');
    const instructorScaleContainer = document.getElementById('instructorProfitabilityScale');
    const vehicleScaleContainer = document.getElementById('vehicleProfitabilityScale');
    const note = document.getElementById('profitabilityNote');
    if (!container) return;

    const compareMargins = (a, b) => (b.profitability ?? -Infinity) - (a.profitability ?? -Infinity);
    const rows = [...(payload.rows || [])].sort(compareMargins);
    const vehicles = [...(payload.vehicles || [])].sort(compareMargins);
    const instructorScale = buildProfitabilityScale(rows);
    const vehicleScale = buildProfitabilityScale(vehicles);
    window.currentProfitabilityRows = rows;

    if (instructorScaleContainer) {
        instructorScaleContainer.textContent = rows.some(row => profitabilityLevel(row).color !== 'gray')
            ? `Échelle ${formatEuro(instructorScale.min)} à ${formatEuro(instructorScale.max)}` : '';
    }
    if (vehicleScaleContainer) {
        vehicleScaleContainer.textContent = vehicles.some(row => profitabilityLevel(row).color !== 'gray')
            ? `Échelle ${formatEuro(vehicleScale.min)} à ${formatEuro(vehicleScale.max)}` : '';
    }

    if (!rows.length) {
        container.innerHTML = '<div class="profitability-empty">Aucun moniteur à comptabiliser sur cette période.</div>';
    } else {
        container.innerHTML = rows.map((row) => {
            const level = profitabilityLevel(row);
            const expenseCount = Array.isArray(row.expenseRows) ? row.expenseRows.length : 0;
            const salary = row.salaryMissing ? 'Salaire chargé à renseigner' : `Salaire chargé ${formatAnalyticsEuro(row.salaryAndSocialCharges)}`;
            return `
                <article class="profitability-card">
                    <div class="profitability-card-top">
                        <div>
                            <div class="profitability-name">${escapeProfitabilityText(row.instructor)}</div>
                            <div class="profitability-meta">${row.slots} cours terminé${row.slots > 1 ? 's' : ''} · ${profitabilityActivityShare(row.activityRate)} · ${salary} · ${expenseCount} dépense${expenseCount > 1 ? 's' : ''} enregistrée${expenseCount > 1 ? 's' : ''}${row.historical ? ' · Activité hors postes actifs' : ''}</div>
                        </div>
                        <div class="profitability-actions">
                            <button type="button" class="profitability-data-btn" onclick="openProfitabilitySettings('${encodeURIComponent(row.instructor).replace(/'/g, '%27')}')">
                                <i class="fas fa-sliders-h" aria-hidden="true"></i> Données
                            </button>
                            <span class="profitability-status ${level.color}">
                                <i class="fas fa-circle"></i> ${level.label}
                            </span>
                        </div>
                    </div>
                    ${renderMarginResult(row, instructorScale, `Marge de ${row.instructor}`)}
                    <div class="profitability-values">
                        <span><strong>${profitabilityHours(row)}</strong>Heures</span>
                        <span><strong>${formatEuro(row.revenue)}</strong>Production estimée</span>
                        <span><strong>${formatEuro(row.fixedCharges)}</strong>${row.salaryMissing ? 'Charges fixes connues' : 'Charges fixes'}</span>
                        <span><strong>${formatEuro(row.expenses)}</strong>Frais saisis</span>
                        <span><strong>${formatEuro(row.bonusCharges)}</strong>Bonus</span>
                        <span><strong>${formatEuro(row.totalCharges)}</strong>${level.color === 'gray' ? 'Charges connues' : 'Charges totales'}</span>
                    </div>
                </article>
            `;
        }).join('');
    }

    if (vehicleContainer) {
        vehicleContainer.innerHTML = vehicles.length ? vehicles.map((vehicle) => {
            const level = profitabilityLevel(vehicle);
            const complete = level.color !== 'gray';
            const breakEvenStatus = vehicle.breakEvenHours === null ? 'gray' : vehicle.hours >= vehicle.breakEvenHours ? 'green' : 'red';
            return `
                <article class="profitability-card vehicle-profitability-card">
                    <div class="profitability-card-top">
                        <div>
                            <div class="profitability-name">${escapeProfitabilityText(vehicle.name)} <span class="vehicle-tag ${vehicle.transmission === 'auto' ? 'auto' : 'manual'}">${escapeProfitabilityText(vehicle.label)}</span></div>
                            <div class="profitability-meta">${vehicle.slots} cours terminé${vehicle.slots > 1 ? 's' : ''} · ${profitabilityActivityShare(vehicle.activityRate)} · ${vehicle.hourlyRate === null ? 'Tarif à renseigner' : `${formatEuro(vehicle.hourlyRate)}/h`}${vehicle.retiredOn ? ` · Retiré le ${escapeProfitabilityText(vehicle.retiredOn)}` : ''}</div>
                        </div>
                        <span class="profitability-status ${level.color}">
                            <i class="fas fa-circle"></i> ${level.label}
                        </span>
                    </div>
                    ${renderMarginResult(vehicle, vehicleScale, `Marge du véhicule ${vehicle.name}`)}
                    <div class="profitability-values vehicle-values">
                        <span><strong>${profitabilityHours(vehicle)}</strong>Heures</span>
                        <span><strong>${formatEuro(vehicle.revenue)}</strong>Production estimée</span>
                        <span><strong>${vehicleCostLabel(vehicle, 'monthly_insurance', vehicle.insurance)}</strong>Assurance</span>
                        <span><strong>${vehicleCostLabel(vehicle, 'monthly_financing', vehicle.financing)}</strong>Financement</span>
                        <span><strong>${vehicleCostLabel(vehicle, 'energy_cost_per_hour', vehicle.energy)}</strong>Énergie</span>
                        <span><strong>${vehicleCostLabel(vehicle, 'monthly_other_costs', vehicle.otherCosts)}</strong>Autres frais fixes</span>
                        <span><strong>${formatEuro(vehicle.expenses)}</strong>Factures saisies (déjà incluses)</span>
                        <span><strong class="${breakEvenStatus}">${vehicle.breakEvenHours === null ? 'À compléter' : `${vehicle.breakEvenHours}h`}</strong>Seuil de rentabilité</span>
                        <span><strong>${formatEuro(vehicle.totalCharges)}</strong>${complete ? 'Frais totaux' : 'Frais connus'}</span>
                    </div>
                </article>
            `;
        }).join('') : '<div class="profitability-empty">Aucun véhicule à comptabiliser sur cette période.</div>';
    }

    if (totalContainer) {
        const totals = payload.totals || {};
        const instructorTotal = totals.instructors || {};
        const vehicleTotal = totals.vehicles || {};
        const staffIncomplete = instructorTotal.partial ?? rows.some(row => row.costsComplete === false);
        const vehicleIncomplete = vehicleTotal.partial ?? vehicles.some(row => row.costsComplete === false);
        totalContainer.innerHTML = `
            ${renderProfitabilityTotal('Marge des cours estimée', totals.profitability, totals.partial, true)}
            ${renderProfitabilityTotal('Moniteurs', instructorTotal.profitability, staffIncomplete)}
            ${renderProfitabilityTotal('Véhicules', vehicleTotal.profitability, vehicleIncomplete)}
        `;
    }

    const costs = payload.totals?.costBreakdown || {};
    renderFinancialRows(document.getElementById('profitabilityCostBreakdown'), [
        ['Personnel, charges et bonus', costs.staff],
        ['Dépenses ponctuelles', costs.oneOff],
        ['Coûts estimés des véhicules', costs.vehicleEstimates],
        ['Charges fixes saisies', costs.fixedEntered],
        ['Assurance déjà comptée dans les coûts des véhicules', costs.insuranceOverlap > 0 ? -costs.insuranceOverlap : null],
        ['Charges fixes retenues', costs.fixedAdded]
    ]);
    const fixedEntries = (payload.fixedExpenseRows || []).map(row => [row.label, row.amount - row.overlap]);
    const fixedDetails = document.getElementById('profitabilityFixedDetails');
    if (fixedDetails) fixedDetails.hidden = !fixedEntries.length;
    renderFinancialRows(document.getElementById('profitabilityFixedBreakdown'), fixedEntries);

    if (note) {
        const unassigned = payload.vehicleUnassigned || {};
        const warnings = payload.warnings || [];
        const notes = ["Estimation de production, distincte du chiffre d’affaires encaissé : seuls les cours terminés sont valorisés (45 minutes = 0,75 heure). Les charges mensuelles suivent les dates de mise en service, de retrait et de changement des coûts ; capacité du lundi au samedi.",
            "Une facture liée à une catégorie véhicule remplace son estimation du mois ; une dépense imprévue s’ajoute. Les factures ne sont pas additionnées une seconde fois au total global."];
        if (unassigned.slots) notes.push(`${unassigned.slots} cours (${unassigned.hours} h) sans véhicule identifié : valorisation au tarif de repli, aucune attribution inventée.`);
        if (warnings.includes('INCOMPLETE_INSTRUCTOR_COSTS')) notes.push('Des salaires chargés manquent dans Postes. Les marges correspondantes restent à compléter.');
        if (warnings.includes('INCOMPLETE_VEHICLE_COSTS')) notes.push('Des coûts de véhicule manquent. Complète les données du parc pour obtenir la marge des cours.');
        if (warnings.includes('FIXED_EXPENSES_MIGRATION_REQUIRED')) notes.push('Le calcul utilise les charges fixes historiques. La base doit être mise à jour pour prendre en compte les nouvelles saisies.');
        if (vehicles.some(vehicle => vehicle.costSources?.includes('legacy-settings'))) notes.push('Les anciens montants importés sont à vérifier dans la fiche véhicule.');
        note.textContent = notes.join(' ');
    }
}

(function init() {
    const loginSection = document.getElementById('loginSection');
    const dashboardSection = document.getElementById('dashboardSection');
    const adminActions = document.getElementById('adminActions');
    const logoutBtn = document.getElementById('logoutBtn');

    const prevRangeBtn = document.getElementById('prevRangeBtn');
    const nextRangeBtn = document.getElementById('nextRangeBtn');
    const rangeLabel = document.getElementById('rangeLabel');
    const breakdownButton = document.getElementById('showAnalyticsBreakdowns');
    const profitabilitySection = document.getElementById('profitabilitySection');
    const viewButtons = [...document.querySelectorAll('.analytics-view-switch button')];
    for (const button of viewButtons) {
        button.addEventListener('click', () => {
            for (const tab of viewButtons) {
                const selected = tab === button;
                tab.setAttribute('aria-pressed', String(selected));
                document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
            }
            const showingFigures = button.getAttribute('aria-controls') === 'analyticsFigures';
            rangeLabel?.closest('.year-nav')?.toggleAttribute('hidden', !showingFigures);
            if (breakdownButton) breakdownButton.hidden = !showingFigures;
            if (!showingFigures) {
                resetProspectUnconverted();
                refreshMonthlyReturn();
            }
        });
    }

    const analyticsFeedback = document.getElementById('analyticsFeedback');
    const chartFeedback = document.getElementById('chartFeedback');
    const packPurchaseFeedback = document.getElementById('packPurchaseFeedback');
    const retryChartsBtn = document.getElementById('retryAnalyticsCharts');
    const profitabilityMonth = document.getElementById('profitabilityMonth');
    const profitabilityHourlyRate = document.getElementById('profitabilityHourlyRate');
    let monthlyReturnRequest = 0;
    let profitabilityRequest = 0;

    async function refreshMonthlyReturn() {
        if (!profitabilitySection || profitabilitySection.hidden) return;
        const sequence = ++monthlyReturnRequest;
        const month = profitabilityMonth?.value;
        const token = window.authSession?.getToken();
        if (!token || !requireAdmin().ok) {
            renderMonthlyReturn(null, 'Session expirée.');
            return;
        }
        if (!month) {
            renderMonthlyReturn(null, 'Choisis le mois à calculer.');
            return;
        }
        const isCurrent = () => sequence === monthlyReturnRequest && profitabilityMonth.value === month && window.authSession?.getToken() === token;
        renderMonthlyReturn(null, 'Calcul du ROI…');
        try {
            const data = await fetchMonthlyReturn(month, token);
            if (isCurrent()) renderMonthlyReturn(data);
        } catch (error) {
            if (!isCurrent()) return;
            console.error(error);
            renderMonthlyReturn(null, 'Impossible de charger le ROI de ce mois.');
        }
    }

    async function refreshProfitability() {
        const sequence = ++profitabilityRequest;
        const token = window.authSession?.getToken();
        if (!token || !requireAdmin().ok) return;
        const isCurrent = () => sequence === profitabilityRequest && window.authSession?.getToken() === token;
        const profitMonth = selectedMonthRange();
        const panels = ['profitabilityList', 'vehicleProfitabilityList', 'profitabilityTotal'].map(id => document.getElementById(id));
        for (const panel of panels) {
            if (panel) panel.textContent = 'Chargement de la rentabilité…';
        }
        renderFinancialRows(document.getElementById('profitabilityCostBreakdown'), []);
        const fixedDetails = document.getElementById('profitabilityFixedDetails');
        if (fixedDetails) fixedDetails.hidden = true;
        renderFinancialRows(document.getElementById('profitabilityFixedBreakdown'), []);
        for (const id of ['instructorProfitabilityScale', 'vehicleProfitabilityScale', 'profitabilityNote']) {
            const element = document.getElementById(id);
            if (element) element.textContent = '';
        }
        try {
            const payload = await fetchProfitabilityData(profitMonth.start, profitMonth.end, profitabilityHourlyRate?.value || 45);
            if (isCurrent()) renderProfitability(payload);
        } catch (error) {
            if (!isCurrent()) return;
            console.error(error);
            for (const panel of panels) {
                if (panel) panel.textContent = 'Impossible de charger la rentabilité.';
            }
        }
    }

    const kpiSignups = document.getElementById('kpiSignups');
    const kpiMonthLabels = document.querySelectorAll('[data-current-metric-month]');
    const kpiRevenue = document.getElementById('kpiRevenue');
    const kpiHours = document.getElementById('kpiHours');

    const chartSignupsTotalCanvas = document.getElementById('chartSignupsTotal');
    const signupOffersLegend = document.getElementById('signupOffersLegend');
    const chartSignupsManualCanvas = document.getElementById('chartSignupsManual');
    const chartSignupsAutoCanvas = document.getElementById('chartSignupsAuto');
    const chartSignupsAmCanvas = document.getElementById('chartSignupsAm');
    const chartSignupSourcesCanvas = document.getElementById('chartSignupSources');
    const signupSourceMonth = document.getElementById('signupSourceMonth');
    const signupSourceSummary = document.getElementById('signupSourceSummary');
    const signupSourceTotal = document.getElementById('signupSourceTotal');
    const prospectDetailsButton = document.getElementById('showProspectConversionDetails');
    const prospectDetailsPanel = document.getElementById('prospectConversionDetails');
    const requestedDetails = new URLSearchParams(window.location?.search || '').get('details');
    const requestedAnchor = window.location?.hash;
    const openInitialProspectDetails = requestedAnchor === '#prospectConversionsTitle' || requestedDetails === 'prospects';
    if (openInitialProspectDetails && prospectDetailsButton && prospectDetailsPanel) {
        prospectDetailsPanel.hidden = false;
        prospectDetailsButton.setAttribute('aria-expanded', 'true');
    }
    const prospectMonth = document.getElementById('prospectConversionMonth');
    const prospectTotal = document.getElementById('prospectConversionTotal');
    const prospectChart = document.getElementById('prospectConversionChart');
    const prospectSources = document.getElementById('prospectConversionSources');
    const prospectCoverage = document.getElementById('prospectConversionCoverage');
    const prospectUnconvertedButton = document.getElementById('showProspectUnconverted');
    const prospectUnconvertedPanel = document.getElementById('prospectUnconvertedPanel');
    const prospectUnconvertedStatus = document.getElementById('prospectUnconvertedStatus');
    const prospectUnconvertedList = document.getElementById('prospectUnconvertedList');
    const signupPackDetailsButton = document.getElementById('showSignupPackDetails');
    const signupPackDetailsPanel = document.getElementById('signupPackDetails');
    const signupGeographyPeriod = document.getElementById('signupGeographyPeriod');
    const signupPackContent = document.getElementById('signupPackContent');
    const signupPackMonth = document.getElementById('signupPackMonth');
    const signupPackPeriod = document.getElementById('signupPackPeriod');
    const signupPackScope = document.getElementById('signupPackScope');
    const signupPackCategory = document.getElementById('signupPackCategory');
    const signupPackFormula = document.getElementById('signupPackFormula');
    const signupPackList = document.getElementById('signupPackList');
    const signupPackTotal = document.getElementById('signupPackTotal');
    const signupPackMonthTotal = document.getElementById('signupPackMonthTotal');
    const chartRevenueTotalCanvas = document.getElementById('chartRevenueTotal');
    const chartRevenueOnlineCanvas = document.getElementById('chartRevenueOnline');
    const chartRevenueAdminCanvas = document.getElementById('chartRevenueAdmin');
    const chartHoursTotalCanvas = document.getElementById('chartHoursTotal');
    const schoolHolidaysLegend = document.getElementById('schoolHolidaysLegend');
    const chartHoursManualCanvas = document.getElementById('chartHoursManual');
    const chartHoursAutoCanvas = document.getElementById('chartHoursAuto');
    const chartHoursAmCanvas = document.getElementById('chartHoursAm');

    let charts = { 
        signupsTotal: null, signupsManual: null, signupsAuto: null, signupsAm: null, signupSources: null,
        revenueTotal: null, revenueOnline: null, revenueAdmin: null,
        hoursTotal: null, hoursManual: null, hoursAuto: null, hoursAm: null 
    };
    let showBreakdowns = false;
    breakdownButton?.addEventListener('click', () => {
        showBreakdowns = !showBreakdowns;
        breakdownButton.setAttribute('aria-pressed', String(showBreakdowns));
        for (const chart of [charts.signupsTotal, charts.revenueTotal, charts.hoursTotal]) {
            if (!chart) continue;
            chart.options.plugins.legend.display = showBreakdowns;
            chart.data.datasets.forEach((dataset, index) => {
                dataset.hidden = index > 0 && !showBreakdowns;
                chart.setDatasetVisibility?.(index, !dataset.hidden);
            });
            chart.update();
        }
    });

    function renderMetricChart(existing, canvas, labels, datasets, options, plugins) {
        options.plugins.legend.display = showBreakdowns;
        const series = datasets.map((dataset, index) => ({
            ...dataset,
            pointRadius: dataset.data.filter(value => value !== null).length === 1 ? 3 : dataset.pointRadius,
            hidden: index > 0 && !showBreakdowns
        }));
        return createOrUpdateChart(existing, canvas, { type: 'line', data: { labels, datasets: series }, options, plugins });
    }

    const monthsCount = 12;
    let state = {
        rangeStart: new Date(Number(analyticsParisMonthKey(new Date()).slice(0, 4)), 0, 1)
    };
    let refreshSequence = 0;
    let latestChartJob = null;
    let latestMetricChartJob = null;
    let metricRead = null;
    let sourceBreakdown = null;
    let signupDetails = null;
    let packBreakdown = null;
    let packEvolutionSequence = 0;
    let prospectConversionBreakdown = null;
    let prospectConversionRequest = 0;
    let prospectUnconvertedRequest = 0;
    let openInitialPackDetails = requestedDetails === 'packs';
    let initialAnchor = openInitialProspectDetails ? 'prospectConversionsTitle'
        : openInitialPackDetails ? 'signupPackDetails'
        : requestedAnchor === '#signupSourcesTitle' ? 'signupSourcesTitle' : '';

    function resetProspectUnconverted() {
        prospectUnconvertedRequest += 1;
        if (!prospectUnconvertedPanel) return;
        prospectUnconvertedPanel.hidden = true;
        prospectUnconvertedButton.setAttribute('aria-expanded', 'false');
        prospectUnconvertedStatus.textContent = '';
        prospectUnconvertedList.replaceChildren();
    }

    async function loadProspectUnconverted() {
        const token = window.authSession?.getToken();
        const month = prospectMonth.value;
        if (!token || prospectConversionBreakdown?.token !== token || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return;
        const sequence = ++prospectUnconvertedRequest;
        const isCurrent = () => sequence === prospectUnconvertedRequest && !prospectUnconvertedPanel.hidden
            && month === prospectMonth.value && token === window.authSession?.getToken();
        prospectUnconvertedPanel.hidden = false;
        prospectUnconvertedButton.setAttribute('aria-expanded', 'true');
        prospectUnconvertedList.replaceChildren();
        prospectUnconvertedStatus.textContent = 'Chargement des coordonnées…';
        try {
            const query = new URLSearchParams({ year: month.slice(0, 4), detailsMonth: month });
            const response = await fetch(`/.netlify/functions/admin-prospect-conversions?${query}`, {
                headers: { Authorization: `Bearer ${token}` }, cache: 'no-store'
            });
            const payload = await response.json();
            if (!isCurrent()) return;
            if (!response.ok || !payload.ok || payload.month !== month || !Array.isArray(payload.unconverted)) {
                throw new Error('PROSPECT_DETAILS_UNAVAILABLE');
            }
            const field = value => typeof value === 'string' ? value.trim() : '';
            const sourceLabels = new Map([
                ['callback', 'Rappel conseiller'],
                ['contact', 'Formulaire Contact'],
                ['quote', 'Demande de devis'],
                ['permifast', 'PermiFast'],
                ['pagesjaunes', 'PagesJaunes / Solocal'],
                ['insurance_partner', 'Assureurs partenaires'],
                ['telephone', 'Téléphone']
            ]);
            const contactDateFormat = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'medium' });
            const entries = document.createDocumentFragment();
            for (const { lastName, firstName, phone, email, sources, firstContactAt } of payload.unconverted) {
                const row = document.createElement('li');
                const fullName = [field(lastName), field(firstName)].filter(Boolean).join(' ');
                const origins = Array.isArray(sources)
                    ? [...new Set(sources.map(source => sourceLabels.get(source)).filter(Boolean))]
                    : [];
                const contactedAt = Date.parse(field(firstContactAt));
                if (Number.isFinite(contactedAt)) origins.push(contactDateFormat.format(contactedAt));
                for (const [label, text, detail] of [
                    ['Nom et prénom', fullName, origins.join(' · ')],
                    ['Téléphone', field(phone)],
                    ['Adresse e-mail', field(email)]
                ]) {
                    const cell = document.createElement('span');
                    const caption = document.createElement('small');
                    caption.textContent = label;
                    const value = document.createElement('span');
                    value.textContent = text || 'Non renseigné';
                    cell.append(caption, value);
                    if (detail) {
                        const origin = document.createElement('small');
                        origin.className = 'prospect-contact-sources';
                        origin.textContent = detail;
                        cell.append(origin);
                    }
                    row.append(cell);
                }
                entries.append(row);
            }
            prospectUnconvertedList.replaceChildren(entries);
            prospectUnconvertedStatus.textContent = payload.unconverted.length ? '' : 'Aucun prospect non inscrit pour ce mois.';
        } catch {
            if (isCurrent()) prospectUnconvertedStatus.textContent = 'Coordonnées indisponibles. Referme puis rouvre Détails pour réessayer.';
        }
    }

    function updateProspectConversions() {
        const reopenUnconverted = prospectUnconvertedPanel && !prospectUnconvertedPanel.hidden;
        resetProspectUnconverted();
        if (!prospectConversionBreakdown || prospectConversionBreakdown.token !== window.authSession?.getToken()) return;
        const { prospects = 0, converted = 0, sources, partners = {} } = prospectConversionBreakdown.months.get(prospectMonth.value) || {};
        const channels = sources ?? partners;
        prospectChart.hidden = true;
        if (prospectSources) {
            prospectSources.hidden = true;
            prospectSources.replaceChildren();
        }
        if (!Number.isSafeInteger(prospects) || !Number.isSafeInteger(converted) || converted < 0 || prospects < converted) {
            prospectTotal.textContent = 'Chiffres indisponibles pour ce mois.';
            return;
        }
        if (prospects === 0) {
            prospectTotal.textContent = 'Aucun prospect enregistré pour ce mois.';
            return;
        }
        const share = renderTwoPartRing(document.getElementById('prospectConversionArc'),
            document.getElementById('prospectConversionEnrolled'), document.getElementById('prospectConversionNotEnrolled'),
            converted, prospects - converted);
        const rate = document.createElement('strong');
        rate.textContent = share;
        prospectTotal.replaceChildren(rate, ` ${signupCountFormat.format(converted)} sur ${signupCountFormat.format(prospects)} prospect${prospects > 1 ? 's' : ''}`);
        prospectChart.hidden = false;
        if (reopenUnconverted) loadProspectUnconverted();
        if (prospectSources) {
            for (const [source, label] of Object.entries({ site: 'Site internet', telephone: 'Téléphone',
                pagesjaunes: 'PagesJaunes / Solocal', permifast: 'PermiFast', insurance_partner: 'Assureurs partenaires' })) {
                if (!Object.hasOwn(channels, source)) continue;
                const { prospects: count, converted: enrolled, buyers } = channels[source];
                const payment = Number.isSafeInteger(buyers) ? `${signupCountFormat.format(buyers)} avec paiement rapproché` : 'paiements indisponibles';
                const row = document.createElement('div');
                const name = document.createElement('dt');
                const summary = document.createElement('dd');
                name.textContent = label;
                summary.textContent = `${signupCountFormat.format(enrolled)} inscrits sur ${signupCountFormat.format(count)} · ${payment}`;
                row.append(name, summary);
                prospectSources.append(row);
            }
            prospectSources.hidden = prospectSources.childElementCount === 0;
        }
    }

    async function loadProspectConversions() {
        if (!prospectDetailsPanel || prospectDetailsPanel.hidden) return;
        resetProspectUnconverted();
        const token = window.authSession?.getToken();
        const year = state.rangeStart.getFullYear();
        const sequence = ++prospectConversionRequest;
        const isCurrent = () => sequence === prospectConversionRequest && !prospectDetailsPanel.hidden
            && token === window.authSession?.getToken();
        prospectConversionBreakdown = null;
        prospectMonth.disabled = true;
        prospectChart.hidden = true;
        if (prospectSources) prospectSources.hidden = true;
        prospectCoverage.hidden = true;
        prospectTotal.textContent = 'Chargement des prospects…';
        try {
            if (!token) throw new Error('AUTH_REQUIRED');
            const response = await fetch(`/.netlify/functions/admin-prospect-conversions?year=${year}`, {
                headers: { Authorization: `Bearer ${token}` },
                cache: 'no-store'
            });
            const payload = await response.json();
            if (!isCurrent()) return;
            const conversions = payload.prospectConversions;
            if (!response.ok || !payload.ok || conversions?.available !== true || !Array.isArray(conversions.months)) {
                throw new Error('PROSPECT_CONVERSIONS_UNAVAILABLE');
            }

            prospectConversionBreakdown = {
                token,
                months: new Map(conversions.months.map(row => [row.month, row]))
            };
            const coverage = ['Chaque prospect est rattaché à son premier contact enregistré.'];
            if (!conversions.includesPhoneOffers) coverage.push('Les appels ne sont pas disponibles dans ce relevé.');
            if (conversions.includesPartnerImports === false) coverage.push('Le suivi des demandes partenaires n’est pas disponible sur cette base.');
            prospectCoverage.textContent = coverage.join(' ');
            const currentMonth = analyticsParisMonthKey(new Date());
            const previousMonth = prospectMonth.value;
            const defaultToCurrent = !previousMonth || (currentMonth.startsWith(`${year}-`)
                && !previousMonth.startsWith(`${year}-`) && previousMonth.slice(-2) > currentMonth.slice(-2));
            const selectedMonth = (defaultToCurrent ? currentMonth : previousMonth).slice(-2);
            prospectMonth.replaceChildren();
            for (const month of buildMonthBuckets(state.rangeStart, monthsCount)) {
                const option = document.createElement('option');
                option.value = month.key;
                option.textContent = month.start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
                option.selected = month.key.endsWith(`-${selectedMonth}`);
                prospectMonth.append(option);
            }
            prospectMonth.disabled = false;
            prospectCoverage.hidden = false;
            updateProspectConversions();
        } catch (error) {
            if (isCurrent()) prospectTotal.textContent = 'Données indisponibles. Referme puis rouvre le graphique pour réessayer.';
        }
    }

    function updateSignupGeography() {
        if (!signupDetails || signupDetails.token !== window.authSession?.getToken()) return;
        const { geography, months } = signupDetails;
        const selected = signupGeographyPeriod?.value;
        const month = months.find(item => item.key === selected);
        const periodLabel = month
            ? month.start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
            : `année ${months[0].start.getFullYear()}`;
        renderSignupGeography(summarizeSignupGeography(geography, month ? [month] : months), periodLabel);
    }

    function updateSignupPackDetails() {
        if (!packBreakdown || packBreakdown.token !== window.authSession?.getToken()) return;
        const month = packBreakdown.months.find(item => item.key === signupPackMonth?.value);
        if (!month) return;
        const rows = buildPackPurchaseCounts(packBreakdown.purchases, packBreakdown.catalog, month);
        const courses = summarizePackCourses(rows);
        renderSignupPackMonthTotal(signupPackMonthTotal, rows, month, courses);
        renderPackCourseShare(courses);
        renderSignupPackDetails(signupPackList, signupPackTotal, rows,
            signupPackCategory?.value || 'all', signupPackFormula?.value || 'all');
        renderPackPurchaseWarning(document.getElementById('signupPackWarning'), packBreakdown.warnings, month);
        if (signupPackDetailsPanel && !signupPackDetailsPanel.hidden) updatePackSalesEvolution(packBreakdown, month, rows);
    }

    function purchasesForComparison(snapshot, period) {
        const firstMonth = snapshot.months[0];
        const lastMonth = snapshot.months[snapshot.months.length - 1];
        if (firstMonth && lastMonth && period.start >= firstMonth.start && period.end <= lastMonth.end) {
            return snapshot.purchases;
        }
        snapshot.comparisons ||= new Map();
        const key = `${period.start.toISOString()}|${period.end.toISOString()}`;
        if (!snapshot.comparisons.has(key)) snapshot.comparisons.set(key,
            fetchAnalyticsData(period.start, period.end, 'pack-comparison')
                .then(payload => Array.isArray(payload.packPurchases) ? payload.packPurchases : null)
                .catch(() => null));
        return snapshot.comparisons.get(key);
    }

    async function updatePackSalesEvolution(snapshot, month, rows) {
        const element = document.getElementById('signupPackEvolution');
        if (!element) return;
        const sequence = ++packEvolutionSequence;
        const category = signupPackCategory?.value || 'all';
        const family = signupPackFormula?.value || 'all';
        const scope = signupPackScope?.value || 'total';
        const periodChoice = /^last-(\d+)$/.exec(signupPackPeriod?.value || 'last-1');
        const comparison = packComparisonMonths(Number(periodChoice?.[1]), month.start);
        if (!comparison) { element.textContent = 'Période de comparaison invalide.'; return; }
        const currentMonth = startOfMonth(new Date());
        if (month.start > currentMonth) { element.textContent = 'Mois à venir · comparaison non disponible.'; return; }
        let purchases = purchasesForComparison(snapshot, comparison.previous);
        if (!Array.isArray(purchases)) {
            element.textContent = 'Chargement de la comparaison avec le mois de référence…';
            purchases = await purchases;
        }
        if (sequence !== packEvolutionSequence || packBreakdown !== snapshot
            || snapshot.token !== window.authSession?.getToken()) return;
        if (!purchases) { element.textContent = 'Comparaison indisponible. Actualise les statistiques pour réessayer.'; return; }
        const previousRows = buildPackPurchaseCounts(purchases, snapshot.catalog, comparison.previous);
        const total = packComparisonTotal(rows, category, family, scope);
        const previousTotal = packComparisonTotal(previousRows, category, family, scope);
        renderPackSalesEvolution(element, total, previousTotal, month, comparison, scope);
    }

    signupPackDetailsButton?.addEventListener('click', () => {
        if (!signupDetails || signupDetails.token !== window.authSession?.getToken() || !signupPackDetailsPanel) return;
        signupPackDetailsPanel.hidden = !signupPackDetailsPanel.hidden;
        signupPackDetailsButton.setAttribute('aria-expanded', String(!signupPackDetailsPanel.hidden));
        if (!signupPackDetailsPanel.hidden) {
            updateSignupPackDetails();
            document.getElementById('closeSignupPackDetails')?.focus?.({ preventScroll: true });
            signupPackDetailsPanel.scrollIntoView?.({ block: 'start' });
        }
    });
    document.getElementById('closeSignupPackDetails')?.addEventListener('click', () => {
        signupPackDetailsPanel.hidden = true;
        signupPackDetailsButton.setAttribute('aria-expanded', 'false');
        signupPackDetailsButton.focus?.();
    });
    prospectDetailsButton?.addEventListener('click', () => {
        prospectDetailsPanel.hidden = !prospectDetailsPanel.hidden;
        prospectDetailsButton.setAttribute('aria-expanded', String(!prospectDetailsPanel.hidden));
        if (prospectDetailsPanel.hidden) {
            prospectConversionRequest += 1;
            prospectConversionBreakdown = null;
            resetProspectUnconverted();
        } else {
            loadProspectConversions();
        }
    });
    prospectMonth?.addEventListener('change', updateProspectConversions);
    prospectUnconvertedButton?.addEventListener('click', () => {
        if (prospectUnconvertedPanel.hidden) loadProspectUnconverted();
        else resetProspectUnconverted();
    });
    window.addEventListener?.('pagehide', resetProspectUnconverted);
    signupGeographyPeriod?.addEventListener('change', updateSignupGeography);
    [signupPackMonth, signupPackPeriod, signupPackScope, signupPackCategory, signupPackFormula].forEach(control => {
        control?.addEventListener('change', updateSignupPackDetails);
    });
    if (typeof ResizeObserver === 'function' && signupPackList) {
        let chartWidth = 0;
        const packChartResize = new ResizeObserver(entries => {
            const width = Math.round(entries[0]?.contentRect.width || 0);
            if (width > 0 && width !== chartWidth) {
                chartWidth = width;
                if (signupPackDetailsPanel && !signupPackDetailsPanel.hidden) updateSignupPackDetails();
            }
        });
        packChartResize.observe(signupPackList);
    }

    signupSourceMonth?.addEventListener('change', () => {
        hideSignupOtherTooltip();
        if (!sourceBreakdown || sourceBreakdown.token !== window.authSession?.getToken()) return;
        renderSignupSourceSummary(signupSourceSummary, signupSourceTotal,
            sourceBreakdown.series, sourceBreakdown.months, signupSourceMonth.value, sourceLegendHandlers());
    });
    document.getElementById('signupOtherTooltip')?.addEventListener('mouseleave', hideSignupOtherTooltip);

    function sourceLegendHandlers() {
        const active = () => sourceBreakdown && sourceBreakdown.token === window.authSession?.getToken();
        return {
            visible(key) {
                const chart = charts.signupSources;
                const index = chart?.data.datasets.findIndex(dataset => dataset.sourceKey === key);
                return index >= 0 ? chart.isDatasetVisible?.(index) !== false : true;
            },
            showOther() {
                if (!active()) return hideSignupOtherTooltip();
                showSignupOtherTooltip(sourceBreakdown.series, sourceBreakdown.months, signupSourceMonth.value);
            },
            toggle(key) {
                hideSignupOtherTooltip();
                const chart = charts.signupSources;
                if (!active() || !chart) return;
                const index = chart.data.datasets.findIndex(dataset => dataset.sourceKey === key);
                if (index >= 0 && chart.setDatasetVisibility) {
                    const visible = !chart.isDatasetVisible(index);
                    chart.setDatasetVisibility(index, visible); chart.update(); return visible;
                }
            }
        };
    }

    function isCurrentChartJob(job) {
        return (latestChartJob === job || latestMetricChartJob === job)
            && window.authSession?.getToken() === job.token;
    }

    async function renderAnalyticsCharts(...jobs) {
        if (!jobs.some(isCurrentChartJob)) return;
        setFeedback(chartFeedback, 'Chargement des graphiques...', '');
        if (retryChartsBtn) retryChartsBtn.hidden = true;
        try {
            await loadAnalyticsChartLibrary();
            if (!jobs.some(isCurrentChartJob)) return;
            jobs.filter(isCurrentChartJob).forEach(job => job.render());
            setFeedback(chartFeedback, '', '');
        } catch (error) {
            if (!jobs.some(isCurrentChartJob)) return;
            console.error(error);
            hideRecordedCharts();
            setFeedback(chartFeedback, 'Les chiffres sont disponibles. Impossible de charger les graphiques pour le moment.', 'error');
            if (retryChartsBtn) retryChartsBtn.hidden = false;
        }
        if (initialAnchor && jobs.some(isCurrentChartJob)) {
            document.getElementById(initialAnchor)?.scrollIntoView?.({ block: 'start' });
            initialAnchor = '';
        }
    }

    retryChartsBtn?.addEventListener('click', () => {
        renderAnalyticsCharts(...[latestMetricChartJob, latestChartJob].filter(Boolean));
    });

    function getRangeEnd() {
        return startOfMonth(addMonths(state.rangeStart, monthsCount));
    }

    function updateRangeLabel() {
        const year = state.rangeStart.getFullYear();
        rangeLabel.textContent = `${year}`;
    }

    function hideRecordedCharts() {
        hideSignupOtherTooltip();
        if (chartSignupsTotalCanvas) chartSignupsTotalCanvas.hidden = true;
        if (signupOffersLegend) signupOffersLegend.hidden = true;
        if (schoolHolidaysLegend) schoolHolidaysLegend.hidden = true;
        for (const canvas of [chartRevenueTotalCanvas, chartRevenueOnlineCanvas, chartRevenueAdminCanvas,
            chartHoursTotalCanvas, chartHoursManualCanvas, chartHoursAutoCanvas, chartHoursAmCanvas]) {
            if (canvas) canvas.hidden = true;
        }
    }

    function refreshMonthMetrics(month, token, detailsRequest, rangeStart, rangeEnd, yearChanged) {
        if (yearChanged && metricRead?.token === token && metricRead?.day === month.today) return;
        const read = { token, day: month.today };
        metricRead = read;
        latestMetricChartJob = null;
        for (const label of kpiMonthLabels) label.textContent = month.label;
        for (const value of [kpiSignups, kpiRevenue, kpiHours]) if (value) value.textContent = '—';
        hideRecordedCharts();
        const request = rangeStart <= month.start && rangeEnd >= month.end
            ? detailsRequest : fetchAnalyticsData(month.start, month.end);
        request.catch(() => null).then(payload => {
            if (metricRead !== read || window.authSession?.getToken() !== token) return;
            const signupDatasets = Array.isArray(payload?.signups) ? buildSignupDatasets(payload.signups, month.days) : null;
            const revenue = Array.isArray(payload?.payments) ? buildRevenueDatasets(payload.payments, month.days) : null;
            const hoursDatasets = Array.isArray(payload?.doneSlots) ? buildDrivingHoursDatasets(payload.doneSlots, month.days) : null;
            const total = values => values.reduce((sum, value) => sum + (value ?? 0), 0);
            if (kpiSignups) kpiSignups.textContent = signupDatasets
                ? signupCountFormat.format(total(signupDatasets[0].data)) : 'Indisponible';
            if (kpiRevenue) kpiRevenue.textContent = revenue ? formatAnalyticsEuro(total(revenue.cents) / 100) : 'Indisponible';
            if (kpiHours) kpiHours.textContent = hoursDatasets
                ? `${total(hoursDatasets[0].data).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} h` : 'Indisponible';
            if (!signupDatasets && !revenue && !hoursDatasets) {
                metricRead = null;
                return;
            }
            const labels = month.days.map(day => day.label);
            latestMetricChartJob = {
                token,
                render() {
                    if (chartSignupsTotalCanvas && signupDatasets) {
                        const offerPeriods = dailyHatchingPeriods(signupOfferPeriods([month]), month);
                        chartSignupsTotalCanvas.hidden = false;
                        charts.signupsTotal = renderMetricChart(charts.signupsTotal, chartSignupsTotalCanvas,
                            labels, signupDatasets, dailyMetricChartOptions(signupChartOptions(offerPeriods), month),
                            [monthlyHatching]);
                        if (signupOffersLegend) signupOffersLegend.hidden = !offerPeriods.length;
                    }
                    if (chartRevenueTotalCanvas && revenue) {
                        chartRevenueTotalCanvas.hidden = false;
                        charts.revenueTotal = renderMetricChart(charts.revenueTotal, chartRevenueTotalCanvas, labels,
                            revenue.datasets, dailyMetricChartOptions(lineOptions({ euro: true, compact: true }), month));
                    }
                    if (chartHoursTotalCanvas && hoursDatasets) {
                        const holidayPeriods = dailyHatchingPeriods(schoolHolidayPeriods([month]), month);
                        chartHoursTotalCanvas.hidden = false;
                        charts.hoursTotal = renderMetricChart(charts.hoursTotal, chartHoursTotalCanvas, labels,
                            hoursDatasets, dailyMetricChartOptions(hatchedChartOptions(holidayPeriods, 'Vacances scolaires'), month),
                            [monthlyHatching]);
                        if (schoolHolidaysLegend) schoolHolidaysLegend.hidden = !holidayPeriods.length;
                    }
                }
            };
            renderAnalyticsCharts(latestMetricChartJob);
        });
    }

    async function refresh({ yearChanged = false } = {}) {
        const sequence = ++refreshSequence;
        const token = window.authSession?.getToken();
        latestChartJob = null;
        sourceBreakdown = null;
        signupDetails = null;
        packBreakdown = null;
        packEvolutionSequence++;
        const packEvolution = document.getElementById('signupPackEvolution');
        if (packEvolution) packEvolution.textContent = '';
        hideSignupOtherTooltip();
        setFeedback(packPurchaseFeedback, '', '');
        renderPackPurchaseWarning(document.getElementById('packPurchaseWarning'), 0);
        renderPackPurchaseWarning(document.getElementById('signupPackWarning'), 0);
        if (signupPackDetailsButton) signupPackDetailsButton.disabled = true;
        if (signupGeographyPeriod) signupGeographyPeriod.disabled = true;
        renderSignupGeography(null, '', 'Chargement des arrondissements…');
        if (signupPackContent) signupPackContent.hidden = true;
        if (signupPackMonth) signupPackMonth.disabled = true;
        document.getElementById('packCourseShare')?.setAttribute('hidden', '');
        if (signupPackList) signupPackList.replaceChildren();
        document.getElementById('signupPackLegacyList')?.replaceChildren();
        document.getElementById('signupPackOtherList')?.replaceChildren();
        const otherDetails = document.getElementById('signupPackOther');
        if (otherDetails) otherDetails.hidden = true;
        const legacyDetails = document.getElementById('signupPackLegacy');
        if (legacyDetails) legacyDetails.hidden = true;
        if (signupPackTotal) signupPackTotal.textContent = 'Chargement des packs…';
        if (signupPackMonthTotal) signupPackMonthTotal.textContent = 'Chargement du total…';
        if (signupSourceMonth) signupSourceMonth.disabled = true;
        if (signupSourceSummary) signupSourceSummary.replaceChildren();
        if (signupSourceTotal) signupSourceTotal.textContent = 'Chargement des sources…';
        if (chartSignupSourcesCanvas) chartSignupSourcesCanvas.hidden = true;
        setFeedback(chartFeedback, '', '');
        if (retryChartsBtn) retryChartsBtn.hidden = true;
        setFeedback(analyticsFeedback, 'Chargement des statistiques...', '');
        try {
            const check = requireAdmin();
            if (!check.ok) {
                window.location.href = 'connexion.html';
                return;
            }

            if (loginSection) loginSection.style.display = 'none';
            dashboardSection.classList.add('visible');
            if (adminActions) adminActions.style.display = '';

            updateRangeLabel();
            loadProspectConversions();

            const rangeStart = state.rangeStart;
            const rangeEnd = getRangeEnd();
            const months = buildMonthBuckets(rangeStart, monthsCount);
            const labels = months.map((m) => m.label);
            // Profitability and annual statistics are independent authenticated reads.
            refreshProfitability();
            refreshMonthlyReturn();
            const detailsRequest = fetchAnalyticsData(rangeStart, rangeEnd);
            refreshMonthMetrics(currentMetricMonth(), token, detailsRequest, rangeStart, rangeEnd, yearChanged);
            const payload = await detailsRequest;
            if (sequence !== refreshSequence || window.authSession?.getToken() !== token) return;
            const { packCatalog = [] } = payload;
            const signupsAvailable = Array.isArray(payload.signups);
            const signups = signupsAvailable ? payload.signups : [];
            const packPurchases = Array.isArray(payload.packPurchases) ? payload.packPurchases : null;
            const geography = payload.signupGeography;
            if (signupsAvailable || packPurchases) signupDetails = { geography, months, token };
            if (signupGeographyPeriod && geography?.months) {
                const previousMonth = signupGeographyPeriod.value?.slice(-2);
                signupGeographyPeriod.replaceChildren();
                const yearOption = document.createElement('option');
                yearOption.value = 'year';
                yearOption.textContent = 'Année entière';
                yearOption.selected = !/^\d{2}$/.test(previousMonth);
                signupGeographyPeriod.append(yearOption);
                for (const month of months) {
                    const option = document.createElement('option');
                    option.value = month.key;
                    option.textContent = month.start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
                    option.selected = month.key.endsWith(`-${previousMonth}`);
                    signupGeographyPeriod.append(option);
                }
                signupGeographyPeriod.disabled = false;
            }
            if (signupDetails) updateSignupGeography();
            else renderSignupGeography(null);
            if (signupPackContent) signupPackContent.hidden = !packPurchases;
            if (packPurchases) {
                packBreakdown = { purchases: packPurchases, catalog: packCatalog, months, token,
                    warnings: Array.isArray(payload.purchaseWarnings) ? payload.purchaseWarnings : [] };
                renderPackPurchaseWarning(document.getElementById('packPurchaseWarning'), payload.purchaseSummary?.missing_evidence, null, 'year');
            }
            if (packPurchases && signupPackMonth) {
                const selectedIndex = signupPackMonth.value
                    ? Number(signupPackMonth.value.slice(-2)) - 1 : new Date().getMonth();
                signupPackMonth.replaceChildren();
                months.forEach((month, index) => {
                    const option = document.createElement('option');
                    option.value = month.key;
                    option.textContent = month.start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
                    option.selected = index === selectedIndex;
                    signupPackMonth.append(option);
                });
                signupPackMonth.disabled = false;
                updateSignupPackDetails();
            }
            if (signupPackDetailsButton) signupPackDetailsButton.disabled = !signupDetails;
            if (packPurchases) {
                setFeedback(packPurchaseFeedback, '', '');
                if (openInitialPackDetails && signupPackDetailsPanel) {
                    openInitialPackDetails = false;
                    signupPackDetailsPanel.hidden = false;
                    signupPackDetailsButton?.setAttribute('aria-expanded', 'true');
                    updateSignupPackDetails();
                }
            } else {
                setFeedback(packPurchaseFeedback, 'Détail des achats de packs indisponible pour le moment.', 'error');
                if (signupPackTotal) signupPackTotal.textContent = 'Détail des achats de packs indisponible pour le moment.';
                if (signupPackMonthTotal) signupPackMonthTotal.textContent = 'Total du mois indisponible.';
            }

            const sourceSeries = buildSignupSourceSeries(signups, months);
            sourceBreakdown = { series: sourceSeries, months, token };
            if (signupSourceMonth) {
                const selectedIndex = signupSourceMonth.value
                    ? Number(signupSourceMonth.value.slice(-2)) - 1 : new Date().getMonth();
                signupSourceMonth.replaceChildren();
                months.forEach((month, index) => {
                    const option = document.createElement('option');
                    option.value = month.key;
                    option.textContent = month.start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
                    option.selected = index === selectedIndex;
                    signupSourceMonth.append(option);
                });
                signupSourceMonth.disabled = false;
                renderSignupSourceSummary(signupSourceSummary, signupSourceTotal, sourceSeries, months, signupSourceMonth.value, sourceLegendHandlers());
            }
            if (chartSignupSourcesCanvas) chartSignupSourcesCanvas.hidden = false;
            
            setFeedback(analyticsFeedback, '', '');
            latestChartJob = {
                token,
                render() {
                    if (chartSignupSourcesCanvas) {
                        const sourceOptions = lineOptions();
                        sourceOptions.plugins.legend.display = false;
                        sourceOptions.scales.y.ticks.precision = 0;
                        const currentSources = () => sequence === refreshSequence && sourceBreakdown?.token === token
                            && token === window.authSession?.getToken();
                        sourceOptions.plugins.tooltip = { callbacks: {
                            afterLabel: context => currentSources() && context.dataset.sourceKey === 'other'
                                ? signupOtherPointLines(sourceSeries, context.dataIndex, context.chart.width) : []
                        } };
                        charts.signupSources = createOrUpdateChart(charts.signupSources, chartSignupSourcesCanvas, {
                            type: 'line',
                            data: {
                                labels,
                                datasets: sourceSeries
                                    .filter(source => source.key !== 'unknown' || source.values.some(value => value > 0))
                                    .map(source => ({ ...lineDataset(source.label, source.values, source.color), sourceKey: source.key }))
                            },
                            options: sourceOptions
                        });
                    }
                }
            };
            // Figures and profitability remain available during library loading.
            renderAnalyticsCharts(latestChartJob);
        } catch (err) {
            if (sequence !== refreshSequence || window.authSession?.getToken() !== token) return;
            console.error(err);
            renderSignupGeography(null);
            setFeedback(packPurchaseFeedback, 'Achats de packs indisponibles pour le moment.', 'error');
            if (signupSourceTotal) signupSourceTotal.textContent = 'Sources indisponibles pour le moment.';
            if (signupPackTotal) signupPackTotal.textContent = 'Détail des packs indisponible pour le moment.';
            if (signupPackMonthTotal) signupPackMonthTotal.textContent = 'Total du mois indisponible.';
            setFeedback(analyticsFeedback, 'Impossible de charger les statistiques pour le moment.', 'error');
        }
    }

    window.refreshAnalytics = refresh;

    if (logoutBtn) {
        logoutBtn.addEventListener('click', () => {
            resetProspectUnconverted();
            logout();
        });
    }

    if (prevRangeBtn) {
        prevRangeBtn.addEventListener('click', async () => {
            const d = new Date(state.rangeStart);
            d.setFullYear(d.getFullYear() - 1);
            state.rangeStart = startOfYear(d);
            await refresh({ yearChanged: true });
        });
    }

    if (nextRangeBtn) {
        nextRangeBtn.addEventListener('click', async () => {
            const d = new Date(state.rangeStart);
            d.setFullYear(d.getFullYear() + 1);
            state.rangeStart = startOfYear(d);
            await refresh({ yearChanged: true });
        });
    }

    if (profitabilityHourlyRate) {
        profitabilityHourlyRate.addEventListener('change', refreshProfitability);
    }

    if (profitabilityMonth) {
        setDefaultProfitabilityMonth();
        profitabilityMonth.addEventListener('change', () => {
            refreshProfitability();
            refreshMonthlyReturn();
        });
    }

    refresh();
})();

(function (root, factory) {
    const calendar = typeof module === 'object' && module.exports ? require('./home-school-calendar') : root.BreteuilSchoolCalendar;
    const api = factory(calendar);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (!root.document) return;
    root.BreteuilHomeCampaign = api;
    if (root.document.currentScript?.hasAttribute('data-calendar-only')) return;
    // The checked-in calendar is shared with checkout so dates cannot vary by browser.
    const selected = api.select({ hostname: root.location.hostname, search: root.location.search });
    const html = root.document.documentElement;
    html.dataset.homeCampaign = selected.campaign;
    html.dataset.homeCampaignYear = String(selected.year);
    html.classList.toggle('home-campaign-active', Boolean(selected.campaign));
    String(selected.year).split('').forEach((digit, index) => html.style.setProperty(`--home-year-${index}`, `"${digit}"`));
    const labelYear = () => {
        root.document.querySelectorAll('[data-campaign-year-label]').forEach(node => node.setAttribute('aria-label', String(selected.year)));
        root.document.querySelectorAll('.newyear-art').forEach(node => node.setAttribute('aria-label',
            `Bonne année ${selected.year} : deux jeunes adultes sautent de joie parmi les ballons, feux d’artifice et confettis`));
    };
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', labelYear, { once: true });
    else labelYear();
})(typeof window === 'object' ? window : {}, function (calendar) {
    const campaigns = ['black-friday', 'noel', 'nouvel-an', 'saint-valentin', 'paques', 'halloween'];
    const DAY = 86400000;
    const format = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
    const iso = (year, month, day) => new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
    const addDays = (day, amount) => new Date(Date.parse(day + 'T12:00:00Z') + amount * DAY).toISOString().slice(0, 10);
    function parisDate(value = new Date()) {
        const parts = Object.fromEntries(format.formatToParts(new Date(value)).map(part => [part.type, part.value]));
        return `${parts.year}-${parts.month}-${parts.day}`;
    }
    function validDay(value) {
        return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
            && Number(value.slice(0, 4)) >= 1583 && Number(value.slice(0, 4)) <= 4099
            && Number.isFinite(Date.parse(value + 'T12:00:00Z'))
            && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
    }
    function validPeriods(periods) {
        if (!Array.isArray(periods)) return [];
        return periods.slice(0, 150).filter(row => row && ['toussaint', 'noel', 'printemps'].includes(row.kind)
            && validDay(row.start) && validDay(row.resume) && row.resume > row.start
            && Date.parse(row.resume) - Date.parse(row.start) <= 40 * DAY)
            .map(({ kind, start, resume }) => ({ kind, start, resume }));
    }
    function mergePeriods(base, newer) {
        const rows = new Map();
        [...validPeriods(base), ...validPeriods(newer)].forEach(row => rows.set(`${row.kind}-${row.start.slice(0, 4)}`, row));
        return [...rows.values()].sort((a, b) => a.start.localeCompare(b.start));
    }
    const defaultPeriods = validPeriods(calendar && calendar.periods);
    function normaliseSchoolRows(rows) {
        if (!Array.isArray(rows)) return [];
        return validPeriods(rows.filter(row => row && row.location === 'Aix-Marseille' && row.zones === 'Zone B'
            && !/enseign/i.test(row.population) && Number.isFinite(Date.parse(row.start_date)) && Number.isFinite(Date.parse(row.end_date)))
            .map(row => ({ kind: /Toussaint/i.test(row.description) ? 'toussaint' : /Noël/i.test(row.description) ? 'noel' : /Printemps/i.test(row.description) ? 'printemps' : '',
                start: parisDate(row.start_date), resume: parisDate(row.end_date) })));
    }
    // Gregorian computus (Meeus/Jones/Butcher), recalculated for each year.
    function easterSunday(year) {
        const a = year % 19, b = Math.floor(year / 100), c = year % 100;
        const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
        const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
        const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
        const n = h + l - 7 * m + 114;
        return iso(year, Math.floor(n / 31), n % 31 + 1);
    }
    function blackFriday(year) {
        // The Friday after the fourth Thursday can be the fifth Friday of November.
        const firstWeekday = new Date(Date.UTC(year, 10, 1)).getUTCDay();
        return iso(year, 11, 1 + (4 - firstWeekday + 7) % 7 + 21 + 1);
    }
    function windowsForYear(year, schoolPeriods = defaultPeriods) {
        const periods = validPeriods(schoolPeriods);
        const find = (kind, y) => periods.find(row => row.kind === kind && Number(row.start.slice(0, 4)) === y);
        const rows = [];
        const add = (campaign, start, end, priority, schoolExact = true, seasonYear = year) => rows.push({ campaign, start, end, priority, schoolExact, year: seasonYear });
        for (const target of [year, year + 1]) {
            const holiday = find('noel', target - 1);
            add('nouvel-an', iso(target - 1, 12, 27), holiday ? addDays(holiday.resume, 1) : iso(target, 1, 10), 100, Boolean(holiday), target);
        }
        add('saint-valentin', iso(year, 2, 1), iso(year, 2, 15), 60);
        const easter = easterSunday(year);
        add('paques', addDays(easter, -14), addDays(easter, 2), 50);
        const spring = find('printemps', year);
        add('paques', spring ? spring.start : iso(year, 4, 1), spring ? addDays(spring.resume, 1) : iso(year, 5, 10), 50, Boolean(spring));
        const autumn = find('toussaint', year);
        add('halloween', autumn ? autumn.start : iso(year, 10, 15), autumn ? addDays(autumn.resume, 1) : iso(year, 11, 9), 70, Boolean(autumn));
        const friday = blackFriday(year);
        add('black-friday', addDays(friday, -14), addDays(friday, 1), 80);
        add('noel', iso(year, 12, 1), iso(year, 12, 26), 90);
        return rows.sort((a, b) => a.start.localeCompare(b.start));
    }
    function select({ hostname = '', search = '', now = new Date(), schoolPeriods = defaultPeriods } = {}) {
        const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
        const query = new URLSearchParams(search);
        const day = local && validDay(query.get('date')) ? query.get('date') : parisDate(now);
        const year = Number(day.slice(0, 4)), month = Number(day.slice(5, 7));
        const preview = local ? query.get('campagne') : null;
        let seasonYear = month >= 7 ? year + 1 : year;
        if (local && /^\d{4}$/.test(query.get('annee') || '')) {
            const override = Number(query.get('annee'));
            if (override >= 1583 && override <= 4099) seasonYear = override;
        }
        if (preview === 'standard') return { campaign: '', year: seasonYear, date: day, preview: true };
        if (campaigns.includes(preview)) return { campaign: preview, year: seasonYear, date: day, preview: true };
        const active = windowsForYear(year, schoolPeriods).filter(row => row.start <= day && row.end >= day).sort((a, b) => b.priority - a.priority)[0];
        return { campaign: active ? active.campaign : '', year: active && active.campaign === 'nouvel-an' ? active.year : seasonYear,
            date: day, preview: false, schoolExact: active ? active.schoolExact : true };
    }
    const resolve = options => select(options).campaign;
    return { campaigns, defaultPeriods, validDay, validPeriods, mergePeriods, parisDate, normaliseSchoolRows,
        easterSunday, blackFriday, windowsForYear, select, resolve };
});

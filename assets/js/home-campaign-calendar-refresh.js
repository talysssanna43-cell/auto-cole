/* Monthly public-calendar refresh; never delays or repaints the first rendering. */
(function () {
    'use strict';
    const api = window.BreteuilHomeCampaign;
    if (!api || typeof fetch !== 'function') return;
    const key = 'breteuil-school-calendar-v1';
    try {
        const saved = JSON.parse(localStorage.getItem(key) || '{}');
        if (saved.checkedAt && Date.now() - saved.checkedAt >= 0 && Date.now() - saved.checkedAt < 30 * 86400000 && api.validPeriods(saved.periods).length) return;
    } catch (_) {}
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeout = controller ? setTimeout(() => controller.abort(), 5000) : null;
    const url = new URL('https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-calendrier-scolaire/records');
    url.search = new URLSearchParams({ where: 'location="Aix-Marseille"', limit: '100', order_by: 'start_date desc' });
    fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller ? controller.signal : undefined })
        .then(response => { if (!response.ok) throw Error('School calendar unavailable'); return response.json(); })
        .then(data => {
            const periods = api.normaliseSchoolRows(data.results);
            if (periods.length) { try { localStorage.setItem(key, JSON.stringify({ checkedAt: Date.now(), periods })); } catch (_) {} }
        }).catch(() => { /* The snapshot and recurring fallback remain available offline. */ })
        .finally(() => { if (timeout) clearTimeout(timeout); });
})();

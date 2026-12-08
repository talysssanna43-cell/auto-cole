(function (root) {
    'use strict';
    const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
    const isLocalHost = location => ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    const isLocalPreview = location => isLocalHost(location)
        && new URLSearchParams(location.search).get('integres') === '1';

    function validate(data) {
        if (data && !data.tests && Array.isArray(data.sessions)) data = { ...data, tests: data.sessions };
        if (data?.schemaVersion !== 1 || data.publicationStatus !== 'local_only' || data.ready !== true
            || !Array.isArray(data.tests) || !Array.isArray(data.themes) || !Array.isArray(data.exams)) throw Error('READY_CATALOG_INVALID');
        const ids = new Set();
        for (const session of data.tests) {
            if (!/^series-\d+$/.test(session.id) || ids.has(session.id) || !session.title?.trim()
                || !/^[a-f0-9]{64}$/.test(session.sourceHash) || session.questionCount !== 40
                || session.narration !== 'source-online' || !Number.isInteger(session.videoCount) || session.videoCount < 0
                || !Number.isInteger(session.animationCount) || session.animationCount < 0) throw Error('READY_CATALOG_INVALID');
            ids.add(session.id);
        }
        // A different question format or an unreviewed exam needs its own integration.
        if (data.themes.length || data.exams.length) throw Error('READY_CATALOG_UNSUPPORTED_SESSION');
        return data;
    }

    async function load(fetcher) {
        const response = await fetcher('assets/data/code-b-ready-catalog.json', { cache: 'no-store' });
        if (!response.ok) throw Error('READY_CATALOG_UNAVAILABLE');
        return validate(await response.json());
    }

    function render(view, data, { preview = false, studentEnabled = false } = {}) {
        const themes = view === 'themes' || view === 'courses';
        const exams = view === 'exams';
        const title = themes ? 'Par thème' : exams ? 'Examens blancs' : 'Par série';
        const list = themes ? data.themes : exams ? data.exams : data.tests;
        const intro = themes ? 'Travaille un sujet précis.'
            : exams ? 'Entraîne-toi dans les conditions de l’examen.'
            : `${list.length} séries de 40 questions pour réviser tous les thèmes.`;
        const heading = `<div class="cb-heading"><div><p class="cb-eyebrow">Auto-École Breteuil · Code B</p><h1>${title}</h1><p>${escape(intro)}</p></div></div>`;
        if (!list.length) return heading
            + `<p class="cb-empty">${themes ? 'Les entraînements par thème ne sont pas encore disponibles.' : 'Les examens blancs ne sont pas encore disponibles.'}</p>`;
        return heading + (!preview && !studentEnabled
            ? '<p class="cb-note">Les séries intégrées sont en attente d’ouverture aux comptes élèves. Tes résultats précédents restent conservés.</p>' : '')
            + '<div class="cb-grid">' + list.map(session => `<article class="cb-card"><div class="cb-card-body"><div class="cb-meta"><span>40 questions</span></div><h2>${escape(session.title)}</h2><p>Tous les thèmes du code, avec correction audio.</p><div class="cb-actions">${preview || studentEnabled
                ? `<a class="cb-btn primary" href="${preview ? 'code-b-rousseau-local.html' : 'code-b-rousseau.html'}#setup:${escape(session.id)}">Commencer la série</a>`
                : '<span class="cb-meta">En attente d’ouverture</span>'}</div></div></article>`).join('') + '</div>';
    }

    function renderProgress(data, nativeRecords, legacyHtml) {
        const catalog = validate(data);
        const sessions = new Map(catalog.tests.map(session => [session.id, session]));
        const records = (Array.isArray(nativeRecords) ? nativeRecords : []).filter(item =>
            item?.kind === 'rousseau_series' && item.version === 1 && item.protocol === 1
            && /^[a-z0-9-]{1,128}$/i.test(item.id || '') && /^series-\d+$/.test(item.sessionId || '')
            && /^[a-f0-9]{64}$/.test(item.sourceHash || '') && ['pedagogique', 'examen'].includes(item.mode)
            && Number.isFinite(item.finishedAt) && item.finishedAt >= 0 && item.total === 40
            && Number.isInteger(item.score) && item.score >= 0 && item.score <= 40)
            .sort((a, b) => b.finishedAt - a.finishedAt);
        const unique = new Map();
        for (const record of records) if (!unique.has(record.id)) unique.set(record.id, record);
        const history = [...unique.values()];
        const current = history.filter(record => sessions.get(record.sessionId)?.sourceHash === record.sourceHash);
        const completed = new Set(current.map(record => record.sessionId));
        const latest = current.slice(0, 5);
        const average = latest.length ? (Math.round(latest.reduce((n, record) => n + record.score, 0) / latest.length * 10) / 10) + ' / 40' : '—';
        const date = value => {
            const parsed = new Date(value);
            return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
        };
        const previous = String(legacyHtml || '').replace(/(<\/?\s*)h1\b/gi, '$1h2');
        const rows = history.map(record => {
            const active = sessions.get(record.sessionId)?.sourceHash === record.sourceHash;
            const title = record.title || sessions.get(record.sessionId)?.title || 'Série ' + record.sessionId.slice(7);
            return `<tr><td>${escape(date(record.finishedAt))}</td><td>${escape(title)}${active ? '' : '<br><small>Version précédente · résultat conservé</small>'}</td><td>Série · ${record.mode === 'examen' ? 'mode examen' : 'mode pédagogique'}</td><td>${record.score} / ${record.total}</td></tr>`;
        }).join('');
        return '<div class="cb-heading"><div><p class="cb-eyebrow">Auto-École Breteuil · Code B</p><h1>Ma progression</h1><p>Résultats des séries disponibles. Les anciennes séances restent conservées.</p></div><button class="cb-btn" data-action="sync">Actualiser</button></div>'
            + `<div class="cb-metrics"><div class="cb-metric"><strong>${completed.size} / ${sessions.size}</strong><span>Séries terminées</span></div><div class="cb-metric"><strong>${completed.size * 40} / ${sessions.size * 40}</strong><span>Questions des séries disponibles rencontrées</span></div><div class="cb-metric"><strong>${escape(average)}</strong><span>Moyenne des 5 dernières séries</span></div><div class="cb-metric"><strong>0</strong><span>Examens blancs distincts disponibles</span></div></div>`
            + '<p class="cb-note">Une série réalisée en mode examen reste une série d’entraînement ; elle n’est pas comptée comme un examen blanc distinct.</p>'
            + '<section><h2>Dernières séances intégrées</h2>'
            + (rows ? '<div class="cb-table-scroll"><table><thead><tr><th>Date</th><th>Série</th><th>Mode</th><th>Résultat</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
                : '<p class="cb-empty">Aucune série intégrée terminée.</p>')
            + '</section><details class="cb-previous-progress"><summary>Historique précédent</summary>' + previous + '</details>';
    }

    async function mountPreview(document, window) {
        const main = document.getElementById('cbMain');
        const banner = document.getElementById('cbPreview');
        if (banner) {
            banner.hidden = false;
            banner.textContent = 'Aperçu local des contenus intégrés · Aucun compte élève n’est modifié.';
        }
        try {
            const data = await load(window.fetch.bind(window));
            function update() {
                const view = window.location.hash.slice(1) || 'tests';
                document.querySelectorAll('[data-view]').forEach(link => {
                    if (link.dataset.view === (['course', 'courses'].includes(view) ? 'themes' : view)) link.setAttribute('aria-current', 'page');
                    else link.removeAttribute('aria-current');
                });
                main.innerHTML = view === 'progress'
                    ? '<h1>Ma progression</h1><p>Cet aperçu ne modifie aucun compte. Les résultats des essais restent dans le lecteur local ; tes notes élève existantes sont conservées.</p>'
                    : render(view, data, { preview: true });
            }
            window.addEventListener('hashchange', update);
            update();
        } catch {
            main.innerHTML = '<h1>Catalogue indisponible</h1><p>Les contenus terminés ne peuvent pas être vérifiés pour le moment. Aucune séance en préparation n’est ouverte.</p>';
        }
    }

    const api = { isLocalHost, isLocalPreview, validate, load, render, renderProgress, mountPreview };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.BreteuilCodeReady = api;
})(typeof globalThis === 'object' ? globalThis : this);

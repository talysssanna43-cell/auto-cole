(function () {
    'use strict';
    const registry = window.BRETEUIL_C1_CONTENT, host = document.querySelector('[data-c1-hub]');
    if (!registry || !host) return;
    const competency = host.dataset.competency || 'c1';
    const competencyNumber = competency.replace('c', '');
    const themes = Object.values(registry.themes).filter(theme => theme.id.startsWith(`${competency}_`));
    const progress = window.BRETEUIL_C1_PROGRESS;
    const meta = {
        c1: { title: 'Compétence 1', description: 'Maîtriser le maniement du véhicule dans un trafic faible ou nul.', total: 9 },
        c2: { title: 'Compétence 2', description: 'Appréhender la route et circuler dans un trafic normal.', total: 8 }
    }[competency] || { title: `Compétence ${competencyNumber}`, description: 'Réviser les objectifs du livret d’apprentissage.', total: themes.length };
    const coversByCompetency = {
        c1: ['../livret-theme-01/compteur', 'siege-distance', 'mains', 'frein-main', 'pedales', 'levier', 'virage-droite', 'controle-direct', 'recul-exterieur'],
        c2: ['route', 'trajectoire.svg', 'virage-gauche', 'mains', 'freinage.svg', 'tourner-gauche', 'retro-interieur', 'tourner-droite']
    };
    const covers = coversByCompetency[competency] || coversByCompetency.c1;
    const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const icon = name => `<i class="fa-solid fa-${name}" aria-hidden="true"></i>`;
    void progress.init();
    function refresh() {
        host.querySelectorAll('[data-theme-card]').forEach(card => {
            const passed = progress.status(card.dataset.themeCard).passed;
            card.classList.toggle('is-acquired', passed);
            card.querySelector('[data-card-status]').textContent = passed ? 'Acquis · Thème validé' : 'À valider';
        });
        const count = themes.filter(t => progress.status(t.id).passed).length;
        host.querySelectorAll('[data-c1-count]').forEach(el => { el.textContent = `${count} / ${themes.length} thèmes validés`; });
        host.querySelectorAll('[data-c1-total]').forEach(el => { el.value = count; });
    }
    function show(id, navigate = false) {
        const theme = registry.themes[id];
        if (navigate) {
            const url = new URL(location.href);
            theme ? url.searchParams.set('theme', id) : url.searchParams.delete('theme');
            url.searchParams.delete('activite');
            history.replaceState(null, '', url);
        }
        if (theme) {
            host.innerHTML = `<button class="c1-back" data-home>${icon('arrow-left')} ${esc(meta.title)}</button><header class="c1-theme-heading"><span class="c1-kicker">Thème ${id.split('_')[1]} sur ${themes.length}</span><h1 tabindex="-1">${esc(theme.title)}</h1></header><div data-breteuil-c1></div>`;
            const target = host.querySelector('[data-breteuil-c1]');
            if (!navigate && host.dataset.initialActivity) target.dataset.initialActivity = host.dataset.initialActivity;
            window.BRETEUIL_C1_PLAYER.mount(target, theme.id);
            host.querySelector('[data-home]').addEventListener('click', () => show(null, true));
        } else {
            host.innerHTML = `<header class="c1-overview"><span class="c1-kicker">Livret d’apprentissage</span><h1 tabindex="-1">${esc(meta.title)}</h1><p>${esc(meta.description)}</p><div class="c1-overall"><strong data-c1-count></strong><progress max="${themes.length}" value="0" data-c1-total aria-label="Thèmes validés de la ${esc(meta.title.toLowerCase())}"></progress></div></header><div class="c1-grid">${themes.map((t, i) => `<article class="c1-card" data-theme-card="${t.id}"><figure><img src="assets/images/livret-c1/${covers[i]}${covers[i].includes('.') ? '' : '.jpg'}" loading="lazy" width="1440" height="810" alt=""><span>THÈME ${i + 1}</span></figure><div><span class="c1-card-status" data-card-status></span><h2>${esc(t.short)}</h2><p>${esc(t.title)}</p><small>${t.courses.length} partie${t.courses.length > 1 ? 's' : ''} · ${t.videos.length} vidéo${t.videos.length > 1 ? 's' : ''} · ${t.quizzes[t.quizId].length} questions</small><button class="c1-open" data-theme="${t.id}">Ouvrir le thème ${icon('arrow-right')}</button></div></article>`).join('')}</div><p class="bt-save-note">${esc(progress.message())}</p>`;
            host.querySelectorAll('[data-theme]').forEach(button => button.addEventListener('click', () => show(button.dataset.theme, true)));
        }
        refresh();
        if (navigate) { host.querySelector('h1')?.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: 'instant' }); }
    }
    window.addEventListener('breteuil:c1-progress', refresh);
    show(new URLSearchParams(location.search).get('theme') || host.dataset.initialTheme);
})();

(function () {
    'use strict';

    const header = document.querySelector('.navbar, .formation-nav, .article-nav');
    if (!header || document.getElementById('seasonal-offer-banner')) return;

    const assetVersion = '?v=20261110-fetes-3d';
    function loadScript(name, calendarOnly = false) {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = '/assets/js/' + name + '.js' + assetVersion;
            if (calendarOnly) script.setAttribute('data-calendar-only', '');
            script.addEventListener('load', resolve, { once: true });
            script.addEventListener('error', reject, { once: true });
            document.head.append(script);
        });
    }

    async function getPricing() {
        if (!window.BreteuilSeasonalOffer) {
            if (!window.BreteuilHomeCampaign) {
                if (!window.BreteuilSchoolCalendar) await loadScript('home-school-calendar');
                await loadScript('home-campaign', true);
            }
            await loadScript('seasonal-pack-offer');
        }
        return window.BreteuilSeasonalOffer;
    }

    const offerSeasons = {
        'black-friday': 'du Black Friday',
        noel: 'de Noël',
        'nouvel-an': 'du Nouvel An',
        'saint-valentin': 'de la Saint-Valentin',
        paques: 'de Pâques',
        halloween: 'd’Halloween'
    };

    function createBanner() {
        const banner = document.createElement('div');
        banner.id = 'seasonal-offer-banner';
        banner.hidden = true;
        banner.innerHTML = '<a class="seasonal-bar-link"><span class="seasonal-bar-label">' +
            '<svg viewBox="0 0 128 112" aria-hidden="true" focusable="false"><use></use></svg><strong></strong></span>' +
            '<span class="seasonal-bar-timer" role="timer" aria-live="off" aria-label="Temps restant pour profiter de l’offre"></span>' +
            '<span class="seasonal-bar-action">Voir les offres <span aria-hidden="true">→</span></span></a>';
        const preparedStyle = document.querySelector('link[data-seasonal-offer-style]');
        const style = preparedStyle || document.createElement('link');
        style.addEventListener('load', () => { banner.hidden = !banner.dataset.theme; }, { once: true });
        if (!preparedStyle) {
            style.rel = 'stylesheet';
            style.href = '/assets/css/seasonal-offer-bar.css' + assetVersion;
            document.head.append(style);
        }

        if (header.classList.contains('article-nav')) {
            const shell = document.createElement('div');
            shell.className = 'seasonal-bar-article-header';
            header.before(shell);
            shell.append(header, banner);
        } else {
            header.append(banner);
        }
        return { banner, style };
    }

    const realTimeRoute = /^\/(?:inscription|devis|reservation|connexion|reset-password|admin|espace|moniteur)(?:[./-]|$)/;
    const publicPageRoute = /^\/(?:[a-z][a-z0-9-]*(?:\.html)?\/?)?$/i;

    function preservePreviewLinks(previewDate) {
        function updateLink(link) {
            const href = link.getAttribute('href');
            if (!href || href.startsWith('#') || link.hasAttribute('download')) return;
            let target;
            try {
                target = new URL(href, window.location.href);
            } catch (_) {
                return;
            }
            if (target.origin !== window.location.origin || !publicPageRoute.test(target.pathname)
                || realTimeRoute.test(target.pathname) || target.searchParams.has('date')) return;
            target.searchParams.set('date', previewDate);
            link.setAttribute('href', target.pathname + target.search + target.hash);
        }

        const updatePageLinks = () => document.querySelectorAll('a[href]').forEach(updateLink);
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', updatePageLinks, { once: true });
        else updatePageLinks();
        // The shared footer and some pack links are rendered after the initial scan.
        function updateClickedLink(event) {
            const link = event.target.closest?.('a[href]');
            if (link) updateLink(link);
        }
        document.addEventListener('click', updateClickedLink, true);
        document.addEventListener('auxclick', updateClickedLink, true);
    }

    async function start() {
        const pricing = await getPricing();
        if (!pricing) return;
        const calendar = window.BreteuilHomeCampaign;
        const params = new URLSearchParams(window.location.search);
        const previewDate = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(window.location.hostname)
            && !realTimeRoute.test(window.location.pathname) && calendar.validDay(params.get('date')) ? params.get('date') : null;
        if (previewDate) preservePreviewLinks(previewDate);
        const loadedAt = Date.now();
        const previewAt = previewDate ? Date.parse(previewDate + 'T12:00:00Z') : null;
        const now = () => previewAt === null ? Date.now() : previewAt + (Date.now() - loadedAt);
        const format = new Intl.DateTimeFormat('fr-FR', {
            timeZone: 'Europe/Paris', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'
        });

        const target = new URLSearchParams({ formation: 'permis', packs: '1' });
        const automatic = /\/tarifs(?:\.html)?\/?$/.test(window.location.pathname) && params.get('transmission') === 'auto';
        if (automatic) target.set('transmission', 'auto');
        if (previewDate) target.set('date', previewDate);

        let view;
        let active = null;
        let timeout;
        function tick() {
            clearTimeout(timeout);
            const instant = now();
            const offer = pricing.getOffer(instant);
            if (offer) {
                view ||= createBanner();
                const { banner, style } = view;
                if (active?.id !== offer.id || active?.endsAt !== offer.endsAt) {
                    banner.dataset.theme = offer.id;
                    banner.querySelector('strong').textContent = 'Nos offres ' + offerSeasons[offer.id] + ' se terminent dans';
                    banner.querySelector('use').setAttribute('href', '/assets/seasonal-pack-decorations.svg' + assetVersion + '#' + offer.id);
                    const link = banner.querySelector('a');
                    link.href = '/tarifs.html?' + target + (automatic ? '#auto-pricing' : '#permis-b');
                    link.title = 'Fin le ' + format.format(offer.endsAt) + ' (heure de Paris)';
                    if (style.sheet) banner.hidden = false;
                }
                const [hours, minutes, seconds] = pricing.remainingTime(offer.endsAt, instant);
                banner.querySelector('[role="timer"]').textContent = hours + ' h ' + minutes + ' min ' + seconds + ' s';
            } else if (view && active) {
                view.banner.hidden = true;
                delete view.banner.dataset.theme;
            }
            active = offer;
            if (!document.hidden) timeout = setTimeout(tick, offer ? 1000 - instant % 1000 : 60000 - instant % 60000);
        }
        document.addEventListener('visibilitychange', tick);
        tick();
    }

    start().catch(() => { /* A failed seasonal resource must not interrupt navigation. */ });
})();

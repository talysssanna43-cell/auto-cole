(function () {
    'use strict';

    var GTM_ID = 'GTM-K6T6TLP2';
    var ANALYTICS_ORIGIN = 'https://autoecolebreteuil.com';
    var ANALYTICS_PAGES = new Set([
        '', 'index', 'avis', 'boite-automatique-ou-manuelle', 'code', 'conduite-accompagnee',
        'conseiller', 'conseils-permis', 'contact', 'devis', 'devis-envoye',
        'financement-permis', 'inscription', 'inscription-success',
        'permis-accelere', 'permis-b', 'permis-boite-automatique', 'permis-boite-manuelle',
        'permis-intensif', 'permis-pas-cher-marseille', 'qui-sommes-nous', 'tarifs',
        'apres-echec-examen-pratique-permis-b-marseille', 'eviter-erreurs-examen-pratique-permis-b-marseille',
        'jour-examen-permis-b-marseille', 'quel-pack-permis-b-choisir-marseille'
    ]);
    var ANALYTICS_REFERRERS = new Set([
        'google.com', 'google.fr', 'bing.com', 'duckduckgo.com', 'qwant.com',
        'search.yahoo.com', 'fr.search.yahoo.com', 'pagesjaunes.fr', 'vroomvroom.fr'
    ]);
    var STORAGE_KEY = 'aeb_analytics_consent';
    var CONSENT_DURATION_MS = 180 * 24 * 60 * 60 * 1000;
    var gtmLoaded = false;
    var memoryChoice = null;
    var storageUnavailable = false;
    var panelOpener = null;

    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () {
        window.dataLayer.push(arguments);
    };

    window.gtag('consent', 'default', {
        ad_storage: 'denied',
        analytics_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
        functionality_storage: 'granted',
        security_storage: 'granted',
        wait_for_update: 500
    });
    window.gtag('set', 'ads_data_redaction', true);

    function isAnalyticsPage(address) {
        var page = address.pathname.replace(/\/+$/, '').replace(/^\/|\.html$/g, '');
        return ANALYTICS_PAGES.has(page) && !(page === 'inscription' && address.searchParams.get('admin') === 'true');
    }

    function analyticsLocation() {
        var current = new URL(window.location.href);
        var location = new URL(ANALYTICS_ORIGIN);
        location.pathname = current.pathname;
        // Preserve the documented Google Business Profile link without forwarding arbitrary campaign values.
        if (current.searchParams.get('utm_source') === 'gmb') location.searchParams.set('utm_source', 'gmb');
        return location.href;
    }

    function analyticsReferrer() {
        try {
            var referrer = new URL(document.referrer);
            if (referrer.origin === ANALYTICS_ORIGIN) {
                return isAnalyticsPage(referrer) ? referrer.origin + referrer.pathname : '';
            }
            var domain = referrer.hostname.replace(/^www\./, '');
            return referrer.protocol === 'https:' && !referrer.port && ANALYTICS_REFERRERS.has(domain)
                ? referrer.origin + '/' : '';
        } catch (error) {
            return '';
        }
    }

    function readChoice() {
        if (storageUnavailable) return memoryChoice;
        try {
            var saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
            if (!saved || !['granted', 'denied'].includes(saved.choice) || !Number.isFinite(saved.savedAt)) return null;
            if (Date.now() - saved.savedAt > CONSENT_DURATION_MS || saved.savedAt > Date.now()) {
                window.localStorage.removeItem(STORAGE_KEY);
                return null;
            }
            return saved.choice === 'granted' ? 'granted' : 'denied';
        } catch (error) {
            storageUnavailable = true;
            return memoryChoice;
        }
    }

    function saveChoice(choice) {
        memoryChoice = choice;
        try {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
                choice: choice,
                savedAt: Date.now()
            }));
        } catch (error) {
            storageUnavailable = true;
            // The choice still applies to the current page when storage is unavailable.
        }
    }

    function clearAnalyticsCookies() {
        var names = document.cookie.split(';').map(function (cookie) { return cookie.split('=')[0].trim(); });
        var hostParts = window.location.hostname.split('.');
        var domains = [''];
        for (var i = 0; i < hostParts.length - 1; i += 1) domains.push(hostParts.slice(i).join('.'));
        var pathParts = window.location.pathname.split('/');
        var paths = ['/'];
        for (var p = 1; p < pathParts.length; p += 1) paths.push(pathParts.slice(0, p + 1).join('/'));
        names.filter(function (name) { return /^(?:_ga(?:_|$)|_gid$|_gat(?:_|$)|_gac_|_gcl_)/.test(name); }).forEach(function (name) {
            domains.forEach(function (domain) {
                paths.forEach(function (path) {
                    document.cookie = name + '=; Max-Age=0; Path=' + path + (domain ? '; Domain=' + domain : '') + '; SameSite=Lax';
                });
            });
        });
    }

    function loadGoogleTagManager() {
        if (window.location.origin !== ANALYTICS_ORIGIN) return;
        if (gtmLoaded || document.querySelector('script[data-aeb-gtm]')) return;
        gtmLoaded = true;

        window.gtag('set', {
            page_location: analyticsLocation(),
            page_referrer: analyticsReferrer()
        });
        window.dataLayer.push({
            'gtm.start': Date.now(),
            event: 'gtm.js'
        });

        var script = document.createElement('script');
        script.async = true;
        script.dataset.aebGtm = 'true';
        script.src = 'https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(GTM_ID);
        document.head.appendChild(script);
    }

    function applyChoice(choice) {
        var granted = choice === 'granted' && isAnalyticsPage(new URL(window.location.href));
        window.gtag('consent', 'update', {
            ad_storage: 'denied',
            analytics_storage: granted ? 'granted' : 'denied',
            ad_user_data: 'denied',
            ad_personalization: 'denied'
        });

        if (granted) loadGoogleTagManager();
    }

    function trackEvent(name, parameters) {
        if (readChoice() !== 'granted' || !isAnalyticsPage(new URL(window.location.href)) || typeof window.gtag !== 'function') return false;
        window.gtag('event', name, parameters || {});
        return true;
    }

    function trackOnce(key, name, parameters) {
        var storageKey = 'aeb_event_' + key;

        try {
            if (window.sessionStorage.getItem(storageKey)) return false;
        } catch (error) {
            // Tracking can continue without deduplication when session storage is unavailable.
        }

        if (!trackEvent(name, parameters)) return false;

        try {
            window.sessionStorage.setItem(storageKey, 'true');
        } catch (error) {
            // The event was still sent when session storage is unavailable.
        }

        return true;
    }

    function normalizedPath() {
        return window.location.pathname.replace(/\/+$/, '') || '/';
    }

    function trackConfirmationPage() {
        var path = normalizedPath();

        if (/\/devis-envoye(?:\.html)?$/.test(path)) {
            trackOnce('quote_' + path + window.location.search, 'generate_lead', {
                lead_type: 'quote',
                source_page: path
            });
        }

        if (/\/inscription-success(?:\.html)?$/.test(path)) {
            trackOnce('registration_' + path, 'sign_up', {
                method: 'website',
                source_page: path
            });
        }
    }

    function observeContactSuccess() {
        if (!/\/contact(?:\.html)?$/.test(normalizedPath())) return;

        var feedback = document.getElementById('contactFeedback');
        if (!feedback) return;
        var contactTracked = false;

        function checkFeedback() {
            if (contactTracked) return;
            var message = (feedback.textContent || '')
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toLowerCase();

            if (message.indexOf('message envoye avec succes') === -1) return;
            contactTracked = trackEvent('generate_lead', {
                lead_type: 'contact',
                source_page: normalizedPath()
            });
        }

        var observer = new MutationObserver(checkFeedback);
        observer.observe(feedback, { childList: true, characterData: true, subtree: true });
    }

    document.addEventListener('click', function (event) {
        var link = event.target.closest('a[href]');
        if (!link) return;

        var href = link.getAttribute('href') || '';
        if (/^tel:/i.test(href)) {
            trackEvent('click_to_call', {
                contact_method: 'phone',
                source_page: normalizedPath()
            });
            return;
        }

        try {
            var destination = new URL(href, window.location.href);
            var destinationPath = destination.pathname.replace(/\/+$/, '');

            if (/\/devis(?:\.html)?$/.test(destinationPath)) {
                trackEvent('quote_start', { source_page: normalizedPath() });
            }

            if (/\/inscription(?:\.html)?$/.test(destinationPath)) {
                trackEvent('registration_start', { source_page: normalizedPath() });
            }
        } catch (error) {
            // Ignore malformed or non-navigation links.
        }
    });

    function injectStyles() {
        if (document.getElementById('aebConsentStyles')) return;

        var style = document.createElement('style');
        style.id = 'aebConsentStyles';
        style.textContent = [
            '.aeb-consent{position:fixed;inset:0;box-sizing:border-box;width:calc(100% - 32px);max-width:620px;max-height:calc(100dvh - 32px);overflow:auto;overscroll-behavior:contain;margin:auto;padding:0;background:#fff;color:#25212a;border:1px solid #f5f5f7;border-radius:16px;box-shadow:0 16px 40px rgba(28,28,36,0.18);font-family:Poppins,Arial,sans-serif}',
            '.aeb-consent:not([open]){display:none}',
            '.aeb-consent::backdrop{background:rgba(24,18,25,.40)}',
            '.aeb-consent__body{padding:16px 22px 20px}',
            '[data-consent-intro] .aeb-consent__body{display:flex;flex-direction:column}',
            '.aeb-consent__skip{order:-1;align-self:flex-start;min-height:44px;max-width:100%;padding:4px 8px 4px 0;border:0;background:transparent;color:#40353f;font:600 .875rem/1.35 Poppins,Arial,sans-serif;text-align:left;text-decoration:underline;text-underline-offset:3px;cursor:pointer}',
            '.aeb-consent__skip:hover{text-decoration-thickness:2px;color:#f00078}',
            '.aeb-consent__title{margin:0 0 8px;font-size:1.28rem;line-height:1.3;color:#25212a}',
            '.aeb-consent__title:focus{outline:none}',
            '.aeb-consent__text{margin:0;color:#514650;font-size:.9rem;line-height:1.5}',
            '.aeb-consent__text a{color:#f00078;font-weight:700;text-decoration:underline;text-underline-offset:2px}',
            '.aeb-consent__actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border-top:1px solid #f5f5f7}',
            '#aebConsentPanel .aeb-consent__button{min-height:48px;padding:8px 10px;border:0;border-radius:0!important;background:#fff;color:#25212a;font:600 .875rem/1.3 Poppins,Arial,sans-serif;cursor:pointer}',
            '#aebConsentPanel .aeb-consent__button:hover{background:#f5f5f7}',
            '#aebConsentPanel .aeb-consent__button--primary{background:#f00078;color:#fff}',
            '#aebConsentPanel .aeb-consent__button--primary:hover{background:#f00078}',
            '.aeb-consent__option{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;margin-top:12px;padding:8px 12px;background:#f5f5f7;border:1px solid #f5f5f7;border-radius:10px;font-size:.9rem;cursor:pointer}',
            '.aeb-consent__option input{flex:none;width:20px;height:20px;accent-color:#f00078}',
            '.aeb-consent :is(button,a):focus-visible{outline:3px solid #f00078;outline-offset:2px}',
            '.aeb-consent__actions .aeb-consent__button:focus-visible{outline-color:currentColor;outline-offset:-5px}',
            '.footer-consent-link{padding:0;border:0;background:transparent;color:rgba(255,255,255,.9);font:inherit;cursor:pointer}',
            '.footer-consent-link:hover{color:#f00078}',
            '.footer-consent-link:focus-visible{outline:2px solid #f00078;outline-offset:3px}',
            '@media(max-width:560px){.aeb-consent{width:calc(100% - 20px);max-height:calc(100dvh - 20px)}.aeb-consent__body{padding:12px 16px 16px}.footer-bottom:has(.footer-consent-link){padding-bottom:calc(72px + env(safe-area-inset-bottom, 0px))}}'
        ].join('');
        document.head.appendChild(style);
    }

    function closePanel() {
        var panel = document.getElementById('aebConsentPanel');
        if (panel && panel.open) panel.close();
        if (panelOpener && panelOpener.isConnected) panelOpener.focus({ preventScroll: true });
        panelOpener = null;
    }

    function choose(choice) {
        saveChoice(choice);
        applyChoice(choice);
        if (choice === 'granted') trackConfirmationPage();
        closePanel();
        if (choice === 'denied') {
            clearAnalyticsCookies();
            // An already executed third-party script cannot be unloaded reliably.
            if (gtmLoaded) window.location.reload();
        }
    }

    function showPreferences(panel, visible) {
        panel.querySelector('[data-consent-intro]').hidden = visible;
        panel.querySelector('[data-consent-preferences]').hidden = !visible;
        panel.setAttribute('aria-labelledby', visible ? 'aebConsentPreferencesTitle' : 'aebConsentTitle');
        panel.setAttribute('aria-describedby', visible ? 'aebConsentPreferencesText' : 'aebConsentText');
        panel.scrollTop = 0;
    }

    function openPanel(opener) {
        injectStyles();
        var panel = document.getElementById('aebConsentPanel');

        if (!panel) {
            panel = document.createElement('dialog');
            panel.id = 'aebConsentPanel';
            panel.className = 'aeb-consent';
            panel.innerHTML = [
                '<div data-consent-intro>',
                    '<div class="aeb-consent__body">',
                        '<h2 class="aeb-consent__title" id="aebConsentTitle" tabindex="-1" autofocus>Gestion des cookies</h2>',
                        '<button class="aeb-consent__skip" type="button" data-consent-choice="denied">Continuer sans accepter</button>',
                        '<p class="aeb-consent__text" id="aebConsentText">Avec votre accord, Google Analytics nous aide à mesurer la fréquentation du site. Ces cookies sont facultatifs. Vous pouvez modifier votre choix à tout moment via « Gérer les cookies » en bas de page. <a href="confidentialite.html#mesure-audience">En savoir plus</a>.</p>',
                    '</div>',
                    '<div class="aeb-consent__actions">',
                        '<button class="aeb-consent__button" type="button" data-consent-customize>Choisir mes cookies</button>',
                        '<button class="aeb-consent__button aeb-consent__button--primary" type="button" data-consent-choice="granted">J’accepte</button>',
                    '</div>',
                '</div>',
                '<div data-consent-preferences hidden>',
                    '<div class="aeb-consent__body">',
                        '<h2 class="aeb-consent__title" id="aebConsentPreferencesTitle" tabindex="-1">Choisir mes cookies</h2>',
                        '<p class="aeb-consent__text" id="aebConsentPreferencesText">Les cookies nécessaires au fonctionnement du site restent actifs. Vous pouvez autoriser la mesure d’audience avec Google Analytics.</p>',
                        '<label class="aeb-consent__option">Mesure d’audience <input type="checkbox" data-consent-analytics></label>',
                    '</div>',
                    '<div class="aeb-consent__actions">',
                        '<button class="aeb-consent__button" type="button" data-consent-back>Retour</button>',
                        '<button class="aeb-consent__button aeb-consent__button--primary" type="button" data-consent-save>Enregistrer mon choix</button>',
                    '</div>',
                '</div>'
            ].join('');
            document.body.appendChild(panel);
            panel.addEventListener('cancel', function (event) {
                event.preventDefault();
                closePanel();
            });

            panel.querySelectorAll('[data-consent-choice]').forEach(function (button) {
                button.addEventListener('click', function () {
                    choose(button.dataset.consentChoice);
                });
            });
            var analytics = panel.querySelector('[data-consent-analytics]');
            var customize = panel.querySelector('[data-consent-customize]');
            customize.addEventListener('click', function () {
                analytics.checked = readChoice() === 'granted';
                showPreferences(panel, true);
                panel.querySelector('#aebConsentPreferencesTitle').focus();
            });
            panel.querySelector('[data-consent-back]').addEventListener('click', function () {
                showPreferences(panel, false);
                customize.focus();
            });
            panel.querySelector('[data-consent-save]').addEventListener('click', function () {
                choose(analytics.checked ? 'granted' : 'denied');
            });
        }

        panelOpener = opener || null;
        showPreferences(panel, false);
        if (!panel.open) panel.showModal();
        panel.querySelector('#aebConsentTitle').focus({ preventScroll: true });
    }

    document.addEventListener('click', function (event) {
        var opener = event.target.closest('[data-consent-open]');
        if (!opener) return;
        event.preventDefault();
        openPanel(opener);
    });

    var initialChoice = readChoice();
    if (initialChoice) applyChoice(initialChoice);
    if (initialChoice !== 'granted') clearAnalyticsCookies();

    window.addEventListener('storage', function (event) {
        if (event.key !== STORAGE_KEY && event.key !== null) return;
        memoryChoice = null;
        var choice = readChoice();
        applyChoice(choice);
        if (choice !== 'granted') {
            clearAnalyticsCookies();
            if (gtmLoaded) window.location.reload();
        }
        if (!choice && isAnalyticsPage(new URL(window.location.href))) openPanel();
        else closePanel();
    });

    function initializeInterface() {
        injectStyles();
        trackConfirmationPage();
        observeContactSuccess();
    }

    if (!initialChoice && isAnalyticsPage(new URL(window.location.href))) {
        if (document.body) {
            openPanel();
        } else {
            var bodyObserver = new MutationObserver(function () {
                if (!document.body) return;
                bodyObserver.disconnect();
                if (!readChoice()) openPanel();
            });
            bodyObserver.observe(document.documentElement, { childList: true });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initializeInterface);
    } else {
        initializeInterface();
    }

    window.aebConsentManager = {
        open: openPanel,
        getChoice: readChoice,
        trackEvent: trackEvent
    };
})();

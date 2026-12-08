(function () {
    function loadConsentManager(onReady) {
        if (window.aebConsentManager) {
            onReady();
            return;
        }

        var existing = document.querySelector('script[data-consent-manager]');
        if (existing) {
            existing.addEventListener('load', onReady, { once: true });
            return;
        }

        var script = document.createElement('script');
        script.src = '/assets/js/consent-manager.js?v=20261121-analytics';
        script.dataset.consentManager = 'true';
        script.addEventListener('load', onReady, { once: true });
        document.head.appendChild(script);
    }

    function loadAnalyticsEvents() {
        if (window.aebAnalyticsEventsLoaded || document.querySelector('script[data-aeb-analytics-events]')) return;

        window.aebAnalyticsEventsLoaded = true;
        var script = document.createElement('script');
        script.src = 'assets/js/site-analytics-events.js?v=20260920';
        script.dataset.aebAnalyticsEvents = 'true';
        document.head.appendChild(script);
    }

    function ensureFooterAssets() {
        var hasPoppins = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some(function (link) {
            return link.href.indexOf('family=Poppins') !== -1 || link.href.indexOf('/assets/performance/poppins-') !== -1 || link.href.indexOf('site-fonts.css') !== -1 || link.dataset.siteFonts === 'poppins';
        });
        var hasFontAwesome = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some(function (link) {
            return link.href.indexOf('font-awesome') !== -1 || link.href.indexOf('fontawesome') !== -1 || link.dataset.siteIcons === 'fontawesome';
        });

        if (!hasPoppins) {
            var fontLink = document.createElement('link');
            fontLink.rel = 'stylesheet';
            fontLink.href = 'assets/css/site-fonts.css?v=20261006-performance';
            document.head.appendChild(fontLink);
        }

        if (!hasFontAwesome) {
            var link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = 'assets/vendor/fontawesome/css/all.min.css';
            document.head.appendChild(link);
        }
    }

    function isMobileNavigationDevice() {
        var userAgentDataMobile = navigator.userAgentData && navigator.userAgentData.mobile;
        var mobileUserAgent = /Android|iPhone|iPad|iPod|IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent);
        var iPadDesktopMode = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
        var coarsePointer = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
        var compactTouchViewport = window.innerWidth <= 1024
            && navigator.maxTouchPoints > 0
            && coarsePointer;
        var compactTouchScreen = window.screen
            && window.screen.width <= 1024
            && window.screen.height <= 1366
            && navigator.maxTouchPoints > 0
            && coarsePointer;
        var compactPhoneScreen = window.screen
            && Math.min(window.screen.width, window.screen.height) <= 560
            && Math.max(window.screen.width, window.screen.height) <= 1000;
        return Boolean(
            userAgentDataMobile
            || mobileUserAgent
            || iPadDesktopMode
            || compactTouchViewport
            || compactTouchScreen
            || compactPhoneScreen
            || window.innerWidth <= 768
        );
    }

    function injectNavigationStyles(forceRefresh) {
        var mobileNavigationDevice = isMobileNavigationDevice();
        document.documentElement.dataset.siteMobileNavigation = String(mobileNavigationDevice);
        var preparedStyles = document.querySelector('link[data-navigation-performance]');
        if (preparedStyles && preparedStyles.sheet) {
            return;
        }
        var existingStyles = document.getElementById('siteNavigationStyles');
        if (existingStyles && !forceRefresh) return;
        if (existingStyles) existingStyles.remove();

        var desktopHoverMedia = mobileNavigationDevice ? '(min-width: 1681px)' : 'all';
        var desktopZoomMedia = mobileNavigationDevice ? 'not all' : '(max-width: 1680px)';
        var mobileNavigationMedia = mobileNavigationDevice ? '(max-width: 1680px)' : 'not all';
        var compactPhoneMedia = mobileNavigationDevice ? '(max-width: 560px)' : 'not all';

        var style = document.createElement('style');
        style.id = 'siteNavigationStyles';
        style.textContent = `
            body:has(.site-unified-navigation[data-navigation-prepared="true"]) {
                padding-top: 0 !important;
            }

            .navbar.site-unified-navigation,
            .formation-nav.site-unified-navigation {
                position: sticky;
                top: 0;
                z-index: 1000;
                width: 100%;
                background: #fff;
                border: 0;
                box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
            }

            .navbar.site-unified-navigation .container,
            .formation-nav.site-unified-navigation .formation-container {
                width: 100%;
                max-width: none;
                margin-inline: auto;
                padding-inline: 80px;
            }

            .navbar.site-unified-navigation .nav-wrapper,
            .formation-nav.site-unified-navigation .formation-nav-inner {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 24px;
                min-height: 132px;
                padding-block: 0;
            }

            .navbar.site-unified-navigation .logo,
            .formation-nav.site-unified-navigation .formation-brand {
                display: flex;
                flex: 0 0 225px;
                width: 225px;
                align-items: center;
                gap: 12px;
                color: #1a1a2e;
                font-family: 'Poppins', sans-serif;
                font-size: 1.85rem;
                font-weight: 700;
                line-height: 1.2;
                text-decoration: none;
            }

            .navbar.site-unified-navigation .logo img,
            .formation-nav.site-unified-navigation .formation-brand img {
                width: auto;
                height: 34px;
                object-fit: contain;
            }

            .navbar.site-unified-navigation .logo strong,
            .formation-nav.site-unified-navigation .formation-brand strong {
                display: block;
                color: #f00078;
            }

            .navbar.site-unified-navigation .nav-menu,
            .formation-nav.site-unified-navigation .formation-links {
                display: flex;
                flex: 1 1 auto;
                align-items: center;
                justify-content: flex-start;
                min-width: 0;
                gap: 28px;
                margin-left: 0;
            }

            .navbar.site-unified-navigation .nav-menu > li {
                flex: 0 0 auto;
            }

            .navbar.site-unified-navigation .nav-menu a,
            .formation-nav.site-unified-navigation .formation-links > a,
            .navbar.site-unified-navigation .site-training-trigger,
            .formation-nav.site-unified-navigation .site-training-trigger {
                color: #1a1a2e;
                font-family: 'Poppins', sans-serif;
                font-size: 1.55rem;
                font-weight: 500;
                line-height: 1.3;
                text-decoration: none;
                white-space: nowrap;
            }

            .navbar.site-unified-navigation .nav-actions,
            .formation-nav.site-unified-navigation .formation-nav-actions {
                display: flex;
                flex: 0 0 auto;
                align-items: center;
                gap: 16px;
                margin-left: auto;
                padding-left: 20px;
                border-left: 1px solid #e3e4e8;
                white-space: nowrap;
            }

            .navbar.site-unified-navigation .nav-actions > .btn-primary,
            .navbar.site-unified-navigation .nav-actions > .btn-secondary,
            .formation-nav.site-unified-navigation .formation-nav-actions > .formation-button {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                min-height: 80px;
                padding: 20px 22px;
                border: 2px solid transparent;
                border-radius: 20px !important;
                font-family: 'Poppins', sans-serif;
                font-size: 1.3rem;
                font-weight: 600;
                line-height: 1.5;
                text-decoration: none;
                transition: transform 150ms ease, box-shadow 150ms ease, background-color 150ms ease, color 150ms ease, border-color 150ms ease;
            }

            .navbar.site-unified-navigation .nav-actions > .btn-primary,
            .formation-nav.site-unified-navigation .formation-nav-actions > .formation-button-primary {
                color: #fff;
                background: linear-gradient(135deg, #f00078 0%, #f00078 100%);
                box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
            }

            .navbar.site-unified-navigation .nav-actions > .btn-secondary,
            .formation-nav.site-unified-navigation .formation-nav-actions > .formation-button-secondary {
                min-width: 208px;
            }

            .navbar.site-unified-navigation .nav-actions > .btn-primary,
            .formation-nav.site-unified-navigation .formation-nav-actions > .formation-button-primary {
                min-width: 176px;
            }

            .navbar.site-unified-navigation .nav-actions > .btn-secondary,
            .formation-nav.site-unified-navigation .formation-nav-actions > .formation-button-secondary {
                color: #f00078;
                background: #fff;
                border-color: #f00078;
            }

            .formation-nav .formation-brand {
                display: inline-flex;
                align-items: center;
                gap: 0.5rem;
                color: #1a1a2e;
                font-size: 1.25rem;
                font-weight: 700;
                line-height: 1.15;
                text-decoration: none;
            }

            .formation-nav .formation-brand img {
                width: auto;
                height: 28px;
                object-fit: contain;
            }

            .formation-nav .formation-brand strong {
                display: block;
                color: #f00078;
            }

            .site-mobile-nav-actions {
                display: none;
            }

            .site-training-menu {
                position: relative;
            }

            .site-training-trigger {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 0.45rem;
                border: 0;
                background: transparent;
                color: #1a1a2e;
                font: inherit;
                font-weight: 600;
                line-height: 1.3;
                cursor: pointer;
                white-space: nowrap;
            }

            .site-training-trigger i {
                color: #f00078;
                font-size: 0.72rem;
                transition: transform 160ms ease;
            }

            .site-training-menu.is-open .site-training-trigger i {
                transform: rotate(180deg);
            }

            .site-training-panel {
                position: absolute;
                top: calc(100% + 14px);
                left: 50%;
                z-index: 1200;
                width: min(340px, calc(100vw - 80px));
                padding: 0.65rem;
                border: 1px solid #dedfe4;
                border-top: 4px solid #f00078;
                border-radius: 8px;
                background: #fff;
                box-shadow: 0 18px 45px rgba(26, 26, 46, 0.18);
                opacity: 0;
                visibility: hidden;
                transform: translate(-50%, 8px);
                transition: opacity 160ms ease, transform 160ms ease, visibility 160ms ease;
            }

            .site-training-menu.is-open .site-training-panel,
            .site-training-menu:focus-within .site-training-panel {
                opacity: 1;
                visibility: visible;
                transform: translate(-50%, 0);
            }

            .site-training-heading,
            .site-training-link {
                display: flex;
                align-items: center;
                gap: 0.7rem;
                width: 100%;
                color: #292a31 !important;
                text-decoration: none;
            }

            .site-training-heading {
                padding: 0.8rem 0.9rem;
                font-size: 1rem;
                font-weight: 750;
            }

            .site-training-heading i {
                color: #f00078;
            }

            .site-training-link {
                min-height: 40px;
                padding: 0.55rem 0.9rem 0.55rem 2.45rem;
                border-radius: 5px;
                font-size: 0.92rem;
                font-weight: 550;
                line-height: 1.35;
            }

            .site-training-link:hover,
            .site-training-link[aria-current="page"] {
                background: #f5f5f7 !important;
                color: #f00078 !important;
                transform: none !important;
            }

            .site-training-separator {
                height: 1px;
                margin: 0.55rem 0.35rem;
                background: #e5e6ea;
            }

            .site-training-link-secondary {
                padding-left: 0.9rem;
                font-weight: 650;
                white-space: normal !important;
            }

            .nav-menu .site-training-link-secondary,
            .formation-links .site-training-link-secondary {
                gap: 0.9rem;
            }

            .site-training-link-secondary i {
                width: 24px;
                flex: 0 0 24px;
                color: #70727b;
                text-align: center;
            }

            .site-training-link-secondary[href*="formation=aac"] {
                align-items: flex-start;
            }

            .site-training-link-secondary[href*="formation=aac"] i {
                margin-top: 0.2em;
            }

            .site-formation-menu-toggle {
                display: none;
                align-items: center;
                justify-content: center;
                width: 42px;
                height: 42px;
                flex: 0 0 42px;
                border: 1px solid #dedfe4;
                border-radius: 6px;
                background: #fff;
                color: #1a1a2e;
                cursor: pointer;
            }

            .formation-links.site-enhanced-links .site-training-trigger {
                color: #3e4046;
                font-size: 1.55rem;
                font-weight: 650;
            }

            @media ${desktopHoverMedia} {
                .nav-menu > .site-training-menu:hover .site-training-panel {
                    opacity: 1;
                    visibility: visible;
                    transform: translate(-50%, 0);
                }
            }

            @media ${desktopZoomMedia} {
                .navbar.site-unified-navigation .nav-wrapper,
                .formation-nav.site-unified-navigation .formation-nav-inner {
                    flex-wrap: nowrap !important;
                }

                .navbar.site-unified-navigation .mobile-menu-toggle,
                .formation-nav.site-unified-navigation .site-formation-menu-toggle {
                    display: none !important;
                }

                .navbar.site-unified-navigation .nav-menu,
                .formation-nav.site-unified-navigation .formation-links.site-enhanced-links {
                    display: flex !important;
                    position: static !important;
                    width: auto;
                    height: auto;
                    flex-direction: row;
                    flex-wrap: nowrap !important;
                    align-items: center;
                    padding: 0 !important;
                    overflow: visible;
                    background: transparent;
                    box-shadow: none;
                    transform: none;
                }

                .navbar.site-unified-navigation .nav-actions,
                .formation-nav.site-unified-navigation .formation-nav-actions {
                    display: flex !important;
                    position: static !important;
                    width: auto !important;
                    flex-direction: row !important;
                    flex-wrap: nowrap !important;
                    margin-top: 0 !important;
                }

                .navbar.site-unified-navigation .nav-menu > li {
                    width: auto;
                    margin-bottom: 0;
                    border-bottom: 0;
                }

                .navbar.site-unified-navigation .nav-menu > li > a,
                .navbar.site-unified-navigation .nav-menu > .site-training-menu > .site-training-trigger,
                .formation-nav.site-unified-navigation .formation-links > a,
                .formation-nav.site-unified-navigation .site-training-trigger {
                    width: auto;
                    min-height: 0;
                    padding: 0 !important;
                    background: transparent;
                }

                .formation-links.site-enhanced-links .site-mobile-nav-actions {
                    display: none !important;
                }

                .navbar.site-unified-navigation .container,
                .formation-nav.site-unified-navigation .formation-container {
                    padding-inline: 4.22vw;
                }

                .navbar.site-unified-navigation .nav-wrapper,
                .formation-nav.site-unified-navigation .formation-nav-inner {
                    gap: 1.27vw;
                    min-height: 6.97vw;
                }

                .navbar.site-unified-navigation .logo,
                .formation-nav.site-unified-navigation .formation-brand {
                    flex-basis: 11.88vw;
                    width: 11.88vw;
                    gap: 0.63vw;
                    font-size: 1.56vw;
                }

                .navbar.site-unified-navigation .logo img,
                .formation-nav.site-unified-navigation .formation-brand img {
                    height: 1.8vw;
                }

                .navbar.site-unified-navigation .nav-menu,
                .formation-nav.site-unified-navigation .formation-links {
                    gap: 1.48vw;
                }

                .navbar.site-unified-navigation .nav-menu a,
                .formation-nav.site-unified-navigation .formation-links > a,
                .navbar.site-unified-navigation .site-training-trigger,
                .formation-nav.site-unified-navigation .site-training-trigger,
                .formation-links.site-enhanced-links .site-training-trigger {
                    font-size: 1.31vw;
                }

                .navbar.site-unified-navigation .nav-actions,
                .formation-nav.site-unified-navigation .formation-nav-actions {
                    gap: 0.85vw;
                    padding-left: 1.06vw;
                }

                .navbar.site-unified-navigation .nav-actions > .btn-primary,
                .navbar.site-unified-navigation .nav-actions > .btn-secondary,
                .formation-nav.site-unified-navigation .formation-nav-actions > .formation-button {
                    min-height: 4.22vw;
                    padding: 1.06vw 1.17vw;
                    border-radius: 1.06vw !important;
                    font-size: 1.1vw;
                }

                .navbar.site-unified-navigation .nav-actions > .btn-secondary,
                .formation-nav.site-unified-navigation .formation-nav-actions > .formation-button-secondary {
                    min-width: 11vw;
                }

                .navbar.site-unified-navigation .nav-actions > .btn-primary,
                .formation-nav.site-unified-navigation .formation-nav-actions > .formation-button-primary {
                    min-width: 9.3vw;
                }
            }

            @media ${mobileNavigationMedia} {
                .navbar.site-unified-navigation .container,
                .formation-nav.site-unified-navigation .formation-container {
                    padding-inline: 20px;
                }

                .navbar.site-unified-navigation .nav-wrapper,
                .formation-nav.site-unified-navigation .formation-nav-inner {
                    min-height: 86px;
                }

                .navbar.site-unified-navigation .logo,
                .formation-nav.site-unified-navigation .formation-brand {
                    flex: 0 1 auto;
                    width: auto;
                    gap: 8px;
                    font-size: 1.25rem;
                }

                .navbar.site-unified-navigation .logo img,
                .formation-nav.site-unified-navigation .formation-brand img {
                    height: 32px;
                }

                .formation-nav.site-unified-navigation .formation-links.site-enhanced-links {
                    display: none;
                }

                .formation-nav.site-unified-navigation .formation-links.site-enhanced-links.is-mobile-open {
                    display: flex;
                }

                .formation-nav.site-unified-navigation .formation-nav-actions {
                    display: none;
                }

                .formation-nav-inner {
                    position: relative;
                }

                .site-formation-menu-toggle {
                    display: inline-flex;
                    margin-left: auto;
                }

                .formation-links.site-enhanced-links {
                    display: none;
                    position: absolute;
                    top: calc(100% + 1px);
                    left: 0;
                    right: 0;
                    z-index: 1200;
                    flex-direction: column;
                    align-items: stretch;
                    gap: 0.25rem;
                    margin: 0;
                    padding: 0.8rem;
                    border: 1px solid #dedfe4;
                    border-top: 3px solid #f00078;
                    border-radius: 0 0 8px 8px;
                    background: #fff;
                    box-shadow: 0 18px 35px rgba(26, 26, 46, 0.16);
                    max-height: calc(100vh - 86px);
                    max-height: calc(100dvh - 86px);
                    overflow-y: auto;
                }

                .formation-links.site-enhanced-links.is-mobile-open {
                    display: flex;
                }

                .formation-links.site-enhanced-links > a,
                .formation-links.site-enhanced-links > .site-training-menu > .site-training-trigger {
                    width: 100%;
                    min-height: 44px;
                    justify-content: flex-start;
                    padding: 0.7rem 0.8rem;
                }

                .formation-links.site-enhanced-links .site-training-panel {
                    position: static;
                    width: 100%;
                    margin-top: 0.2rem;
                    border-top-width: 1px;
                    box-shadow: none;
                    opacity: 1;
                    visibility: visible;
                    transform: none;
                    display: none;
                }

                .formation-links.site-enhanced-links .site-training-menu.is-open .site-training-panel {
                    display: block;
                }

                .formation-nav-actions {
                    display: none;
                    margin-left: 0;
                }

                .formation-links.site-enhanced-links .site-mobile-nav-actions {
                    display: flex;
                    gap: 0.75rem;
                    margin-top: 0.55rem;
                    padding-top: 0.8rem;
                    border-top: 1px solid #e5e5e5;
                }

                .formation-links.site-enhanced-links .site-mobile-nav-actions > * {
                    flex: 1 1 0;
                    min-width: 0;
                    min-height: 48px;
                    padding: 0.75rem;
                    font-size: 0.95rem;
                    justify-content: center;
                    text-align: center;
                    white-space: nowrap;
                }
            }

            @media ${mobileNavigationMedia} {
                .navbar.site-unified-navigation .mobile-menu-toggle {
                    display: flex;
                    flex-direction: column;
                    gap: 4px;
                    padding: 8px;
                    border: 0;
                    background: transparent;
                    cursor: pointer;
                }

                .navbar.site-unified-navigation .mobile-menu-toggle span {
                    display: block;
                    width: 25px;
                    height: 3px;
                    border-radius: 2px;
                    background: #1a1a2e;
                }

                .navbar.site-unified-navigation .nav-menu {
                    position: fixed;
                    top: 86px;
                    left: -100%;
                    z-index: 1100;
                    width: 100%;
                    height: calc(100vh - 86px);
                    height: calc(100dvh - 86px);
                    flex-direction: column;
                    align-items: stretch;
                    justify-content: flex-start;
                    gap: 0.25rem;
                    margin: 0;
                    padding: 1.25rem 1.25rem 6.75rem;
                    overflow-y: auto;
                    list-style: none;
                    background: #fff;
                    transition: left 180ms ease;
                }

                .navbar.site-unified-navigation .nav-menu.active {
                    left: 0;
                }

                .navbar.site-unified-navigation .nav-menu > li > a {
                    min-height: 52px;
                    padding: 1rem 1.25rem;
                    border-radius: 5px;
                }

                .navbar.site-unified-navigation .nav-actions {
                    display: none !important;
                }

                .navbar.site-unified-navigation .nav-menu.active ~ .nav-actions {
                    display: flex !important;
                    position: fixed;
                    right: 0;
                    bottom: 0;
                    left: 0;
                    z-index: 1200;
                    flex-direction: row !important;
                    align-items: center;
                    gap: 0.75rem;
                    padding: 0.9rem 1.25rem;
                    border-top: 1px solid #e3e4e8;
                    border-left: 0;
                    background: #fff;
                }

                .navbar.site-unified-navigation .nav-menu.active ~ .nav-actions > .btn-primary,
                .navbar.site-unified-navigation .nav-menu.active ~ .nav-actions > .btn-secondary {
                    flex: 1 1 0;
                    min-width: 0;
                    min-height: 48px;
                    padding: 0.75rem;
                    font-size: 0.95rem;
                    white-space: nowrap;
                }

                .nav-menu > .site-training-menu {
                    width: 100%;
                }

                .nav-menu > .site-training-menu > .site-training-trigger {
                    width: 100%;
                    min-height: 52px;
                    justify-content: space-between;
                    padding: 1rem 1.25rem;
                    border-radius: 5px;
                    background: #f8f9fa;
                    color: #1a1a2e;
                    text-align: left;
                }

                .nav-menu > .site-training-menu .site-training-panel {
                    position: static;
                    display: none;
                    width: 100%;
                    margin-top: 0.4rem;
                    border-top-width: 1px;
                    box-shadow: none;
                    opacity: 1;
                    visibility: visible;
                    transform: none;
                }

                .nav-menu > .site-training-menu.is-open .site-training-panel {
                    display: block;
                }

                .nav-menu > .site-training-menu .site-training-heading,
                .nav-menu > .site-training-menu .site-training-link {
                    display: flex !important;
                    align-items: center;
                    gap: 0.7rem;
                    min-height: 42px;
                    padding-top: 0.65rem;
                    padding-bottom: 0.65rem;
                    background: transparent;
                    font-size: 1rem !important;
                    line-height: 1.35;
                    white-space: normal !important;
                }

                .nav-menu > .site-training-menu .site-training-link:not(.site-training-link-secondary) {
                    padding-left: 2.45rem;
                }

                .nav-menu > .site-training-menu .site-training-link-secondary {
                    padding-left: 0.9rem;
                }

                .nav-menu > .site-training-menu .site-training-heading i,
                .nav-menu > .site-training-menu .site-training-link-secondary i {
                    width: 24px;
                    flex: 0 0 24px;
                    margin: 0;
                    font-size: 1.05rem;
                    text-align: center;
                }
            }

            @media ${compactPhoneMedia} {
                .navbar.site-unified-navigation .container,
                .formation-nav.site-unified-navigation .formation-container {
                    padding-inline: 14px;
                }

                .navbar.site-unified-navigation .nav-wrapper,
                .formation-nav.site-unified-navigation .formation-nav-inner {
                    min-height: 78px;
                }

                .navbar.site-unified-navigation .logo,
                .formation-nav.site-unified-navigation .formation-brand {
                    gap: 7px;
                    font-size: clamp(1rem, 5.5vw, 1.25rem);
                }

                .navbar.site-unified-navigation .logo img,
                .formation-nav.site-unified-navigation .formation-brand img {
                    height: 28px;
                }

                .navbar.site-unified-navigation .nav-menu {
                    top: 78px;
                    height: calc(100vh - 78px);
                    height: calc(100dvh - 78px);
                    padding-inline: 14px;
                }

                .navbar.site-unified-navigation .nav-menu.active ~ .nav-actions {
                    gap: 8px;
                    padding: 10px 14px max(10px, env(safe-area-inset-bottom));
                }

                .navbar.site-unified-navigation .nav-menu.active ~ .nav-actions > .btn-primary,
                .navbar.site-unified-navigation .nav-menu.active ~ .nav-actions > .btn-secondary {
                    padding-inline: 8px;
                    font-size: clamp(0.78rem, 3.8vw, 0.95rem);
                }

                .formation-nav-inner {
                    gap: 10px;
                }

                .formation-links.site-enhanced-links {
                    max-height: calc(100vh - 78px);
                    max-height: calc(100dvh - 78px);
                }

                .formation-links.site-enhanced-links .site-mobile-nav-actions {
                    gap: 8px;
                }

                .formation-links.site-enhanced-links .site-mobile-nav-actions > * {
                    padding-inline: 8px;
                    font-size: clamp(0.78rem, 3.8vw, 0.95rem);
                }

                .site-formation-menu-toggle {
                    margin-left: auto;
                }
            }
        `;
        document.head.appendChild(style);
    }

    function primaryNavigationMarkup() {
        return `
            <li><a href="index.html">Accueil</a></li>
            <li><a href="recrutement.html">Recrutement</a></li>
            <li><a href="qui-sommes-nous.html">Qui sommes-nous</a></li>
            <li><a href="tarifs.html">Tarifs</a></li>
            <li><a href="contact.html">Contact</a></li>
        `;
    }

    function formationNavigationMarkup() {
        return `
            <a href="index.html">Accueil</a>
            <a href="recrutement.html">Recrutement</a>
            <a href="qui-sommes-nous.html">Qui sommes-nous</a>
            <a href="tarifs.html">Tarifs</a>
            <a href="contact.html">Contact</a>
        `;
    }

    function normalizeClassicNavigation() {
        var header = document.querySelector('.navbar');
        var navMenu = header ? header.querySelector('.nav-menu') : null;
        if (!navMenu) return;

        header.classList.add('site-unified-navigation');
        if (header.dataset.navigationPrepared !== 'true') {
            navMenu.innerHTML = primaryNavigationMarkup();
        }
        navMenu.dataset.unifiedNavigation = 'true';
        header.dataset.navigationPrepared = 'true';

        var wrapper = navMenu.closest('.nav-wrapper');
        var toggle = wrapper ? wrapper.querySelector('.mobile-menu-toggle') : null;
        if (!toggle && wrapper) {
            toggle = document.createElement('button');
            toggle.className = 'mobile-menu-toggle';
            toggle.id = 'mobileMenuToggle';
            toggle.innerHTML = '<span></span><span></span><span></span>';
            wrapper.insertBefore(toggle, navMenu);
        }
        if (!toggle) return;

        var cleanToggle = toggle.cloneNode(true);
        toggle.replaceWith(cleanToggle);
        cleanToggle.setAttribute('aria-label', 'Ouvrir le menu');
        cleanToggle.setAttribute('aria-expanded', 'false');

        function closeMenu() {
            navMenu.classList.remove('active');
            cleanToggle.classList.remove('active');
            cleanToggle.setAttribute('aria-expanded', 'false');
            cleanToggle.setAttribute('aria-label', 'Ouvrir le menu');
        }

        cleanToggle.addEventListener('click', function (event) {
            event.stopPropagation();
            var willOpen = !navMenu.classList.contains('active');
            navMenu.classList.toggle('active', willOpen);
            cleanToggle.classList.toggle('active', willOpen);
            cleanToggle.setAttribute('aria-expanded', String(willOpen));
            cleanToggle.setAttribute('aria-label', willOpen ? 'Fermer le menu' : 'Ouvrir le menu');
        });
        navMenu.addEventListener('click', function (event) {
            if (event.target.closest('a')) closeMenu();
        });
        document.addEventListener('click', function (event) {
            if (!event.target.closest('.navbar')) closeMenu();
        });
    }

    function normalizeFormationNavigation() {
        var header = document.querySelector('.formation-nav');
        if (!header) return;

        header.classList.add('site-unified-navigation');
        if (header.dataset.navigationPrepared === 'true') return;

        var brand = header.querySelector('.formation-brand');
        var links = header.querySelector('.formation-links');
        var actions = header.querySelector('.formation-nav-actions');
        if (brand) {
            var brandImage = brand.querySelector('picture') || brand.querySelector('img');
            if (!brandImage) {
                brandImage = document.createElement('img');
                brandImage.src = 'assets/logo.png';
                brandImage.alt = 'Auto-Ecole Breteuil';
                brandImage.width = 332;
                brandImage.height = 259;
            }
            var brandLabel = document.createElement('span');
            brandLabel.innerHTML = 'Auto-Ecole <strong>Breteuil</strong>';
            brand.replaceChildren(brandImage, brandLabel);
        }
        if (links) {
            links.innerHTML = formationNavigationMarkup();
            links.dataset.unifiedNavigation = 'true';
            if (actions) {
                var mobileActions = actions.cloneNode(true);
                mobileActions.className = 'site-mobile-nav-actions';
                mobileActions.removeAttribute('aria-hidden');
                links.appendChild(mobileActions);
            }
        }
        header.dataset.navigationPrepared = 'true';
    }

    function normalizeNavigation() {
        normalizeClassicNavigation();
        normalizeFormationNavigation();
    }

    function trainingMenuMarkup() {
        return `
            <button class="site-training-trigger" type="button" aria-expanded="false" aria-haspopup="true">
                <span>Permis de conduire</span>
                <i class="fas fa-chevron-down" aria-hidden="true"></i>
            </button>
            <div class="site-training-panel">
                <a class="site-training-heading" href="permis-b.html">
                    <i class="fas fa-car-side" aria-hidden="true"></i>
                    <span>Permis B</span>
                </a>
                <a class="site-training-link" href="tarifs.html?formation=permis&amp;transmission=manual#permis-b">Boîte manuelle</a>
                <a class="site-training-link" href="tarifs.html?formation=permis&amp;transmission=auto#permis-b">Boîte automatique</a>
                <a class="site-training-link" href="permis-accelere.html">Permis accéléré</a>
                <a class="site-training-link" href="permis-intensif.html">Permis Express</a>
                <div class="site-training-separator" aria-hidden="true"></div>
                <a class="site-training-link site-training-link-secondary" href="tarifs.html?formation=aac&amp;packs=1#conduite-accompagnee"><i class="fas fa-people-roof" aria-hidden="true"></i>Conduite accompagnée / conduite supervisée</a>
                <a class="site-training-link site-training-link-secondary" href="tarifs.html"><i class="fas fa-tags" aria-hidden="true"></i>Nos tarifs</a>
            </div>
        `;
    }

    function createTrainingMenu(tagName) {
        var menu = document.createElement(tagName || 'div');
        menu.className = 'site-training-menu';
        menu.innerHTML = trainingMenuMarkup();
        return menu;
    }

    function markCurrentNavigationLink(root) {
        var currentFile = window.location.pathname.split('/').pop() || 'index.html';
        root.querySelectorAll('a[href]').forEach(function (link) {
            var linkedUrl = new URL(link.getAttribute('href'), window.location.href);
            var linkedFile = linkedUrl.pathname.split('/').pop() || 'index.html';
            var samePage = linkedFile === currentFile;
            var sameView = linkedUrl.search
                ? linkedUrl.search === window.location.search
                : !window.location.search;
            if (samePage && sameView) link.setAttribute('aria-current', 'page');
        });
    }

    function bindTrainingMenu(menu) {
        var trigger = menu.querySelector('.site-training-trigger');
        if (!trigger || menu.dataset.navigationEventsBound === 'true') return;
        menu.dataset.navigationEventsBound = 'true';

        trigger.addEventListener('click', function (event) {
            event.stopPropagation();
            var willOpen = !menu.classList.contains('is-open');
            document.querySelectorAll('.site-training-menu.is-open').forEach(function (openMenu) {
                openMenu.classList.remove('is-open');
                var openTrigger = openMenu.querySelector('.site-training-trigger');
                if (openTrigger) openTrigger.setAttribute('aria-expanded', 'false');
            });
            menu.classList.toggle('is-open', willOpen);
            trigger.setAttribute('aria-expanded', String(willOpen));
        });

        menu.querySelectorAll('a').forEach(function (link) {
            link.addEventListener('click', function () {
                menu.classList.remove('is-open');
                trigger.setAttribute('aria-expanded', 'false');
            });
        });
    }

    function enhanceClassicNavigation() {
        var navMenu = document.querySelector('.nav-menu');
        if (!navMenu) return;

        var menu = navMenu.querySelector(':scope > .site-training-menu');
        if (!menu) {
            menu = createTrainingMenu('li');
            var tariffItem = Array.from(navMenu.children).find(function (item) {
                var link = item.querySelector(':scope > a[href]');
                return link && link.getAttribute('href').split(/[?#]/)[0] === 'tarifs.html';
            });
            if (tariffItem) {
                tariffItem.replaceWith(menu);
            } else {
                navMenu.appendChild(menu);
            }
        }
        markCurrentNavigationLink(menu);
        bindTrainingMenu(menu);
    }

    function enhanceFormationNavigation() {
        var links = document.querySelector('.formation-links');
        var navInner = document.querySelector('.formation-nav-inner');
        var actions = document.querySelector('.formation-nav-actions');
        if (!links || !navInner || links.dataset.navigationEventsBound === 'true') return;
        links.dataset.navigationEventsBound = 'true';

        links.classList.add('site-enhanced-links');
        var menu = links.querySelector(':scope > .site-training-menu');
        if (!menu) {
            menu = createTrainingMenu('div');
            var tariffLink = Array.from(links.children).find(function (item) {
                return item.matches('a[href]') && item.getAttribute('href').split(/[?#]/)[0] === 'tarifs.html';
            });
            if (tariffLink) {
                tariffLink.replaceWith(menu);
            } else {
                links.appendChild(menu);
            }
        }

        var toggle = navInner.querySelector('.site-formation-menu-toggle');
        if (!toggle) {
            toggle = document.createElement('button');
            toggle.className = 'site-formation-menu-toggle';
            toggle.type = 'button';
            toggle.setAttribute('aria-label', 'Ouvrir le menu des formations');
            toggle.setAttribute('aria-expanded', 'false');
            toggle.innerHTML = '<i class="fas fa-bars" aria-hidden="true"></i>';
            navInner.insertBefore(toggle, actions || null);
        }

        toggle.addEventListener('click', function (event) {
            event.stopPropagation();
            var willOpen = !links.classList.contains('is-mobile-open');
            links.classList.toggle('is-mobile-open', willOpen);
            toggle.setAttribute('aria-expanded', String(willOpen));
            toggle.setAttribute('aria-label', willOpen ? 'Fermer le menu des formations' : 'Ouvrir le menu des formations');
            toggle.innerHTML = willOpen
                ? '<i class="fas fa-xmark" aria-hidden="true"></i>'
                : '<i class="fas fa-bars" aria-hidden="true"></i>';
        });

        links.querySelectorAll('a').forEach(function (link) {
            link.addEventListener('click', function () {
                links.classList.remove('is-mobile-open');
                toggle.setAttribute('aria-expanded', 'false');
            });
        });

        markCurrentNavigationLink(links);
        bindTrainingMenu(menu);
    }

    function enhanceNavigation() {
        injectNavigationStyles();
        normalizeNavigation();
        enhanceClassicNavigation();
        enhanceFormationNavigation();

        var currentNavigation = document.querySelector('.nav-menu, .formation-links');
        if (currentNavigation) markCurrentNavigationLink(currentNavigation);

        document.addEventListener('click', function (event) {
            if (!event.target.closest('.site-training-menu')) {
                document.querySelectorAll('.site-training-menu.is-open').forEach(function (menu) {
                    menu.classList.remove('is-open');
                    var trigger = menu.querySelector('.site-training-trigger');
                    if (trigger) trigger.setAttribute('aria-expanded', 'false');
                });
            }

            var formationLinks = document.querySelector('.formation-links.site-enhanced-links');
            var formationToggle = document.querySelector('.site-formation-menu-toggle');
            if (formationLinks && formationToggle && !event.target.closest('.formation-nav-inner')) {
                formationLinks.classList.remove('is-mobile-open');
                formationToggle.setAttribute('aria-expanded', 'false');
            }
        });

        document.addEventListener('keydown', function (event) {
            if (event.key !== 'Escape') return;
            document.querySelectorAll('.site-training-menu.is-open').forEach(function (menu) {
                menu.classList.remove('is-open');
                var trigger = menu.querySelector('.site-training-trigger');
                if (trigger) trigger.setAttribute('aria-expanded', 'false');
            });
            var formationLinks = document.querySelector('.formation-links.site-enhanced-links');
            var formationToggle = document.querySelector('.site-formation-menu-toggle');
            if (formationLinks) formationLinks.classList.remove('is-mobile-open');
            if (formationToggle) formationToggle.setAttribute('aria-expanded', 'false');
        });

        var desktopNavigationQuery = window.matchMedia('(min-width: 1681px)');
        var resetNavigationAfterBreakpointChange = function () {
            var classicMenu = document.querySelector('.navbar.site-unified-navigation .nav-menu');
            var classicToggle = document.querySelector('.navbar.site-unified-navigation .mobile-menu-toggle');
            var formationLinks = document.querySelector('.formation-links.site-enhanced-links');
            var formationToggle = document.querySelector('.site-formation-menu-toggle');

            if (classicMenu) classicMenu.classList.remove('active');
            if (classicToggle) {
                classicToggle.classList.remove('active');
                classicToggle.setAttribute('aria-expanded', 'false');
                classicToggle.setAttribute('aria-label', 'Ouvrir le menu');
            }
            if (formationLinks) formationLinks.classList.remove('is-mobile-open');
            if (formationToggle) {
                formationToggle.setAttribute('aria-expanded', 'false');
                formationToggle.setAttribute('aria-label', 'Ouvrir le menu des formations');
                formationToggle.innerHTML = '<i class="fas fa-bars" aria-hidden="true"></i>';
            }
        };

        if (desktopNavigationQuery.addEventListener) {
            desktopNavigationQuery.addEventListener('change', resetNavigationAfterBreakpointChange);
        } else {
            desktopNavigationQuery.addListener(resetNavigationAfterBreakpointChange);
        }

        var lastMobileNavigationMode = isMobileNavigationDevice();
        var navigationResizeTimer;
        window.addEventListener('resize', function () {
            window.clearTimeout(navigationResizeTimer);
            navigationResizeTimer = window.setTimeout(function () {
                var nextMobileNavigationMode = isMobileNavigationDevice();
                if (nextMobileNavigationMode === lastMobileNavigationMode) return;
                lastMobileNavigationMode = nextMobileNavigationMode;
                resetNavigationAfterBreakpointChange();
                injectNavigationStyles(true);
            }, 80);
        });
    }

    function injectFooterStyles() {
        if (document.getElementById('siteFooterStyles')) return;

        var style = document.createElement('style');
        style.id = 'siteFooterStyles';
        style.textContent = `
            .footer.footer-breteuil {
                background: #202126;
                border-top: 3px solid #f00078;
                color: white;
                padding: clamp(2.5rem, 5vw, 4rem) 0 1.5rem;
                font-family: inherit;
            }

            .footer-breteuil .container {
                max-width: 1200px;
                margin: 0 auto;
                padding: 0 1.5rem;
            }

            .footer-breteuil .footer-grid {
                display: grid;
                grid-template-columns: repeat(3, minmax(0, 1fr));
                gap: clamp(1.5rem, 4vw, 3.5rem);
                margin-bottom: 2rem;
            }

            .footer-col .footer-heading {
                color: white;
                margin: 0 0 0.75rem;
                padding-bottom: 0.75rem;
                border-bottom: 1px solid rgba(255, 255, 255, 0.16);
                font-size: 1.15rem;
                line-height: 1.2;
                font-weight: 700;
            }

            .footer-col address {
                margin-bottom: 0.85rem;
                font-style: normal;
            }

            .footer-col ul {
                list-style: none;
                margin: 0;
                padding: 0;
            }

            .footer-breteuil .footer-col li {
                display: block;
                margin: 0;
                color: rgba(255, 255, 255, 0.86);
                font-size: 0.92rem;
                line-height: 1.55;
                overflow-wrap: anywhere;
            }

            .footer-breteuil .footer-col li a {
                display: inline-block;
                padding-block: 0.25rem;
                color: inherit;
                font-size: inherit;
                text-decoration: none;
            }

            .footer-brand-hours {
                margin-bottom: 0.85rem !important;
            }

            .footer-brand-hours li {
                padding-block: 0.2rem;
            }

            .footer-breteuil a:focus-visible,
            .footer-breteuil button:focus-visible {
                outline: 2px solid #f00078;
                outline-offset: 3px;
            }

            .footer-socials {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 0.65rem 1.25rem;
                margin-bottom: 1.5rem;
                padding: 0;
                scroll-margin-top: 11rem;
            }

            .footer-social-title {
                margin: 0;
                color: #fff;
                font-size: 1.05rem;
                line-height: 1.3;
                font-weight: 700;
            }

            .footer-social-links {
                display: flex;
                flex-wrap: wrap;
                gap: 0.5rem 1.15rem;
                list-style: none;
                margin: 0;
                padding: 0;
            }

            .footer-social-links a {
                display: inline-flex;
                align-items: center;
                gap: 0.5rem;
                min-height: 44px;
                padding: 0.25rem 0;
                background: transparent;
                color: #fff;
                font-size: 0.875rem;
                font-weight: 600;
                text-decoration: none;
            }

            .footer-social-links img {
                display: block;
                flex: 0 0 auto;
            }

            .footer-social-links a:hover {
                text-decoration: underline;
                text-decoration-color: #f00078;
                text-underline-offset: 0.24em;
            }

            @media (max-width: 520px) {
                .footer-socials {
                    flex-direction: column;
                    align-items: flex-start;
                }

                .footer-social-links {
                    display: grid;
                    grid-template-columns: repeat(4, minmax(0, 1fr));
                    width: 100%;
                    gap: 0.35rem;
                }

                .footer-social-links a {
                    display: flex;
                    flex-direction: column;
                    justify-content: center;
                    min-height: 56px;
                }
            }

            @media (max-width: 389px) {
                .footer-social-links {
                    grid-template-columns: repeat(2, minmax(0, 1fr));
                }
            }

            .footer-bottom {
                border-top: 1px solid rgba(255, 255, 255, 0.1);
                padding-top: 1.5rem;
                display: flex;
                flex-wrap: wrap;
                justify-content: space-between;
                gap: 1.5rem;
                align-items: center;
            }

            .footer-bottom p {
                margin: 0;
                color: rgba(255, 255, 255, 0.78);
            }

            .footer-links {
                display: flex;
                flex-wrap: wrap;
                gap: 0.6rem 1.25rem;
            }

            .footer-links a {
                color: rgba(255, 255, 255, 0.9);
                text-decoration: none;
                transition: color 150ms ease-in-out;
            }

            .footer-consent-link {
                padding: 0;
                border: 0;
                background: transparent;
                color: rgba(255, 255, 255, 0.9);
                font: inherit;
                cursor: pointer;
                transition: color 150ms ease-in-out;
            }

            .footer-breteuil .footer-col li a:hover,
            .footer-links a:hover,
            .footer-consent-link:hover {
                color: #fff;
                text-decoration: underline;
                text-decoration-color: #f00078;
                text-underline-offset: 0.24em;
            }

            @media (max-width: 720px) {
                .footer-breteuil .footer-grid {
                    grid-template-columns: 1fr;
                    gap: 2rem;
                }

                .footer-bottom {
                    align-items: flex-start;
                    gap: 0.9rem;
                }
            }
        `;
        document.head.appendChild(style);
    }

    function buildFooter() {
        var footer = document.createElement('footer');
        footer.className = 'footer footer-breteuil';
        footer.innerHTML = `
            <div class="container">
                <div class="footer-grid">
                    <div class="footer-col">
                        <h2 class="footer-heading">L’auto-école</h2>
                        <address>
                            <strong>Auto-École Breteuil</strong>
                            <ul>
                                <li><a href="contact.html">1A rue Édouard Delanglade, 13006 Marseille</a></li>
                                <li><a href="tel:+33491533698">04 91 53 36 98</a></li>
                                <li><a href="mailto:breteuilautoecole@gmail.com">breteuilautoecole@gmail.com</a></li>
                            </ul>
                        </address>
                        <ul class="footer-brand-hours">
                            <li>Conduite · Lun–sam, 7 h–19 h</li>
                            <li>Bureau · Lun–ven, 17 h–19 h</li>
                        </ul>
                        <ul>
                            <li><a href="qui-sommes-nous.html">Qui sommes-nous ?</a></li>
                            <li><a href="avis.html">Avis des élèves</a></li>
                        </ul>
                    </div>

                    <div class="footer-col">
                        <h2 class="footer-heading">Formations et tarifs</h2>
                        <ul>
                            <li><a href="tarifs.html">Nos tarifs</a></li>
                            <li><a href="tarifs.html?formation=permis&amp;transmission=manual">Permis B</a></li>
                            <li><a href="permis-boite-manuelle.html">Permis boîte manuelle</a></li>
                            <li><a href="permis-boite-automatique.html">Permis boîte automatique</a></li>
                            <li><a href="permis-accelere.html">Permis accéléré</a></li>
                            <li><a href="conduite-accompagnee.html">Conduite accompagnée</a></li>
                            <li><a href="code.html">Code de la route</a></li>
                            <li><a href="financement-permis.html">Financement du permis</a></li>
                            <li><a href="permis-pas-cher-marseille.html">Permis à petit prix</a></li>
                        </ul>
                    </div>

                    <div class="footer-col">
                        <h2 class="footer-heading">Infos utiles</h2>
                        <ul>
                            <li><a href="connexion.html">Mon espace élève</a></li>
                            <li><a href="espace-parent.html">Espace parent</a></li>
                            <li><a href="reservation.html">Réserver une leçon</a></li>
                            <li><a href="inscription.html">S’inscrire en ligne</a></li>
                            <li><a href="devis.html">Demander un devis</a></li>
                            <li><a href="contact.html">Contacter l’équipe</a></li>
                            <li><a href="tarifs.html#faq">Questions fréquentes</a></li>
                            <li><a href="conseils-permis.html">Conseils permis</a></li>
                            <li><a href="boite-automatique-ou-manuelle.html">Boîte auto ou manuelle ?</a></li>
                        </ul>
                    </div>
                </div>

                <section class="footer-socials" id="reseaux-sociaux" aria-labelledby="footerSocialsTitle">
                    <p class="footer-social-title" id="footerSocialsTitle">Retrouve-nous sur</p>
                    <ul class="footer-social-links">
                        <li>
                            <a href="https://www.instagram.com/autoecolebreteuil/" target="_blank" rel="noopener noreferrer">
                                <img src="/assets/instagram-logo.svg" width="26" height="26" alt="" loading="lazy" decoding="async">
                                <span>Instagram</span>
                            </a>
                        </li>
                        <li>
                            <a href="https://www.facebook.com/profile.php?id=61595774856787" target="_blank" rel="noopener noreferrer">
                                <img src="/assets/facebook-logo.svg" width="26" height="26" alt="" loading="lazy" decoding="async">
                                <span>Facebook</span>
                            </a>
                        </li>
                        <li>
                            <a href="https://www.tiktok.com/@auto.ecole.breteu" target="_blank" rel="noopener noreferrer">
                                <img src="/assets/tiktok-logo.png" width="26" height="26" alt="" loading="lazy" decoding="async">
                                <span>TikTok</span>
                            </a>
                        </li>
                        <li>
                            <a href="https://www.linkedin.com/in/auto-ecole-breteuil-b33120447" target="_blank" rel="noopener noreferrer">
                                <img src="/assets/linkedin-logo.svg" width="26" height="26" alt="" loading="lazy" decoding="async">
                                <span>LinkedIn</span>
                            </a>
                        </li>
                    </ul>
                </section>

                <div class="footer-bottom">
                    <p>&copy; 2026 Auto-Ecole Breteuil. Tous droits réservés.</p>
                    <div class="footer-links">
                        <a href="mentions-legales.html">Mentions légales</a>
                        <a href="cgv.html">CGV</a>
                        <a href="confidentialite.html">Confidentialité</a>
                        <button class="footer-consent-link" type="button" data-consent-open>Gérer les cookies</button>
                    </div>
                </div>
            </div>
        `;
        return footer;
    }

    function enhancePackCarousels() {
        var tracks = document.querySelectorAll('.home-pricing-grid, #manual-pricing .pricing-grid, #auto-pricing .pricing-grid, #code-section .pricing-grid, #aac-manual, #aac-auto');
        if (!tracks.length || document.getElementById('packCarouselStyles')) return;
        var media = window.matchMedia('(max-width: 768px), (max-width: 1120px) and (pointer: coarse)');
        var styles = document.createElement('style');
        styles.id = 'packCarouselStyles';
        styles.textContent = `
            .pack-carousel-controls { display: none; }
            .pack-carousel-controls[hidden] { display: none !important; }
            @media (max-width: 768px), (max-width: 1120px) and (pointer: coarse) {
                .pack-carousel-controls {
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    gap: 18px;
                    margin: 20px auto 8px;
                }
                .pack-carousel-controls button {
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    width: 44px;
                    height: 44px;
                    min-width: 44px;
                    padding: 0;
                    border: 1px solid #f00078;
                    border-radius: 999px;
                    background: #f00078;
                    color: #fff;
                    cursor: pointer;
                }
                .pack-carousel-controls button:disabled {
                    background: #eef0f5;
                    border-color: #dce1eb;
                    color: #8791a3;
                    cursor: default;
                }
                .pack-carousel-controls button:focus-visible,
                .pack-carousel-track:focus-visible {
                    outline: 3px solid #3568e8;
                    outline-offset: 3px;
                }
                .pack-carousel-position {
                    min-width: 52px;
                    color: #171a33;
                    text-align: center;
                    font: 600 0.9rem/1.4 'Poppins', sans-serif;
                }
                .home-pricing-preview .pack-carousel-track,
                .pricing-section .pack-carousel-track:not([style*="display: none"]) {
                    display: flex !important;
                    flex-wrap: nowrap;
                    align-items: stretch;
                    gap: 16px !important;
                    width: 100%;
                    max-width: 100% !important;
                    margin: 0 auto 20px;
                    padding: 6px 4px 24px;
                    overflow-x: auto;
                    overscroll-behavior-x: contain;
                    scroll-snap-type: x mandatory;
                    scroll-padding-inline: 4px;
                    scrollbar-width: none;
                    -webkit-overflow-scrolling: touch;
                }
                .pack-carousel-track::-webkit-scrollbar { display: none; }
                .pack-carousel-track > :is(.home-tarif-card, .pricing-card) {
                    flex: 0 0 calc(100% - 20px);
                    min-width: 0;
                    height: auto;
                    display: flex;
                    flex-direction: column;
                    scroll-snap-align: start;
                    scroll-snap-stop: always;
                    transform: none !important;
                    box-shadow: 0 3px 10px rgba(23, 26, 51, 0.07);
                }
                .pack-carousel-track .home-tarif-features { align-content: start; }
            }
        `;
        document.head.appendChild(styles);

        tracks.forEach(function (track, trackIndex) {
            if (!track.id) track.id = 'pack-carousel-' + trackIndex;
            track.classList.add('pack-carousel-track');
            track.setAttribute('role', 'region');
            track.setAttribute('aria-label', 'Packs de formation');
            var controls = document.createElement('div');
            controls.className = 'pack-carousel-controls';
            controls.innerHTML = '<button type="button" aria-label="Pack précédent" title="Pack précédent"><i class="fas fa-chevron-left" aria-hidden="true"></i></button><span class="pack-carousel-position" role="status" aria-live="polite" aria-atomic="true"></span><button type="button" aria-label="Pack suivant" title="Pack suivant"><i class="fas fa-chevron-right" aria-hidden="true"></i></button>';
            track.before(controls);
            var previous = controls.firstElementChild;
            var next = controls.lastElementChild;
            var position = controls.querySelector('.pack-carousel-position');
            previous.setAttribute('aria-controls', track.id);
            next.setAttribute('aria-controls', track.id);

            function cards() {
                return Array.from(track.children).filter(function (card) {
                    return card.matches('.home-tarif-card, .pricing-card') && getComputedStyle(card).display !== 'none';
                });
            }

            function currentIndex(items) {
                var start = track.getBoundingClientRect().left + parseFloat(getComputedStyle(track).paddingLeft || 0);
                var closest = 0;
                items.forEach(function (card, index) {
                    if (Math.abs(card.getBoundingClientRect().left - start) < Math.abs(items[closest].getBoundingClientRect().left - start)) closest = index;
                });
                return closest;
            }

            function refresh() {
                var items = cards();
                var active = media.matches && track.getClientRects().length > 0 && items.length > 1;
                controls.hidden = !active;
                track.tabIndex = active ? 0 : -1;
                if (!active) return;
                var index = currentIndex(items);
                previous.disabled = index === 0;
                next.disabled = index === items.length - 1;
                var label = (index + 1) + ' / ' + items.length;
                if (position.textContent !== label) position.textContent = label;
            }

            function move(direction) {
                var items = cards();
                if (!items.length) return;
                var index = Math.max(0, Math.min(items.length - 1, currentIndex(items) + direction));
                var inset = parseFloat(getComputedStyle(track).paddingLeft || 0);
                track.scrollTo({
                    left: track.scrollLeft + items[index].getBoundingClientRect().left - track.getBoundingClientRect().left - inset,
                    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
                });
            }
            previous.addEventListener('click', function () { move(-1); });
            next.addEventListener('click', function () { move(1); });
            track.addEventListener('keydown', function (event) {
                if (event.target !== track || !media.matches || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                event.preventDefault();
                move(event.key === 'ArrowRight' ? 1 : -1);
            });
            var scrollTimer;
            track.addEventListener('scroll', function () {
                clearTimeout(scrollTimer);
                scrollTimer = setTimeout(refresh, 100);
            }, { passive: true });
            new ResizeObserver(refresh).observe(track);
            new MutationObserver(refresh).observe(track, { attributes: true, subtree: true, attributeFilter: ['style', 'hidden'] });
            media.addEventListener('change', function () {
                if (!media.matches) track.scrollLeft = 0;
                refresh();
            });
            refresh();
        });
    }

    function renderSiteFooter() {
        if (!document.querySelector('script[src*="april-notice.js"]')) {
            const notice = document.createElement('script');
            notice.src = 'assets/js/april-notice.js?v=4';
            document.head.appendChild(notice);
        }
        ensureFooterAssets();
        enhanceNavigation();
        if (!document.querySelector('link[data-site-mobile-nav]')) {
            var mobileNavStyles = document.createElement('link');
            mobileNavStyles.rel = 'stylesheet';
            mobileNavStyles.href = '/assets/css/site-mobile-nav.css?v=20261019b';
            mobileNavStyles.dataset.siteMobileNav = 'true';
            document.head.appendChild(mobileNavStyles);
        }
        injectFooterStyles();
        enhancePackCarousels();

        document.querySelectorAll('footer').forEach(function (footer) {
            footer.remove();
        });

        document.body.appendChild(buildFooter());
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', renderSiteFooter);
    } else {
        renderSiteFooter();
    }

    loadConsentManager(loadAnalyticsEvents);
})();

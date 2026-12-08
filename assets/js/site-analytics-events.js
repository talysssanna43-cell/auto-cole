(function () {
    'use strict';

    var pagePath = window.location.pathname.replace(/\/+$/, '') || '/';
    var pageSlug = pagePath.split('/').pop() || 'home';
    var trackedScrollDepths = {};
    var trackedForms = {};
    var trackedStateEvents = {};
    var consentRefreshers = [];

    function tracker() {
        return window.aebConsentManager && typeof window.aebConsentManager.trackEvent === 'function'
            ? window.aebConsentManager.trackEvent
            : null;
    }

    function track(name, params) {
        var send = tracker();
        if (!send) return false;
        return send(name, Object.assign({
            page_path: pagePath,
            page_slug: pageSlug
        }, params || {}));
    }

    function trackStateOnce(key, name, params) {
        if (trackedStateEvents[key]) return true;
        if (!track(name, params)) return false;
        trackedStateEvents[key] = true;
        return true;
    }

    function normalizePath(pathname) {
        return (pathname || '/').replace(/\/+$/, '') || '/';
    }

    function textOf(element) {
        return (element && element.textContent ? element.textContent : '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 80);
    }

    function sourceComponent(element) {
        if (!element || !element.closest) return 'page';
        if (element.closest('footer')) return 'footer';
        if (element.closest('nav')) return 'navigation';
        if (element.closest('.hero, [class*="hero"]')) return 'hero';
        return 'page';
    }

    function audienceStage() {
        var user = null;

        try {
            if (window.authSession && typeof window.authSession.getCachedUser === 'function') {
                user = window.authSession.getCachedUser();
            }
            if (!user) {
                user = JSON.parse(window.localStorage.getItem('ae_user') || window.sessionStorage.getItem('ae_user') || 'null');
            }
        } catch (error) {
            user = null;
        }

        if (user && user.role === 'student') return 'enrolled_user';
        if (user && (user.role === 'admin' || user.role === 'instructor')) return 'staff';
        return 'anonymous_visitor';
    }

    function ageGroupFromInput() {
        var input = document.getElementById('dateNaissance');
        if (!input || !input.value) return '';
        var birthDate = new Date(input.value + 'T12:00:00');
        if (Number.isNaN(birthDate.getTime())) return '';

        var today = new Date();
        var age = today.getFullYear() - birthDate.getFullYear();
        var monthDifference = today.getMonth() - birthDate.getMonth();
        if (monthDifference < 0 || (monthDifference === 0 && today.getDate() < birthDate.getDate())) age--;

        if (age < 18) return 'under_18';
        if (age < 25) return '18_24';
        if (age < 35) return '25_34';
        if (age < 45) return '35_44';
        if (age < 55) return '45_54';
        return '55_plus';
    }

    function classifyPage() {
        if (pagePath === '/' || /\/index(?:\.html)?$/.test(pagePath)) return 'home';
        if (/tarifs/.test(pagePath)) return 'pricing';
        if (/devis/.test(pagePath)) return 'quote';
        if (/inscription/.test(pagePath)) return 'registration';
        if (/contact|conseiller/.test(pagePath)) return 'contact';
        if (/financement/.test(pagePath)) return 'financing';
        if (/avis/.test(pagePath)) return 'reviews';
        if (/permis|code|conduite-accompagnee|boite-automatique-ou-manuelle/.test(pagePath)) return 'training_content';
        return 'public_content';
    }

    function inferTraining(pathname, searchParams) {
        var path = normalizePath(pathname);
        var pack = searchParams && searchParams.get('pack');
        var transmission = searchParams && searchParams.get('transmission');

        if (/boite-automatique/.test(path) || /auto/.test(pack || '') || transmission === 'auto') return 'permis_auto';
        if (/boite-manuelle|permis-b/.test(path) || transmission === 'manual') return 'permis_manuelle';
        if (/accelere/.test(path)) return 'permis_accelere';
        if (/conduite-accompagnee/.test(path) || /aac/.test(pack || '')) return 'conduite_accompagnee';
        if (/code/.test(path) || /code/.test(pack || '')) return 'code';
        if (/financement/.test(path)) return 'financement';
        return '';
    }

    function quoteParamsFromUrl(url) {
        var params = url.searchParams;
        var amount = Number(params.get('price') || params.get('amount') || 0);
        var hours = Number(params.get('hours') || 0);

        return {
            item_id: params.get('pack') || '',
            item_name: params.get('label') || params.get('pack') || '',
            training_type: inferTraining(url.pathname, params),
            transmission: params.get('transmission') || '',
            lesson_hours: Number.isFinite(hours) && hours > 0 ? hours : undefined,
            value: Number.isFinite(amount) && amount > 0 ? amount : undefined,
            currency: Number.isFinite(amount) && amount > 0 ? 'EUR' : undefined
        };
    }

    function cleanParams(params) {
        return Object.keys(params).reduce(function (memo, key) {
            if (params[key] !== undefined && params[key] !== null && params[key] !== '') memo[key] = params[key];
            return memo;
        }, {});
    }

    function trackPageContext() {
        trackStateOnce('page_context', 'aeb_page_context', cleanParams({
            page_category: classifyPage(),
            training_type: inferTraining(pagePath, new URLSearchParams(window.location.search)),
            audience_stage: audienceStage()
        }));
    }

    function ctaName(destinationPath, href, label) {
        var normalizedLabel = label
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();

        if (/^tel:/i.test(href)) return 'call_agency';
        if (/\/conseiller(?:\.html)?$/.test(destinationPath) || /contacte.*conseiller|rappel/.test(normalizedLabel)) return 'advisor_callback';
        if (/\/inscription(?:\.html)?$/.test(destinationPath)) return 'registration';
        if (/\/devis(?:\.html)?$/.test(destinationPath)) return 'quote_request';
        if (/\/qui-sommes-nous(?:\.html)?$/.test(destinationPath)) return 'about_us';
        if (/\/tarifs(?:\.html)?$/.test(destinationPath) || /consulter nos offres|nos offres|nos tarifs/.test(normalizedLabel)) return 'view_offers';
        return '';
    }

    function trackProspectCta(link, destinationPath, href, label) {
        var name = ctaName(destinationPath, href, label);
        if (!name) return;
        track('prospect_cta_click', cleanParams({
            cta_name: name,
            destination_path: destinationPath,
            link_text: label,
            source_component: sourceComponent(link),
            audience_stage: audienceStage() === 'enrolled_user' ? 'enrolled_user' : 'prospect_engaged'
        }));
    }

    function handleLinkClick(link) {
        var href = link.getAttribute('href') || '';
        var label = textOf(link);

        if (/^tel:/i.test(href)) {
            trackProspectCta(link, '', href, label);
            track('contact_intent', { contact_method: 'phone', link_text: label, intent_strength: 'hot' });
            return;
        }

        if (/^mailto:/i.test(href)) {
            track('contact_intent', { contact_method: 'email', link_text: label, intent_strength: 'warm' });
            return;
        }

        var url;
        try {
            url = new URL(href, window.location.href);
        } catch (error) {
            return;
        }

        var destinationPath = normalizePath(url.pathname);
        var destinationHost = url.hostname.replace(/^www\./, '');
        trackProspectCta(link, destinationPath, href, label);

        if (/google\./.test(destinationHost) && /maps|place|dir/.test(url.href)) {
            track('store_locator_click', { locator_type: 'google_maps', link_text: label, intent_strength: 'hot' });
            return;
        }

        if (/openstreetmap\.org/.test(destinationHost)) {
            track('store_locator_click', { locator_type: 'openstreetmap', link_text: label, intent_strength: 'warm' });
            return;
        }

        if (/google\./.test(destinationHost) && /review|search/.test(url.href)) {
            track('review_intent', { review_destination: 'google', link_text: label });
            return;
        }

        if (/\/devis(?:\.html)?$/.test(destinationPath)) {
            track('lead_form_start', cleanParams({
                lead_type: 'quote',
                source_component: sourceComponent(link),
                training_type: inferTraining(pagePath, new URLSearchParams(window.location.search)),
                link_text: label
            }));
            return;
        }

        if (/\/inscription(?:\.html)?$/.test(destinationPath)) {
            var selection = quoteParamsFromUrl(url);
            track('select_item', cleanParams(Object.assign({
                item_list_name: classifyPage(),
                link_text: label
            }, selection)));
            track('begin_checkout_intent', cleanParams(Object.assign({
                source_component: sourceComponent(link)
            }, selection)));
            return;
        }

        if (/\/connexion(?:\.html)?$|\/reservation(?:\.html)?$|\/espace-parent(?:\.html)?$/.test(destinationPath)) {
            track('portal_intent', { portal_type: destinationPath.replace(/^\/|\.html$/g, ''), link_text: label });
        }
    }

    function setupClickTracking() {
        document.addEventListener('click', function (event) {
            var advisorOpener = event.target.closest('[data-open-advisor-contact]');
            if (advisorOpener) {
                track('prospect_cta_click', {
                    cta_name: 'advisor_callback',
                    source_component: 'advisor_modal',
                    link_text: textOf(advisorOpener),
                    audience_stage: 'prospect_engaged'
                });
                track('lead_form_start', {
                    lead_type: 'callback',
                    source_component: 'advisor_modal',
                    link_text: textOf(advisorOpener),
                    intent_strength: 'hot'
                });
            }

            var link = event.target.closest('a[href]');
            if (link) handleLinkClick(link);
        });
    }

    function setupScrollDepthTracking() {
        function checkDepth() {
            var doc = document.documentElement;
            var scrollable = Math.max(1, doc.scrollHeight - window.innerHeight);
            var depth = Math.round((window.scrollY / scrollable) * 100);

            [50, 90].forEach(function (threshold) {
                if (depth < threshold || trackedScrollDepths[threshold]) return;
                trackedScrollDepths[threshold] = true;
                track('content_engagement', {
                    engagement_type: 'scroll_depth',
                    scroll_depth: threshold,
                    page_category: classifyPage()
                });
            });
        }

        window.addEventListener('scroll', checkDepth, { passive: true });
        checkDepth();
    }

    function selectedQuoteOption() {
        var select = document.getElementById('forfait');
        var option = select && select.selectedOptions ? select.selectedOptions[0] : null;
        if (!option) return {};

        return cleanParams({
            item_id: option.dataset.packId || option.value,
            item_name: option.textContent ? option.textContent.trim().slice(0, 80) : option.value,
            training_type: option.dataset.transmission === 'auto' ? 'permis_auto' : 'permis_manuelle',
            transmission: option.dataset.transmission || '',
            lesson_hours: Number(option.dataset.hours || 0) || undefined,
            value: Number(option.dataset.price || 0) || undefined,
            currency: option.dataset.price ? 'EUR' : undefined
        });
    }

    function setupQuoteTracking() {
        var form = document.querySelector('.quote-form');
        if (!form) return;

        var seenSteps = {};
        function activeStep() {
            var step = form.querySelector('.form-step.is-active');
            return step ? step.getAttribute('data-step') : '';
        }

        function trackStep() {
            var step = activeStep();
            if (!step || seenSteps[step]) return;
            seenSteps[step] = true;
            track('lead_form_step', {
                lead_type: 'quote',
                form_step: step,
                form_step_name: ({ '1': 'profile', '2': 'financing', '3': 'offer', '4': 'contact' })[step] || 'unknown'
            });
        }

        trackStateOnce('quote_form_view', 'lead_form_view', { lead_type: 'quote' });
        trackStep();
        consentRefreshers.push(function () {
            trackStateOnce('quote_form_view', 'lead_form_view', { lead_type: 'quote' });
            trackStep();
        });

        form.addEventListener('click', function (event) {
            if (!event.target.closest('[data-next-step],[data-prev-step]')) return;
            window.setTimeout(trackStep, 0);
        });

        form.addEventListener('change', function (event) {
            if (event.target.id === 'financement') {
                track('quote_financing_selected', { financing_type: event.target.value || 'unknown' });
            }

            if (event.target.id === 'forfait') {
                track('select_item', Object.assign({ item_list_name: 'quote_form' }, selectedQuoteOption()));
            }
        });

        form.addEventListener('submit', function () {
            track('lead_form_submit_attempt', Object.assign({ lead_type: 'quote' }, selectedQuoteOption()));
        });
    }

    function setupContactTracking() {
        var contactForm = document.getElementById('contactForm');
        if (contactForm) {
            contactForm.addEventListener('focusin', function () {
                if (trackedForms.contact) return;
                trackedForms.contact = true;
                track('lead_form_start', { lead_type: 'contact', source_component: 'contact_form' });
            }, { once: true });

            contactForm.addEventListener('submit', function () {
                track('lead_form_submit_attempt', { lead_type: 'contact' });
            });
        }

        var advisorForm = document.getElementById('advisorContactForm');
        var feedback = document.getElementById('advisorContactFeedback');
        if (!advisorForm) return;

        advisorForm.addEventListener('submit', function () {
            var subject = advisorForm.querySelector('[name="subject"]') || advisorForm.querySelector('[name="sujet"]');
            track('lead_form_submit_attempt', cleanParams({
                lead_type: 'callback',
                callback_subject: subject && subject.value
            }));
        });

        if (!feedback) return;
        var advisorTracked = false;
        var observer = new MutationObserver(function () {
            if (advisorTracked) return;
            var message = (feedback.textContent || '').toLowerCase();
            if (message.indexOf('demande envoy') === -1 && message.indexOf('demande enregistr') === -1) return;
            advisorTracked = track('generate_lead', {
                lead_type: 'callback',
                source_page: pagePath
            });
        });
        observer.observe(feedback, { childList: true, characterData: true, subtree: true });
    }

    function setupRegistrationTracking() {
        if (!/\/inscription(?:\.html)?$/.test(pagePath)) return;

        var form = document.getElementById('inscriptionForm');
        var seenSteps = {};
        var stepNames = { '1': 'personal_information', '2': 'offer_and_documents', '3': 'payment' };

        function activeStep() {
            return document.querySelector('#inscriptionForm .form-step.active');
        }

        function trackRegistrationStart() {
            trackStateOnce('registration_begin', 'begin_checkout', cleanParams({
                source_page: pagePath,
                training_type: inferTraining(pagePath, new URLSearchParams(window.location.search)),
                audience_stage: 'prospect_engaged'
            }));
        }

        function trackRegistrationStep() {
            var stepElement = activeStep();
            var step = stepElement && stepElement.getAttribute('data-step');
            if (!step || seenSteps[step]) return;
            var sent = track('registration_step_view', cleanParams({
                form_step: step,
                form_step_name: stepNames[step] || 'unknown',
                age_group: ageGroupFromInput(),
                audience_stage: 'prospect_engaged'
            }));
            if (sent) seenSteps[step] = true;
        }

        trackRegistrationStart();
        trackRegistrationStep();
        consentRefreshers.push(function () {
            trackRegistrationStart();
            trackRegistrationStep();
        });

        if (form) {
            form.addEventListener('focusin', function () {
                trackStateOnce('registration_form_start', 'registration_form_start', {
                    form_step: (activeStep() && activeStep().getAttribute('data-step')) || '1',
                    audience_stage: 'prospect_engaged'
                });
            });

            form.addEventListener('submit', function () {
                track('registration_submit_attempt', cleanParams({
                    form_step: (activeStep() && activeStep().getAttribute('data-step')) || '3',
                    age_group: ageGroupFromInput(),
                    audience_stage: 'prospect_engaged'
                }));
            });

            var observer = new MutationObserver(trackRegistrationStep);
            form.querySelectorAll('.form-step').forEach(function (stepElement) {
                observer.observe(stepElement, { attributes: true, attributeFilter: ['class'] });
            });
        }

        document.addEventListener('change', function (event) {
            if (!event.target.matches('input[name="pack"]')) return;
            var option = event.target.closest('.pack-option');
            var priceMatch = (option && option.textContent || '').match(/(\d+(?:[.,]\d+)?)\s*(?:EUR|€)/i);
            track('select_item', cleanParams({
                item_list_name: 'registration_form',
                item_id: event.target.value,
                item_name: textOf(option && option.querySelector('h3')),
                transmission: option && option.dataset ? option.dataset.transmission : '',
                value: priceMatch ? Number(priceMatch[1].replace(',', '.')) : undefined,
                currency: priceMatch ? 'EUR' : undefined
            }));
        });
    }

    function setupPurchaseTracking() {
        if (!/\/inscription-success(?:\.html)?$/.test(pagePath)) return;

        var purchase = null;
        try {
            purchase = JSON.parse(window.sessionStorage.getItem('aeb_pending_purchase') || 'null');
        } catch (error) {
            purchase = null;
        }

        if (!purchase || !purchase.transaction_id) return;
        var value = Number(purchase.value || 0);
        if (!Number.isFinite(value) || value <= 0 || purchase.currency !== 'EUR') return;

        var params = cleanParams({
            transaction_id: String(purchase.transaction_id).slice(0, 100),
            value: value,
            currency: 'EUR',
            payment_type: purchase.payment_type,
            installments_count: Number(purchase.installments_count || 0) || undefined,
            items: Array.isArray(purchase.items) ? purchase.items.slice(0, 1) : undefined
        });

        function sendPurchase() {
            var sent = trackStateOnce('purchase_' + params.transaction_id, 'purchase', params);
            if (!sent) return;
            try {
                window.sessionStorage.removeItem('aeb_pending_purchase');
            } catch (error) {
                // GA4 deduplicates purchases with the same transaction_id.
            }
        }

        sendPurchase();
        consentRefreshers.push(sendPurchase);
    }

    function setupConsentRefresh() {
        document.addEventListener('click', function (event) {
            var button = event.target.closest('[data-consent-choice="granted"]');
            if (!button) return;
            window.setTimeout(function () {
                trackPageContext();
                consentRefreshers.forEach(function (refresh) { refresh(); });
            }, 0);
        });
    }

    function init() {
        trackPageContext();
        setupClickTracking();
        setupScrollDepthTracking();
        setupQuoteTracking();
        setupContactTracking();
        setupRegistrationTracking();
        setupPurchaseTracking();
        setupConsentRefresh();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

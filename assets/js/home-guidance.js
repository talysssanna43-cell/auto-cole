(function () {
    const team = [
        { prenom: 'Nail', photo_url: '/assets/performance/coach-nail-400-3ded762c2a1c.webp', position: 'center' },
    ];
    const nameKey = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    function currentTeam(instructors) {
        return team.map(profile => {
            const live = instructors.find(item => nameKey(item.prenom) === nameKey(profile.prenom));
            return { ...live, ...profile, planning_known: Boolean(live) };
        });
    }
    function activateJourneyTab(nextTab, tabs, panels) {
        const target = nextTab?.dataset?.journeyTab;
        if (!target) return;

        tabs.forEach((tab) => {
            const active = tab === nextTab;
            tab.classList.toggle('is-active', active);
            tab.setAttribute('aria-selected', active ? 'true' : 'false');
            tab.tabIndex = active ? 0 : -1;
        });

        panels.forEach((panel) => {
            panel.hidden = panel.dataset.journeyPanel !== target;
        });
    }

    function revealHomeJourneyPanel(tab) {
        const journey = tab.closest('.home-journey#parcours');
        if (!journey || !window.matchMedia('(max-width: 760px)').matches) return;
        const panel = journey.querySelector('.home-journey-panel:not([hidden])');
        const title = panel?.querySelector('h3');
        if (!title) return;

        const tabGroup = journey.querySelector('.home-journey-tabs');
        const nav = document.querySelector('.navbar');
        const viewport = window.visualViewport;
        const top = Math.max(viewport?.offsetTop || 0, nav?.getBoundingClientRect().bottom || 0) + 12;
        const bottom = (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - 16;
        const titleBounds = title.getBoundingClientRect();
        if (titleBounds.top >= top && titleBounds.bottom <= bottom) return;

        const tabsTop = tabGroup.getBoundingClientRect().top;
        const targetTop = titleBounds.bottom - tabsTop <= bottom - top
            ? tabsTop
            : panel.getBoundingClientRect().top;
        window.scrollBy({ top: targetTop - top, behavior: 'instant' });
    }

    function setupJourneyTabs() {
        const tabs = [...document.querySelectorAll('[data-journey-tab]')];
        const panels = [...document.querySelectorAll('[data-journey-panel]')];
        if (!tabs.length || !panels.length) return;

        tabs.forEach((tab, index) => {
            tab.addEventListener('click', () => {
                activateJourneyTab(tab, tabs, panels);
                revealHomeJourneyPanel(tab);
            });
            tab.addEventListener('keydown', (event) => {
                const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];
                if (!keys.includes(event.key)) return;
                event.preventDefault();

                let nextIndex = index;
                if (event.key === 'ArrowDown' || event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
                if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
                if (event.key === 'Home') nextIndex = 0;
                if (event.key === 'End') nextIndex = tabs.length - 1;

                activateJourneyTab(tabs[nextIndex], tabs, panels);
                tabs[nextIndex].focus();
                revealHomeJourneyPanel(tabs[nextIndex]);
            });
        });
    }

    function safeImage(value) {
        const url = String(value || '').trim();
        return /^(https:\/\/|assets\/[a-z0-9._/-]+$)/i.test(url) ? url : 'assets/moniteur.png';
    }

    function createInstructorCard(instructor) {
        const card = document.createElement('article');
        card.className = 'home-instructor-card';

        const image = document.createElement('img');
        image.src = safeImage(instructor.photo_url);
        image.style.objectPosition = instructor.position || 'center';
        image.alt = `Portrait de ${instructor.prenom || 'votre moniteur'}`;
        image.loading = 'lazy';
        image.decoding = 'async';
        image.addEventListener('error', () => {
            image.src = 'assets/moniteur.png';
        }, { once: true });

        const content = document.createElement('div');
        const title = document.createElement('h3');
        title.textContent = instructor.prenom || 'Moniteur';

        const rating = document.createElement('p');
        const reviewCount = Number(instructor.review_count || 0);
        const average = Number(instructor.rating_average || 0);
        const ratingIcon = document.createElement('i');
        ratingIcon.className = reviewCount ? 'fas fa-star' : 'far fa-calendar-check';
        ratingIcon.setAttribute('aria-hidden', 'true');
        rating.append(ratingIcon, document.createTextNode(reviewCount ? `${average.toFixed(1)}/5 · ${reviewCount} avis après examen` : instructor.planning_known ? 'Présent au planning' : 'Moniteur de l’auto-école'));

        const slots = document.createElement('p');
        slots.className = 'home-instructor-slots';
        const slotIcon = document.createElement('i');
        slotIcon.className = 'fas fa-calendar-days';
        slotIcon.setAttribute('aria-hidden', 'true');
        const count = Number(instructor.available_count || 0);
        const slotText = count > 0 ? `${count} créneau${count > 1 ? 'x' : ''} actuellement ouvert${count > 1 ? 's' : ''}` : instructor.planning_known ? 'Créneaux selon le planning publié' : 'Consulter les disponibilités';
        slots.append(slotIcon, document.createTextNode(slotText));

        content.append(title, rating, slots);
        card.append(image, content);
        return card;
    }

    function showInstructorFallback(grid) {
        const notice = document.createElement('article');
        notice.className = 'home-team-empty';
        const icon = document.createElement('i');
        icon.className = 'fas fa-circle-info';
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = 'Les profils et créneaux sont momentanément indisponibles ici. Ils restent consultables dans l’espace élève.';
        notice.append(icon, text);
        grid.replaceChildren(notice);
        grid.setAttribute('aria-busy', 'false');
    }

    function showLocalInstructorPreview(grid) {
        if (!['localhost', '127.0.0.1'].includes(window.location.hostname)) return false;

        const previewInstructors = currentTeam([]);
        const fragment = document.createDocumentFragment();
        previewInstructors.forEach((instructor) => fragment.append(createInstructorCard(instructor)));
        grid.replaceChildren(fragment);
        grid.setAttribute('aria-busy', 'false');
        return true;
    }

    async function loadPublicInstructors() {
        const grid = document.getElementById('homeInstructorGrid');
        if (!grid) return;

        try {
            const response = await fetch('/.netlify/functions/public-instructors', {
                headers: { Accept: 'application/json' },
                cache: 'no-store'
            });
            const data = await response.json().catch(() => null);
            if (!response.ok || !data?.ok || !Array.isArray(data.instructors) || !data.instructors.length) {
                if (!showLocalInstructorPreview(grid)) showInstructorFallback(grid);
                return;
            }

            const fragment = document.createDocumentFragment();
            currentTeam(data.instructors).forEach((instructor) => fragment.append(createInstructorCard(instructor)));
            grid.replaceChildren(fragment);
            grid.setAttribute('aria-busy', 'false');
        } catch {
            if (!showLocalInstructorPreview(grid)) showInstructorFallback(grid);
        }
    }

    function init() {
        setupJourneyTabs();
        loadPublicInstructors();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})();

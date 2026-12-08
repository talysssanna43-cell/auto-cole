/* Keep the seasonal header aligned with its scene, then opaque beyond it. */
(function () {
    'use strict';

    const root = document.documentElement;
    const campaigns = ['black-friday', 'noel', 'nouvel-an', 'saint-valentin', 'paques', 'halloween'];
    if (!campaigns.includes(root.dataset.homeCampaign)) return;

    function initialise() {
        const navbar = document.getElementById('navbar');
        const hero = document.querySelector('.hero-split');
        if (!navbar || !hero) return;

        let framePending = false;
        let lastHeight = -1;

        function update() {
            framePending = false;
            const height = navbar.getBoundingClientRect().height;
            if (height > 0 && Math.abs(height - lastHeight) > 0.1) {
                lastHeight = height;
                root.style.setProperty('--campaign-header-height', `${Math.round(height * 1000) / 1000}px`);
            }

            const surface = hero.getBoundingClientRect().bottom > navbar.getBoundingClientRect().bottom
                ? 'scene' : 'solid';
            if (root.dataset.homeHeader !== surface) root.dataset.homeHeader = surface;
            const scrolled = String(window.scrollY > 24);
            if (root.dataset.homeHeaderScrolled !== scrolled) root.dataset.homeHeaderScrolled = scrolled;
        }

        function scheduleUpdate() {
            if (framePending) return;
            framePending = true;
            window.requestAnimationFrame(update);
        }

        update();
        window.addEventListener('scroll', scheduleUpdate, { passive: true });
        window.addEventListener('resize', scheduleUpdate, { passive: true });
        if (typeof ResizeObserver === 'function') {
            const observer = new ResizeObserver(scheduleUpdate);
            observer.observe(navbar);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initialise, { once: true });
    } else {
        initialise();
    }
})();

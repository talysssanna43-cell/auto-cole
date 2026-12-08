(function () {
    'use strict';
    if (new URLSearchParams(window.location.search).get('formation') !== 'aac') return;

    const hero = document.querySelector('section.hero');
    if (!hero) return;

    document.body.classList.add('aac-page');
    hero.outerHTML = `<section class="accelerated-hero" aria-labelledby="aacHeroTitle">
        <div class="formation-container accelerated-hero-inner">
            <div class="accelerated-hero-copy">
                <span class="accelerated-hero-eyebrow">AUTO-ÉCOLE BRETEUIL · MARSEILLE</span>
                <h1 id="aacHeroTitle">Conduite accompagnée <span class="aac-hero-title-second">/ conduite supervisée</span><span class="accelerated-hero-city">à Marseille</span></h1>
                <p class="accelerated-hero-subtitle">Prends confiance <strong>au volant</strong></p>
                <p class="accelerated-hero-description">Un apprentissage progressif avec ton moniteur, puis des kilomètres avec ton accompagnateur. Choisis la boîte manuelle ou automatique.</p>
                <div class="accelerated-hero-actions">
                    <a class="formation-button formation-button-primary" href="conseils-permis.html">Nos conseils</a>
                    <a class="formation-button formation-button-secondary" href="conseiller.html">Être recontacté par un conseiller</a>
                </div>
            </div>
            <div class="accelerated-hero-visual">
                <p class="aac-hero-paint">Dès<br>15 ans</p>
                <img class="accelerated-hero-person aac-hero-photo" src="assets/conduite-accompagnee-eleve-parent.webp" width="1023" height="691" alt="Une jeune élève et son accompagnateur célèbrent ensemble sa progression" decoding="async" fetchpriority="high">
            </div>
        </div>
    </section>`;

    if (window.location.hash === '#conduite-accompagnee' && !new URLSearchParams(window.location.search).has('packs')) {
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
        window.scrollTo(0, 0);
    }
})();

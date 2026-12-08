(function () {
    'use strict';
    if (new URLSearchParams(window.location.search).has('formation')) return;

    const hero = document.querySelector('section.hero');
    if (!hero) return;

    document.body.classList.add('tariffs-overview-page');
    hero.outerHTML = `<section class="accelerated-hero" aria-labelledby="tariffsOverviewTitle">
        <div class="formation-container accelerated-hero-inner">
            <div class="accelerated-hero-copy">
                <span class="accelerated-hero-eyebrow">AUTO-ÉCOLE BRETEUIL · MARSEILLE</span>
                <h1 id="tariffsOverviewTitle">Nos tarifs</h1>
                <p class="accelerated-hero-subtitle">Le bon pack <strong>pour toi</strong></p>
                <p class="accelerated-hero-description">Compare nos formules et choisis la formation adaptée à ton parcours, en boîte manuelle ou automatique.</p>
                <div class="accelerated-hero-actions">
                    <a class="formation-button formation-button-primary" href="#permis-b">Découvre les packs</a>
                    <a class="formation-button formation-button-secondary" href="conseiller.html">Être recontacté par un conseiller</a>
                </div>
            </div>
            <div class="accelerated-hero-visual">
                <p class="tariffs-overview-paint"><span>Jusqu’à</span><strong>28 %</strong><span>moins chers ?</span><span class="tariffs-overview-paint-action">Alors t’attends quoi ?</span><svg viewBox="0 0 260 20" aria-hidden="true" focusable="false"><path d="M6 13 Q87 2 251 7 M21 17 Q132 7 238 13" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg></p>
            </div>
        </div>
    </section>`;
})();

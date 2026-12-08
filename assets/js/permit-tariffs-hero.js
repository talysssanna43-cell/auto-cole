(function () {
    'use strict';
    if (new URLSearchParams(window.location.search).get('formation') !== 'permis') return;

    const hero = document.querySelector('section.hero');
    if (!hero) return;

    document.body.classList.add('regular-permit-page');
    hero.outerHTML = `<section class="accelerated-hero" aria-labelledby="permitHeroTitle">
        <div class="formation-container accelerated-hero-inner">
            <div class="accelerated-hero-copy">
                <span class="accelerated-hero-eyebrow">AUTO-ÉCOLE BRETEUIL · MARSEILLE</span>
                <h1 id="permitHeroTitle">Permis B <span class="accelerated-hero-city">à Marseille</span></h1>
                <p class="accelerated-hero-subtitle">Une formation qui <strong>s’adapte à toi</strong></p>
                <p class="accelerated-hero-description">En boîte manuelle ou automatique, avance avec le pack adapté à ton parcours. Ton moniteur t’accompagne à chaque étape de ta progression.</p>
                <div class="accelerated-hero-actions">
                    <a class="formation-button formation-button-primary" href="conseils-permis.html">Nos conseils</a>
                    <a class="formation-button formation-button-secondary" href="conseiller.html">Être recontacté par un conseiller</a>
                </div>
            </div>
            <div class="accelerated-hero-visual">
                <p class="permit-hero-paint">À ton<br>rythme</p>
                <img class="accelerated-hero-person" src="assets/permis-rythme-eleve.webp" width="573" height="698" alt="Un élève souriant avec son sac à dos fait un signe d’encouragement" decoding="async" fetchpriority="high">
            </div>
        </div>
    </section>`;

    const permitTitle = document.getElementById('permitHeroTitle');
    const permitDescription = document.querySelector('.regular-permit-page .accelerated-hero-description');
    const permitPerson = document.querySelector('.regular-permit-page .accelerated-hero-person');
    function showTransmission(type) {
        const manual = type === 'manual';
        permitTitle.firstChild.textContent = manual ? 'Permis boîte manuelle ' : 'Permis B ';
        permitDescription.textContent = manual
            ? 'Apprends à gérer l’embrayage et les vitesses avec une progression adaptée à ton niveau. Ton moniteur t’accompagne étape par étape.'
            : 'En boîte manuelle ou automatique, avance avec le pack adapté à ton parcours. Ton moniteur t’accompagne à chaque étape de ta progression.';
        permitPerson.src = manual ? 'assets/permis-manuel-eleve-v2.webp' : 'assets/permis-rythme-eleve.webp';
        permitPerson.width = manual ? 561 : 573;
        permitPerson.height = manual ? 700 : 698;
        permitPerson.alt = manual
            ? 'Une élève souriante lève les poings pour célébrer sa progression'
            : 'Un élève souriant avec son sac à dos fait un signe d’encouragement';
    }

    showTransmission(new URLSearchParams(window.location.search).get('transmission') === 'auto' ? 'auto' : 'manual');
    document.addEventListener('DOMContentLoaded', () => {
        document.querySelectorAll('.tabs-container .tab-btn[data-transmission]').forEach(button => {
            button.addEventListener('click', () => showTransmission(button.dataset.transmission));
        });
    }, { once: true });

    if (window.location.hash === '#permis-b' && !new URLSearchParams(window.location.search).has('packs')) {
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
        window.scrollTo(0, 0);
    }
})();

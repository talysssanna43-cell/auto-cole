(function () {
    'use strict';
    var key = document.documentElement.dataset.tariffsHero || 'overview';
    var initial = document.querySelector('[data-tariffs-hero="overview"]');
    var variants = document.querySelector('script[data-tariffs-templates]');
    if (initial && variants && key !== 'overview') {
        var markup = JSON.parse(variants.textContent)[key];
        if (markup) initial.outerHTML = markup;
    }

    var classes = ['tariffs-overview-page', 'regular-permit-page', 'aac-page', 'accelerated-page'];
    document.body.classList.remove.apply(document.body.classList, classes);
    document.body.classList.add(key.indexOf('permis-') === 0 ? 'regular-permit-page'
        : key === 'aac' ? 'aac-page' : key === 'accelere' ? 'accelerated-page' : 'tariffs-overview-page');

    if (key.indexOf('permis-') === 0) {
        document.addEventListener('click', function (event) {
            var button = event.target.closest('.tabs-container .tab-btn[data-transmission]');
            if (!button) return;
            var manual = button.dataset.transmission === 'manual';
            var title = document.getElementById('permitHeroTitle');
            var description = document.querySelector('.regular-permit-page .accelerated-hero-description');
            var person = document.querySelector('.regular-permit-page .accelerated-hero-person');
            title.firstChild.textContent = manual ? 'Permis boîte manuelle ' : 'Permis B ';
            description.textContent = manual
                ? 'Apprends à gérer l’embrayage et les vitesses avec une progression adaptée à ton niveau. Ton moniteur t’accompagne étape par étape.'
                : 'En boîte manuelle ou automatique, avance avec le pack adapté à ton parcours. Ton moniteur t’accompagne à chaque étape de ta progression.';
            person.src = manual ? 'assets/permis-manuel-eleve-v2.webp' : 'assets/permis-rythme-eleve.webp';
            person.width = manual ? 561 : 573;
            person.height = manual ? 700 : 698;
            person.alt = manual
                ? 'Une élève souriante lève les poings pour célébrer sa progression'
                : 'Un élève souriant avec son sac à dos fait un signe d’encouragement';
        });
    }

    var params = new URLSearchParams(window.location.search);
    var initialAnchor = key === 'aac' ? '#conduite-accompagnee' : '#permis-b';
    if (key !== 'overview' && window.location.hash === initialAnchor && !params.has('packs')) {
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
        window.scrollTo(0, 0);
    }
})();

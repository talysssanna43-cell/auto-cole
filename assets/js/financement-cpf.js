(function () {
    'use strict';

    const badgePreview = document.getElementById('cpf-badge-preview');
    if (badgePreview && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) {
        badgePreview.parentElement.replaceChildren(badgePreview.content.cloneNode(true));
    }

    const catalogue = window.AEBFinancedPackPrices?.listFinancedPacks();
    const tariffCards = window.BreteuilRegistrationTariffContent;
    const template = document.getElementById('cpf-pack-template');
    if (!template || !catalogue?.length || !tariffCards) return;

    const plans = ['chill', 'premium', 'accelere'];
    const defaultCourses = { manual: 20, auto: 13 };
    const formatPrice = new Intl.NumberFormat('fr-FR');
    const controls = document.querySelector('[data-cpf-gearbox]');
    const grids = document.querySelectorAll('[data-cpf-packs]');

    function renderPack(tier, transmission, options) {
        const content = tariffCards[`${tier}-${transmission}`];
        const card = template.content.firstElementChild.cloneNode(true);
        card.classList.toggle('popular', tier === 'premium');
        const title = card.querySelector('[data-cpf-pack-title]');
        const subtitle = card.querySelector('[data-cpf-pack-subtitle]');
        title.textContent = content.title;
        subtitle.insertAdjacentHTML('afterend', content.vehicle);
        if (content.highlight) {
            const highlight = document.createElement('span');
            highlight.className = tier === 'premium' ? 'premium-exam-preview' : 'card-highlight';
            highlight.textContent = content.highlight;
            subtitle.insertAdjacentElement('afterend', highlight);
        }

        const fieldset = card.querySelector('[data-cpf-courses]');
        fieldset.style.setProperty('--cpf-course-options', options.length);
        fieldset.querySelector('legend').textContent = `${content.title} — nombre de cours`;
        const price = card.querySelector('[data-cpf-amount]');
        const quote = card.querySelector('[data-cpf-quote]');
        const serviceList = card.querySelector('[data-cpf-included]');
        serviceList.innerHTML = content.features;
        serviceList.classList.toggle('accelerated-features', tier === 'accelere');
        const courseCount = serviceList.querySelector('.cours-count');
        const courseInfo = serviceList.querySelector('.info-tooltip');
        courseInfo.tabIndex = 0;
        courseInfo.setAttribute('aria-label', 'Durée du cours de conduite');
        const examCondition = serviceList.querySelector('.exam-condition-tooltip .tooltip-text');
        if (examCondition) examCondition.textContent = 'Sous réserve de validation du niveau par le moniteur, du dossier et des places attribuées.';

        function select(option) {
            const pack = `tarif-${tier}${transmission === 'auto' ? '-auto' : ''}-${option.courses}`;
            price.textContent = formatPrice.format(option.price);
            courseCount.textContent = option.courses;
            subtitle.textContent = `Code + ${option.courses} cours de conduite`;
            fieldset.querySelectorAll('label').forEach(label => label.classList.toggle('selected', label.firstElementChild.checked));
            quote.href = `/devis.html?financement=cpf&pack=${encodeURIComponent(pack)}`;
        }

        const selected = options.find(option => option.courses === defaultCourses[transmission]) ?? options[0];
        for (const option of options) {
            const label = document.createElement('label');
            const radio = document.createElement('input');
            const number = document.createElement('span');
            const unit = document.createElement('span');
            label.className = 'hour-option';
            radio.type = 'radio';
            radio.name = `cpf-${tier}-${transmission}-courses`;
            radio.value = option.courses;
            radio.checked = option === selected;
            number.className = 'hour-number';
            number.textContent = option.courses;
            unit.className = 'hour-label';
            unit.textContent = 'cours';
            radio.addEventListener('change', () => select(option));
            label.append(radio, number, unit);
            fieldset.append(label);
        }
        select(selected);
        return card;
    }

    for (const grid of grids) {
        const transmission = grid.dataset.cpfPacks;
        for (const tier of plans) {
            const options = catalogue.filter(pack => pack.transmission === transmission && pack.tier === tier);
            if (options.length) grid.append(renderPack(tier, transmission, options));
        }
    }

    function showTransmission(transmission) {
        for (const grid of grids) grid.parentElement.hidden = grid.dataset.cpfPacks !== transmission;
    }

    controls.addEventListener('change', event => showTransmission(event.target.value));
    showTransmission('manual');
    controls.hidden = false;
    document.querySelector('[data-cpf-fallback]').hidden = true;
}());

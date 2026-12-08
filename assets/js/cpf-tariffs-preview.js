(function () {
    'use strict';

    const catalog = window.AEBFinancedPackPrices;
    if (!catalog) return;

    const localPreview = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
    const amount = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

    function render(priceDisplay, pack, courses, publicPrice) {
        const [tier, gearbox] = pack.split('-');
        const transmission = gearbox === 'auto' ? 'auto' : 'manual';
        const financedPrice = catalog.getFinancedPackBasePrice(tier, transmission, courses);
        const referencePrice = financedPrice ?? publicPrice;
        const row = priceDisplay.querySelector('.price-top-row');
        const comparison = row.querySelector('.price-right');
        const reference = comparison.querySelector('.old-price');

        priceDisplay.classList.add('financed-comparison');
        row.querySelector('.price-label').textContent = 'Tarif en ligne';
        row.querySelector('.price-prefix')?.remove();
        comparison.querySelector('.price-note').textContent = localPreview || financedPrice == null ? 'Prix public' : 'Tarif organisme';
        comparison.hidden = referencePrice == null;
        reference.textContent = referencePrice == null ? '' : amount.format(referencePrice);
    }

    window.AEBFinancedTariffsPreview = { render };
}());

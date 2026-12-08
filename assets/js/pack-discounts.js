(function () {
    'use strict';

    const discountPriceObserver = typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(entries => {
            for (const entry of entries) {
                const showAnimation = entry.intersectionRatio >= .5
                    && Boolean(entry.target.querySelector('.discount-previous-price'));
                entry.target.classList.toggle('discount-price-reveal', showAnimation);
            }
        }, { threshold: .5 })
        : null;

    function renderPackDiscount(display, price, referencePrice, offer, referenceLabel = 'Prix public') {
        const key = [offer?.id, price, referencePrice, referenceLabel].join(':');
        if (display.dataset.discountPrice === key) return;

        display.dataset.discountPrice = key;
        discountPriceObserver?.unobserve(display);
        display.classList.remove('discount-price-reveal');
        display.classList.toggle('seasonal-price-display', Boolean(offer));
        display.querySelector('.discount-previous-price')?.classList.remove('discount-previous-price');
        display.querySelector('.discount-savings')?.remove();
        display.querySelector('.seasonal-price-line')?.remove();

        const hasDiscount = referencePrice > price;
        let previousPrice = display.querySelector('.old-price');
        if (offer) {
            const line = document.createElement('div');
            line.className = 'seasonal-price-line';
            line.innerHTML = '<strong>Tarif de fête</strong>';
            if (hasDiscount) {
                const comparison = document.createElement('span');
                comparison.className = 'seasonal-price-comparison';
                const label = document.createElement('span');
                label.textContent = referenceLabel;
                previousPrice = document.createElement('del');
                previousPrice.className = 'seasonal-previous-price';
                previousPrice.textContent = referencePrice + ' €';
                comparison.append(label, previousPrice);
                line.append(comparison);
            }
            display.prepend(line);
        }
        if (!hasDiscount || !previousPrice) return;

        previousPrice.classList.add('discount-previous-price');
        const savings = document.createElement('span');
        savings.className = 'discount-savings';
        const amount = referencePrice - price;
        savings.textContent = '−' + amount + ' €';
        savings.setAttribute('aria-label', amount + ' euros d’économie');
        previousPrice.after(savings);
        discountPriceObserver?.observe(display);
    }

    window.BreteuilPackDiscounts = { render: renderPackDiscount };
})();

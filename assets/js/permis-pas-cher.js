(() => {
    const groups = [...document.querySelectorAll('.eco-packs')];
    const toggles = [...document.querySelectorAll('[data-select]')];
    const heroPrice = document.querySelector('.eco-hero-price strong');
    const heroPack = document.querySelector('[data-option-pack="tarif-chill-auto-13"]');
    const pricing = window.BreteuilSeasonalOffer;
    const previewDate = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(window.location?.hostname)
        ? new URLSearchParams(window.location.search).get('date') : null;
    const loadedAt = Date.now();
    const previewAt = window.BreteuilHomeCampaign?.validDay(previewDate) ? Date.parse(previewDate + 'T12:00:00Z') : null;
    const now = () => previewAt === null ? Date.now() : previewAt + (Date.now() - loadedAt);

    function updatePrice(card, option, instant) {
        const regularPrice = Number(option.dataset.optionPrice);
        const seasonalCents = pricing?.getPriceCents(option.dataset.optionPack, instant);
        const offer = seasonalCents == null ? null : pricing.getOffer(instant);
        const price = offer ? seasonalCents / 100 : regularPrice;
        const seasonalDiscount = price < regularPrice;
        const reference = seasonalDiscount ? regularPrice : Number(option.dataset.optionOldPrice);
        const referenceLabel = seasonalDiscount ? 'Tarif habituel' : 'Prix public';

        card.dataset.price = String(price);
        card.querySelector('.eco-price').firstChild.textContent = price;
        card.querySelector('.old-price').textContent = option.dataset.optionOldPrice ? option.dataset.optionOldPrice + '€' : '';
        card.querySelector('.price-top-row').style.display = option.dataset.optionOldPrice ? '' : 'none';
        window.BreteuilPackDiscounts?.render(card.querySelector('.price-display'), price, reference, offer, referenceLabel);
        pricing?.renderPackDecoration(card, offer?.id);
    }

    function select(id) {
        groups.forEach(group => {
            const hidden = group.dataset.transmission !== id;
            group.hidden = hidden;
            group.parentElement.hidden = hidden;
            if (!hidden) group.scrollLeft = 0;
        });
        toggles.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.select === id)));
    }
    document.querySelector('.eco-switch').hidden = false;
    toggles.forEach(button => button.addEventListener('click', () => select(button.dataset.select)));
    document.querySelectorAll('[data-course]').forEach(button => {
        button.addEventListener('click', () => {
            const card = button.closest('.eco-pack');
            card.querySelectorAll('[data-course]').forEach(option => {
                option.setAttribute('aria-pressed', String(option === button));
                option.classList.toggle('selected', option === button);
            });
            card.dataset.pack = button.dataset.optionPack;
            card.querySelectorAll('[data-course-count]').forEach(count => {
                count.textContent = button.dataset.course;
            });
            updatePrice(card, button, now());
            card.querySelector('a.card-cta').href = 'inscription.html?pack=' + encodeURIComponent(button.dataset.optionPack);
        });
    });
    select('auto');

    function refreshPrices(instant) {
        document.querySelectorAll('.eco-pack [data-course].selected').forEach(option => {
            updatePrice(option.closest('.eco-pack'), option, instant);
        });
    }

    if (pricing) {
        let activeOffer;
        let timer;
        function refreshOffer() {
            clearTimeout(timer);
            const instant = now();
            const offer = pricing.getOffer(instant);
            if (offer !== activeOffer) {
                activeOffer = offer;
                refreshPrices(instant);
                const heroCents = pricing.getPriceCents(heroPack.dataset.optionPack, instant);
                heroPrice.firstChild.textContent = heroCents == null ? heroPack.dataset.optionPrice : heroCents / 100;
            }
            if (!document.hidden) {
                timer = setTimeout(refreshOffer, Math.min(60000 - instant % 60000, offer ? offer.endsAt - instant : Infinity));
            }
        }
        document.addEventListener('visibilitychange', refreshOffer);
        refreshOffer();
    } else {
        refreshPrices(now());
    }
})();

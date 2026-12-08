(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./home-campaign'));
    else root.BreteuilSeasonalOffer = factory(root.BreteuilHomeCampaign);
})(typeof window === 'object' ? window : {}, function (calendar) {
    'use strict';

    const prices = Object.freeze({
        'tarif-chill-auto-13': 56500,
        'tarif-premium-auto-13': 59900,
        'tarif-accelere-auto-13': 74900,
        'tarif-chill-20': 79900,
        'tarif-premium-20': 82900,
        'tarif-accelere-20': 89900
    });
    const titles = Object.freeze({
        'black-friday': 'Black Friday',
        noel: 'Noël',
        'nouvel-an': 'Nouvel An',
        'saint-valentin': 'Saint-Valentin',
        paques: 'Pâques',
        halloween: 'Halloween'
    });
    const packArt3D = Object.freeze({
        'black-friday': '/assets/campaigns/pack-decorations/black-friday-3d.webp',
        'saint-valentin': '/assets/campaigns/pack-decorations/saint-valentin-3d.webp',
        paques: '/assets/campaigns/pack-decorations/paques-3d.webp',
        halloween: '/assets/campaigns/pack-decorations/halloween-3d.webp'
    });
    const DAY = 86400000;
    const dateOffset = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Paris', timeZoneName: 'longOffset'
    });
    let cachedDay = '';
    let cachedOffer = null;

    function parisMidnight(day) {
        const utc = Date.parse(day + 'T00:00:00Z');
        const offset = dateOffset.formatToParts(new Date(utc)).find(part => part.type === 'timeZoneName').value;
        const match = offset.match(/^GMT([+-])(\d{2}):(\d{2})$/);
        return match ? utc - (match[1] === '+' ? 1 : -1) * (Number(match[2]) * 60 + Number(match[3])) * 60000 : utc;
    }

    function getOffer(now = new Date()) {
        if (!calendar || !Number.isFinite(new Date(now).getTime())) return null;
        const day = calendar.parisDate(now);
        if (cachedDay === day) return cachedOffer;
        const selected = calendar.select({ now });
        cachedDay = day;
        cachedOffer = null;
        if (!selected.campaign) return null;

        // Follow the same winner as the homepage even where date ranges overlap.
        let next = Date.parse(day + 'T12:00:00Z') + DAY;
        while (calendar.resolve({ now: new Date(next) }) === selected.campaign) next += DAY;
        cachedOffer = Object.freeze({
            id: selected.campaign,
            title: titles[selected.campaign],
            endsAt: parisMidnight(new Date(next).toISOString().slice(0, 10))
        });
        return cachedOffer;
    }

    function getPriceCents(packId, now) {
        return Object.hasOwn(prices, packId) && getOffer(now) ? prices[packId] : null;
    }

    function remainingTime(endsAt, now) {
        const seconds = Math.max(0, Math.ceil((endsAt - Number(now)) / 1000));
        return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
            .map(part => String(part).padStart(2, '0'));
    }

    function renderPackDecoration(card, theme) {
        card.classList.toggle('seasonal-pack', Boolean(theme));
        let decoration = card.querySelector('.seasonal-pack-decoration');
        if (!theme) {
            decoration?.remove();
            return;
        }
        if (decoration?.dataset.theme === theme) return;
        if (!decoration) {
            decoration = card.ownerDocument.createElement('span');
            decoration.className = 'seasonal-pack-decoration';
            decoration.setAttribute('aria-hidden', 'true');
            card.append(decoration);
        }
        decoration.dataset.theme = theme;
        function renderIcon() {
            decoration.innerHTML = '<svg focusable="false"><use></use></svg>';
            decoration.querySelector('use').setAttribute('href', '/assets/seasonal-pack-decorations.svg?v=20261110-fetes#' + theme);
        }
        if (Object.hasOwn(packArt3D, theme)) {
            const image = card.ownerDocument.createElement('img');
            image.alt = '';
            image.width = 320;
            image.height = 320;
            image.decoding = 'async';
            image.loading = 'lazy';
            image.fetchPriority = 'low';
            image.addEventListener('error', () => {
                if (decoration.dataset.theme === theme && decoration.contains(image)) renderIcon();
            }, { once: true });
            image.src = packArt3D[theme];
            decoration.replaceChildren(image);
        } else {
            renderIcon();
        }
    }

    return { getOffer, getPriceCents, remainingTime, parisMidnight, renderPackDecoration };
});

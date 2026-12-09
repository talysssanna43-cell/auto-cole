// ===== INSCRIPTION FORM MANAGEMENT =====

let currentStep = 1;
const registrationPaymentStep = 3;
let preselectedRegistrationPack = false;

// Pack prices
const packPrices = {
    code: 0,
    'code-etudiant': 0,
    'code-classique': 0,
    am: 350,
    'tarif-chill-5': 245,
    'tarif-chill-10': 495,
    'tarif-chill-20': 799,
    'tarif-chill-25': 999,
    'tarif-zen-5': 245,
    'tarif-zen-10': 495,
    'tarif-zen-20': 799,
    'tarif-zen-25': 999,
    'tarif-premium-5': 389,
    'tarif-premium-10': 595,
    'tarif-premium-20': 829,
    'tarif-premium-25': 1095,
    'tarif-accelere-5': 495,
    'tarif-accelere-10': 745,
    'tarif-accelere-20': 965,
    'tarif-accelere-25': 1199,
    'tarif-chill-auto-5': 269,
    'tarif-chill-auto-10': 535,
    'tarif-chill-auto-13': 565,
    'tarif-zen-auto-5': 269,
    'tarif-zen-auto-10': 535,
    'tarif-zen-auto-13': 565,
    'tarif-premium-auto-5': 379,
    'tarif-premium-auto-10': 595,
    'tarif-premium-auto-13': 599,
    'tarif-accelere-auto-5': 499,
    'tarif-accelere-auto-10': 645,
    'tarif-accelere-auto-13': 775,
    'tarif-aac-20': 889,
    'tarif-supervisee-20': 889,
    'tarif-aac-accelere-20': 999,
    'tarif-supervisee-accelere-20': 999,
    'tarif-aac-auto-13': 639,
    'tarif-supervisee-auto-13': 639,
    'tarif-aac-auto-accelere-13': 739,
    'tarif-supervisee-auto-accelere-13': 739,
    'heures-conduite': 50, // Recalculated from quantity and transmission before payment.
    'carte-rdv': 80,
    'carte-accompagnement-manual': 65,
    'carte-accompagnement-auto': 80,
    // Legacy aliases kept only for old bookmarked links.
    'boite-auto': 565,
    '20h': 799,
    chill: 799,
    zen: 799,
    'zen-auto': 565,
    accelere: 965,
    aac: 889,
    supervisee: 889
};

// Pack hours included
const packHours = {
    code: 0,
    'code-etudiant': 0,
    'code-classique': 0,
    am: 8,
    'tarif-chill-5': 5,
    'tarif-chill-10': 10,
    'tarif-chill-20': 20,
    'tarif-chill-25': 25,
    'tarif-zen-5': 5,
    'tarif-zen-10': 10,
    'tarif-zen-20': 20,
    'tarif-zen-25': 25,
    'tarif-premium-5': 5,
    'tarif-premium-10': 10,
    'tarif-premium-20': 20,
    'tarif-premium-25': 25,
    'tarif-accelere-5': 5,
    'tarif-accelere-10': 10,
    'tarif-accelere-20': 20,
    'tarif-accelere-25': 25,
    'tarif-chill-auto-5': 5,
    'tarif-chill-auto-10': 10,
    'tarif-chill-auto-13': 13,
    'tarif-zen-auto-5': 5,
    'tarif-zen-auto-10': 10,
    'tarif-zen-auto-13': 13,
    'tarif-premium-auto-5': 5,
    'tarif-premium-auto-10': 10,
    'tarif-premium-auto-13': 13,
    'tarif-accelere-auto-5': 5,
    'tarif-accelere-auto-10': 10,
    'tarif-accelere-auto-13': 13,
    'tarif-aac-20': 20,
    'tarif-supervisee-20': 20,
    'tarif-aac-accelere-20': 20,
    'tarif-supervisee-accelere-20': 20,
    'tarif-aac-auto-13': 13,
    'tarif-supervisee-auto-13': 13,
    'tarif-aac-auto-accelere-13': 13,
    'tarif-supervisee-auto-accelere-13': 13,
    'heures-conduite': 1, // Recalculated from nombreHeures before payment.
    'carte-rdv': 0,
    'carte-accompagnement-manual': 0,
    'carte-accompagnement-auto': 0,
    // Legacy aliases kept only for old bookmarked links.
    'boite-auto': 13,
    '20h': 20,
    chill: 20,
    zen: 20,
    'zen-auto': 13,
    accelere: 20,
    aac: 20,
    supervisee: 20
};

// Stripe variables
let stripe = null;
let elements = null;
let cardNumberElement = null;
let cardExpiryElement = null;
let cardCvcElement = null;
let stripePublishableKey = null;
let stripeInitialization = null;

function normalizePackId(packId) {
    if (packId === 'second-chance') return null;
    return ({
        'boite-auto': 'tarif-chill-auto-13',
        '20h': 'tarif-chill-20',
        chill: 'tarif-chill-20',
        zen: 'tarif-chill-20',
        'zen-auto': 'tarif-chill-auto-13',
        'tarif-zen-5': 'tarif-chill-5',
        'tarif-zen-10': 'tarif-chill-10',
        'tarif-zen-20': 'tarif-chill-20',
        'tarif-zen-25': 'tarif-chill-25',
        'tarif-chill-30': 'tarif-chill-25',
        'tarif-zen-30': 'tarif-chill-25',
        'tarif-premium-30': 'tarif-premium-25',
        'tarif-accelere-30': 'tarif-accelere-25',
        'tarif-zen-auto-5': 'tarif-chill-auto-5',
        'tarif-zen-auto-10': 'tarif-chill-auto-10',
        'tarif-zen-auto-13': 'tarif-chill-auto-13',
        'code-etudiant': 'code',
        'code-classique': 'code',
        accelere: 'tarif-accelere-20',
        aac: 'tarif-aac-20',
        supervisee: 'tarif-supervisee-20'
    })[packId] || packId;
}
const inscriptionPackCatalog = [
    { id: 'tarif-chill-5', title: 'Chill boîte manuelle', price: 245, hours: 5, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: '5 cours', items: ['5 cours de conduite', 'Boîte manuelle', 'Suivi numérique'] },
    { id: 'tarif-chill-10', title: 'Chill boîte manuelle', price: 495, hours: 10, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: '10 cours', items: ['10 cours de conduite', 'Boîte manuelle', 'Suivi numérique'] },
    { id: 'tarif-chill-20', title: 'Chill boîte manuelle', price: 799, hours: 20, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: 'Populaire', featured: true, items: ['20 cours de conduite', 'Boîte manuelle'] },
    { id: 'tarif-chill-25', title: 'Chill boîte manuelle', price: 999, hours: 25, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: '25 cours', items: ['25 cours de conduite', 'Boîte manuelle', 'Accompagnement renforcé'] },
    { id: 'tarif-premium-5', title: 'Premium boîte manuelle', price: 389, hours: 5, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: '5 cours', items: ['5 cours de conduite', 'Priorité planning', 'Suivi premium'] },
    { id: 'tarif-premium-10', title: 'Premium boîte manuelle', price: 595, hours: 10, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: '10 cours', items: ['10 cours de conduite', 'Priorité planning', 'Suivi premium'] },
    { id: 'tarif-premium-20', title: 'Premium boîte manuelle', price: 829, hours: 20, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: '20 cours', items: ['20 cours de conduite', 'Priorité planning', 'Suivi premium'] },
    { id: 'tarif-premium-25', title: 'Premium boîte manuelle', price: 1095, hours: 25, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: '25 cours', items: ['25 cours de conduite', 'Priorité planning', 'Suivi premium'] },
    { id: 'tarif-accelere-5', title: 'Accéléré boîte manuelle', price: 495, hours: 5, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: '5 cours', items: ['5 cours de conduite', 'Planning intensif', 'Boîte manuelle'] },
    { id: 'tarif-accelere-10', title: 'Accéléré boîte manuelle', price: 745, hours: 10, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: '10 cours', items: ['10 cours de conduite', 'Planning intensif', 'Boîte manuelle'] },
    { id: 'tarif-accelere-20', title: 'Accéléré boîte manuelle', price: 965, hours: 20, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: '20 cours', items: ['20 cours de conduite', 'Planning intensif', 'Accompagnement rapide'] },
    { id: 'tarif-accelere-25', title: 'Accéléré boîte manuelle', price: 1199, hours: 25, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: '25 cours', items: ['25 cours de conduite', 'Planning intensif', 'Accompagnement rapide'] },
    { id: 'tarif-chill-auto-5', title: 'Chill boîte automatique', price: 269, hours: 5, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: '5 cours', items: ['5 cours de conduite', 'Boîte automatique', 'Suivi numérique'] },
    { id: 'tarif-chill-auto-10', title: 'Chill boîte automatique', price: 535, hours: 10, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: '10 cours', items: ['10 cours de conduite', 'Boîte automatique'] },
    { id: 'tarif-chill-auto-13', title: 'Chill boîte automatique', price: 565, hours: 13, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: '13 cours', items: ['13 cours de conduite', 'Boîte automatique'] },
    { id: 'tarif-premium-auto-5', title: 'Premium boîte automatique', price: 379, hours: 5, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: '5 cours', items: ['5 cours de conduite', 'Boîte automatique', 'Suivi premium'] },
    { id: 'tarif-premium-auto-10', title: 'Premium boîte automatique', price: 595, hours: 10, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: '10 cours', items: ['10 cours de conduite', 'Boîte automatique', 'Suivi premium'] },
    { id: 'tarif-premium-auto-13', title: 'Premium boîte automatique', price: 599, hours: 13, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: '13 cours', items: ['13 cours de conduite', 'Boîte automatique', 'Suivi premium'] },
    { id: 'tarif-accelere-auto-5', title: 'Accéléré boîte automatique', price: 499, hours: 5, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: '5 cours', items: ['5 cours de conduite', 'Planning intensif', 'Boîte automatique'] },
    { id: 'tarif-accelere-auto-10', title: 'Accéléré boîte automatique', price: 645, hours: 10, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: '10 cours', items: ['10 cours de conduite', 'Planning intensif', 'Boîte automatique'] },
    { id: 'tarif-accelere-auto-13', title: 'Accéléré boîte automatique', price: 775, hours: 13, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: '13 cours', items: ['13 cours de conduite', 'Planning intensif', 'Boîte automatique'] },
    { id: 'tarif-aac-20', title: 'Conduite accompagnée Chill', price: 889, hours: 20, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: 'AAC', items: ['Code + 20 cours', 'RDV préalable inclus', 'Dès 15 ans'] },
    { id: 'tarif-supervisee-20', title: 'Conduite supervisée Chill', price: 889, hours: 20, transmission: 'manual', vehicle: 'assets/acceuil.png', badge: 'Supervisée', items: ['Code + 20 cours', 'RDV préalable inclus', 'À partir de 18 ans'] },
    { id: 'tarif-aac-auto-13', title: 'AAC boîte automatique Chill', price: 639, hours: 13, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: 'AAC auto', items: ['Code + 13 cours', 'Boîte automatique', 'RDV préalable inclus'] },
    { id: 'tarif-supervisee-auto-13', title: 'Supervisée boîte automatique Chill', price: 639, hours: 13, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: 'Supervisée auto', items: ['Code + 13 cours', 'Boîte automatique', 'RDV préalable inclus'] },
    { id: 'am', title: 'Voiture sans permis (AM)', price: 350, hours: 8, transmission: 'auto', vehicle: 'assets/vehicule-boite-auto.png', badge: 'AM', items: ['Dossier administratif', '8h de pratique', 'Module code et manoeuvres'] },
    { id: 'heures-conduite', title: 'Cours de conduite à la carte', price: 50, hours: 1, transmission: 'manual', badge: 'À la carte', items: ['Choix du nombre de cours', 'Boîte manuelle ou automatique'] },
    { id: 'carte-rdv', title: 'Rendez-vous préalable ou pédagogique', price: 80, hours: 0, transmission: 'manual', badge: 'À la carte', items: ['Rendez-vous préalable ou pédagogique'] },
    { id: 'carte-accompagnement-manual', title: 'Accompagnement à l’épreuve pratique boîte manuelle', price: 65, hours: 0, transmission: 'manual', badge: 'À la carte', items: ['Accompagnement à l’épreuve pratique'] },
    { id: 'carte-accompagnement-auto', title: 'Accompagnement à l’épreuve pratique boîte automatique', price: 80, hours: 0, transmission: 'auto', badge: 'À la carte', items: ['Accompagnement à l’épreuve pratique'] },
    { id: 'code', title: 'Code en ligne', price: 0, displayPrice: 'Offert', free: true, hours: 0, transmission: 'none', badge: 'Code', items: ['Accès au code en ligne', 'Séries et examens blancs', 'Aucun paiement demandé'] },

];

// Express uses the same registration and Stripe flow, without travel or code tuition.
for (const [transmission, offers] of [
    ['manual', [[5, 699, 1], [8, 999, 2], [10, 1199, 2], [13, 1299, 3], [20, 1799, 7]]],
    ['auto', [[5, 799, 1], [8, 1099, 2], [10, 1299, 2], [13, 1399, 3]]]
]) {
    for (const [hours, price, days] of offers) {
        const id = `tarif-express${transmission === 'auto' ? '-auto' : ''}-${hours}`;
        packPrices[id] = price;
        packHours[id] = hours;
        inscriptionPackCatalog.push({
            id, title: `Permis Express boîte ${transmission === 'auto' ? 'automatique' : 'manuelle'}`,
            price, hours, transmission,
            vehicle: transmission === 'auto' ? 'assets/vehicule-boite-auto.png' : 'assets/acceuil.png',
            items: [`${hours} cours de conduite`, days === 1 ? 'Examen le jour même' : days === 7 ? 'Formation et examen sur une semaine' : `Formation et examen sur ${days} jours`,
                'Présentation et accompagnement à l’examen compris', 'Contrôles théoriques et accès e-learning compris', '18 ans et plus · Code déjà obtenu'],
            badge: 'Express'
        });
    }
}

const inscriptionPublicPrices = {
    'tarif-chill-5': 274,
    'tarif-chill-10': 549,
    'tarif-chill-20': 849,
    'tarif-chill-25': 1440,
    'tarif-premium-5': 495,
    'tarif-premium-10': 769,
    'tarif-premium-20': 1049,
    'tarif-premium-25': 1450,
    'tarif-accelere-5': 649,
    'tarif-accelere-10': 899,
    'tarif-accelere-20': 1249,
    'tarif-accelere-25': 1440,
    'tarif-chill-auto-5': 299,
    'tarif-chill-auto-13': 699,
    'tarif-premium-auto-5': 529,
    'tarif-premium-auto-13': 899,
    'tarif-accelere-auto-5': 649,
    'tarif-accelere-auto-13': 1049,
    'tarif-aac-20': 1050,
    'tarif-supervisee-20': 1050,
    'tarif-aac-auto-13': 1050,
    'tarif-supervisee-auto-13': 1050,
    am: 400
};

const regularPricesOfDiscountedPacks = new Map();
let reviewedRegistrationPrice = null;

function applySeasonalRegistrationPrices(now = new Date()) {
    const changed = new Set();
    const offerApplies = !window.adminInscriptionMode || selfFundedProfessionalRegistration();
    for (const pack of inscriptionPackCatalog) {
        const cents = offerApplies ? window.BreteuilSeasonalOffer?.getPriceCents(pack.id, now) : null;
        const regularPrice = regularPricesOfDiscountedPacks.get(pack.id) ?? pack.price;
        const price = cents == null ? regularPrice : cents / 100;
        if (price === pack.price) continue;
        regularPricesOfDiscountedPacks.set(pack.id, regularPrice);
        pack.price = price;
        packPrices[pack.id] = price;
        changed.add(pack.id);
    }
    return changed;
}

function refreshSeasonalRegistrationPrices() {
    const changed = applySeasonalRegistrationPrices();
    if (!changed.size) return changed;
    if (changed.has(reviewedRegistrationPrice?.packId)) reviewedRegistrationPrice = null;
    for (const button of document.querySelectorAll('.inscription-hours-option.selected')) {
        const id = button.dataset.packId;
        if (!changed.has(id)) continue;
        const family = button.closest('.inscription-pack-family');
        for (const price of family.querySelectorAll('[data-price], [data-mobile-price]')) {
            price.textContent = `${packPrices[id]}€`;
        }
    }
    updateSummary();
    updateInstallmentsPreview();
    window.registrationPackPicker?.refresh();
    return changed;
}

window.refreshSeasonalRegistrationPrices = refreshSeasonalRegistrationPrices;

function renderInscriptionPrice(pack) {
    if (pack.free) {
        return `<div class="inscription-price-display free"><span>Tarif</span><strong data-mobile-price>Offert</strong></div>`;
    }
    const publicPrice = inscriptionPublicPrices[pack.id];
    if (!publicPrice) {
        return `<div class="inscription-price-display regular"><span>Tarif du forfait</span><strong data-mobile-price>${pack.price}€</strong></div>`;
    }
    return `
        <div class="inscription-price-display">
            <div class="inscription-price-top-row">
                <div><strong>Super Promo</strong><span>à partir de</span></div>
                <div class="inscription-public-price"><del data-public-price>${publicPrice}€</del><span>prix public</span></div>
            </div>
            <div class="inscription-promo-price" data-mobile-price>${pack.price}€</div>
        </div>`;
}

function renderInscriptionTariffPacks() {
    const packSelection = document.querySelector('.pack-selection');
    if (!packSelection) return;

    const grouped = [
        { key: 'chill', title: 'Permis Chill', transmission: 'manual', ids: ['tarif-chill-5', 'tarif-chill-10', 'tarif-chill-20', 'tarif-chill-25'], featured: false },
        { key: 'premium', title: 'Permis Premium', transmission: 'manual', ids: ['tarif-premium-5', 'tarif-premium-10', 'tarif-premium-20', 'tarif-premium-25'], featured: true },
        { key: 'accelere', title: 'Permis Accéléré', transmission: 'manual', ids: ['tarif-accelere-5', 'tarif-accelere-10', 'tarif-accelere-20', 'tarif-accelere-25'], featured: false },
        { key: 'chill-auto', title: 'Permis Chill boîte automatique', transmission: 'auto', ids: ['tarif-chill-auto-5', 'tarif-chill-auto-10', 'tarif-chill-auto-13'], featured: false },
        { key: 'premium-auto', title: 'Permis Premium boîte automatique', transmission: 'auto', ids: ['tarif-premium-auto-5', 'tarif-premium-auto-10', 'tarif-premium-auto-13'], featured: true },
        { key: 'accelere-auto', title: 'Permis Accéléré boîte automatique', transmission: 'auto', ids: ['tarif-accelere-auto-5', 'tarif-accelere-auto-10', 'tarif-accelere-auto-13'], featured: false },
        { key: 'aac', title: 'Conduite accompagnée', transmission: 'manual', ids: ['tarif-aac-20'], featured: false },
        { key: 'supervisee', title: 'Conduite supervisée', transmission: 'manual', ids: ['tarif-supervisee-20'], featured: false },
        { key: 'aac-auto', title: 'Conduite accompagnée boîte automatique', transmission: 'auto', ids: ['tarif-aac-auto-13'], featured: false },
        { key: 'supervisee-auto', title: 'Conduite supervisée boîte automatique', transmission: 'auto', ids: ['tarif-supervisee-auto-13'], featured: false }
    ];
    const renderFamily = (family) => {
        const packs = family.ids.map(id => inscriptionPackCatalog.find(pack => pack.id === id)).filter(Boolean);
        const defaultHours = family.transmission === 'auto' ? 13 : 20;
        const selected = packs.find(pack => pack.hours === defaultHours) || packs.find(pack => pack.featured) || packs[packs.length - 1];
        const options = packs.map(pack => `
            <button type="button" class="inscription-hours-option ${pack.id === selected.id ? 'selected' : ''}" data-pack-id="${pack.id}" onclick="selectInscriptionPack('${pack.id}', this); return false;">
                <strong>${pack.hours}</strong><span>cours</span>
            </button>
        `).join('');
        return `
            <article class="pack-option inscription-pack-family ${family.featured ? 'featured' : ''}" data-family="${family.key}" data-transmission="${family.transmission}">
                <div class="pack-option-badge">${family.transmission === 'auto' ? 'Boîte automatique' : 'Boîte manuelle'}</div>
                ${packs.map(pack => `<input type="radio" name="pack" id="pack-${pack.id}" value="${pack.id}">`).join('')}
                <label for="pack-${selected.id}">
                    <div class="pack-option-vehicle"><img src="${selected.vehicle}" alt="Véhicule ${family.transmission === 'auto' ? 'boîte automatique' : 'boîte manuelle'} Auto-Ecole Breteuil"></div>
                    <div class="pack-option-header"><h3>${family.title}</h3><div class="pack-option-price" data-price>${selected.price}€</div></div>
                    <p>${family.key.startsWith('express') ? '' : 'Code + '}<span data-hours>${selected.hours}</span> cours de conduite${family.key.startsWith('express') ? ' <span class="info-tooltip" tabindex="0" aria-label="Chaque cours comprend 45 minutes de conduite effective et 15 minutes en ligne pour l’enseignement théorique et le bilan.">i<span class="tooltip-text">Chaque cours comprend 45 minutes de conduite effective et 15 minutes en ligne pour l’enseignement théorique et le bilan.</span></span>' : ''}</p>
                    <div class="inscription-hours-selector" aria-label="Nombre de cours pour ${family.title}">${options}</div>
                    <div data-mobile-price-container>${renderInscriptionPrice(selected)}</div>
                    <ul class="pack-features">${selected.items.map(item => `<li><i class="fas fa-check"></i> ${item}</li>`).join('')}</ul>
                </label>
            </article>
        `;
    };
    const fixed = inscriptionPackCatalog.filter(pack => ['am', 'code', 'heures-conduite', 'carte-rdv', 'carte-accompagnement-manual', 'carte-accompagnement-auto'].includes(pack.id));
    const expressFamilies = [
        { key: 'express', title: 'Permis Express', transmission: 'manual', ids: [5, 8, 10, 13, 20].map(n => `tarif-express-${n}`), featured: false },
        { key: 'express-auto', title: 'Permis Express boîte automatique', transmission: 'auto', ids: [5, 8, 10, 13].map(n => `tarif-express-auto-${n}`), featured: false }
    ];
    packSelection.innerHTML = grouped.map(renderFamily).join('') + fixed.map(pack => `
        <article class="pack-option" data-pack="${pack.id}" data-transmission="${pack.transmission}">
            <input type="radio" name="pack" id="pack-${pack.id}" value="${pack.id}">
            <label for="pack-${pack.id}">
                ${pack.vehicle ? `<div class="pack-option-vehicle"><img src="${pack.vehicle}" alt="Véhicule Auto-Ecole Breteuil"></div>` : ''}
                <div class="pack-option-header"><h3>${pack.title}</h3><div class="pack-option-price ${pack.free ? 'free' : ''}"${pack.id === 'heures-conduite' ? ' id="heures-conduite-price"' : ''}>${pack.displayPrice || `${pack.price}€`}</div></div>
                <p>${pack.id.startsWith('carte-') ? 'Prestation à la carte' : pack.hours > 0 ? `${pack.hours} cours de conduite` : 'Code seulement'}</p>
                <div data-mobile-price-container>${renderInscriptionPrice(pack)}</div>
                <ul class="pack-features">${pack.items.map(item => `<li><i class="fas fa-check"></i> ${item}</li>`).join('')}</ul>
            </label>
        </article>
    `).join('') + expressFamilies.map(renderFamily).join('');
}

function selectInscriptionPack(packId, button) {
    const input = document.getElementById(`pack-${packId}`);
    const pack = inscriptionPackCatalog.find(item => item.id === packId);
    const family = button?.closest('.inscription-pack-family');
    if (!input || !pack || !family) return;
    input.checked = true;
    family.querySelectorAll('.inscription-hours-option').forEach(option => option.classList.remove('selected'));
    button.classList.add('selected');
    family.querySelector('[data-price]').textContent = `${pack.price}€`;
    family.querySelector('[data-mobile-price-container]').innerHTML = renderInscriptionPrice(pack);
    family.querySelector('[data-hours]').textContent = pack.hours;
    family.querySelector('label').setAttribute('for', input.id);
    family.querySelector('.pack-option-vehicle img').src = pack.vehicle;
    family.querySelector('.pack-features').innerHTML = pack.items.map(item => `<li><i class="fas fa-check"></i> ${item}</li>`).join('');
    input.dispatchEvent(new Event('change', { bubbles: true }));
}

/* Legacy fallback markup is replaced above with tariff-style family cards. */
/*
    packSelection.innerHTML = inscriptionPackCatalog.map((pack) => `
        <div class="pack-option ${pack.featured ? 'featured' : ''}" data-pack="${pack.id}" data-transmission="${pack.transmission}">
            ${pack.badge ? `<div class="pack-option-badge">${pack.badge}</div>` : ''}
            <input type="radio" name="pack" id="pack-${pack.id}" value="${pack.id}">
            <label for="pack-${pack.id}">
                ${pack.vehicle ? `<div class="pack-option-vehicle"><img src="${pack.vehicle}" alt="Véhicule Auto-Ecole Breteuil"></div>` : ''}
                <div class="pack-option-header">
                    <h3>${pack.title}</h3>
                    <div class="pack-option-price">${pack.price}€</div>
                </div>
                <p>${pack.hours > 0 ? `${pack.hours} cours de conduite` : 'Formation code'}</p>
                <ul>${pack.items.map((item) => `<li><i class="fas fa-check"></i> ${item}</li>`).join('')}</ul>
            </label>
        </div>
    `).join('');
*/

function addDynamicTariffPack(urlParams) {
    const packParam = normalizePackId(urlParams.get('pack'));
    if (packParam === 'carte-evaluation') {
        const selection = document.querySelector('.pack-selection');
        if (selection && !document.getElementById('unavailableOfferNotice')) {
            const notice = document.createElement('p');
            notice.id = 'unavailableOfferNotice';
            notice.setAttribute('role', 'status');
            notice.textContent = 'Cette prestation n’est plus proposée à l’inscription. Choisis une formation parmi les offres disponibles ci-dessous.';
            selection.before(notice);
        }
        return;
    }
    const requestedPrice = parseInt(urlParams.get('price') || '', 10);
    const requestedHours = parseInt(urlParams.get('hours') || '0', 10);
    const transmissionParam = urlParams.get('transmission') === 'auto' ? 'auto' : 'manual';
    const hourlyPack = packParam === 'heures-conduite';
    const knownPack = Boolean(packParam && Object.prototype.hasOwnProperty.call(packPrices, packParam));
    const hoursParam = hourlyPack ? (Number.isInteger(requestedHours) && requestedHours >= 1 && requestedHours <= 40 ? requestedHours : 1) : knownPack ? Number(packHours[packParam] || 0) : requestedHours;
    const priceParam = hourlyPack ? hoursParam * (transmissionParam === 'auto' ? 60 : 50) : knownPack ? Number(packPrices[packParam]) : requestedPrice;
    const freeCode = packParam === 'code';
    const labelParam = urlParams.get('label') || packParam;
    const safeLabel = String(labelParam).replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[char]));

    if (!packParam || !knownPack || !Number.isFinite(priceParam) || (priceParam <= 0 && packParam !== 'code')) {
        return;
    }

    if (!knownPack) {
        packPrices[packParam] = priceParam;
        packHours[packParam] = Number.isFinite(hoursParam) ? hoursParam : 0;
    }

    let radio = document.getElementById(`pack-${packParam}`);
    if (!radio) {
        const packSelection = document.querySelector('.pack-selection');
        if (!packSelection) return;

        const option = document.createElement('div');
        option.className = 'pack-option featured';
        option.dataset.pack = packParam;
        option.innerHTML = `
            <div class="pack-option-badge">Sélectionné</div>
            <input type="radio" name="pack" id="pack-${packParam}" value="${packParam}">
            <label for="pack-${packParam}">
                <div class="pack-option-header">
                    <h3>${safeLabel}</h3>
                    <div class="pack-option-price ${freeCode ? 'free' : ''}">${freeCode ? 'Offert' : `${priceParam}€`}</div>
                </div>
                <p>${hoursParam > 0 ? `${hoursParam} cours de conduite` : 'Formation code'}</p>
                <div data-mobile-price-container>${renderInscriptionPrice({ id: packParam, price: priceParam, free: freeCode })}</div>
                <ul class="pack-features">
                    <li><i class="fas fa-check"></i> Tarif sélectionné depuis la page tarifs</li>
                    <li><i class="fas fa-check"></i> Montant conservé pour le paiement</li>
                </ul>
            </label>
        `;

        packSelection.prepend(option);
        radio = option.querySelector('input[name="pack"]');
    } else {
        const option = radio.closest('.pack-option');
        const priceEl = option?.querySelector('.pack-option-price');
        const titleEl = option?.querySelector('h3');
        const subtitleEl = option?.querySelector('p');
        const hoursEl = option?.querySelector('[data-hours]');

        if (priceEl) {
            priceEl.textContent = freeCode ? 'Offert' : `${priceParam}€`;
            priceEl.classList.toggle('free', freeCode);
        }
        const mobilePrice = option?.querySelector('[data-mobile-price-container]');
        if (mobilePrice) {
            mobilePrice.innerHTML = renderInscriptionPrice({ id: packParam, price: priceParam, free: freeCode });
        }
        if (!knownPack && titleEl) titleEl.textContent = labelParam;
        if (hoursEl && hoursParam > 0) {
            hoursEl.textContent = String(hoursParam);
        } else if (subtitleEl && hoursParam > 0) {
            subtitleEl.textContent = `${hoursParam} cours de conduite`;
        }
    }

    radio.checked = true;
    if (hourlyPack) {
        const quantity = document.getElementById('nombreHeures');
        const transmission = document.querySelector(`input[name="transmissionType"][value="${transmissionParam}"]`);
        if (quantity) quantity.value = String(hoursParam);
        if (transmission) transmission.checked = true;
        updateHeuresPrice();
    }
    const matchingHourButton = radio.closest('.inscription-pack-family')?.querySelector(`[data-pack-id="${packParam}"]`);
    if (matchingHourButton) {
        selectInscriptionPack(packParam, matchingHourButton);
    }

    const packTransmission = document.querySelector(`input[name="packTransmissionType"][value="${transmissionParam}"]`);
    if (packTransmission) {
        packTransmission.checked = true;
    }
}

function configureRegistrationSteps(packParam) {
    document.body.classList.toggle('registration-admin', window.adminInscriptionMode === true);
    if (window.adminInscriptionMode) {
        document.getElementById('adminPackProgress').style.display = '';
        document.getElementById('registrationPaymentProgress').style.display = 'none';
        document.getElementById('registrationTerms').hidden = true;
        document.getElementById('cgv').required = false;
        document.getElementById('cgv').disabled = true;
        return;
    }

    const packStep = document.querySelector('.form-step[data-step="2"]');
    const nameRow = document.getElementById('prenom').closest('.form-row');
    if (nameRow) nameRow.replaceWith(
        document.getElementById('email').closest('.form-group'),
        document.getElementById('motdepasse').closest('.form-group'),
        document.getElementById('nom').closest('.form-group'),
        document.getElementById('prenom').closest('.form-group')
    );
    packStep.querySelector('.form-actions').before(document.getElementById('registrationOfferFields'), document.getElementById('registrationContractFramework'));
    document.getElementById('adminPackProgress').style.display = '';
    document.getElementById('adminPackProgressLine').style.display = '';
    document.getElementById('documentsSection')?.remove();
    preselectedRegistrationPack = Boolean(packParam && document.querySelector('input[name="pack"]:checked')?.value === packParam);
    document.body.classList.toggle('registration-admin', window.adminInscriptionMode === true);
}

// Initialize form
document.addEventListener('DOMContentLoaded', async () => {
    console.log('🚀 Inscription.js chargé');
    
    // Check URL parameters for pre-selected pack or admin mode
    const urlParams = new URLSearchParams(window.location.search);
    const packParam = normalizePackId(urlParams.get('pack'));
    const isAdminMode = urlParams.get('admin') === 'true';
    const referralCode = normalizeRegistrationReferralCode(urlParams.get('ref'));
    
    console.log('URL params:', { packParam, isAdminMode, referralCode });

    if (!isAdminMode) applySeasonalRegistrationPrices(new Date());
    renderInscriptionTariffPacks();
    addDynamicTariffPack(urlParams);
    
    if (packParam && Object.prototype.hasOwnProperty.call(packPrices, packParam)) {
        const packInput = document.getElementById(`pack-${packParam}`);
        if (packInput) packInput.checked = true;
    }
    
    // Stocker le code de parrainage s'il existe
    if (referralCode) {
        console.log('🎁 Code de parrainage détecté:', referralCode);
        window.referralCode = referralCode;
        // Afficher un message de bienvenue
        showReferralWelcome(referralCode);
    }
    
    // Si mode admin, masquer l'étape de paiement
    if (isAdminMode) {
        const admin = await window.authSession?.requireRole(['admin']);
        if (!admin) {
            alert('Cette inscription est r&eacute;serv&eacute;e &agrave; l\'administration.');
            const redirectTarget = window.location.protocol === 'file:'
                ? 'inscription.html?admin=true'
                : `${window.location.pathname.replace(/^\//, '')}${window.location.search || ''}${window.location.hash || ''}`;
            window.location.replace(`connexion.html?redirect=${encodeURIComponent(redirectTarget)}`);
            return;
        }
        window.adminInscriptionMode = true;
        const payerField = document.getElementById('registrationContractPayer');
        payerField.add(new Option('Un employeur', 'employer'));
        payerField.add(new Option('Un organisme', 'organization'));
        payerField.add(new Option('Plusieurs financeurs', 'mixed'));
        document.getElementById('registrationPayerField').hidden = false;
        import('/assets/js/issue-launcher.js?v=20261112')
            .then(({ mountIssueLauncher }) => mountIssueLauncher(admin.role)).catch(() => {});
        initAdminCashRegistration();
        // Afficher la section séances effectuées
        const adminSeancesSection = document.getElementById('adminSeancesSection');
        if (adminSeancesSection) adminSeancesSection.style.display = 'block';
        document.getElementById('adminPackCourseCount')?.addEventListener('input', () => {
            document.getElementById('adminKeepPackPrice').checked = false;
            syncAdminPackCourseOverride();
            updateHeuresRestantes();
            updateSummary();
        });
        document.getElementById('adminKeepPackPrice')?.addEventListener('change', updateSummary);
    } else {
        console.log('Mode inscription normale');
    }
    
    configureRegistrationSteps(packParam);
    if (window.adminInscriptionMode) {
        document.querySelector('.form-step[data-step="2"] .form-actions')
            ?.before(document.getElementById('registrationContractFramework'));
        syncAdminPackCourseOverride();
    }
    document.getElementById('registrationContractFramework')?.addEventListener('change', () => {
        reviewedRegistrationPrice = null;
        syncAdminPackCourseOverride();
        if (window.adminInscriptionMode) refreshSeasonalRegistrationPrices();
        syncFreeCodeRegistration();
    });

    // Update summary when pack or hours change
    document.querySelectorAll('input[name="pack"]').forEach(radio => {
        radio.addEventListener('change', () => {
            skipPack = false;
            reviewedRegistrationPrice = null;
            syncAdminPackCourseOverride();
            if (!refreshSeasonalRegistrationPrices().size) updateSummary();
            syncFreeCodeRegistration();
            toggleDocumentsSection();
            toggleHeuresConduiteConfig();
            toggleTransmissionTypeSection();
            updateHeuresRestantes();
        });
    });
    
    document.querySelectorAll('input[name="codeObtained"]').forEach(radio => {
        radio.addEventListener('change', () => {
            syncCodeObtainedRequirements();
            toggleDocumentsSection();
        });
    });

    // Update documents when license invalidation status changes
    document.querySelectorAll('input[name="permisInvalide"]').forEach(radio => {
        radio.addEventListener('change', () => {
            toggleDocumentsSection();
        });
    });
    
    // Check age when birth date changes
    const dateNaissanceInput = document.getElementById('dateNaissance');
    if (dateNaissanceInput) {
        dateNaissanceInput.addEventListener('change', () => {
            checkAge();
        });
    }
    document.getElementById('parentAdresseIdentique')?.addEventListener('change', syncContractRegistrationFields);
    
    const hoursField = document.getElementById('heures');
    if (hoursField) {
        hoursField.addEventListener('change', updateSummary);
    }
    
    // Listener pour le nombre de mensualités
    const installmentsCountField = document.getElementById('installmentsCount');
    if (installmentsCountField) {
        installmentsCountField.addEventListener('change', () => {
            updateInstallmentsPreview();
            updateSummary();
        });
    }
    
    // Listener pour séances effectuées
    const seancesField = document.getElementById('seancesEffectuees');
    if (seancesField) {
        seancesField.addEventListener('input', updateHeuresRestantes);
    }

    const discoverySource = document.getElementById('discoverySource');
    if (discoverySource) discoverySource.addEventListener('change', () => {
        hideError(discoverySource);
        syncRegistrationDiscovery();
    });
    const discoveryDetail = document.getElementById('discoverySourceDetail');
    if (discoveryDetail) discoveryDetail.addEventListener('input', () => hideError(discoveryDetail));
    
    // Initial summary update
    updateSummary();
    toggleHeuresConduiteConfig();
    toggleTransmissionTypeSection();
    toggleDocumentsSection();
    syncFreeCodeRegistration();
    
    // Payment method selection
    initializePaymentMethodSelection();
    
    // Form submission
    const form = document.getElementById('inscriptionForm');
    if (form) {
        form.addEventListener('submit', handleSubmit);
        console.log('Form submit handler attached');
    } else {
        console.error('Form not found!');
    }
});

function showRegistrationStep(step) {
    currentStep = step;
    document.querySelectorAll('.form-step').forEach(panel => {
        panel.classList.toggle('active', Number(panel.dataset.step) === step);
    });
    document.querySelectorAll('.progress-step').forEach((item, index) => {
        item.classList.toggle('active', index + 1 === step);
        item.classList.toggle('completed', index + 1 < step);
    });
    window.scrollTo({ top: 0, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    window.registrationDraft?.onStepChange(step);
    window.registrationPackPicker?.onStepChange(step);
}

let skipPack = false;

function nextStep() {
    if (currentStep === registrationPaymentStep) return;
    if (!window.adminInscriptionMode && currentStep === 2 && window.registrationPackPicker && !window.registrationPackPicker.validate()) return;
    if (registrationHasOrganizationFunding()) {
        const name = document.getElementById('registrationOrganizationName');
        const error = registrationFieldError(name);
        if (error) {
            showError(name, error);
            name.focus();
            return;
        }
        hideError(name);
        const draft = { organization: name.value.trim() };
        for (const field of ['prenom', 'nom', 'email', 'telephone']) {
            draft[field] = document.getElementById(field).value.trim();
        }
        try {
            window.sessionStorage.setItem('breteuil-funding-draft', JSON.stringify(draft));
        } catch { /* Le formulaire Contact reste accessible si le stockage est indisponible. */ }
        window.location.href = 'contact.html?sujet=financement#contactForm';
        return;
    }
    if (!validateStep(currentStep)) return;

    if (window.adminInscriptionMode) {
        if (currentStep === 2) {
            handleSubmitAdmin(document.getElementById('inscriptionForm'));
            return;
        }
        showRegistrationStep(2);
        checkAge();
        return;
    }

    if (currentStep === 1) {
        window.registrationDraft?.completeInformation();
        showRegistrationStep(2);
        return;
    }
    window.registrationDraft?.save();

    skipPack = !document.querySelector('input[name="pack"]:checked');
    const heading = document.getElementById('registrationPaymentHeading');
    if (heading) heading.textContent = registrationNeedsAgencyReview() ? 'Demande à l’agence' : skipPack || isFreeCodeSelected() ? 'Confirmation' : 'Paiement';
    const progressLabel = document.querySelector('#registrationPaymentProgress .step-label');
    if (progressLabel && heading) progressLabel.textContent = heading.textContent;
    refreshSeasonalRegistrationPrices();
    updateSummary();
    showRegistrationStep(registrationPaymentStep);
    restoreRegistrationSubmitButton();
    syncFreeCodeRegistration();
    prepareRegistrationPayment();
}

function isFreeCodeSelected() {
    return document.querySelector('input[name="pack"]:checked')?.value === 'code';
}

const registrationDiscoverySources = ['google', 'word_of_mouth', 'social_media', 'artificial_intelligence', 'other'];

function syncRegistrationDiscovery() {
    const section = document.getElementById('discoverySourceSection');
    const source = document.getElementById('discoverySource');
    const detailGroup = document.getElementById('discoverySourceDetailGroup');
    const detail = document.getElementById('discoverySourceDetail');
    if (!section || !source || !detailGroup || !detail) return;
    const selected = Boolean(document.querySelector('input[name="pack"]:checked')) && !skipPack;
    const sourceRequired = selected && !window.adminInscriptionMode;
    section.hidden = !selected;
    section.style.display = selected ? '' : 'none';
    source.disabled = !selected;
    source.required = sourceRequired;
    source.toggleAttribute('disabled', !selected);
    source.toggleAttribute('required', sourceRequired);
    const requiredMark = document.getElementById('discoverySourceRequired');
    if (requiredMark) requiredMark.hidden = !sourceRequired;
    const other = selected && source.value === 'other';
    detailGroup.hidden = !other;
    detailGroup.style.display = other ? '' : 'none';
    detail.disabled = !other;
    detail.required = other;
    detail.toggleAttribute('disabled', !other);
    detail.toggleAttribute('required', other);
    if (!other) {
        detail.value = '';
        hideError(detail);
    }
    if (!selected) hideError(source);
}

function getRegistrationDiscoveryData(data = {}) {
    const source = String(data.discovery_source || '').trim();
    if (!registrationDiscoverySources.includes(source)) return {};
    return source === 'other'
        ? { discovery_source: source, discovery_source_detail: String(data.discovery_source_detail || '').trim() }
        : { discovery_source: source };
}
window.getRegistrationDiscoveryData = getRegistrationDiscoveryData;

function collectRegistrationFormData(form) {
    syncRegistrationDiscovery();
    syncContractRegistrationFields();
    const { discovery_source, discovery_source_detail, ...data } = Object.fromEntries(new FormData(form).entries());
    const codeOfferConsent = document.getElementById('codeCustomerOfferConsent');
    return { ...data, ...getRegistrationDiscoveryData({ discovery_source, discovery_source_detail }),
        commercial_consent: codeOfferConsent?.checked === true,
        commercial_notice_version: 'breteuil-commercial-offers-v1-20261117',
        ...(isFreeCodeSelected() && !window.adminInscriptionMode && codeOfferConsent && !codeOfferConsent.disabled ? {
            code_customer_offer_consent: codeOfferConsent.checked === true,
            code_customer_offer_notice_version: 'code-customer-offers-v1-20261116'
        } : {}),
        contract_student_details: getContractRegistrationDetails(data) };
}

function registrationIsMinor() {
    const value = document.getElementById('dateNaissance')?.value || '';
    const date = new Date(`${value}T12:00:00`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime())) return false;
    const today = new Date();
    let age = today.getFullYear() - date.getFullYear();
    if (today.getMonth() < date.getMonth() || (today.getMonth() === date.getMonth() && today.getDate() < date.getDate())) age--;
    return age < 18;
}

function isDrivingRegistration() {
    const pack = document.querySelector('input[name="pack"]:checked')?.value || '';
    return /^(?:tarif-|heure-conduite)/.test(pack)
        || ['boite-auto', '20h', 'chill', 'zen', 'premium', 'aac', 'supervisee', 'accelere', 'heures-conduite'].includes(pack);
}

function registrationContractFramework(data = null) {
    if (!isDrivingRegistration()) return null;
    const value = (name, id) => String(data ? data[name] || '' : document.getElementById(id)?.value || '').trim();
    const purpose = value('contractPurpose', 'registrationContractPurpose');
    const payer = window.adminInscriptionMode ? value('contractPayer', 'registrationContractPayer') : 'student';
    const conclusion = window.adminInscriptionMode ? value('contractConclusion', 'registrationConclusion') : 'distance';
    return {
        purpose, payer, conclusion_mode: conclusion,
        ...(['relative', 'employer', 'organization', 'mixed'].includes(payer)
            ? { funder_name: value('contractFunderName', 'registrationFunderName') } : {})
    };
}

function registrationNeedsAgencyReview(framework = registrationContractFramework()) {
    return Boolean(framework?.purpose && framework.payer && framework.conclusion_mode && (
        framework.purpose === 'professional' || !['student', 'relative'].includes(framework.payer)));
}

const adjustableAdminRegistrationPack = /^tarif-(?:chill|premium|accelere|aac|supervisee)(?:-auto)?(?:-accelere)?-\d+$/;

function canAdjustAdminPackCourseCount(packId) {
    const framework = registrationContractFramework();
    return window.adminInscriptionMode && adjustableAdminRegistrationPack.test(packId)
        && Number(packHours[packId]) > 0 && Number(packPrices[packId]) > 0
        && framework?.purpose === 'personal' && ['student', 'relative'].includes(framework.payer);
}

function syncAdminPackCourseOverride() {
    const field = document.getElementById('adminPackCourseOverride');
    if (!field) return;
    const pack = document.querySelector('input[name="pack"]:checked')?.value || '';
    const input = document.getElementById('adminPackCourseCount');
    const confirmation = document.getElementById('adminKeepPackPrice');
    const visible = canAdjustAdminPackCourseCount(pack);
    if (field.dataset.pack !== pack || !visible) {
        input.value = '';
        confirmation.checked = false;
    }
    field.dataset.pack = pack;
    field.hidden = !visible;
    field.disabled = !visible;
    input.placeholder = visible ? String(packHours[pack]) : '';
    document.getElementById('adminOriginalPackPrice').textContent = visible ? adminCashEuro.format(packPrices[pack]) : '';
    document.getElementById('adminKeepPackPriceField').hidden = !visible || !input.value || Number(input.value) === Number(packHours[pack]);
}

function adminCustomCourseCount(packId, requireConfirmation = false) {
    if (!window.adminInscriptionMode) return null;
    const field = document.getElementById('adminPackCourseOverride');
    const value = document.getElementById('adminPackCourseCount')?.value;
    if (field?.dataset.pack !== packId || !value || !canAdjustAdminPackCourseCount(packId)) return null;
    const count = Number(value);
    if (!Number.isInteger(count) || count < 1 || count > 40) throw Error('Indique entre 1 et 40 cours de 45 minutes.');
    if (count === Number(packHours[packId])) return null;
    if (requireConfirmation && !document.getElementById('adminKeepPackPrice').checked) {
        throw Error('Confirme le nombre de cours et le maintien du prix du forfait.');
    }
    return count;
}

function selfFundedProfessionalRegistration(framework = registrationContractFramework()) {
    return framework?.purpose === 'professional' && framework.payer === 'student';
}

function professionalPackError(purchase, framework = registrationContractFramework()) {
    if (framework?.purpose === 'professional' && isExpressSelected()) {
        return 'Pour un projet professionnel avec le Permis Express, l’agence doit vérifier les dates de formation et d’examen avant l’inscription.';
    }
    if (selfFundedProfessionalRegistration(framework) && purchase.hours < 4) {
        return 'Pour cet échéancier de formation professionnelle, choisis au moins 4 cours de conduite.';
    }
    return '';
}

function registrationHasOrganizationFunding() {
    return !window.adminInscriptionMode && isDrivingRegistration()
        && document.getElementById('registrationOrganizationFunding')?.value === 'yes';
}

function syncRegistrationContractFramework() {
    const section = document.getElementById('registrationContractFramework');
    if (!section) return;
    const framework = registrationContractFramework();
    section.hidden = !framework;
    section.disabled = !framework;
    const showFundingQuestion = Boolean(framework && !window.adminInscriptionMode);
    const funded = registrationHasOrganizationFunding();
    const professional = !funded && framework?.purpose === 'professional';
    const thirdParty = ['relative', 'employer', 'organization', 'mixed'].includes(framework?.payer);
    const fields = {
        registrationOrganizationFunding: showFundingQuestion,
        registrationOrganizationName: funded,
        registrationContractPurpose: Boolean(framework && !funded),
        registrationContractPayer: Boolean(framework && window.adminInscriptionMode),
        registrationConclusion: Boolean(framework && window.adminInscriptionMode),
        registrationFunderName: thirdParty,
        registrationProfessionalProject: professional,
        registrationPermitRole: professional
    };
    for (const [id, active] of Object.entries(fields)) {
        const input = document.getElementById(id);
        input.disabled = !active;
        input.required = active;
        input.toggleAttribute('disabled', !active);
        input.toggleAttribute('required', active);
        if (!active) hideError(input);
    }
    document.getElementById('registrationFundingQuestion').hidden = !showFundingQuestion;
    document.getElementById('registrationOrganizationNameField').hidden = !funded;
    document.getElementById('registrationPurposeField').hidden = funded;
    document.getElementById('registrationNextLabel').textContent = funded ? 'Continuer vers la demande de financement' : 'Suivant';
    document.getElementById('registrationConclusionField').hidden = !fields.registrationConclusion;
    document.getElementById('registrationFunderField').hidden = !thirdParty;
    document.getElementById('registrationProfessionalFields').hidden = !professional;
    const summary = document.getElementById('registrationFrameworkSummary');
    if (funded || !framework?.purpose || !framework.payer || !framework.conclusion_mode) {
        summary.textContent = '';
    } else if (registrationNeedsAgencyReview(framework)) {
        const mode = { agency: 'à l’agence', distance: 'en ligne', off_premises: 'hors établissement' }[framework.conclusion_mode];
        const regime = professional
            ? framework.payer === 'student' ? 'Formation professionnelle que tu finances toi-même' : 'Formation professionnelle avec financement à vérifier'
            : 'Permis pour un usage personnel';
        const price = window.adminInscriptionMode && selfFundedProfessionalRegistration(framework)
            ? selectedProfessionalPriceText() : '';
        summary.textContent = `${regime} · contrat ${mode}. L’agence vérifie ton dossier avant de te transmettre les documents. Tu peux envoyer ta demande sans règlement.${price}`;
    } else {
        summary.textContent = framework.conclusion_mode === 'distance'
            ? 'Tu signeras ton contrat en ligne après l’évaluation de départ.'
            : 'La signature du contrat se fera à l’agence.';
    }
}

function selectedProfessionalPriceText() {
    try { return ` Prix TTC du forfait : ${formatRegistrationPrice(getSelectedPurchaseDetails().amountCents)}.`; }
    catch { return ''; }
}

function formatRegistrationPrice(cents) {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(cents / 100);
}

function syncContractRegistrationFields() {
    syncRegistrationContractFramework();
    const pack = document.querySelector('input[name="pack"]:checked')?.value || '';
    const excluded = pack === 'am' || pack === 'code' || pack.startsWith('code-') || pack.startsWith('carte-');
    const required = Boolean(pack) && !excluded && !skipPack;
    const place = document.getElementById('lieuNaissance');
    const placeGroup = document.getElementById('lieuNaissanceGroup');
    if (placeGroup) placeGroup.hidden = excluded;
    if (place) {
        place.required = required; place.disabled = excluded;
        place.toggleAttribute('required', required); place.toggleAttribute('disabled', excluded);
    }
    const mark = document.getElementById('lieuNaissanceRequired');
    if (mark) mark.hidden = !required;
    const minor = registrationIsMinor();
    const contacts = document.getElementById('parentContractDetailsSection');
    if (contacts) contacts.hidden = !minor || excluded;
    const same = document.getElementById('parentAdresseIdentique');
    if (same) { same.disabled = !minor || excluded; if (!minor) same.checked = false; }
    const addressFields = document.getElementById('parentAdresseFields');
    if (addressFields) addressFields.hidden = same?.checked === true;
    for (const id of ['parentTelephone', 'parentEmail', 'parentAdresse', 'parentCodePostal', 'parentVille']) {
        const field = document.getElementById(id);
        if (!field) continue;
        const address = ['parentAdresse', 'parentCodePostal', 'parentVille'].includes(id);
        field.disabled = !minor || excluded || (address && same?.checked === true);
        field.required = minor && required && !field.disabled;
        field.toggleAttribute('disabled', field.disabled);
        field.toggleAttribute('required', field.required);
        if (!minor) field.value = '';
        if (field.disabled) hideError(field);
    }
}

function getContractRegistrationDetails(data = {}) {
    const value = key => String(data[key] || '').trim();
    const details = value('lieuNaissance') ? { birth_place: value('lieuNaissance') } : {};
    const framework = registrationContractFramework(data);
    if (framework) details.contract_framework = framework;
    if (framework?.purpose === 'professional') {
        details.professional_purpose = { professional_need: true, self_funded: framework.payer === 'student',
            project: value('contractProfessionalProject'), permit_role: value('contractPermitRole') };
    }
    if (registrationIsMinor()) {
        const same = data.parentAdresseIdentique === 'on' || data.parentAdresseIdentique === true || data.parentAdresseIdentique === 'true';
        const parent = {
            first_name: value('parentPrenom'), last_name: value('parentNom'),
            address: value(same ? 'adresse' : 'parentAdresse'), postal_code: value(same ? 'codePostal' : 'parentCodePostal'),
            city: value(same ? 'ville' : 'parentVille'), telephone: value('parentTelephone'), email: value('parentEmail').toLowerCase()
        };
        details.legal_representative = { ...Object.fromEntries(Object.entries(parent).filter(([, content]) => content)),
            ...(same ? { address_same_as_student: true } : {}) };
    }
    return details;
}
window.getContractRegistrationDetails = getContractRegistrationDetails;

function validateContractRegistrationFields() {
    checkAge();
    let valid = true;
    for (const id of ['lieuNaissance', 'parentPrenom', 'parentNom', 'parentTelephone', 'parentEmail', 'parentAdresse', 'parentCodePostal', 'parentVille',
        'registrationContractPurpose', 'registrationContractPayer', 'registrationConclusion', 'registrationFunderName', 'registrationProfessionalProject', 'registrationPermitRole']) {
        const input = document.getElementById(id);
        if (!input || input.disabled || !input.required) continue;
        const message = registrationFieldError(input);
        if (message) { showError(input, message); valid = false; } else hideError(input);
    }
    return valid;
}

function validateRegistrationDiscovery() {
    syncRegistrationDiscovery();
    let valid = true;
    for (const id of ['discoverySource', 'discoverySourceDetail']) {
        const input = document.getElementById(id);
        if (!input || input.disabled) continue;
        const message = registrationFieldError(input);
        if (message) { showError(input, message); valid = false; }
        else hideError(input);
    }
    return valid;
}

function syncFreeCodeRegistration() {
    syncRegistrationDiscovery();
    syncContractRegistrationFields();
    const freeCode = isFreeCodeSelected() && !window.adminInscriptionMode;
    const codeOfferChoice = document.getElementById('codeCustomerOfferChoice');
    const codeOfferConsent = document.getElementById('codeCustomerOfferConsent');
    if (codeOfferChoice) {
        codeOfferChoice.hidden = window.adminInscriptionMode === true;
        codeOfferChoice.style.display = window.adminInscriptionMode ? 'none' : '';
    }
    if (codeOfferConsent) {
        codeOfferConsent.disabled = window.adminInscriptionMode === true;
        if (window.adminInscriptionMode) codeOfferConsent.checked = false;
    }
    const paymentMethods = document.getElementById('paymentMethods');
    const freeNotice = document.getElementById('freeCodeNotice');
    const cardBlock = document.getElementById('cardPaymentBlock');
    const installmentsBlock = document.getElementById('installmentsPaymentBlock');
    const codeObtainedField = document.getElementById('codeObtainedField');
    const codeNotObtained = document.querySelector('input[name="codeObtained"][value="non"]');
    const submitButton = document.querySelector('button[type="submit"]');

    const review = registrationNeedsAgencyReview() && !window.adminInscriptionMode;
    const reviewNotice = document.getElementById('registrationContractReviewNotice');
    if (reviewNotice) reviewNotice.hidden = !review;
    const professionalReview = review && registrationContractFramework()?.purpose === 'professional';
    const reviewDetail = document.getElementById('registrationContractReviewDetail');
    if (reviewDetail) reviewDetail.hidden = professionalReview;
    const professionalPayment = document.getElementById('registrationProfessionalPayment');
    if (professionalPayment) professionalPayment.hidden = !professionalReview;
    const terms = document.getElementById('registrationTerms');
    const consent = document.getElementById('cgv');
    if (terms) {
        terms.hidden = false;
        terms.style.display = '';
    }
    if (consent && !window.adminInscriptionMode) {
        consent.disabled = false;
        consent.required = true;
        consent.removeAttribute('disabled');
        consent.setAttribute('required', '');
    }
    const totalLabel = document.getElementById('registrationTotalLabel');
    if (totalLabel) totalLabel.textContent = review ? 'Prix TTC du forfait' : 'Total';
    if (paymentMethods) paymentMethods.style.display = freeCode || skipPack || review ? 'none' : '';
    if (freeNotice) freeNotice.style.display = freeCode ? 'block' : 'none';
    if (codeObtainedField) codeObtainedField.style.display = freeCode ? 'none' : '';
    if (freeCode) {
        if (codeNotObtained) codeNotObtained.checked = true;
        if (cardBlock) cardBlock.style.display = 'none';
        if (installmentsBlock) installmentsBlock.style.display = 'none';
        if (submitButton) submitButton.innerHTML = '<i class="fas fa-check"></i> Finaliser mon inscription gratuite';
    } else {
        updatePaymentMethod();
    }
    syncCodeObtainedRequirements();
}

function registrationHasCode() {
    return document.querySelector('input[name="codeObtained"]:checked')?.value === 'oui';
}

function syncCodeObtainedRequirements() {
    const obtained = registrationHasCode();
    const yes = document.querySelector('input[name="hasNeph"][value="oui"]');
    const no = document.querySelector('input[name="hasNeph"][value="non"]');
    if (obtained) { if (yes) yes.checked = true; if (no) no.checked = false; }
    if (no) no.disabled = obtained;
    const choice = document.getElementById('nephChoiceSection');
    if (choice) { choice.hidden = obtained; choice.style.display = obtained ? 'none' : 'flex'; }
    const notice = document.getElementById('nephAlreadyCodeNotice');
    if (notice) { notice.hidden = !obtained; notice.style.display = obtained ? 'block' : 'none'; }
    const neph = document.getElementById('numeroNeph');
    const section = document.getElementById('nephInputSection');
    const needed = obtained || yes?.checked === true;
    if (neph) neph.required = needed;
    if (section) section.style.display = needed ? 'block' : 'none';
}

function toggleNephInput(show) {
    const needed = registrationHasCode() || show;
    const section = document.getElementById('nephInputSection');
    const input = document.getElementById('numeroNeph');
    if (section) section.style.display = needed ? 'block' : 'none';
    if (input) { input.required = needed; if (!needed) input.value = ''; }
}

function registrationExpectedDocumentFields() {
    if (registrationHasCode()) return ['ephoto'];
    const invalidated = document.querySelector('input[name="permisInvalide"]:checked')?.value === 'oui';
    const keys = invalidated ? ['pieceIdentite', 'ephoto'] : ['pieceIdentite', 'assr', 'jdc', 'justifDomicile', 'ephoto'];
    if (document.querySelector('input[name="heberge"]:checked')?.value === 'oui') keys.push('certifHebergement', 'pieceHebergeur');
    const value = document.getElementById('dateNaissance')?.value;
    if (value) {
        const birth = new Date(value), today = new Date();
        let age = today.getFullYear() - birth.getFullYear();
        if (today.getMonth() < birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())) age--;
        if (age < 18) keys.push('pieceIdentiteParent');
    }
    return keys;
}

// An already registered code holder only needs the NEPH and e-photo dossier.
function toggleDocumentsSection() {
    const selectedPack = document.querySelector('input[name="pack"]:checked');
    const documentsSection = document.getElementById('documentsSection');
    const commentaireSection = document.getElementById('commentaireSection');
    syncCodeObtainedRequirements();
    if (commentaireSection) commentaireSection.style.display = selectedPack && selectedPack.value !== 'code' ? 'block' : 'none';
    if (window.adminInscriptionMode && selectedPack && selectedPack.value !== 'code' && documentsSection) {
        documentsSection.style.display = 'block';
        const expected = registrationExpectedDocumentFields();
        documentsSection.querySelectorAll('.file-upload-wrapper').forEach(wrapper => {
            const input = wrapper.querySelector('input[type="file"]');
            wrapper.style.display = input && expected.includes(input.id) ? 'block' : 'none';
            if (input && !expected.includes(input.id)) hideError(input);
        });
        const title = document.getElementById('registrationDocumentsTitle');
        if (title) title.textContent = registrationHasCode() ? 'Ton e-photo' : 'Documents requis pour l’inscription';
        const explanation = document.getElementById('registrationDocumentsIntro');
        if (explanation) explanation.textContent = registrationHasCode()
            ? 'Tu as déjà le code : ton numéro NEPH et ton e-photo suffisent. Ajoute ton e-photo maintenant ou plus tard depuis ton espace élève. JPG, PNG ou WebP : 720 Ko maximum.'
            : 'Tu peux ajouter ces documents maintenant ou plus tard depuis ton espace élève. PDF, JPG, PNG ou WebP : 720 Ko par fichier et 2,5 Mo au total.';
        const housing = document.getElementById('hebergementQuestion');
        if (housing) housing.style.display = registrationHasCode() ? 'none' : '';
        toggleHebergementDocs();
        checkAge();
    } else {
        if (documentsSection) documentsSection.style.display = 'none';
    }
}

// Check if user is a minor based on birth date
function checkAge() {
    const dateNaissanceInput = document.getElementById('dateNaissance');
    const representantSection = document.getElementById('representantLegalSection');
    const parentIdDoc = document.getElementById('parentIdDoc');
    const parentPrenomInput = document.getElementById('parentPrenom');
    const parentNomInput = document.getElementById('parentNom');
    
    if (!dateNaissanceInput || !dateNaissanceInput.value) {
        syncContractRegistrationFields();
        return;
    }
    
    const birthDate = new Date(dateNaissanceInput.value);
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    
    // Adjust age if birthday hasn't occurred yet this year
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
        age--;
    }
    
    console.log('Age calculé:', age);
    
    // Show/hide legal representative fields based on age
    if (age < 18) {
        console.log('Utilisateur mineur - affichage des champs représentant légal');
        if (representantSection) {
            representantSection.style.display = 'block';
            // Make parent fields required
            if (parentPrenomInput) parentPrenomInput.required = true;
            if (parentNomInput) parentNomInput.required = true;
        }
        if (parentIdDoc) {
            parentIdDoc.style.display = registrationHasCode() ? 'none' : 'block';
        }
    } else {
        console.log('Utilisateur majeur - masquage des champs représentant légal');
        if (representantSection) {
            representantSection.style.display = 'none';
            // Make parent fields not required
            if (parentPrenomInput) {
                parentPrenomInput.required = false;
                parentPrenomInput.value = '';
            }
            if (parentNomInput) {
                parentNomInput.required = false;
                parentNomInput.value = '';
            }
        }
        if (parentIdDoc) {
            parentIdDoc.style.display = 'none';
            // Clear parent ID file
            const parentIdInput = document.getElementById('pieceIdentiteParent');
            if (parentIdInput) parentIdInput.value = '';
        }
    }
    syncContractRegistrationFields();
}

// Toggle hebergement documents
function toggleHebergementDocs() {
    const heberge = document.querySelector('input[name="heberge"]:checked');
    const hebergementDocs = document.getElementById('hebergementDocs');
    
    if (!registrationHasCode() && heberge && heberge.value === 'oui' && hebergementDocs) {
        hebergementDocs.style.display = 'block';
    } else if (hebergementDocs) {
        hebergementDocs.style.display = 'none';
    }
}

function prevStep() {
    if (currentStep > 1) showRegistrationStep(currentStep - 1);
}

function registrationFieldError(input) {
    const value = String(input.value ?? '').trim();
    if (!value) return input.required ? 'Ce champ est obligatoire.' : '';
    if (input.id === 'registrationOrganizationFunding' && !['yes', 'no'].includes(value)) return 'Choisis Oui ou Non.';
    if (input.id === 'registrationOrganizationName' && (!value.replace(/[<>]/g, '').trim() || value.length > 180)) return 'Indique un nom valide de 180 caractères maximum.';
    if (input.id === 'discoverySource' && !registrationDiscoverySources.includes(value)) return 'Choisis comment tu as connu l’auto-école.';
    if (input.id === 'discoverySourceDetail' && value.length > 200) return 'Cette précision doit contenir au maximum 200 caractères.';
    if (['email', 'parentEmail'].includes(input.id) && !validateEmail(value)) return 'Indique une adresse e-mail valide.';
    if (input.id === 'parentEmail' && value.toLowerCase() === document.getElementById('email')?.value.trim().toLowerCase()) {
        return 'Indique une adresse différente de celle de l’élève pour recevoir le lien de signature.';
    }
    if (['telephone', 'parentTelephone'].includes(input.id) && !validatePhone(value)) return 'Indique un numéro de téléphone valide.';
    if (input.id === 'motdepasse' && (input.value.length < 8 || input.value.length > 128)) return 'Le mot de passe doit contenir entre 8 et 128 caractères.';
    if (input.id === 'numeroNeph' && !/^\d{12}$/.test(value)) return 'Le numéro NEPH doit contenir exactement 12 chiffres.';
    if (input.id === 'dateNaissance') {
        const date = new Date(`${value}T00:00:00`);
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.getFullYear() !== Number(value.slice(0, 4)) || date.getMonth() + 1 !== Number(value.slice(5, 7)) || date.getDate() !== Number(value.slice(8, 10)) || date > today) return 'Indique une date de naissance valide, antérieure ou égale à aujourd’hui.';
    }
    return '';
}

const registrationMaxFileBytes = 720 * 1024;
const registrationMaxTotalFileBytes = 2.5 * 1024 * 1024;
function registrationDocumentError(input) {
    if (registrationHasCode() && input.id !== 'ephoto') return '';
    const file = input.files?.[0];
    if (!file) return '';
    const types = input.id === 'ephoto' ? ['image/jpeg', 'image/png', 'image/webp'] : ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
    if (!types.includes(file.type)) return input.id === 'ephoto' ? 'Choisis une photo JPG, PNG ou WebP.' : 'Choisis un fichier PDF, JPG, PNG ou WebP.';
    if (file.size > registrationMaxFileBytes) return 'Ce fichier dépasse 720 Ko. Réduis sa taille avant de l’ajouter.';
    const total = Array.from(document.querySelectorAll('.file-input-hidden')).filter(field => !registrationHasCode() || field.id === 'ephoto').reduce((sum, field) => sum + ((field === input ? file : field.files?.[0])?.size || 0), 0);
    if (total > registrationMaxTotalFileBytes) return 'Les documents dépassent 2,5 Mo au total. Réduis leur taille ou ajoute-les plus tard depuis ton espace élève.';
    return '';
}

// Validate current step
function validateStep(step) {
    const validatesPack = step === 2;
    if (validatesPack) {
        syncRegistrationDiscovery();
        syncRegistrationContractFramework();
    }
    if (step === 1) { syncCodeObtainedRequirements(); checkAge(); }
    if (validatesPack && isExpressSelected() && !validateExpressEligibility()) return false;
    const currentStepElement = document.querySelector(`.form-step[data-step="${step}"]`);
    const inputs = currentStepElement.querySelectorAll('input[required]:not([type="file"]):not([type="radio"]):not([type="checkbox"]), select[required]');
    let isValid = true;
    
    inputs.forEach(input => {
        const message = registrationFieldError(input);
        if (message) {
            isValid = false;
            input.style.borderColor = 'red';
            showError(input, message);
            
            // Remove red border after user starts typing
            input.addEventListener('input', function() {
                this.style.borderColor = '';
                hideError(this);
            }, { once: true });
        } else {
            input.style.borderColor = '';
            hideError(input);
        }
    });

    if (validatesPack && document.querySelector('input[name="pack"]:checked')) {
        if (document.querySelector('input[name="pack"]:checked').value === 'heures-conduite') {
            const quantity = document.getElementById('nombreHeures');
            try {
                const message = professionalPackError(getSelectedPurchaseDetails());
                if (message) throw new Error(message);
                hideError(quantity);
            }
            catch (error) { isValid = false; showError(quantity, error.message); }
        }
        if (registrationContractFramework()?.purpose === 'professional' && isExpressSelected()) {
            isValid = false;
            showError(document.getElementById('registrationContractPurpose'), professionalPackError({}));
        }
        if (window.adminInscriptionMode) {
            const completed = document.getElementById('seancesEffectuees');
            const count = Number(completed.value || 0);
            const pack = document.querySelector('input[name="pack"]:checked').value;
            const customInput = document.getElementById('adminPackCourseCount');
            try {
                const custom = adminCustomCourseCount(pack, true);
                if (customInput) hideError(customInput);
                const total = pack === 'heures-conduite'
                    ? Number(document.getElementById('nombreHeures').value) : custom ?? Number(packHours[pack] || 0);
                if (!Number.isInteger(count) || count < 0 || count > total) {
                    isValid = false;
                    showError(completed, `Indique un nombre entier de cours déjà effectués, entre 0 et ${total}.`);
                } else hideError(completed);
            } catch (error) {
                isValid = false;
                if (customInput) showError(customInput, error.message);
            }
        }
        if (window.adminInscriptionMode && !isFreeCodeSelected()) currentStepElement.querySelectorAll('.file-input-hidden').forEach(input => {
            const message = registrationDocumentError(input);
            if (message) { isValid = false; showError(input, message); }
            else hideError(input);
        });
    }
    
    // Check radio buttons separately
    const radioGroups = currentStepElement.querySelectorAll('input[type="radio"][required]');
    const checkedGroups = new Set();
    radioGroups.forEach(radio => {
        if (radio.checked) {
            checkedGroups.add(radio.name);
        }
    });
    new Set([...radioGroups].map((radio) => radio.name)).forEach((name) => {
        if (!checkedGroups.has(name)) isValid = false;
    });
    
    // Check checkboxes separately
    const checkboxes = currentStepElement.querySelectorAll('input[type="checkbox"][required]');
    checkboxes.forEach(checkbox => {
        if (!checkbox.checked) {
            isValid = false;
        }
    });
    
    if (!isValid) {
        alert('Vérifie les champs signalés et complète les informations obligatoires.');
    }
    
    return isValid;
}

// Update payment method display
function updatePaymentMethod() {
    syncExpressPayment();
    const paymentMethod = document.querySelector('input[name="payment"]:checked')?.value;
    const cardBlock = document.getElementById('cardPaymentBlock');
    const installmentsBlock = document.getElementById('installmentsPaymentBlock');
    const paypalBlock = document.getElementById('paypalPaymentBlock');

    if ((skipPack || isFreeCodeSelected() || registrationNeedsAgencyReview()) && !window.adminInscriptionMode) {
        if (cardBlock) cardBlock.style.display = 'none';
        if (installmentsBlock) installmentsBlock.style.display = 'none';
        if (paypalBlock) paypalBlock.style.display = 'none';
        updateSummary();
        return;
    }
    
    if (paymentMethod === 'installments') {
        // Paiement en plusieurs fois → Stripe avec frais
        if (cardBlock) cardBlock.style.display = 'none';
        if (installmentsBlock) {
            installmentsBlock.style.display = 'block';
            updateInstallmentsPreview();
        }
        if (paypalBlock) paypalBlock.style.display = 'none';
    } else if (paymentMethod === 'paypal') {
        if (cardBlock) cardBlock.style.display = 'none';
        if (installmentsBlock) installmentsBlock.style.display = 'none';
        if (paypalBlock) paypalBlock.style.display = 'block';
    } else {
        // Paiement comptant → Stripe
        if (cardBlock) cardBlock.style.display = 'block';
        if (installmentsBlock) installmentsBlock.style.display = 'none';
        if (paypalBlock) paypalBlock.style.display = 'none';
    }
    
    updateSummary();
    const submit = document.querySelector('#inscriptionForm button[type="submit"]');
    if (submit && !submit.disabled) restoreRegistrationSubmitButton();
}

// Update Installments preview
function updateInstallmentsPreview() {
    let purchase;
    try {
        purchase = getSelectedPurchaseDetails();
    } catch {
        return;
    }

    const installments = parseInt(document.getElementById('installmentsCount')?.value || '2', 10);
    if (installments !== 2) return;

    // Work in cents so the preview matches the exact Stripe total.
    const totalCents = Math.round(purchase.amountCents * 1.03);
    const baseCents = Math.floor(totalCents / installments);
    const remainder = totalCents - (baseCents * installments);
    const formatAmount = (cents) => `${(cents / 100).toFixed(2).replace('.', ',')}€`;
    const today = document.getElementById('installmentsToday');
    const nextMonth = document.getElementById('installmentsNextMonth');
    if (today) today.textContent = formatAmount(baseCents + remainder);
    if (nextMonth) nextMonth.textContent = formatAmount(baseCents);

}

// Update order summary
function updateSummary() {
    syncExpressPayment();
    if (window.adminInscriptionMode) syncAdminCashRegistration();
    const selectedPack = document.querySelector('input[name="pack"]:checked');
    
    if (selectedPack) {
        const packName = selectedPack.value;
        const packLabel = selectedPack.parentElement.querySelector('h3').textContent;
        
        // Update summary display
        document.getElementById('selectedPack').textContent = packLabel;
        
        // For heures-conduite pack, get the calculated price
        let totalPrice = packPrices[packName];
        const contractReview = registrationNeedsAgencyReview();
        if (contractReview) {
            try { totalPrice = getSelectedPurchaseDetails().amountEuros; }
            catch { /* The selected course quantity may still be incomplete. */ }
        }
        
        // For heures-conduite, show the number of courses and transmission type
        if (packName === 'heures-conduite') {
            const nombreHeures = document.getElementById('nombreHeures');
            const transmissionType = document.querySelector('input[name="transmissionType"]:checked');
            
            if (nombreHeures && nombreHeures.value) {
                const hours = nombreHeures.value;
                const transmissionLabel = transmissionType ? 
                    (transmissionType.value === 'manual' ? 'Boîte manuelle' : 'Boîte automatique') : '';
                
                document.getElementById('selectedHours').textContent = `${hours} cours - ${transmissionLabel}`;
            } else {
                document.getElementById('selectedHours').textContent = 'Configuration requise';
            }
        } else if (contractReview) {
            document.getElementById('selectedHours').textContent = `${packHours[packName]} cours`;
        } else if (packName.startsWith('carte-')) {
            document.getElementById('selectedHours').textContent = packLabel;
        } else if (packName === 'code') {
            document.getElementById('selectedHours').textContent = 'Code seulement';
        } else {
            // For other packs, show default courses
            const selectedHours = document.getElementById('heures');
            let custom = null;
            try { custom = adminCustomCourseCount(packName); } catch { /* The administrator is still editing the count. */ }
            if (custom != null) {
                document.getElementById('selectedHours').textContent = `${custom} cours de 45 min · volume personnalisé`;
            } else if (isExpressSelected()) {
                document.getElementById('selectedHours').textContent = `${packHours[packName]} cours`;
            } else if (selectedHours) {
                document.getElementById('selectedHours').textContent = `${selectedHours.value} cours`;
            } else {
                document.getElementById('selectedHours').textContent = `${packHours[packName] || 20} cours`;
            }
        }
        
        // Vérifier si paiement en plusieurs fois
        const paymentMethod = document.querySelector('input[name="payment"]:checked')?.value;
        if (packName === 'code') {
            document.getElementById('totalPrice').textContent = 'Offert';
        } else if (paymentMethod === 'installments' && !contractReview) {
            // Frais de 3% pour le paiement en plusieurs fois
            const feeRate = 1.03;  // +3%
            totalPrice = Math.round(totalPrice * 100 * feeRate) / 100;
            document.getElementById('totalPrice').textContent = `${totalPrice.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}€`;
        } else {
            document.getElementById('totalPrice').textContent = `${Number(totalPrice).toLocaleString('fr-FR', { maximumFractionDigits: 2 })}€`;
        }
    } else {
        document.getElementById('selectedPack').textContent = 'Aucun pack sélectionné';
        document.getElementById('selectedHours').textContent = '-';
        document.getElementById('totalPrice').textContent = '0€';
    }
}

function isExpressSelected() {
    return /^tarif-express(?:-auto)?-\d+$/.test(document.querySelector('input[name="pack"]:checked')?.value || '');
}

function syncExpressPayment() {
    const express = isExpressSelected();
    if (express && !window.adminInscriptionMode && !new URLSearchParams(window.location.search).get('expressToken')) {
        window.location.href = 'permis-intensif.html#demande';
        return;
    }
    const installments = document.getElementById('payment-installments');
    const paypal = document.getElementById('payment-paypal');
    const paypalOption = document.getElementById('paypalPaymentOption');
    if (paypal) paypal.disabled = express || paypalOption?.dataset.available !== 'true';
    if (paypalOption) {
        paypalOption.hidden = express || paypalOption.dataset.available !== 'true';
        paypalOption.style.display = paypalOption.hidden ? 'none' : '';
    }
    if (!installments) return;
    installments.disabled = express;
    const option = installments.closest('.payment-option');
    if (option) {
        option.hidden = express;
        option.style.display = express ? 'none' : '';
    }
    if (express) {
        const card = document.getElementById('payment-card');
        if (card) card.checked = true;
        const cardBlock = document.getElementById('cardPaymentBlock');
        const installmentsBlock = document.getElementById('installmentsPaymentBlock');
        if (cardBlock) cardBlock.style.display = 'block';
        if (installmentsBlock) installmentsBlock.style.display = 'none';
        const paypalBlock = document.getElementById('paypalPaymentBlock');
        if (paypalBlock) paypalBlock.style.display = 'none';
    }
}

function validateExpressEligibility() {
    const value = document.getElementById('dateNaissance')?.value || '';
    const birth = new Date(`${value}T00:00:00Z`);
    const now = new Date();
    const cutoff = new Date(Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate()));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(birth.getTime()) || birth.toISOString().slice(0, 10) !== value || birth > cutoff || document.querySelector('input[name="codeObtained"]:checked')?.value !== 'oui') {
        alert('Le Permis Express est réservé aux adultes de 18 ans et plus ayant déjà obtenu le code.');
        return false;
    }
    return true;
}

// Handle admin form submission (called directly with form element)
async function legacyHandleSubmitAdmin(form) {
    console.log('📝 Traitement inscription admin...');
    
    // Collect form data
    if (!validateRegistrationDiscovery()) return;
    const data = collectRegistrationFormData(form);
    
    
    await processInscription(data);
}

let adminRegistrationPending = false;
let adminCashRegistrationAttempt = null;

const adminCashEuro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const adminCashDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' });

function initAdminCashRegistration() {
    const fields = document.getElementById('adminCashPayment');
    fields?.addEventListener('input', event => {
        if (event.target.id !== 'adminCashFirstConfirmed') document.getElementById('adminCashFirstConfirmed').checked = false;
        document.getElementById('adminCashFeedback').textContent = '';
        syncAdminCashRegistration();
    });
}

function syncAdminCashRegistration() {
    const fields = document.getElementById('adminCashPayment');
    if (!fields) return null;
    let purchase;
    try { purchase = getSelectedPurchaseDetails(); } catch { /* Select a priced pack first. */ }
    fields.hidden = !(purchase?.amountCents > 0) || registrationNeedsAgencyReview();
    fields.disabled = fields.hidden;
    const split = !fields.hidden && document.getElementById('adminCashSchedule').value === 'installments';
    document.getElementById('adminCashScheduleDetails').hidden = !split;
    if (!split) {
        delete fields.dataset.purchase;
        delete fields.dataset.method;
        return null;
    }
    const amount = document.getElementById('adminCashFirstAmount');
    const date = document.getElementById('adminCashFirstDate');
    const confirmed = document.getElementById('adminCashFirstConfirmed');
    const method = document.getElementById('adminInstallmentMethod').value;
    const reference = document.getElementById('adminInstallmentReference');
    const manual = ['cheque', 'virement'].includes(method);
    document.getElementById('adminInstallmentReferenceField').hidden = !manual;
    const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
    const purchaseKey = `${purchase.packId}|${purchase.transmission}|${purchase.hours}|${purchase.amountCents}`;
    if (fields.dataset.purchase !== purchaseKey) {
        fields.dataset.purchase = purchaseKey;
        amount.value = '';
        date.value ||= today;
        confirmed.checked = false;
    }
    if (fields.dataset.method !== method) {
        fields.dataset.method = method;
        reference.value = '';
        confirmed.checked = false;
    }
    amount.max = ((purchase.amountCents - 1) / 100).toFixed(2);
    date.max = today;
    const firstCents = Math.round(Number(amount.value) * 100);
    const validAmount = /^\d+(?:\.\d{1,2})?$/.test(amount.value) && firstCents > 0 && firstCents < purchase.amountCents;
    const firstPaidOn = date.value;
    const paidDate = new Date(`${firstPaidOn}T12:00:00Z`);
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(firstPaidOn) && firstPaidOn <= today
        && Number.isFinite(paidDate.getTime()) && paidDate.toISOString().slice(0, 10) === firstPaidOn;
    const paymentReference = reference.value.trim();
    const validReference = !manual || paymentReference.length >= 3 && paymentReference.length <= 200;
    const summary = document.getElementById('adminCashSecondSummary');
    summary.textContent = '';
    if (validAmount) {
        const balance = adminCashEuro.format((purchase.amountCents - firstCents) / 100);
        let dueLabel = '';
        if (validDate) {
            const [year, month, day] = firstPaidOn.split('-').map(Number);
            const daysInNextMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
            const due = new Date(Date.UTC(year, month, Math.min(day, daysInNextMonth), 12));
            dueLabel = ` le ${adminCashDate.format(due)}`;
        }
        summary.textContent = `Deuxième règlement${dueLabel} · ${balance}`;
    }
    return { validAmount, validDate, validReference, confirmed: confirmed.checked, firstCents, firstPaidOn, method, paymentReference };
}
async function handleSubmitAdmin(form) {
    if (!form || adminRegistrationPending) return;
    adminRegistrationPending = true;
    const buttons = Array.from(form.querySelectorAll('button[type="submit"], button[onclick="nextStep()"]'));
    const disabledStates = buttons.map((button) => button.disabled);
    buttons.forEach((button) => { button.disabled = true; });
    try {
        await submitAdminRegistration(form);
    } finally {
        adminRegistrationPending = false;
        buttons.forEach((button, index) => { button.disabled = disabledStates[index]; });
    }
}

async function submitAdminRegistration(form) {
    if (!validateContractRegistrationFields()) {
        while (currentStep > 1) prevStep();
        return;
    }
    const session = await window.authSession?.requireRole(['admin']);
    const token = window.authSession?.getToken();
    if (!session || !token) {
        alert('Ta session administrateur a expir&eacute;. Reconnecte-toi.');
        window.location.href = 'connexion.html';
        return;
    }

    const data = collectRegistrationFormData(form);
    if (!String(data.password || '').trim() || String(data.password || '').length < 8) {
        alert('Le mot de passe de l’élève est obligatoire et doit contenir au moins 8 caractères.');
        const passwordInput = document.getElementById('motdepasse');
        if (passwordInput) passwordInput.focus();
        return;
    }
    const selectedPack = document.querySelector('input[name="pack"]:checked');
    if (!selectedPack) {
        alert('Choisis un forfait avant de continuer.');
        return;
    }

    const packId = selectedPack.value;
    const selectedLabel = selectedPack.closest('.pack-option')?.querySelector('h3')?.textContent?.trim() || packId;
    let transmission = 'manual';
    if (packId === 'heures-conduite') {
        transmission = document.querySelector('input[name="transmissionType"]:checked')?.value || 'manual';
    } else if (['aac', 'supervisee', 'accelere'].includes(packId)) {
        transmission = document.querySelector('input[name="packTransmissionType"]:checked')?.value || 'manual';
    } else if (packId === 'am' || packId === 'boite-auto' || packId.includes('-auto')) {
        transmission = 'auto';
    }

    let customCount;
    try { customCount = adminCustomCourseCount(packId, true); }
    catch (error) { alert(error.message); document.getElementById('adminPackCourseCount')?.focus(); return; }
    const purchasedHours = packId === 'heures-conduite'
        ? Number(document.getElementById('nombreHeures')?.value || 0)
        : customCount ?? Number(packHours[packId] || 0);
    const professional = selfFundedProfessionalRegistration(data.contract_student_details?.contract_framework);
    const packError = professionalPackError({ hours: purchasedHours }, data.contract_student_details?.contract_framework);
    if (packError) { alert(packError); return; }
    if (professional && !reviewRegistrationPriceBeforePayment(true)) return;
    const professionalPurchase = professional ? getSelectedPurchaseDetails() : null;
    const installment = syncAdminCashRegistration();
    let cashInstallment;
    if (installment) {
        const errors = [
            [installment.validAmount, 'adminCashFirstAmount', 'Indique un premier montant positif et inférieur au prix du forfait.'],
            [installment.validDate, 'adminCashFirstDate', 'Indique la date réelle de l’encaissement.'],
            [installment.validReference, 'adminInstallmentReference', 'Indique la référence du premier règlement.'],
            [installment.confirmed, 'adminCashFirstConfirmed', 'Confirme avoir reçu ce premier règlement.']
        ];
        const invalid = errors.find(([valid]) => !valid);
        const feedback = document.getElementById('adminCashFeedback');
        if (invalid) {
            const [, field, message] = invalid;
            feedback.textContent = message;
            document.getElementById(field)?.focus();
            return;
        }
        feedback.textContent = '';
        const fingerprint = JSON.stringify([String(data.email || '').trim().toLowerCase(), packId,
            transmission, purchasedHours, installment.firstCents, installment.firstPaidOn, installment.method, installment.paymentReference]);
        if (adminCashRegistrationAttempt?.fingerprint !== fingerprint) {
            adminCashRegistrationAttempt = { fingerprint, requestId: crypto.randomUUID() };
        }
        cashInstallment = { request_id: adminCashRegistrationAttempt.requestId,
            first_amount_cents: installment.firstCents, first_paid_on: installment.firstPaidOn };
    }
    const documents = {};
    for (const input of form.querySelectorAll('.file-input-hidden')) {
        if (registrationHasCode() && input.id !== 'ephoto') continue;
        const file = input.files?.[0];
        if (!file) continue;
        documents[input.id] = {
            name: file.name,
            type: file.type,
            data: await fileToBase64(file)
        };
    }

    try {
        const response = await fetch('/.netlify/functions/admin-create-registration', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
                ...data,
                pack: packId,
                pack_label: selectedLabel,
                hours_purchased: purchasedHours,
                hours_completed_initial: Number(data.seancesEffectuees || 0),
                lesson_unit_minutes: 45,
                transmission_type: transmission,
                ...(customCount != null ? { custom_course_count: customCount, keep_catalog_price_confirmed: true,
                    expected_amount_cents: getSelectedPurchaseDetails().amountCents } : {}),
                ...(professionalPurchase ? { expected_amount_cents: professionalPurchase.amountCents } : {}),
                ...(cashInstallment ? {
                    cash_installment: cashInstallment,
                    payment_method: installment.method,
                    ...(installment.method === 'cash' ? {} : { payment_reference: installment.paymentReference })
                } : {}),
                documents
            })
        });
        const result = await response.json().catch(() => ({}));
        if (professionalPurchase && result.error === 'REGISTRATION_PRICE_CHANGED') {
            showUpdatedProfessionalPrice(result.amount_cents, professionalPurchase);
            return;
        }
        if (!response.ok || !result.ok) {
            throw Object.assign(new Error(result.error || 'REGISTRATION_FAILED'), { requestId: result.requestId, publicMessage: result.message });
        }
        if (result.contract_review_required) {
            window.location.href = `admin-contracts.html?student=${encodeURIComponent(data.email)}&tab=prepare#viewPrepare`;
            return;
        }
        showSuccessMessage(result.cash_installment);
    } catch (error) {
        console.error('Inscription administrateur:', error);
        const messages = {
            EXPRESS_ELIGIBILITY_REQUIRED: 'Le Permis Express est réservé aux adultes de 18 ans et plus ayant déjà obtenu le code.',
            INVALID_STUDENT_DATA: 'Impossible d\'enregistrer cette inscription : prénom, nom, e-mail ou téléphone manquant.',
            INVALID_PASSWORD: 'Impossible d\'enregistrer cette inscription : le mot de passe doit contenir au moins 8 caractères.',
            INVALID_BIRTH_DATE: 'Vérifie la date de naissance : elle doit être une date valide, non future.',
            INVALID_PACK: 'Impossible d\'enregistrer cette inscription : le forfait choisi n\'est pas valide.',
            INVALID_TRANSMISSION: 'Impossible d\'enregistrer cette inscription : le type de boîte choisi n\'est pas valide.',
            INVALID_HOURS: 'Impossible d\'enregistrer cette inscription : le nombre d\'heures choisi n\'est pas valide.',
            INVALID_COMPLETED_COURSES: 'Le nombre de cours déjà effectués doit être entier, positif ou nul, et ne pas dépasser le forfait.',
            CODE_STATUS_REQUIRED: 'Indique si l’élève a déjà obtenu le code de la route.',
            INVALID_NEPH: 'Indique le numéro NEPH de l’élève : il doit contenir exactement 12 chiffres.',
            CONTRACT_REGISTRATION_DETAILS_REQUIRED: 'Complète le lieu de naissance et les coordonnées du représentant légal pour établir le contrat.',
            AUTH_REQUIRED: 'Ta session administrateur a expiré. Reconnecte-toi.',
            ACCOUNT_EXISTS: 'Un compte existe déjà avec cette adresse e-mail. Ouvre sa fiche élève pour le modifier : aucune donnée existante n’a été remplacée.',
            REGISTRATION_ALREADY_PENDING: 'Une inscription est déjà en attente pour cette adresse e-mail. Consulte les inscriptions à valider, sans recréer le compte.',
            CONTRACT_RECONCILIATION_REQUIRED: 'Le forfait existant doit être traité depuis la fiche élève. Son historique est conservé.',
            INVALID_CASH_INSTALLMENT: 'Vérifie le premier montant encaissé et sa date avant d’enregistrer le paiement en deux fois.',
            INVALID_CASH_PAYMENT_DATE: 'Indique la date réelle de l’encaissement, au plus tard aujourd’hui.',
            INVALID_AGENCY_PAYMENT_REFERENCE: 'Indique une référence de règlement de 3 à 200 caractères.',
            CASH_INSTALLMENTS_NOT_INSTALLED: 'Le paiement en deux fois est momentanément indisponible.',
            CASH_INSTALLMENT_REQUEST_REUSED: 'Cette demande correspond déjà à un autre encaissement. Vérifie la fiche de l’élève.',
            REGISTRATION_INCOMPLETE: 'Le compte a été créé, mais sa finalisation a échoué. Ne recrée pas l’inscription : vérifie sa fiche et les notifications dans l’espace admin.'
        };
        const message = messages[error.message] || error.publicMessage || 'L’inscription n’a pas pu être confirmée. Vérifie d’abord si la fiche élève existe avant de réessayer.';
        const reference = /^[0-9a-f-]{36}$/i.test(error.requestId || '') ? ` Référence : ${error.requestId}` : '';
        alert(message + reference);
    }
}

// Handle form submission
async function handleSubmit(e) {
    e.preventDefault();

    if (currentStep !== registrationPaymentStep) {
        nextStep();
        return;
    }

    if (!window.adminInscriptionMode && window.registrationDraft && !await window.registrationDraft.ensurePassword()) return;
    if (!window.adminInscriptionMode && !validateStep(1)) {
        showRegistrationStep(1);
        return;
    }
    
    console.log('Form submission started...');
    
    // Désactiver le bouton pour éviter les doubles soumissions
    const submitButton = document.querySelector('button[type="submit"]');
    if (submitButton) {
        if (submitButton.disabled) {
            console.log('⚠️ Soumission déjà en cours, ignorée');
            return;
        }
        submitButton.disabled = true;
        submitButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Traitement en cours...';
    }
    
    // En mode admin, on saute la validation de l'étape 3 (paiement) car on ne l'affiche pas
    if (!window.adminInscriptionMode) {
        // Validate final step
        if (!validateStep(currentStep)) {
            console.log('Validation failed');
            if (submitButton) {
                submitButton.disabled = false;
                restoreRegistrationSubmitButton();
            }
            return;
        }
        
        console.log('Validation passed');
        
        // Check CGV acceptance
        const cgvCheckbox = document.getElementById('cgv');
        if (!registrationNeedsAgencyReview() && (!cgvCheckbox || !cgvCheckbox.checked)) {
            alert('Vous devez accepter les conditions générales de vente');
            if (submitButton) {
                submitButton.disabled = false;
                restoreRegistrationSubmitButton();
            }
            return;
        }
        
        if (!registrationNeedsAgencyReview()) console.log('CGV accepted');
    } else {
        console.log('Mode admin - validation et CGV ignorés');
    }
    
    // Collect form data
    if (!validateContractRegistrationFields()) {
        while (currentStep > 1) prevStep();
        restoreRegistrationSubmitButton();
        return;
    }
    const data = collectRegistrationFormData(e.target);
    
    await processInscription(data);
}

// Process inscription (common logic for both admin and normal mode)
async function processInscription(data) {
    console.log('🔄 Traitement de l\'inscription...');
    
    const selectedPack = document.querySelector('input[name="pack"]:checked');
    const selectedPackValue = selectedPack?.value || null;
    const documents = {};

    // Documents are uploaded after registration from the student account.
    // The server validates the email, price and account state before Stripe.
    if (!window.adminInscriptionMode) {
        await processPublicRegistration(data, documents);
        return;
    }

    let paymentRecord = null;

    console.log('🔍 Vérification Supabase...');
    if (!window.supabaseClient) {
        alert('Supabase n\'est pas initialisé, veuillez réessayer.');
        return;
    }
    console.log('✅ Supabase client OK');

    // VÉRIFIER SI L'EMAIL EXISTE DÉJÀ AVANT LE PAIEMENT
    let existingUserId = null;
    console.log('🔍 Vérification email existant:', data.email);
    try {
        const { data: existingUser, error: checkError } = await window.supabaseClient
            .from('users')
            .select('id, email')
            .ilike('email', data.email)
            .maybeSingle();
        
        console.log('Résultat vérification:', { existingUser, checkError });

        if (checkError) {
            console.error('Erreur vérification email:', checkError);
            alert('Erreur lors de la vérification. Réessaie.');
            return;
        }

        if (existingUser) {
            // En mode admin, on met à jour le compte existant sans demander
            if (window.adminInscriptionMode) {
                console.log('⚠️ Compte existant détecté - mise à jour en mode admin');
                existingUserId = existingUser.id;
            } else {
                alert('⚠️ Un compte existe déjà avec cet email.\n\nTu es déjà inscrit(e) ! Merci de te connecter avec tes identifiants.\n\nSi tu as oublié ton mot de passe, contacte l\'auto-école.');
                window.location.href = 'connexion.html';
                return;
            }
        }
    } catch (error) {
        console.error('Erreur réseau vérification:', error);
        alert('Impossible de vérifier l\'email. Réessaie.');
        return;
    }
    
    // Si l'utilisateur a ignoré le pack, pas de paiement requis
    if (skipPack) {
        console.log('Pack ignoré - inscription sans paiement');
    } else if (window.adminInscriptionMode) {
        // Mode admin : pas de paiement requis
        console.log('Mode admin - inscription sans paiement');
    } else {
        // Check payment method
        const paymentMethod = document.querySelector('input[name="payment"]:checked')?.value;
        
        // Mode test local : si Stripe n'est pas dispo, on saute le paiement
        const isLocalTest = false;
        
        if (paymentMethod === 'card') {
            const cardholderName = document.getElementById('cardholderName')?.value?.trim();
            if (!cardholderName && !isLocalTest) {
                alert('Merci de renseigner le nom du titulaire de la carte');
                return;
            }
            
            if (!stripe || !elements || !cardNumberElement) {
                if (isLocalTest) {
                    console.log('Mode test local : paiement Stripe ignoré');
                } else {
                    alert('Stripe n\'est pas initialisé. Recharge la page et réessaie.');
                    return;
                }
            } else {
                const paymentResult = await processStripePayment(data, documents);
                if (!paymentResult) {
                    return;
                }
                paymentRecord = paymentResult;
            }
        } else if (paymentMethod === 'installments') {
            // Paiement en plusieurs fois avec Stripe
            const cardholderName = document.getElementById('installmentsCardholderName')?.value?.trim();
            if (!cardholderName) {
                alert('Merci de renseigner le nom du titulaire de la carte');
                return;
            }
            
            if (!stripe || !elements || !window.installmentsCardNumberElement) {
                if (isLocalTest) {
                    console.log('Mode test local : paiement Stripe installments ignoré');
                } else {
                    alert('Stripe n\'est pas initialisé. Recharge la page et réessaie.');
                    return;
                }
            } else {
                const paymentResult = await processStripeInstallmentsPayment(data, documents);
                if (!paymentResult) {
                    return;
                }
                paymentRecord = paymentResult;
            }
        }
    }

    // The webhook is the only authority that creates the account, credits hours,
    // generates the invoice and sends the confirmation email after a real payment.
    if (paymentRecord && !window.adminInscriptionMode) {
        if (!window.adminInscriptionMode) window.registrationDraft?.clear();
        window.location.replace('inscription-success.html');
        return;
    }

    // Enregistrer le paiement (analytics CA) - TOUJOURS enregistrer, même en mode admin
    if (selectedPackValue && !skipPack && window.supabaseClient && paymentRecord) {
        try {
            const packPrice = paymentRecord?.amount_eur || (selectedPackValue === 'heures-conduite' 
                ? (parseInt(document.getElementById('nombreHeures')?.value || 0) * 
                   parseInt(document.querySelector('input[name="transmissionType"]:checked')?.dataset.price || 0))
                : packPrices[selectedPackValue] || 0);
            
            const packLabels = {
                'code': 'Code de la route',
                'am': 'Voiture sans permis (AM)',
                'boite-auto': 'Permis B automatique',
                '20h': '20 cours de conduite',
                'chill': 'Permis B complet',
                'accelere': 'Pack Accéléré',
                'aac': 'Conduite Accompagnée (AAC)',
                'supervisee': 'Conduite Supervisée',
                'heures-conduite': 'Heures de conduite'
            };
            
            // Déterminer le type de transmission
            let transmissionType = 'manual';
            if (selectedPackValue === 'heures-conduite') {
                const transmissionInput = document.querySelector('input[name="transmissionType"]:checked');
                transmissionType = transmissionInput?.value === 'auto' ? 'auto' : 'manual';
            } else if (selectedPackValue === 'boite-auto' || selectedPackValue === 'am') {
                transmissionType = 'auto';
            } else if (selectedPackValue.includes('-auto')) {
                transmissionType = 'auto';
            } else if (['aac', 'supervisee', 'accelere'].includes(selectedPackValue)) {
                const packTransmission = document.querySelector('input[name="packTransmissionType"]:checked');
                transmissionType = packTransmission?.value === 'auto' ? 'auto' : 'manual';
            }
            
            // Calculer les heures
            let hoursPurchased = 0;
            if (selectedPackValue === 'heures-conduite') {
                hoursPurchased = parseInt(document.getElementById('nombreHeures')?.value || 0);
            } else {
                hoursPurchased = packHours[selectedPackValue] || 0;
            }
            
            const paymentData = {
                amount_eur: packPrice,
                currency: 'eur',
                pack_id: selectedPackValue,
                pack_label: packLabels[selectedPackValue] || selectedPackValue,
                customer_email: data.email,
                user_email: data.email,
                user_name: `${data.prenom} ${data.nom}`,
                stripe_payment_intent_id: paymentRecord?.stripe_payment_intent_id || null,
                payment_method: paymentRecord?.payment_method || paymentMethod || 'stripe',
                amount: packPrice,
                hours_purchased: hoursPurchased,
                transmission_type: transmissionType
            };
            
            console.log('💾 Enregistrement paiement:', paymentData);
            
            const { error: paymentError } = await window.supabaseClient
                .from('payments')
                .insert(paymentData);
                
            if (paymentError) {
                console.error('❌ Erreur enregistrement paiement:', paymentError);
            } else {
                console.log('✅ Paiement enregistré dans payments');
            }
        } catch (e) {
            console.error('❌ Exception enregistrement paiement:', e);
        }
    }

    // CRÉER LE COMPTE UTILISATEUR IMMÉDIATEMENT après paiement
    try {
        // Créer le compte si paiement effectué OU en mode admin
        if (paymentRecord || window.adminInscriptionMode) {
            const passwordHash = await window.hashPassword(data.password);

            // Calculate hours_goal based on pack
            let hoursGoal = 20; // Default for most packs
            
            if (selectedPack) {
                const packValue = selectedPack.value;
                
                if (packValue === 'heures-conduite') {
                    const nombreHeures = document.getElementById('nombreHeures');
                    hoursGoal = nombreHeures ? parseInt(nombreHeures.value) || 0 : 0;
                } else if (packHours[packValue] !== undefined) {
                    hoursGoal = packHours[packValue] || 0;
                } else if (packValue === 'boite-auto') {
                    hoursGoal = 13;
                } else if (packValue === 'am') {
                    hoursGoal = 8;
                }
            }

            const seancesEffectuees = document.getElementById('seancesEffectuees');
            const seances = parseInt(seancesEffectuees?.value) || 0;
            const hoursCompletedInitial = seances * 2;

            const payload = {
                prenom: data.prenom,
                nom: data.nom,
                email: data.email,
                password_hash: passwordHash,
                telephone: data.telephone,
                date_nais: data.dateNaissance,
                genre: data.genre || null,
                adresse: data.adresse,
                code_postal: data.codePostal,
                ville: data.ville,
                forfait: selectedPack ? selectedPack.value : null,
                numero_neph: data.numeroNeph || null,
                hours_goal: hoursGoal,
                hours_completed_initial: hoursCompletedInitial,
                lesson_unit_minutes: 45,
                documents: Object.keys(documents).length > 0 ? documents : null
            };

            let error;
            let result;
            
            if (existingUserId) {
                result = await window.supabaseClient
                    .from('users')
                    .update(payload)
                    .eq('id', existingUserId);
                error = result.error;
            } else {
                result = await window.supabaseClient
                    .from('users')
                    .upsert(payload, { onConflict: 'email' });
                error = result.error;
            }

            if (error) {
                console.error('❌ Erreur création compte:', error);
                alert(`Erreur lors de l'inscription: ${error.message}`);
                return;
            }

            console.log('✅ Compte utilisateur créé avec succès');
        } else {
            console.log('⏳ Pas de paiement - Le compte sera créé lors de la validation admin');
        }

        // Le rattachement du parrainage est finalisé côté serveur après
        // confirmation Stripe. Le navigateur ne peut donc jamais valider lui-même
        // un paiement ni consommer un code de parrainage.
        if (window.referralCode && paymentRecord) {
            console.log('🎁 Parrainage transmis au serveur avec le paiement:', window.referralCode);
        }

        // Create admin notification SEULEMENT si paiement effectué OU mode admin
        console.log('🔍 selectedPackValue:', selectedPackValue);
        console.log('✅ Création de la notification d\'inscription...');
        
        // Ne créer la notification que si paiement ou mode admin
        if (!paymentRecord && !window.adminInscriptionMode) {
            console.log('⚠️ Pas de paiement et pas en mode admin - notification non créée');
        } else {
            try {
                const notifData = {
                    user_email: data.email,
                    user_name: `${data.prenom} ${data.nom}`,
                    user_prenom: data.prenom,
                    user_nom: data.nom,
                    user_telephone: data.telephone,
                    user_date_naissance: data.dateNaissance,
                    genre: data.genre || null,
                    user_adresse: data.adresse,
                    user_code_postal: data.codePostal,
                    user_ville: data.ville,
                    numero_neph: data.numeroNeph || null,
                    pack: selectedPackValue || null,
                    documents: Object.keys(documents).length > 0 ? documents : null,
                    documents_count: Object.keys(documents).length,
                    status: 'pending',
                    payment_method: window.adminInscriptionMode ? 'cash' : 'card',
                    lesson_unit_minutes: 45,
                    user_password: data.password,
                    parent_prenom: data.parentPrenom || null,
                    parent_nom: data.parentNom || null,
                    is_heberge: data.heberge || null,
                    permis_invalide: data.permisInvalide || null,
                    notes_admin: data.commentaireInscription || null
                };
            
            // Calculer heures selon le pack
            if (selectedPackValue) {
                const seancesEffectuees = document.getElementById('seancesEffectuees');
                const seances = parseInt(seancesEffectuees?.value) || 0;
                const heuresEffectuees = seances * 2;
                
                let heuresIncluses = 0;
                
                if (selectedPackValue === 'heures-conduite') {
                    const nombreHeures = document.getElementById('nombreHeures');
                    const transmissionType = document.querySelector('input[name="transmissionType"]:checked');
                    
                    if (nombreHeures && transmissionType) {
                        const hours = parseInt(nombreHeures.value) || 0;
                        const pricePerHour = parseInt(transmissionType.dataset.price) || 0;
                        const totalPrice = hours * pricePerHour;
                        
                        heuresIncluses = hours;
                        notifData.hours_purchased = hours;
                        notifData.amount_paid = totalPrice;
                        notifData.transmission_type = transmissionType.value === 'manual' ? 'manual' : 'auto';
                    }
                } else {
                    // Pour les autres packs, utiliser packHours
                    heuresIncluses = packHours[selectedPackValue] || 0;
                    
                    // Ajouter des valeurs par défaut pour tous les packs
                    if (selectedPackValue === 'code' || selectedPackValue.startsWith('code-')) {
                        notifData.hours_purchased = 0;
                        notifData.amount_paid = 0;
                        notifData.transmission_type = null;
                    } else if (selectedPackValue === 'boite-auto' || selectedPackValue.includes('-auto')) {
                        // Pack boîte auto → toujours BA
                        notifData.hours_purchased = heuresIncluses;
                        notifData.amount_paid = packPrices[selectedPackValue] || 0;
                        notifData.transmission_type = 'auto';
                    } else if (selectedPackValue === '20h') {
                        // Pack 20 cours de conduite -> toujours BM
                        notifData.hours_purchased = heuresIncluses;
                        notifData.amount_paid = packPrices[selectedPackValue] || 0;
                        notifData.transmission_type = 'manual';
                    } else if (['aac', 'supervisee', 'accelere'].includes(selectedPackValue)) {
                        // Packs avec choix BM/BA
                        const packTransmission = document.querySelector('input[name="packTransmissionType"]:checked');
                        notifData.hours_purchased = heuresIncluses;
                        notifData.amount_paid = packPrices[selectedPackValue] || 0;
                        notifData.transmission_type = packTransmission ? packTransmission.value : 'manual';
                    } else if (selectedPackValue === 'am') {
                        // Pack AM (VSP) → BA
                        notifData.hours_purchased = heuresIncluses;
                        notifData.amount_paid = packPrices[selectedPackValue] || 0;
                        notifData.transmission_type = 'auto';
                    } else {
                        // Autres packs (chill, etc.) → BM par défaut
                        notifData.hours_purchased = heuresIncluses;
                        notifData.amount_paid = packPrices[selectedPackValue] || 0;
                        notifData.transmission_type = 'manual';
                    }
                }
            } else {
                // Pas de pack sélectionné - inscription sans forfait
                notifData.hours_purchased = 0;
                notifData.amount_paid = 0;
                notifData.transmission_type = null;
            }
            
            console.log('📦 notifData à insérer:', notifData);
            
            const notifResult = await window.supabaseClient
                .from('inscription_notifications')
                .insert(notifData);
            
            if (notifResult.error) {
                console.error('❌ Erreur notification:', notifResult.error);
                console.error('📋 Détails erreur:', JSON.stringify(notifResult.error, null, 2));
            } else {
                console.log('✅ Notification créée avec succès');
            }
            
            // Créer une facture si un paiement a été effectué
            if (paymentRecord && notifData.amount_paid > 0) {
                try {
                    const invoiceNumber = `INV-${Date.now()}-${Math.random().toString(36).substr(2, 9).toUpperCase()}`;
                    
                    let description = '';
                    if (selectedPack) {
                        const packLabel = selectedPack.parentElement.querySelector('h3')?.textContent || selectedPack.value;
                        description = `Forfait ${packLabel}`;
                    } else if (notifData.hours_purchased > 0) {
                        description = `${notifData.hours_purchased} cours de conduite`;
                    }
                    
                    const invoiceData = {
                        invoice_number: invoiceNumber,
                        user_email: data.email,
                        student_name: `${data.prenom} ${data.nom}`,
                        payment_date: new Date().toISOString(),
                        amount: paymentRecord?.amount_eur || notifData.amount_paid,
                        description: description,
                        forfait: selectedPack ? selectedPack.value : null,
                        hours_purchased: notifData.hours_purchased || 0,
                        payment_method: paymentRecord.payment_method || 'stripe',
                        stripe_payment_intent_id: paymentRecord.stripe_payment_intent_id || null
                    };
                    
                    const { error: invoiceError } = await window.supabaseClient
                        .from('invoices')
                        .insert(invoiceData);
                    
                    if (invoiceError) {
                        console.error('❌ Erreur création facture:', invoiceError);
                    } else {
                        console.log('✅ Facture créée:', invoiceNumber);
                    }
                } catch (invoiceErr) {
                    console.error('Error creating invoice:', invoiceErr);
                }
            }
            } catch (notifError) {
                console.error('Error creating notification:', notifError);
                // Don't block registration if notification fails
            }
        }

        // Success - show success message
        console.log('✅ Inscription terminée - affichage du message de succès');
        showSuccessMessage();
    } catch (error) {
        console.error('Erreur réseau inscription:', error);
        alert('Serveur indisponible pour le moment. Veuillez réessayer plus tard.');
    }
}

// Show success message
function legacyShowSuccessMessage() {
    const formWrapper = document.querySelector('.form-wrapper');
    
    formWrapper.innerHTML = `
        <div class="success-message" style="text-align: center; padding: var(--spacing-2xl); max-width: 700px; margin: 0 auto;">
            <div style="font-size: 5rem; color: var(--success-color); margin-bottom: var(--spacing-lg);">
                <i class="fas fa-check-circle"></i>
            </div>
            <h2 style="color: var(--text-dark); margin-bottom: var(--spacing-md); font-size: 2rem;">
                🎉 Félicitations ! Ton inscription a bien été effectuée !
            </h2>
            
            <div style="background: #fff3cd; border-left: 4px solid #ffc107; padding: 1.5rem; border-radius: 8px; margin: 2rem 0; text-align: left;">
                <h3 style="color: #856404; margin: 0 0 1rem 0; font-size: 1.2rem;">
                    <i class="fas fa-info-circle"></i> Prochaines étapes
                </h3>
                <ol style="color: #856404; margin: 0; padding-left: 1.5rem; line-height: 1.8;">
                    <li><strong>Ton dossier est en cours d'étude</strong> par notre équipe administrative</li>
                    <li><strong>Tu recevras un email de confirmation</strong> une fois ton inscription validée</li>
                    <li><strong>Cet email contiendra tes identifiants</strong> pour accéder à ton espace élève</li>
                    <li><strong>Tu pourras alors te connecter</strong> et commencer ta formation !</li>
                </ol>
            </div>
            
            <div style="background: #d1ecf1; border-left: 4px solid #0c5460; padding: 1rem; border-radius: 8px; margin: 1.5rem 0; text-align: left;">
                <p style="margin: 0; color: #0c5460; font-size: 1rem;">
                    <i class="fas fa-clock"></i> <strong>Délai de traitement :</strong> Nous étudions généralement les dossiers sous 24-48h. Tu seras notifié(e) par email dès que ton inscription sera validée.
                </p>
            </div>
            
            <p style="color: var(--text-light); font-size: 1rem; margin: 1.5rem 0;">
                <strong>Important :</strong> Tu ne pourras pas te connecter tant que ton inscription n'aura pas été validée par notre équipe. Vérifie régulièrement ta boîte mail (et tes spams) !
            </p>
            
            <div style="display: flex; gap: var(--spacing-md); justify-content: center; flex-wrap: wrap; margin-top: 2rem;">
                <a href="index.html" class="btn-primary">
                    <i class="fas fa-home"></i> Retour à l'accueil
                </a>
            </div>
        </div>
    `;
    
    // Scroll to top
    window.scrollTo({ top: 0, behavior: 'smooth' });
    
    // Confetti animation (optional)
    if (typeof confetti !== 'undefined') {
        confetti({
            particleCount: 100,
            spread: 70,
            origin: { y: 0.6 }
        });
    }
}

function showSuccessMessage(cashInstallment) {
    const formWrapper = document.querySelector('.form-wrapper');
    if (!formWrapper) return;

    if (cashInstallment && window.adminInscriptionMode) {
        formWrapper.innerHTML = '<section class="success-message" style="text-align:center;padding:var(--spacing-2xl)"><h2>Inscription enregistrée</h2><p id="adminCashSuccessSummary"></p><a href="admin-planning.html" class="btn-primary">Retour au planning</a></section>';
        const due = new Date(`${cashInstallment.second_due_on}T12:00:00Z`);
        const balance = adminCashEuro.format(cashInstallment.second_amount_cents / 100);
        const summary = formWrapper.querySelector('#adminCashSuccessSummary');
        summary.textContent = Number.isFinite(due.getTime())
            ? `Premier règlement enregistré. Deuxième échéance le ${adminCashDate.format(due)} · ${balance}.`
            : 'Premier règlement enregistré. Consulte l’échéancier depuis la fiche élève.';
        if (['cheque', 'virement'].includes(cashInstallment.payment_method)) {
            const accountingLink = document.createElement('a');
            accountingLink.href = 'admin-comptabilite.html#encaissements-a-verifier';
            accountingLink.textContent = 'Suivre le solde dans la comptabilité';
            summary.after(accountingLink);
        }
        window.scrollTo({ top: 0 });
        return;
    }

    formWrapper.innerHTML = `
        <section class="success-message" style="text-align:center;padding:var(--spacing-2xl);max-width:700px;margin:0 auto;">
            <div style="font-size:5rem;color:var(--success-color);margin-bottom:var(--spacing-lg);">
                <i class="fas fa-check-circle" aria-hidden="true"></i>
            </div>
            <h2 style="color:var(--text-dark);margin-bottom:var(--spacing-md);font-size:2rem;">Inscription enregistr&eacute;e</h2>
            <div style="background:#fff3cd;border-left:4px solid #ffc107;padding:1.5rem;border-radius:8px;margin:2rem 0;text-align:left;">
                <h3 style="color:#856404;margin:0 0 1rem;font-size:1.2rem;"><i class="fas fa-info-circle" aria-hidden="true"></i> Prochaines &eacute;tapes</h3>
                <ol style="color:#856404;margin:0;padding-left:1.5rem;line-height:1.8;">
                    <li>Notre &eacute;quipe &eacute;tudie ton dossier.</li>
                    <li>Tu recevras un e-mail d&egrave;s que ton inscription sera valid&eacute;e.</li>
                    <li>Tu pourras ensuite te connecter &agrave; ton espace &eacute;l&egrave;ve avec tes identifiants.</li>
                </ol>
            </div>
            <p style="color:var(--text-light);font-size:1rem;margin:1.5rem 0;">Le traitement prend g&eacute;n&eacute;ralement 24 &agrave; 48 h. Pense &agrave; v&eacute;rifier tes spams.</p>
            <a href="index.html" class="btn-primary"><i class="fas fa-home" aria-hidden="true"></i> Retour &agrave; l'accueil</a>
        </section>
    `;
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Email validation
function validateEmail(email) {
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return re.test(email);
}

// Phone validation
function validatePhone(phone) {
    const value = phone.trim();
    const digits = value.replace(/\D/g, '');
    return /^\+?[\d\s().-]+$/.test(value) && digits.length >= 10 && digits.length <= 15;
}

// Real-time validation
document.addEventListener('DOMContentLoaded', () => {
    const emailInput = document.getElementById('email');
    const phoneInput = document.getElementById('telephone');
    
    if (emailInput) {
        emailInput.addEventListener('blur', function() {
            if (this.value && !validateEmail(this.value)) {
                this.style.borderColor = 'red';
                showError(this, 'Email invalide');
            } else {
                this.style.borderColor = '';
                hideError(this);
            }
        });
    }
    
    if (phoneInput) {
        phoneInput.addEventListener('blur', function() {
            if (this.value && !validatePhone(this.value)) {
                this.style.borderColor = 'red';
                showError(this, 'Numéro de téléphone invalide');
            } else {
                this.style.borderColor = '';
                hideError(this);
            }
        });
    }
});

// Show error message
function showError(input, message) {
    hideError(input);
    const error = document.createElement('div');
    error.className = 'error-message';
    error.style.color = 'red';
    error.style.fontSize = '0.875rem';
    error.style.marginTop = '0.25rem';
    error.textContent = message;
    error.setAttribute('role', 'alert');
    input.setAttribute('aria-invalid', 'true');
    input.parentElement.appendChild(error);
}

// Hide error message
function hideError(input) {
    input.removeAttribute('aria-invalid');
    const error = input.parentElement.querySelector('.error-message');
    if (error) {
        error.remove();
    }
}

// Convert file to base64
function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

// Initialize file upload interactions
document.addEventListener('DOMContentLoaded', () => {
    const fileInputs = document.querySelectorAll('.file-input-hidden');
    
    fileInputs.forEach(input => {
        const uploadArea = input.nextElementSibling;
        
        // Handle file selection
        input.addEventListener('change', (e) => {
            let file = e.target.files[0];
            const fileNameDisplay = uploadArea.querySelector('.file-selected-name');
            const uploadText = uploadArea.querySelector('.file-upload-text');
            const uploadSubtext = uploadArea.querySelector('.file-upload-subtext');

            const message = registrationDocumentError(input);
            if (message) {
                input.value = '';
                file = null;
                showError(input, message);
            } else hideError(input);
            
            if (file) {
                uploadArea.classList.add('has-file');
                fileNameDisplay.textContent = '✓ ' + file.name;
                fileNameDisplay.style.display = 'block';
                uploadText.style.display = 'none';
                uploadSubtext.style.display = 'none';
            } else {
                uploadArea.classList.remove('has-file');
                fileNameDisplay.style.display = 'none';
                uploadText.style.display = 'block';
                uploadSubtext.style.display = 'block';
            }
        });
        
        // Drag and drop functionality
        uploadArea.addEventListener('dragover', (e) => {
            e.preventDefault();
            uploadArea.classList.add('dragover');
        });
        
        uploadArea.addEventListener('dragleave', () => {
            uploadArea.classList.remove('dragover');
        });
        
        uploadArea.addEventListener('drop', (e) => {
            e.preventDefault();
            uploadArea.classList.remove('dragover');
            if (e.dataTransfer.files.length > 1) {
                showError(input, 'Ajoute un seul fichier par document. Pour un recto-verso, rassemble les deux côtés dans un PDF ou une image.');
                return;
            }
            
            const files = e.dataTransfer.files;
            if (files.length > 0) {
                input.files = files;
                input.dispatchEvent(new Event('change'));
            }
        });
    });
});

// ===== STRIPE INTEGRATION =====

function prepareRegistrationPayment() {
    if (currentStep === registrationPaymentStep && !skipPack && !isFreeCodeSelected() && !registrationNeedsAgencyReview() && !window.adminInscriptionMode) {
        // Display errors in the payment step; submission also awaits this same request.
        initializeStripe().catch(() => {});
    }
}

function initializeStripe() {
    if (stripeInitialization) return stripeInitialization;
    const feedback = [document.getElementById('card-errors'), document.getElementById('installments-card-errors')];
    feedback.forEach(node => { if (node) node.textContent = 'Chargement du paiement sécurisé…'; });
    stripeInitialization = initializeStripeElements().then(() => {
        feedback.forEach(node => { if (node) node.textContent = ''; });
    }).catch(error => {
        stripeInitialization = null;
        feedback.forEach(node => { if (node) node.textContent = 'Le paiement sécurisé est indisponible. Vérifie ta connexion puis réessaie.'; });
        throw error;
    });
    return stripeInitialization;
}

async function initializeStripeElements() {
    try {
        // Local development must use the same secure Stripe configuration as production.
        // The legacy mock fields remain disabled so a test never looks like a real payment.
        const isLocalTest = false;

        if (isLocalTest) {
            // Champs pour paiement comptant
            const number = document.getElementById('card-number');
            const exp = document.getElementById('card-expiry');
            const cvc = document.getElementById('card-cvc');

            if (number) {
                number.innerHTML = '<input type="text" class="mock-card-input" placeholder="1234 1234 1234 1234" inputmode="numeric" autocomplete="cc-number">';
            }
            if (exp) {
                exp.innerHTML = '<input type="text" class="mock-card-input" placeholder="MM / AA" inputmode="numeric" autocomplete="cc-exp">';
            }
            if (cvc) {
                cvc.innerHTML = '<input type="text" class="mock-card-input" placeholder="CVC" inputmode="numeric" autocomplete="cc-csc">';
            }

            // Champs pour paiement en plusieurs fois
            const installmentsNumber = document.getElementById('installments-card-number');
            const installmentsExp = document.getElementById('installments-card-expiry');
            const installmentsCvc = document.getElementById('installments-card-cvc');

            if (installmentsNumber) {
                installmentsNumber.innerHTML = '<input type="text" class="mock-card-input" placeholder="1234 1234 1234 1234" inputmode="numeric" autocomplete="cc-number">';
            }
            if (installmentsExp) {
                installmentsExp.innerHTML = '<input type="text" class="mock-card-input" placeholder="MM / AA" inputmode="numeric" autocomplete="cc-exp">';
            }
            if (installmentsCvc) {
                installmentsCvc.innerHTML = '<input type="text" class="mock-card-input" placeholder="CVC" inputmode="numeric" autocomplete="cc-csc">';
            }

            console.log('Mode local détecté - Stripe désactivé, champs simulés créés');
            return;
        }

        const [response] = await Promise.all([
            fetch('/.netlify/functions/stripe-config'),
            window.ensureStripeSdk()
        ]);
        if (!response.ok) throw new Error('Configuration du paiement indisponible');
        const config = await response.json();
        
        if (!config.publishableKey) {
            throw new Error('Clé publique Stripe manquante');
        }
        
        stripePublishableKey = config.publishableKey;
        stripe = Stripe(stripePublishableKey);

        elements = stripe.elements();
        const baseStyle = {
            fontSize: '16px',
            color: '#1a1a1a',
            fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            '::placeholder': { color: '#a0a0a0' }
        };

        // Split card fields for compact Stripe-like layout - Paiement comptant
        cardNumberElement = elements.create('cardNumber', { style: { base: baseStyle } });
        cardExpiryElement = elements.create('cardExpiry', { style: { base: baseStyle } });
        cardCvcElement = elements.create('cardCvc', { style: { base: baseStyle } });

        cardNumberElement.mount('#card-number');
        cardExpiryElement.mount('#card-expiry');
        cardCvcElement.mount('#card-cvc');

        const onChange = (event) => {
            const displayError = document.getElementById('card-errors');
            displayError.textContent = event.error ? event.error.message : '';
        };
        cardNumberElement.on('change', onChange);
        cardExpiryElement.on('change', onChange);
        cardCvcElement.on('change', onChange);
        
        // Stripe n'autorise qu'un champ de chaque type par instance Elements.
        const installmentsElements = stripe.elements();
        window.installmentsCardNumberElement = installmentsElements.create('cardNumber', { style: { base: baseStyle } });
        window.installmentsCardExpiryElement = installmentsElements.create('cardExpiry', { style: { base: baseStyle } });
        window.installmentsCardCvcElement = installmentsElements.create('cardCvc', { style: { base: baseStyle } });

        window.installmentsCardNumberElement.mount('#installments-card-number');
        window.installmentsCardExpiryElement.mount('#installments-card-expiry');
        window.installmentsCardCvcElement.mount('#installments-card-cvc');

        const onChangeInstallments = (event) => {
            const displayError = document.getElementById('installments-card-errors');
            displayError.textContent = event.error ? event.error.message : '';
        };
        window.installmentsCardNumberElement.on('change', onChangeInstallments);
        window.installmentsCardExpiryElement.on('change', onChangeInstallments);
        window.installmentsCardCvcElement.on('change', onChangeInstallments);
        
        console.log('Stripe initialisé avec succès');
    } catch (error) {
        [cardNumberElement, cardExpiryElement, cardCvcElement, window.installmentsCardNumberElement,
            window.installmentsCardExpiryElement, window.installmentsCardCvcElement].forEach(field => {
            try { field?.destroy(); } catch (_) { /* A failed mount may already be destroyed. */ }
        });
        stripe = elements = cardNumberElement = cardExpiryElement = cardCvcElement = null;
        window.installmentsCardNumberElement = window.installmentsCardExpiryElement = window.installmentsCardCvcElement = null;
        console.error('Erreur initialisation Stripe:', error);
        throw error;
    }
}

function initializePaymentMethodSelection() {
    const paymentRadios = document.querySelectorAll('input[name="payment"]');
    const cardBlock = document.getElementById('cardPaymentBlock');
    
    paymentRadios.forEach(radio => {
        radio.addEventListener('change', () => {
            if (radio.value === 'card' && radio.checked) {
                cardBlock.classList.add('active');
            } else {
                cardBlock.classList.remove('active');
            }
        });
    });
    
    const cardRadio = document.getElementById('payment-card');
    if (cardRadio && cardRadio.checked) {
        cardBlock.classList.add('active');
    }
}

function getSelectedPurchaseDetails() {
    const selectedPack = document.querySelector('input[name="pack"]:checked');
    if (!selectedPack) {
        throw new Error('Choisis un forfait avant de payer.');
    }

    const packId = selectedPack.value;
    const title = selectedPack.closest('.pack-option')?.querySelector('h3')?.textContent?.trim() || packId;
    const customCount = adminCustomCourseCount(packId);
    const packLabel = customCount != null ? `${title} · ${customCount} cours`
        : isExpressSelected() ? `${title} - ${packHours[packId]} cours` : title;
    let hours = customCount ?? Number(packHours[packId] || 0);
    let transmission = 'manual';
    let amountEuros = Number(packPrices[packId] || 0);

    if (packId === 'code') {
        amountEuros = 0;
        transmission = 'none';
    } else if (packId === 'heures-conduite') {
        hours = Number(document.getElementById('nombreHeures')?.value || 0);
        transmission = document.querySelector('input[name="transmissionType"]:checked')?.value === 'auto'
            ? 'auto'
            : 'manual';
        const unitPrice = transmission === 'auto' ? 60 : 50;
        if (!Number.isInteger(hours) || hours < 1 || hours > 40) {
            throw new Error('Indique entre 1 et 40 cours de conduite.');
        }
        amountEuros = hours * unitPrice;
    } else if (['aac', 'supervisee', 'accelere'].includes(packId)) {
        transmission = document.querySelector('input[name="packTransmissionType"]:checked')?.value === 'auto'
            ? 'auto'
            : 'manual';
    } else if (packId === 'am' || packId === 'boite-auto' || packId.includes('-auto')) {
        transmission = 'auto';
    }

    if (!Number.isFinite(amountEuros) || (amountEuros <= 0 && packId !== 'code')) {
        throw new Error('Le tarif de ce forfait est indisponible. Recommence ou contacte l\'auto-ecole.');
    }

    const amountCents = registrationNeedsAgencyReview() && reviewedRegistrationPrice?.packId === packId
        && reviewedRegistrationPrice.hours === hours && reviewedRegistrationPrice.transmission === transmission
        ? reviewedRegistrationPrice.amountCents : Math.round(amountEuros * 100);

    return {
        packId,
        packLabel,
        hours,
        transmission,
        amountEuros: amountCents / 100,
        amountCents
    };
}

function showUpdatedProfessionalPrice(amountCents, purchase) {
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new Error('Le prix du forfait ne peut pas être vérifié. Réessaie.');
    reviewedRegistrationPrice = { ...purchase, amountCents };
    updateSummary();
    if (window.adminInscriptionMode) syncRegistrationContractFramework();
    alert(`Le prix TTC du forfait est désormais de ${formatRegistrationPrice(amountCents)}. Vérifie ce montant, puis confirme à nouveau la demande.`);
    if (!window.adminInscriptionMode) restoreRegistrationSubmitButton();
}

window.getSelectedPurchaseDetails = getSelectedPurchaseDetails;

function restoreRegistrationSubmitButton() {
    const submitButton = document.querySelector('button[type="submit"]');
    if (!submitButton) return;
    submitButton.disabled = false;
    const freeCode = isFreeCodeSelected() && !window.adminInscriptionMode;
    submitButton.innerHTML = '<i class="fas fa-check"></i> ' + (freeCode
        ? 'Finaliser mon inscription gratuite'
        : registrationNeedsAgencyReview() ? 'Transmettre ma demande sans paiement'
        : skipPack || window.adminInscriptionMode
            ? 'Finaliser l\'inscription sans paiement en ligne'
            : document.getElementById('payment-paypal')?.checked
                ? 'Continuer avec PayPal'
                : 'Commander avec obligation de paiement');
}

function storeAnalyticsPurchase(paymentResult) {
    if (!paymentResult?.stripe_payment_intent_id) return;

    const value = Number(paymentResult.amount_eur || 0);
    if (!Number.isFinite(value) || value <= 0) return;

    const payload = {
        transaction_id: String(paymentResult.stripe_payment_intent_id),
        value,
        currency: 'EUR',
        payment_type: paymentResult.installments_count ? 'installments' : 'card',
        installments_count: Number(paymentResult.installments_count || 0) || undefined,
        items: [{
            item_id: String(paymentResult.pack_id || 'registration'),
            item_name: String(paymentResult.pack_label || paymentResult.pack_id || 'Inscription'),
            price: value,
            quantity: 1
        }]
    };

    try {
        window.sessionStorage.setItem('aeb_pending_purchase', JSON.stringify(payload));
    } catch (error) {
        // The registration still succeeds if analytics storage is unavailable.
    }
}

async function processPublicRegistration(formData, documents) {
    const freeCode = isFreeCodeSelected();
    const framework = formData.contract_student_details?.contract_framework || registrationContractFramework();
    if (isDrivingRegistration() && (!framework?.purpose || !framework.payer || !framework.conclusion_mode)) {
        showRegistrationStep(1);
        validateContractRegistrationFields();
        restoreRegistrationSubmitButton();
        return false;
    }
    const review = registrationNeedsAgencyReview(framework);
    if (skipPack || freeCode || review) {
        try {
            if (review && !reviewRegistrationPriceBeforePayment(true)) return false;
            const purchase = review ? getSelectedPurchaseDetails() : null;
            if (purchase) {
                const packError = professionalPackError(purchase, framework);
                if (packError) throw new Error(packError);
            }
            const token = window.authSession?.getToken?.() || '';
            const response = await fetch('/.netlify/functions/create-registration-request', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {})
                },
                body: JSON.stringify({
                    ...formData,
                    ...window.registrationEmailProofPayload(),
                    documents,
                    cgvAccepted: document.getElementById('cgv')?.checked === true,
                    cgvVersion: '2026-11-21',
                    pack: purchase?.packId || (freeCode ? 'code' : null),
                    packLabel: purchase?.packLabel || (freeCode ? 'Code seulement' : null),
                    ...(purchase ? { contract_review: true, hours: purchase.hours, transmission: purchase.transmission, expected_amount_cents: purchase.amountCents } : {}),
                    ...(purchase && isExpressSelected() ? {
                        expressRequest: new URLSearchParams(location.search).get('expressRequest'),
                        expressToken: new URLSearchParams(location.search).get('expressToken')
                    } : {})
                })
            });
            const result = await response.json().catch(() => ({}));
            if (window.handleRegistrationEmailResponse(result)) return false;
            if (purchase && result.error === 'REGISTRATION_PRICE_CHANGED') {
                showUpdatedProfessionalPrice(result.amount_cents, purchase);
                return false;
            }
            if (!response.ok || !result.ok) {
                throw new Error(result.error === 'ACCOUNT_EXISTS'
                    ? 'Un compte existe deja avec cette adresse e-mail.'
                    : result.error === 'INVALID_NEPH'
                        ? 'Indique ton numéro NEPH : il doit contenir exactement 12 chiffres.'
                    : result.error === 'REGISTRATION_ALREADY_PENDING'
                        ? 'Une demande est deja en attente pour cette adresse e-mail.'
                        : result.message || 'La demande d\'inscription n\'a pas pu etre enregistree.');
            }
            window.registrationDraft?.clear();
            window.location.replace(review ? 'inscription-success.html?contrat=en-attente' : freeCode
                ? 'inscription-success.html?pack=code'
                : 'inscription-success.html');
            return true;
        } catch (error) {
            console.error('Registration request:', error);
            alert(error.message || 'La demande d\'inscription n\'a pas pu etre enregistree.');
            restoreRegistrationSubmitButton();
            return false;
        }
    }

    if (!reviewRegistrationPriceBeforePayment()) return false;

    const paymentMethod = document.querySelector('input[name="payment"]:checked')?.value;
    if (paymentMethod === 'paypal') {
        try {
            if (!window.preparePayPalRegistration) throw new Error('PayPal est momentanément indisponible.');
            await window.preparePayPalRegistration(formData, documents, getSelectedPurchaseDetails());
            restoreRegistrationSubmitButton();
            return false;
        } catch (error) {
            alert(error.message || 'Le Paiement en 4X PayPal est indisponible pour cet achat.');
            restoreRegistrationSubmitButton();
            return false;
        }
    }
    if (paymentMethod === 'card' || paymentMethod === 'installments') {
        try {
            await initializeStripe();
        } catch (error) {
            alert('Le paiement sécurisé est momentanément indisponible. Vérifie ta connexion puis réessaie.');
            restoreRegistrationSubmitButton();
            return false;
        }
        if (!reviewRegistrationPriceBeforePayment()) return false;
    }
    if (paymentMethod === 'card') {
        if (!document.getElementById('cardholderName')?.value?.trim()) {
            alert('Merci de renseigner le nom du titulaire de la carte.');
            restoreRegistrationSubmitButton();
            return false;
        }
        if (!stripe || !elements || !cardNumberElement) {
            alert('Le paiement securise est momentanement indisponible. Contacte l\'auto-ecole au 04 91 53 36 98.');
            restoreRegistrationSubmitButton();
            return false;
        }
    } else if (paymentMethod === 'installments') {
        const count = Number.parseInt(document.getElementById('installmentsCount')?.value || '', 10);
        if (count !== 2) {
            alert('Le paiement Stripe en plusieurs fois est disponible en 2 echeances.');
            restoreRegistrationSubmitButton();
            return false;
        }
        if (!document.getElementById('installmentsMandate')?.checked) {
            alert('Merci de confirmer l autorisation de prelevement des echeances suivantes.');
            restoreRegistrationSubmitButton();
            return false;
        }
        if (!document.getElementById('installmentsCardholderName')?.value?.trim()) {
            alert('Merci de renseigner le nom du titulaire de la carte.');
            restoreRegistrationSubmitButton();
            return false;
        }
        if (!stripe || !elements || !window.installmentsCardNumberElement) {
            alert('Le paiement securise est momentanement indisponible. Contacte l\'auto-ecole au 04 91 53 36 98.');
            restoreRegistrationSubmitButton();
            return false;
        }
    } else {
        alert('Choisis un mode de paiement.');
        restoreRegistrationSubmitButton();
        return false;
    }

    let paymentResult = null;
    try {
        paymentResult = paymentMethod === 'installments'
            ? await window.processStripeInstallmentsPayment(formData, documents)
            : await processStripePayment(formData, documents);
    } catch (error) {
        console.error('Public registration payment:', error);
        alert(error.message || 'Le paiement n\'a pas pu etre finalise.');
        restoreRegistrationSubmitButton();
        return false;
    }

    if (!paymentResult) {
        restoreRegistrationSubmitButton();
        return false;
    }
    storeAnalyticsPurchase(paymentResult);
    if (!window.adminInscriptionMode) window.registrationDraft?.clear();
    window.location.replace('inscription-success.html');
    return true;
}

function reviewRegistrationPriceBeforePayment(contractReview = false) {
    const packId = document.querySelector('input[name="pack"]:checked')?.value;
    if (!refreshSeasonalRegistrationPrices().has(packId)) return true;
    if (contractReview && window.adminInscriptionMode) syncRegistrationContractFramework();
    alert(contractReview ? 'Le tarif du forfait a changé. Vérifie le nouveau total affiché, puis confirme à nouveau la demande.'
        : 'Le tarif du forfait a changé. Vérifie le nouveau total affiché, puis confirme à nouveau le paiement.');
    if (!window.adminInscriptionMode) restoreRegistrationSubmitButton();
    return false;
}


// Kept in memory only; the server binds this short-lived authorization to email and password.
window.registrationEmailProofPayload = () => ({
    ...(window.registrationEmailLink ? {registration_email_link:window.registrationEmailLink} : {}),
    ...(window.registrationEmailAuthorization ? {registration_email_authorization:window.registrationEmailAuthorization} : {}),
    ...(window.registrationEmailChallenge ? {email_verification:{challenge_id:window.registrationEmailChallenge,code:document.getElementById('registrationEmailCode')?.value || ''}} : {})
});
window.handleRegistrationEmailResponse = result => {
            if (result.registration_email_authorization) window.registrationEmailAuthorization = result.registration_email_authorization;
            if (result.verification_required === true) {
                window.registrationEmailChallenge = result.challenge_id;
                let group = document.getElementById('registrationEmailVerification');
                if (!group) {
                    group = document.createElement('div');
                    group.id = 'registrationEmailVerification';
                    group.className = 'form-group';
                    group.innerHTML = '<label for="registrationEmailCode">Code reçu par e-mail</label><p>Saisis le code reçu ou utilise le lien personnel du dernier e-mail pour reprendre le formulaire. Les renvois sont limités ; vérifie les spams si nécessaire.</p><input id="registrationEmailCode" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" aria-label="Code reçu par e-mail"><button type="button" id="registrationEmailResend">Renvoyer le code</button>';
                    const button = document.querySelector('#submitBtn') || document.querySelector('button[type="submit"]');
                    button.parentNode.insertBefore(group, button);
                    group.querySelector('#registrationEmailResend').addEventListener('click', () => {
                        window.registrationEmailChallenge = '';
                        window.registrationEmailLink = '';
                        group.querySelector('input').value = '';
                        group.remove();
                        restoreRegistrationSubmitButton();
                        alert('Clique à nouveau sur Confirmer pour demander un nouveau code.');
                    });
                }
                restoreRegistrationSubmitButton();
                document.getElementById('registrationEmailCode').focus();
                return true;
            }
            if (result.error === 'EMAIL_VERIFICATION_REQUIRED') {
                window.registrationEmailLink = '';
                restoreRegistrationSubmitButton();
                document.getElementById('registrationEmailCode')?.focus();
                alert('Le code est invalide ou expiré. Vérifie les six chiffres ou demande un nouveau code.');
                return true;
            }

    return false;
};

async function processStripePayment(formData, documents = {}) {
    const feedback = document.getElementById('paymentFeedback');
    const submitButton = document.querySelector('button[type="submit"]');
    const originalButtonText = submitButton.innerHTML;
    
    feedback.className = 'payment-feedback processing';
    feedback.textContent = 'Traitement du paiement en cours...';
    submitButton.disabled = true;
    submitButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Paiement en cours...';
    
    try {
        const selectedPack = document.querySelector('input[name="pack"]:checked');
        const packName = selectedPack.value;
        const purchase = getSelectedPurchaseDetails();
        
        const packPrice = packPrices[packName];

        let hoursForPayment = packHours[packName] || 0;
        let transmissionForPayment = packName.includes('-auto') || packName === 'boite-auto' || packName === 'am' ? 'auto' : 'manual';

        if (packName === 'heures-conduite') {
            const nombreHeures = document.getElementById('nombreHeures');
            const transmissionType = document.querySelector('input[name="transmissionType"]:checked');
            hoursForPayment = parseInt(nombreHeures?.value || '0', 10);
            transmissionForPayment = transmissionType?.value === 'auto' ? 'auto' : 'manual';
        } else if (['aac', 'supervisee', 'accelere'].includes(packName)) {
            const packTransmission = document.querySelector('input[name="packTransmissionType"]:checked');
            transmissionForPayment = packTransmission?.value === 'auto' ? 'auto' : 'manual';
        }
        
        const amountInCents = packPrice * 100;
        
        const paymentIntentResponse = await fetch('/.netlify/functions/create-payment-intent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                source: 'registration',
                ...window.registrationEmailProofPayload(),
                expressRequest: new URLSearchParams(window.location.search).get('expressRequest'),
                expressToken: new URLSearchParams(window.location.search).get('expressToken'),
                cgvAccepted: document.getElementById('cgv')?.checked === true,
                cgvVersion: '2026-11-21',
                amount: purchase.amountCents,
                currency: 'eur',
                packId: purchase.packId,
                packLabel: purchase.packLabel,
                hours: purchase.hours,
                transmission: purchase.transmission,
                customerEmail: formData.email,
                description: `Inscription Auto-Ecole - ${purchase.packLabel}`,
                registration: {
                    commercial_consent: formData.commercial_consent,
                    commercial_notice_version: formData.commercial_notice_version,
                    prenom: formData.prenom,
                    nom: formData.nom,
                    email: formData.email,
                    telephone: formData.telephone,
                    password: formData.password,
                    dateNaissance: formData.dateNaissance,
                    genre: formData.genre,
                    adresse: formData.adresse,
                    codePostal: formData.codePostal,
                    ville: formData.ville,
                    numeroNeph: formData.numeroNeph,
                    codeObtained: formData.codeObtained,
                    contract_student_details: getContractRegistrationDetails(formData),
                    ...getRegistrationDiscoveryData(formData),
                    referralCode: window.referralCode || null,
                    documents
                }
            })
        });
        
        const paymentResult = await paymentIntentResponse.json();
        if (window.handleRegistrationEmailResponse(paymentResult)) return null;
        const { clientSecret, message, error: paymentErrorCode } = paymentResult;
        
        if (!clientSecret) {
            const failure = new Error(message || 'Impossible de créer le paiement');
            failure.code = paymentErrorCode;
            throw failure;
        }
        
        const cardholderName = document.getElementById('cardholderName').value.trim();
        
        const { error: stripeError, paymentIntent } = await stripe.confirmCardPayment(clientSecret, {
            payment_method: {
                card: cardNumberElement,
                billing_details: {
                    name: cardholderName || `${formData.prenom} ${formData.nom}`,
                    email: formData.email,
                    phone: formData.telephone,
                    address: {
                        line1: formData.adresse,
                        postal_code: formData.codePostal,
                        city: formData.ville,
                        country: 'FR'
                    }
                }
            }
        });
        
        if (stripeError) {
            throw new Error(stripeError.message);
        }
        
        if (paymentIntent.status === 'succeeded') {
            feedback.className = 'payment-feedback success';
            feedback.textContent = '✓ Paiement réussi ! Finalisation de ton inscription...';
            return {
                stripe_payment_intent_id: paymentIntent.id,
                amount_eur: purchase.amountEuros,
                pack_id: purchase.packId,
                pack_label: purchase.packLabel
            };
        } else {
            throw new Error('Le paiement n\'a pas abouti. Statut: ' + paymentIntent.status);
        }
    } catch (error) {
        console.error('Erreur paiement Stripe:', error);
        feedback.className = 'payment-feedback error';
        feedback.textContent = '✗ ' + (error.message || 'Erreur lors du paiement');
        if (error.code === 'REGISTRATION_ALREADY_STARTED') window.appendRegistrationRecoveryLink(feedback);
        submitButton.disabled = false;
        submitButton.innerHTML = originalButtonText;
        return null;
    }
}

// Toggle heures de conduite configuration section
function toggleHeuresConduiteConfig() {
    const selectedPack = document.querySelector('input[name="pack"]:checked');
    const heuresConfig = document.getElementById('heuresConduiteConfig');
    
    if (!preselectedRegistrationPack && selectedPack && selectedPack.value === 'heures-conduite') {
        heuresConfig.style.display = 'block';
    } else {
        heuresConfig.style.display = 'none';
    }
}

// Toggle transmission type section for packs that need it
function toggleTransmissionTypeSection() {
    const selectedPack = document.querySelector('input[name="pack"]:checked');
    const transmissionSection = document.getElementById('transmissionTypeSection');
    
    // Packs qui nécessitent un choix BM/BA
    const packsNeedingChoice = ['aac', 'supervisee', 'accelere'];
    
    if (!preselectedRegistrationPack && selectedPack && packsNeedingChoice.includes(selectedPack.value)) {
        transmissionSection.style.display = 'block';
    } else {
        transmissionSection.style.display = 'none';
    }
}

// Update heures restantes
function updateHeuresRestantes() {
    const seancesInput = document.getElementById('seancesEffectuees');
    const heuresRestantesDisplay = document.getElementById('heuresRestantesDisplay');
    const heuresRestantesValue = document.getElementById('heuresRestantesValue');
    
    if (!seancesInput || !window.adminInscriptionMode) {
        if (heuresRestantesDisplay) heuresRestantesDisplay.style.display = 'none';
        return;
    }
    
    // Get selected pack
    const selectedPack = document.querySelector('input[name="pack"]:checked');
    if (!selectedPack) {
        heuresRestantesDisplay.style.display = 'none';
        return;
    }
    
    let heuresIncluses = 0;
    
    // For heures-conduite pack, get from nombreHeures input
    if (selectedPack.value === 'heures-conduite') {
        const nombreHeuresInput = document.getElementById('nombreHeures');
        heuresIncluses = parseInt(nombreHeuresInput?.value) || 0;
    } else {
        // For other packs, get from packHours
        try { heuresIncluses = adminCustomCourseCount(selectedPack.value) ?? (packHours[selectedPack.value] || 0); }
        catch { heuresIncluses = 0; }
    }
    
    const seancesEffectuees = parseInt(seancesInput.value) || 0;
    const heuresEffectuees = seancesEffectuees;
    const heuresRestantes = Math.max(0, heuresIncluses - heuresEffectuees);
    
    if (heuresIncluses > 0) {
        heuresRestantesDisplay.style.display = 'block';
        heuresRestantesValue.textContent = heuresRestantes + ' cours';
    } else {
        heuresRestantesDisplay.style.display = 'none';
    }
    
    if (selectedPack.value === 'heures-conduite') {
        updateHeuresPrice();
    }
}

// Update cours de conduite price
function updateHeuresPrice() {
    const transmissionInput = document.querySelector('input[name="transmissionType"]:checked');
    const nombreHeuresInput = document.getElementById('nombreHeures');
    const totalPriceEl = document.getElementById('heuresConduiteTotalPrice');
    const packPriceEl = document.getElementById('heures-conduite-price');
    
    if (!transmissionInput || !nombreHeuresInput) {
        totalPriceEl.textContent = '0€';
        return;
    }
    
    const quantity = Number(nombreHeuresInput.value || 0);
    const hours = Number.isInteger(quantity) && quantity >= 1 && quantity <= 40 ? quantity : 0;
    
    const pricePerHour = parseInt(transmissionInput.dataset.price) || 0;
    const totalPrice = hours * pricePerHour;
    
    totalPriceEl.textContent = totalPrice + '€';
    
    // Update pack price in the selection
    if (hours > 0 && pricePerHour > 0) {
        packPriceEl.textContent = totalPrice + '€';
        packPrices['heures-conduite'] = totalPrice;
    } else {
        packPriceEl.textContent = '-';
        packPrices['heures-conduite'] = 0;
    }
    
    // Update summary if this pack is selected
    const selectedPack = document.querySelector('input[name="pack"]:checked');
    if (selectedPack && selectedPack.value === 'heures-conduite') {
        updateSummary();
        if (window.adminInscriptionMode && selfFundedProfessionalRegistration()) syncRegistrationContractFramework();
    }
}

// Afficher un message de bienvenue pour le parrainage
function normalizeRegistrationReferralCode(value) {
    const text = String(value || '').trim().toUpperCase();
    const modern = /^BRET\s*-?\s*([A-F0-9]{8})$/.exec(text);
    if (modern) return `BRET-${modern[1]}`;
    return /^[A-Z0-9]{1,16}$/.test(text) ? text : null;
}

function showReferralWelcome(code) {
    code = normalizeRegistrationReferralCode(code);
    if (!code) return;
    const step1 = document.getElementById('step1');
    if (!step1) return;
    
    const welcomeMessage = document.createElement('div');
    welcomeMessage.style.cssText = `
        background: linear-gradient(135deg, #f5f5f7 0%, #fff 100%);
        border: 2px solid rgba(28,28,36,0.2);
        border-radius: 12px;
        padding: 1.5rem;
        margin-bottom: 2rem;
        text-align: center;
    `;
    welcomeMessage.innerHTML = `
        <div style="font-size: 2rem; margin-bottom: 0.5rem;">🎁</div>
        <h3 style="color: var(--primary-color); margin-bottom: 0.5rem;">Bienvenue !</h3>
        <p style="color: #666; margin: 0;">
            Tu as été parrainé avec le code <strong data-referral-code></strong><br>
            Ton parrain recevra 1h de conduite gratuite dès que tu auras payé ton forfait !
        </p>
    `;
    
    welcomeMessage.querySelector('[data-referral-code]').textContent = code;
    step1.insertBefore(welcomeMessage, step1.firstChild);
}

// Traiter le parrainage après paiement validé
// Paid referral credits and confirmations are handled exclusively by the server.
window.appendRegistrationRecoveryLink = function (element) {
    if (!element || element.querySelector('[data-registration-recovery]')) return;
    const link = document.createElement('a');
    link.href = 'reset-password.html';
    link.dataset.registrationRecovery = 'true';
    link.textContent = ' Reprendre mon inscription par e-mail';
    element.appendChild(link);
};

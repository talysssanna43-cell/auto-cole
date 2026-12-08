(function () {
    'use strict';

    const CARD_SELECTOR = '.pricing-card, .home-tarif-card, .code-pack-card, .pack-option';
    const DETAIL_SELECTOR = '.features-title, .features-list, .eco-pack-condition, .home-features-title, .home-tarif-features, .code-pack-list, .code-pack-note, .pack-features';
    const CTA_SELECTOR = '.card-cta, .home-card-cta, .btn-block, .mobile-pack-select';
    const PRICE_SELECTOR = '.price-display, .home-price-display, .code-pack-price, .inscription-price-display';
    const mobileQuery = window.matchMedia('(max-width: 760px)');
    let lastTrigger = null;

    function withoutIds(root) {
        if (root.removeAttribute) root.removeAttribute('id');
        root.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
        return root;
    }

    function textFrom(card, selector) {
        return String(card.querySelector(selector)?.textContent || '').replace(/\s+/g, ' ').trim();
    }

    function cloneInto(target, source) {
        if (!source) return;
        target.appendChild(withoutIds(source.cloneNode(true)));
    }

    function currentPackInput(card) {
        const selectedPackId = card.querySelector('.inscription-hours-option.selected')?.dataset.packId;
        if (selectedPackId) return card.querySelector(`#pack-${CSS.escape(selectedPackId)}`);
        return card.querySelector('input[name="pack"]:checked, input[name="pack"]');
    }

    function refreshSelectionButtons() {
        document.querySelectorAll('.pack-option .mobile-pack-select').forEach((button) => {
            const card = button.closest('.pack-option');
            const selected = Boolean(card?.querySelector('input[name="pack"]:checked'));
            button.classList.toggle('is-selected', selected);
            button.textContent = selected ? 'Pack sélectionné' : 'Choisir ce pack';
            button.setAttribute('aria-pressed', selected ? 'true' : 'false');
        });
    }

    function selectPack(card) {
        const input = currentPackInput(card);
        if (!input) return;
        input.checked = true;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        refreshSelectionButtons();
    }

    function ensureModal() {
        let modal = document.getElementById('mobilePackModal');
        if (modal) return modal;
        modal = document.createElement('div');
        modal.id = 'mobilePackModal';
        modal.className = 'mobile-pack-modal';
        modal.setAttribute('aria-hidden', 'true');
        modal.innerHTML = `
            <section class="mobile-pack-modal__sheet" role="dialog" aria-modal="true" aria-labelledby="mobilePackModalTitle">
                <header class="mobile-pack-modal__header">
                    <h2 id="mobilePackModalTitle"></h2>
                    <p class="mobile-pack-modal__subtitle"></p>
                    <button type="button" class="mobile-pack-modal__close-icon" aria-label="Fermer le contenu du pack">&times;</button>
                </header>
                <div class="mobile-pack-modal__body">
                    <div class="mobile-pack-modal__price"></div>
                    <div class="mobile-pack-modal__details"></div>
                </div>
                <div class="mobile-pack-modal__cta">
                    <div data-mobile-pack-cta></div>
                    <button type="button" class="mobile-pack-modal__dismiss">Fermer</button>
                </div>
            </section>`;
        document.body.appendChild(modal);
        modal.addEventListener('click', (event) => {
            if (event.target === modal || event.target.closest('.mobile-pack-modal__close-icon, .mobile-pack-modal__dismiss')) closeModal();
        });
        return modal;
    }

    function openModal(card, trigger) {
        if (!mobileQuery.matches) return;
        const modal = ensureModal();
        const title = textFrom(card, '.card-header h3, .home-card-header h3, .code-pack-title h3, h3') || 'Contenu du pack';
        const subtitle = textFrom(card, '.card-subtitle, .home-card-subtitle, .code-pack-title p');
        modal.querySelector('#mobilePackModalTitle').textContent = title;
        const subtitleNode = modal.querySelector('.mobile-pack-modal__subtitle');
        subtitleNode.textContent = subtitle;
        subtitleNode.hidden = !subtitle;

        const priceTarget = modal.querySelector('.mobile-pack-modal__price');
        const detailsTarget = modal.querySelector('.mobile-pack-modal__details');
        const ctaTarget = modal.querySelector('[data-mobile-pack-cta]');
        priceTarget.replaceChildren();
        detailsTarget.replaceChildren();
        ctaTarget.replaceChildren();
        cloneInto(priceTarget, card.querySelector(PRICE_SELECTOR));
        card.querySelectorAll(DETAIL_SELECTOR).forEach((node) => cloneInto(detailsTarget, node));
        cloneInto(ctaTarget, card.querySelector(CTA_SELECTOR));
        const modalSelect = ctaTarget.querySelector('.mobile-pack-select');
        if (modalSelect) {
            modalSelect.addEventListener('click', () => {
                selectPack(card);
                closeModal();
            });
        }

        lastTrigger = trigger;
        modal.classList.add('is-open');
        modal.setAttribute('aria-hidden', 'false');
        document.body.classList.add('mobile-pack-modal-open');
        modal.querySelector('.mobile-pack-modal__close-icon').focus();
    }

    function closeModal() {
        const modal = document.getElementById('mobilePackModal');
        if (!modal?.classList.contains('is-open')) return;
        modal.classList.remove('is-open');
        modal.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('mobile-pack-modal-open');
        lastTrigger?.focus();
        lastTrigger = null;
    }

    function enhanceCard(card) {
        if (card.querySelector('.eco-pack-details')) return;
        if (card.dataset.mobilePackReady === 'true') return;
        const details = Array.from(card.querySelectorAll(DETAIL_SELECTOR));
        if (!details.length) return;
        card.dataset.mobilePackReady = 'true';
        card.classList.add('mobile-pack-card');
        details.forEach((node) => node.classList.add('mobile-pack-detail-source'));
        card.querySelectorAll('.card-subtitle, .home-card-subtitle').forEach((subtitle) => {
            if (/^code\s*\+/i.test(textFrom(card, subtitle.matches('.home-card-subtitle') ? '.home-card-subtitle' : '.card-subtitle'))) {
                subtitle.classList.add('desktop-pack-redundant');
            }
        });

        if (card.matches('.pack-option')) {
            const selectButton = document.createElement('button');
            selectButton.type = 'button';
            selectButton.className = 'mobile-pack-select';
            selectButton.addEventListener('click', () => selectPack(card));
            card.appendChild(selectButton);
        }

        const title = textFrom(card, '.card-header h3, .home-card-header h3, .code-pack-title h3, h3') || 'ce pack';
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'mobile-pack-details-trigger';
        trigger.textContent = 'Consulter le contenu du pack';
        trigger.setAttribute('aria-label', `Consulter le contenu du pack ${title}`);
        trigger.addEventListener('click', () => openModal(card, trigger));
        const cta = card.querySelector(CTA_SELECTOR);
        (cta || card.lastElementChild)?.insertAdjacentElement('afterend', trigger);
        if (!trigger.isConnected) card.appendChild(trigger);
    }

    function init() {
        document.querySelectorAll(CARD_SELECTOR).forEach(enhanceCard);
        ensureModal();
        refreshSelectionButtons();
    }

    document.addEventListener('change', (event) => {
        if (event.target.matches('input[name="pack"]')) refreshSelectionButtons();
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeModal();
    });
    mobileQuery.addEventListener?.('change', (event) => {
        if (!event.matches) closeModal();
    });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();

(() => {
    'use strict';

    const view = document.body.dataset.insuranceView;
    const configs = {
        partner: { panel: 'insuranceReferralPanel', prefix: 'insuranceReferral', result: 'referrals', empty: 'Aucun client recommandé pour le moment.' },
        admin: { panel: 'insuranceOutboundPanel', prefix: 'insuranceOutbound', action: 'requests', result: 'requests', empty: 'Aucune demande d’assurance transmise pour le moment.' },
        'admin-contact': { panel: 'insuranceReferralAdminPanel', prefix: 'insuranceReferralAdmin', action: 'referrals', result: 'referrals', empty: 'Aucun client orienté par un assureur pour le moment.' }
    };
    const config = configs[view];
    if (!config) return;
    const query = new URLSearchParams(location.search);
    const preview = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
        && query.get('apercu') === '1' && (view !== 'admin-contact' || query.get('assurance') === '1');
    const byId = id => document.getElementById(id);
    const panel = byId(config.panel);
    const status = byId(`${config.prefix}Status`);
    const list = byId(`${config.prefix}List`);
    const more = byId(`${config.prefix}More`);
    const currency = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 });
    const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Paris' });
    const nameList = new Intl.ListFormat('fr-FR');
    const readFailure = 'L’historique est temporairement indisponible.';
    let sessionToken = '';
    let page = 0;
    const rows = new Map();

    function node(tag, text, className) {
        const item = document.createElement(tag);
        if (text != null) item.textContent = text;
        if (className) item.className = className;
        return item;
    }

    function setStatus(target, message, isError = false) {
        target.textContent = message;
        target.classList.toggle('pp-error', isError);
        target.hidden = !message;
    }

    function dateLabel(value) {
        const date = new Date(value);
        return Number.isFinite(+date) ? dateFormat.format(date) : '';
    }

    async function request({ body, pageNumber = 0 } = {}) {
        if (preview) return previewReply(body);
        if (!sessionToken || window.authSession?.getToken?.() !== sessionToken) throw Error('AUTH_REQUIRED');
        const params = new URLSearchParams({ page: String(pageNumber) });
        if (config.action) params.set('action', config.action);
        const headers = { Authorization: `Bearer ${sessionToken}` };
        if (body) headers['Content-Type'] = 'application/json';
        const response = await fetch(`/.netlify/functions/insurance-partner-exchange?${params}`, {
            method: body ? 'POST' : 'GET', cache: 'no-store', headers,
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        const result = await response.json().catch(() => ({}));
        if (window.authSession?.getToken?.() !== sessionToken || response.status === 401) throw Error('AUTH_REQUIRED');
        if (!response.ok || !result.ok) throw Error(result.error || 'UNAVAILABLE');
        return result;
    }

    function entryName(person) {
        return [person.first_name, person.last_name].filter(Boolean).join(' ');
    }

    function contactLine(person) {
        const contact = node('p', null, 'insurance-contact-line');
        for (const value of [person.email, person.telephone]) if (value) contact.append(node('span', value));
        return contact;
    }

    function referralEntry(row) {
        const item = node('article', null, 'insurance-entry');
        const content = node('div');
        content.append(node('strong', entryName(row)),
            node('small', [row.organization_name, row.pack_label, dateLabel(row.created_at)].filter(Boolean).join(' · ')),
            contactLine(row));
        if (view === 'admin-contact') {
            const statuses = { nouveau: 'Nouveau', en_cours: 'Vu', resolu: 'Contacté' };
            if (statuses[row.status]) content.append(node('small', statuses[row.status]));
        }
        item.append(content);
        return item;
    }

    function outboundEntry(row) {
        const item = node('details', null, 'insurance-entry insurance-details');
        const summary = node('summary');
        const vehicle = row.vehicle || {};
        const student = row.student || {};
        const car = [vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' ');
        summary.append(node('strong', entryName(student)), node('small', [car, dateLabel(row.created_at)].filter(Boolean).join(' · ')));
        const names = nameList.format((row.partners || []).map(partner => partner.name));
        item.append(summary, contactLine(student), node('p', names ? `Demande transmise à ${names}.` : 'Destinataires indisponibles.'));
        return item;
    }

    function renderRows() {
        const render = view === 'admin' ? outboundEntry : referralEntry;
        list.replaceChildren(...Array.from(rows.values(), render));
        setStatus(status, rows.size ? '' : config.empty);
    }

    function loadPage(data, reset = false) {
        if (view === 'partner' && !data.authorized) {
            panel.hidden = true;
            rows.clear();
            list.replaceChildren();
            return;
        }
        if (reset) rows.clear();
        for (const row of data[config.result] || []) rows.set(row.id, row);
        panel.hidden = false;
        more.hidden = !data.has_more;
        renderRows();
        if (reset && location.hash === `#${panel.id}`) panel.scrollIntoView({ block: 'start' });
    }

    function bindReferralForm(offers) {
        const open = byId('insuranceReferralOpen');
        const dialog = byId('insuranceReferralDialog');
        const form = byId('insuranceReferralForm');
        const fields = form.elements;
        const submit = form.querySelector('button[type="submit"]');
        const feedback = byId('insuranceReferralFeedback');
        let requestId = '';
        if (preview) fields.email.placeholder = 'client@example.test';
        for (const offer of offers) {
            const amount = Number.isFinite(offer.price) ? ` · ${currency.format(offer.price)}` : '';
            const option = node('option', `${offer.label}${amount}`);
            option.value = offer.id;
            fields.pack_id.add(option);
        }
        if (!offers.length) {
            open.disabled = true;
            setStatus(status, 'Aucun forfait disponible pour le moment.');
            return;
        }
        open.addEventListener('click', () => {
            if (!requestId) requestId = crypto.randomUUID();
            if (!dialog.open) dialog.showModal();
        });
        byId('insuranceReferralClose').addEventListener('click', () => dialog.close());
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (submit.disabled || !fields.sharing_consent.checked) return;
            const data = new FormData(form);
            const body = Object.fromEntries(['first_name', 'last_name', 'email', 'telephone', 'pack_id'].map(key => [key, data.get(key)]));
            submit.disabled = open.disabled = true;
            setStatus(feedback, 'Transmission en cours…');
            try {
                const result = await request({ body: { ...body, action: 'refer_client', request_id: requestId, sharing_consent: true } });
                rows.delete(result.referral.id);
                const previous = [...rows];
                rows.clear();
                rows.set(result.referral.id, result.referral);
                for (const [key, row] of previous) rows.set(key, row);
                renderRows();
                form.reset();
                setStatus(feedback, '');
                requestId = '';
                dialog.close();
                setStatus(status, 'Recommandation transmise à Breteuil.');
            } catch (error) {
                const invalid = /^INVALID_|CONSENT_REQUIRED/.test(error.message);
                setStatus(feedback, invalid ? 'Vérifiez les coordonnées, le forfait et l’accord du client.'
                    : 'La recommandation n’a pas été confirmée. Réessayez dans un moment.', true);
            } finally {
                submit.disabled = open.disabled = false;
            }
        });
    }

    const demoInsurers = ['ASSU 2000 Marseille Baille', 'Arthur Assurances Rome'];
    const demoPartner = query.get('assureur') === 'arthur' ? 1 : 0;
    const demoOffers = [
        { id: 'tarif-chill-auto-10', label: 'Chill boîte automatique · 10 cours', price: 535 },
        { id: 'tarif-premium-auto-10', label: 'Premium boîte automatique · 10 cours', price: 595 }
    ];
    const demoReferrals = [
        { id: 'demo-1', first_name: 'Lina', last_name: 'Exemple', email: 'lina@example.test', telephone: '0600000001',
            pack_label: demoOffers[0].label, organization_name: demoInsurers[0], status: 'nouveau', created_at: new Date().toISOString() },
        { id: 'demo-2', first_name: 'Eliott', last_name: 'Exemple', email: 'eliott@example.test', telephone: '0600000002',
            pack_label: demoOffers[1].label, organization_name: demoInsurers[1], status: 'en_cours', created_at: new Date().toISOString() }
    ];

    function previewReply(body) {
        if (view === 'admin') return { ok: true, has_more: false, requests: [{ id: 'demo-auto', created_at: new Date().toISOString(),
            student: { first_name: 'Camille', last_name: 'Exemple', email: 'camille@example.test', telephone: '0600000000' },
            vehicle: { make: 'Renault', model: 'Clio', year: 2022 }, partners: demoInsurers.map(name => ({ name })) }] };
        if (view === 'admin-contact') return { ok: true, referrals: demoReferrals, has_more: false };
        if (body) {
            const offer = demoOffers.find(item => item.id === body.pack_id);
            if (!offer) throw Error('INVALID_REQUEST');
            const { first_name, last_name, email, telephone } = body;
            const referral = { id: body.request_id, first_name, last_name, email, telephone, pack_label: offer.label,
                created_at: new Date().toISOString() };
            return { ok: true, referral };
        }
        return { ok: true, authorized: true, referrals: [demoReferrals[demoPartner]], offers: demoOffers, has_more: false };
    }

    async function init() {
        if (!preview) {
            if (view !== 'partner' && !await window.authSession?.requirePageRole('admin').catch(() => null)) return;
            sessionToken = window.authSession?.getToken?.() || '';
        }
        more.addEventListener('click', async () => {
            more.disabled = true;
            try {
                loadPage(await request({ pageNumber: page + 1 }));
                page += 1;
            } catch (error) {
                setStatus(status, readFailure, true);
            } finally {
                more.disabled = false;
            }
        });
        try {
            const result = await request();
            loadPage(result, true);
            if (view === 'partner' && result.authorized) bindReferralForm(result.offers || []);
        } catch (error) {
            if (view !== 'partner' && error.message !== 'AUTH_REQUIRED') {
                panel.hidden = false;
                setStatus(status, readFailure, true);
            }
        }
    }

    void init();
})();

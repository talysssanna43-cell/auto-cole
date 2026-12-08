(() => {
    'use strict';

    const view = document.body.dataset.insuranceView;
    if (!['student', 'partner', 'admin'].includes(view)) return;
    const preview = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
        && new URLSearchParams(location.search).get('apercu') === '1';
    const byId = id => document.getElementById(id);
    const status = byId('insuranceStatus');
    const unavailable = 'Le service d’assurance est temporairement indisponible. Réessaie dans un moment.';
    const fuelLabels = { petrol: 'Essence', diesel: 'Diesel', hybrid: 'Hybride', electric: 'Électrique', other: 'Autre' };
    const usageLabels = { personal: 'Déplacements privés', commute: 'Privé et trajets domicile-travail', professional: 'Déplacements professionnels' };
    const parkingLabels = { street: 'Dans la rue', private: 'Parking privé', garage: 'Garage fermé' };
    let sessionToken = '';

    function node(tag, value, className) {
        const element = document.createElement(tag);
        if (value != null) element.textContent = value;
        if (className) element.className = className;
        return element;
    }

    function dateLabel(value) {
        if (!value) return '';
        const date = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
        return Number.isFinite(+date) ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris' }).format(date) : '';
    }

    function setMessage(container, message, error = false) {
        container.textContent = message;
        container.classList.toggle('pp-error', error);
        container.hidden = !message;
    }

    async function api(body, page = 0) {
        if (preview) return previewData(body);
        if (!sessionToken || window.authSession?.getToken() !== sessionToken) throw Error('AUTH_REQUIRED');
        const headers = { Authorization: `Bearer ${sessionToken}` };
        if (body) headers['Content-Type'] = 'application/json';
        const query = page ? `?page=${page}` : '';
        const res = await fetch(`/.netlify/functions/auto-insurance${query}`, {
            method: body ? 'POST' : 'GET', headers, cache: 'no-store',
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        const data = await res.json().catch(() => ({}));
        if (window.authSession?.getToken() !== sessionToken || res.status === 401) throw Error('AUTH_REQUIRED');
        if (!res.ok || !data.ok) throw Error(data.error || 'UNAVAILABLE');
        return data;
    }

    function studentPage() {
        const form = byId('insuranceForm');
        const feedback = byId('insuranceFormFeedback');
        const recipients = byId('insuranceRecipients');
        const submit = form.querySelector('button[type=submit]');
        const signIn = byId('insuranceSignIn');
        const fields = form.elements;
        const requestId = crypto.randomUUID();
        let partnerSnapshot = null;
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
        fields.year.max = Number(today.slice(0, 4)) + 1;
        fields.birth_date.max = today;
        fields.license_date.max = today;

        function contactFields() {
            const phoneRequired = fields.preferred_contact.value === 'phone';
            fields.telephone.required = phoneRequired;
            byId('insurancePhoneRequirement').textContent = phoneRequired ? '*' : '(facultatif)';
            const insured = fields.previously_insured.value === 'yes';
            byId('insuranceBonus').hidden = byId('insuranceClaims').hidden = !insured;
            fields.bonus_malus.disabled = fields.claims_last_36_months.disabled = !insured;
        }

        function showConfirmation(request) {
            const partners = (request.partners || []).map(partner => partner.name);
            const names = new Intl.ListFormat('fr-FR').format(partners);
            byId('insuranceSuccessDetails').textContent = names
                ? `Ta demande a été transmise à ${names}. Ces assureurs pourront te contacter pour établir leurs devis.`
                : 'Ton espace élève indique qu’une demande a déjà été transmise.';
            form.hidden = true;
            byId('insuranceSuccess').hidden = false;
            setMessage(status, '');
            byId('insuranceSuccessTitle').focus();
        }

        function showContext(data, prefill) {
            fields.sharing_consent.checked = false;
            partnerSnapshot = null;
            if (!data.eligible) {
                form.hidden = true;
                setMessage(status, 'La demande de devis est disponible dans ton espace une fois la réussite au permis enregistrée.');
                return;
            }
            if (data.last_request) return showConfirmation(data.last_request);
            const partners = data.partners || [];
            if (!partners.length) {
                form.hidden = true;
                setMessage(status, 'Aucun assureur partenaire ne reçoit de demandes pour le moment.');
                return;
            }
            if (!/^[a-f0-9]{32}$/.test(data.partner_roster)) throw Error('UNAVAILABLE');
            const profile = data.profile || {};
            if (prefill) {
                fields.first_name.value = profile.prenom || '';
                fields.last_name.value = profile.nom || '';
                fields.contact_email.value = profile.email || '';
                fields.telephone.value = profile.telephone || '';
                fields.birth_date.value = profile.date_nais || '';
                fields.license_date.value = data.exam_date || '';
                fields.postal_code.value = profile.code_postal || '';
                fields.city.value = profile.ville || '';
            }
            recipients.replaceChildren(...partners.map(partner => node('li', partner.name)));
            partnerSnapshot = {
                partner_roster: data.partner_roster,
                partner_names: Object.fromEntries(partners.map(partner => [partner.id, partner.name]))
            };
            contactFields();
            setMessage(status, '');
            form.hidden = false;
        }

        function handleAccess(error) {
            if (error.message === 'AUTH_REQUIRED') {
                form.hidden = true;
                signIn.hidden = false;
                setMessage(status, 'Connecte-toi à ton espace élève pour ouvrir ta demande de devis.');
            } else setMessage(status, unavailable, true);
        }

        fields.preferred_contact.addEventListener('change', contactFields);
        fields.previously_insured.addEventListener('change', contactFields);
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (!partnerSnapshot || !fields.sharing_consent.checked) return;
            const input = new FormData(form);
            const vehicle = Object.fromEntries(['make', 'model', 'fuel', 'registration_number', 'usage', 'parking',
                'postal_code', 'city', 'license_date'].map(field => [field, input.get(field)]));
            vehicle.year = Number(input.get('year'));
            vehicle.annual_km = Number(input.get('annual_km'));
            vehicle.previously_insured = input.get('previously_insured') === 'yes';
            for (const field of ['bonus_malus', 'claims_last_36_months']) {
                if (input.get(field)) vehicle[field] = Number(input.get(field));
            }
            const details = Object.fromEntries(['first_name', 'last_name', 'birth_date', 'preferred_contact', 'telephone']
                .map(field => [field, input.get(field)]));
            submit.disabled = true;
            setMessage(feedback, 'Transmission en cours…');
            try {
                const result = await api({ ...details, action: 'submit', request_id: requestId, vehicle,
                    ...partnerSnapshot, sharing_consent: true });
                showConfirmation(result.request);
            } catch (error) {
                if (error.message === 'INSURER_LIST_CHANGED') {
                    fields.sharing_consent.checked = false;
                    await api().then(data => showContext(data, false)).then(() => {
                        if (!form.hidden) setMessage(feedback, 'La liste des assureurs a changé. Consulte-la et confirme à nouveau la transmission.', true);
                    }).catch(handleAccess);
                } else if (error.message === 'AUTH_REQUIRED') handleAccess(error);
                else if (error.message === 'NOT_ELIGIBLE') showContext({ eligible: false }, false);
                else if (/^(INVALID_|CONSENT_REQUIRED)/.test(error.message)) {
                    setMessage(feedback, 'Vérifie les informations saisies et confirme la transmission de ta demande.', true);
                } else setMessage(feedback, unavailable, true);
            } finally {
                submit.disabled = false;
            }
        });
        return api().then(data => showContext(data, true)).catch(handleAccess);
    }

    function fieldList(fields) {
        const grid = node('div', null, 'pp-detail');
        for (const [key, value] of fields) {
            if (value == null || value === '') continue;
            const item = node('div');
            item.append(node('span', key), node('strong', value));
            grid.append(item);
        }
        return grid;
    }

    function renderPartnerRequests(data, append = false) {
        const panel = byId('insurancePartnerPanel');
        const list = byId('insurancePartnerList');
        byId('insurancePartnerMore').hidden = !data.has_more;
        if (!data.authorized) {
            panel.hidden = true;
            list.replaceChildren();
            return;
        }
        panel.hidden = false;
        if (!append && location.hash === '#insurancePartnerPanel') panel.scrollIntoView({ block: 'start' });
        const requests = data.requests || [];
        if (!requests.length) {
            if (!append) setMessage(status, 'Aucune demande d’assurance reçue pour le moment.');
            return;
        }
        const entries = requests.map(request => {
            const details = request.details || {};
            const vehicle = details.vehicle || {};
            const row = node('details', null, 'insurance-entry insurance-details');
            const summary = node('summary');
            summary.append(node('strong', [details.first_name, details.last_name].filter(Boolean).join(' ')),
                node('small', [[vehicle.make, vehicle.model].filter(Boolean).join(' '), dateLabel(request.created_at)]
                    .filter(Boolean).join(' · ')));
            row.append(summary, node('h3', 'Coordonnées et permis'), fieldList([
                ['E-mail', details.email], ['Téléphone', details.telephone],
                ['Contact souhaité', details.preferred_contact === 'phone' ? 'Téléphone' : 'E-mail'],
                ['Date de naissance', dateLabel(details.birth_date)], ['Permis obtenu le', dateLabel(vehicle.license_date)],
                ['Assuré auparavant', vehicle.previously_insured ? 'Oui' : 'Non'],
                ['Bonus-malus', vehicle.bonus_malus], ['Sinistres sur 36 mois', vehicle.claims_last_36_months]
            ]), node('h3', 'Véhicule et usage'), fieldList([
                ['Véhicule', [vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' ')],
                ['Énergie', fuelLabels[vehicle.fuel]], ['Immatriculation', vehicle.registration_number],
                ['Kilométrage annuel', vehicle.annual_km ? `${vehicle.annual_km.toLocaleString('fr-FR')} km` : ''],
                ['Usage', usageLabels[vehicle.usage]], ['Stationnement', parkingLabels[vehicle.parking]],
                ['Commune', [vehicle.postal_code, vehicle.city].filter(Boolean).join(' ')]
            ]));
            if (details.note) row.append(node('p', details.note));
            return row;
        });
        setMessage(status, '');
        if (append) {
            list.append(...entries);
            entries[0].querySelector('summary').focus();
        } else list.replaceChildren(...entries);
    }

    function partnerPage() {
        let page = 0;
        const more = byId('insurancePartnerMore');
        more.addEventListener('click', async () => {
            more.disabled = true;
            try {
                renderPartnerRequests(await api(null, page + 1), true);
                page += 1;
            } catch (error) {
                setMessage(status, 'Les demandes suivantes sont temporairement indisponibles.', true);
            } finally {
                more.disabled = false;
            }
        });
        return api().then(data => renderPartnerRequests(data)).catch(() => {});
    }

    function renderAdminOrganizations(data) {
        const panel = byId('insuranceAdminPanel');
        panel.hidden = false;
        const organizations = data.organizations || [];
        if (!organizations.length) return setMessage(status, 'Aucun compte partenaire disponible.');
        const list = byId('insuranceAdminList');
        const rows = organizations.map(org => {
            const row = node('div', null, 'insurance-entry');
            const label = node('div');
            const state = !org.is_active ? 'Compte désactivé' : org.insurance_enabled ? 'Accès assurance actif' : 'Accès assurance désactivé';
            label.append(node('strong', org.name), node('small', state));
            const button = node('button', org.insurance_enabled ? 'Retirer l’accès' : 'Autoriser l’accès', 'pp-secondary');
            button.type = 'button';
            button.disabled = !org.is_active && !org.insurance_enabled;
            button.setAttribute('aria-label', `${button.textContent} pour ${org.name}`);
            button.addEventListener('click', async () => {
                const enabled = !org.insurance_enabled;
                button.disabled = true;
                try {
                    await api({ action: 'set_insurer', organization_id: org.id, enabled });
                    renderAdminOrganizations(await api());
                    setMessage(status, `Accès assurance ${enabled ? 'autorisé' : 'retiré'} pour ${org.name}.`);
                } catch (error) {
                    setMessage(status, unavailable, true);
                } finally {
                    button.disabled = false;
                }
            });
            row.append(label, button);
            return row;
        });
        setMessage(status, '');
        list.replaceChildren(...rows);
    }

    const demoPartners = [
        { id: '7a4f4465-b0e2-45e7-857f-ba39bb46f69b', name: 'ASSU 2000 Marseille Baille' },
        { id: '2a953a31-141c-44ae-b3c0-02e0612bde09', name: 'Arthur Assurances Rome' }
    ];
    const demoProfile = { prenom: 'Camille', nom: 'Exemple', email: 'camille@example.test', telephone: '0600000000',
        date_nais: '2001-06-11', code_postal: '13006', ville: 'Marseille' };
    const demoOrganizations = demoPartners.map((partner, index) => ({ ...partner, is_active: true, insurance_enabled: index === 0 }));

    function previewData(body) {
        if (view === 'student') {
            if (!body) return { ok: true, eligible: true, partners: demoPartners, profile: demoProfile,
                partner_roster: '0'.repeat(32), exam_date: '2026-11-24', last_request: null };
            return { ok: true, request: { id: body.request_id, created_at: new Date().toISOString(), partners: demoPartners } };
        }
        if (view === 'admin') {
            const organization = body && demoOrganizations.find(org => org.id === body.organization_id);
            if (organization) organization.insurance_enabled = body.enabled;
            return { ok: true, organizations: demoOrganizations };
        }
        return { ok: true, authorized: true, requests: [{ id: 'demo', created_at: new Date().toISOString(), details: {
            first_name: demoProfile.prenom, last_name: demoProfile.nom, email: demoProfile.email, telephone: demoProfile.telephone,
            birth_date: demoProfile.date_nais, preferred_contact: 'email', vehicle: { make: 'Renault', model: 'Clio V TCe 90', year: 2022,
                fuel: 'petrol', annual_km: 10000, usage: 'commute', parking: 'garage', postal_code: '13006', city: 'Marseille',
                license_date: '2026-11-24', previously_insured: false }
        } }] };
    }

    async function init() {
        if (preview && byId('insuranceDemo')) byId('insuranceDemo').hidden = false;
        if (!preview) {
            if (view === 'admin') {
                const authorized = await window.authSession?.requirePageRole('admin').catch(() => null);
                if (!authorized) return;
            }
            sessionToken = window.authSession?.getToken() || '';
        }
        if (view === 'student') return studentPage();
        if (view === 'admin') return api().then(renderAdminOrganizations).catch(() => {
            byId('insuranceAdminPanel').hidden = false;
            setMessage(status, unavailable, true);
        });
        return partnerPage();
    }

    void init();
})();

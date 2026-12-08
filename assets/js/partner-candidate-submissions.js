(() => {
    'use strict';
    const root = document.getElementById('partnerCandidateSubmissionsMount');
    if (!root || document.body.dataset.partnerView !== 'partner') return;
    const endpoint = '/.netlify/functions/partner-candidate-submissions';
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const preview = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
        && new URLSearchParams(location.search).get('apercu') === '1';
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const dateFormat = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'medium' });
    const trainingLabels = { permis: 'Permis B', aac: 'Conduite accompagnée (AAC)', supervisee: 'Conduite supervisée', code: 'Code de la route' };
    const sentMessage = 'Profil envoyé. L’agence va l’étudier.';
    let token = '', available = true, submitting = false, mounted;
    let panel, list, status, count, confirmation, openButton, refreshButton;
    let dialog, dialogBody, dialogFeedback, closeButton;
    const demoItems = [{ id: '11111111-1111-4111-8111-111111111111', status: 'pending',
        submitted_at: today, profile: { prenom: 'Camille', nom: 'Exemple', formation: 'permis', transmission: 'auto' } },
    { id: '22222222-2222-4222-8222-222222222222', status: 'processed', submitted_at: today, reviewed_at: today,
        profile: { prenom: 'Alex', nom: 'Fictif', formation: 'aac', transmission: 'manual' } }];

    function node(tag, text, className) {
        const element = document.createElement(tag);
        if (text != null) element.textContent = text;
        if (className) element.className = className;
        return element;
    }
    function button(label, action, primary = false) {
        const element = node('button', label, `pcs-button${primary ? ' pcs-button-primary' : ''}`);
        element.type = 'button';
        element.addEventListener('click', action);
        return element;
    }
    function feedback(target, message, error = false) {
        target.textContent = message;
        target.hidden = !message;
        target.classList.toggle('pcs-error', error);
    }
    function date(value) {
        const parsed = value && new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
        return parsed && Number.isFinite(+parsed) ? dateFormat.format(parsed) : '';
    }
    function minor(value) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '') || value > today) return false;
        const [year, month, day] = value.split('-').map(Number);
        const [currentYear, currentMonth, currentDay] = today.split('-').map(Number);
        return currentYear - year - (currentMonth < month || currentMonth === month && currentDay < day ? 1 : 0) < 18;
    }
    function errorText(error) {
        if (error.message === 'AUTH_REQUIRED') return 'Votre session a expiré. Reconnectez-vous à votre espace partenaire.';
        if (error.message === 'CANDIDATE_PROFILE_ALREADY_PENDING') return 'Un profil est déjà à étudier pour cet élève. Actualisez les profils envoyés avant d’en transmettre un nouveau.';
        if (/MIGRATION_REQUIRED|NOT_INSTALLED/.test(error.message)) return 'L’envoi de profils sera disponible après la mise à jour de la base.';
        if (/INVALID_|REQUIRED/.test(error.message)) return 'Vérifiez les coordonnées et les informations du profil.';
        if (/CONFLICT/.test(error.message)) return 'Cette demande existe avec d’autres informations. Actualisez les profils envoyés avant de poursuivre.';
        return 'L’envoi n’a pas été confirmé. Vos saisies sont conservées ; vous pouvez réessayer.';
    }
    async function request(body) {
        if (preview) {
            if (body) {
                const previous = demoItems.find(item => item.id === body.submission_id);
                if (previous) return { ok: true, item: previous, duplicate: true, submission_id: body.submission_id };
                const { action, submission_id, ...profile } = body;
                const item = { id: submission_id, profile, status: 'pending', created_at: today, submitted_at: today };
                demoItems.unshift(item);
                return { ok: true, item, submission_id: body.submission_id };
            }
            return { ok: true, items: demoItems, pending_count: demoItems.filter(item => item.status === 'pending').length };
        }
        if (!token || window.authSession?.getToken?.() !== token) throw Error('AUTH_REQUIRED');
        const reply = await fetch(endpoint, { method: body ? 'POST' : 'GET', cache: 'no-store',
            headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {}) });
        const result = await reply.json().catch(() => ({}));
        if (window.authSession?.getToken?.() !== token || [401, 403].includes(reply.status)) throw Error('AUTH_REQUIRED');
        if (!reply.ok || !result.ok) throw Error(result.error || 'SUBMISSION_UNAVAILABLE');
        return result;
    }
    function entry(item) {
        const profile = item.profile || {};
        const row = node('article', null, 'pcs-entry');
        const identity = node('div', null, 'pcs-entry-identity');
        const transmission = profile.transmission === 'auto' ? 'Boîte automatique' : profile.transmission === 'manual' ? 'Boîte manuelle' : '';
        identity.append(node('strong', [profile.prenom, profile.nom].filter(Boolean).join(' ')),
            node('small', [trainingLabels[profile.formation], transmission].filter(Boolean).join(' · ')));
        const submitted = date(item.submitted_at || item.created_at);
        if (submitted) identity.append(node('small', `Envoyé le ${submitted}`));
        if (item.status === 'processed' && date(item.reviewed_at)) identity.append(node('small', `Étudié le ${date(item.reviewed_at)}`));
        const label = item.status === 'pending' ? 'À étudier par l’agence' : item.status === 'processed' ? 'Étudié par l’agence' : 'Statut à vérifier';
        row.append(identity, node('span', label, `pcs-badge pcs-badge-${item.status === 'pending' ? 'pending' : 'processed'}`));
        return row;
    }
    async function refresh() {
        if (!list) return;
        refreshButton.disabled = true;
        feedback(status, 'Chargement des profils envoyés…');
        try {
            const result = await request();
            list.replaceChildren(...(result.items || []).map(entry));
            const pending = Number.isSafeInteger(result.pending_count) && result.pending_count >= 0 ? result.pending_count : null;
            count.textContent = pending == null ? '' : `${pending} profil${pending > 1 ? 's' : ''} à étudier par l’agence`;
            count.hidden = pending == null;
            available = true;
            openButton.disabled = false;
            feedback(status, result.items?.length ? '' : 'Vous n’avez pas encore envoyé de profil élève.');
        } catch (error) {
            if (/MIGRATION_REQUIRED|NOT_INSTALLED/.test(error.message)) available = false;
            openButton.disabled = !available;
            feedback(status, errorText(error), true);
        } finally {
            refreshButton.disabled = false;
        }
    }
    function field(container, name, label, { type = 'text', required = true, max = 100, wide = false, options, pattern } = {}) {
        const wrapper = node('label', label, wide ? 'pcs-wide' : '');
        const input = node(options ? 'select' : 'input');
        input.name = name;
        input.required = required;
        if (options) {
            for (const [value, text] of options) {
                const option = node('option', text);
                option.value = value;
                option.selected = value === '';
                input.append(option);
            }
        } else {
            input.type = type;
            input.maxLength = max;
            input.autocomplete = 'off';
            if (pattern) input.pattern = pattern;
        }
        wrapper.append(input);
        container.append(wrapper);
        return input;
    }
    function createDialog() {
        if (dialog) return;
        dialog = node('dialog', null, 'pcs-dialog');
        dialog.id = 'partnerCandidateSubmissionDialog';
        dialog.setAttribute('aria-labelledby', 'partnerCandidateSubmissionTitle');
        const heading = node('div', null, 'pcs-heading');
        const title = node('h2', 'Envoyer un profil élève');
        title.id = 'partnerCandidateSubmissionTitle';
        closeButton = button('Fermer', () => { if (!submitting) dialog.close(); });
        heading.append(title, closeButton);
        dialogBody = node('div');
        dialogFeedback = node('p', '', 'pcs-feedback');
        dialogFeedback.setAttribute('role', 'status');
        dialog.append(heading, dialogBody, dialogFeedback);
        dialog.addEventListener('cancel', event => { if (submitting) event.preventDefault(); });
        document.body.append(dialog);
    }
    function buildForm(formation) {
        const fridayCode = formation === 'code';
        const form = node('form');
        form.autocomplete = 'off';
        const intro = fridayCode ? 'Transmettez le profil du candidat pour l’ajouter à la liste du vendredi.'
            : 'L’agence vérifie le profil avant toute inscription.';
        form.append(node('p', intro, 'pcs-help'), node('h3', 'Identité de l’élève'));
        const fields = {}, parentFields = {};
        const add = (group, name, label, options) => fields[name] = field(group, name, label, options);
        const identity = node('div', null, 'pcs-fields');
        add(identity, 'prenom', 'Prénom');
        add(identity, 'nom', 'Nom');
        add(identity, 'email', 'E-mail', { type: 'email', max: 254 });
        add(identity, 'telephone', 'Téléphone', { type: 'tel', max: 30 });
        add(identity, 'genre', 'Genre', { options: [['', 'Sélectionner'], ['homme', 'Homme'], ['femme', 'Femme'], ['autre', 'Autre / préfère ne pas préciser']] });
        add(identity, 'date_naissance', 'Date de naissance', { type: 'date' });
        fields.date_naissance.max = today;
        add(identity, 'lieu_naissance', 'Lieu de naissance (ville et pays)', { max: 160 });
        form.append(identity, node('h3', 'Adresse'));
        const address = node('div', null, 'pcs-fields');
        add(address, 'adresse', 'Adresse', { wide: true, max: 300 });
        add(address, 'code_postal', 'Code postal', { max: 5, pattern: '[0-9]{5}' });
        fields.code_postal.inputMode = 'numeric';
        add(address, 'ville', 'Ville');
        form.append(address, node('h3', 'Formation souhaitée'));
        const training = node('div', null, 'pcs-fields');
        add(training, 'formation', 'Formation', { options: [['', 'Choisir une formation'], ...Object.entries(trainingLabels)] });
        add(training, 'transmission', 'Boîte de vitesses', { options: [['', 'Choisir une boîte'], ['manual', 'Manuelle'], ['auto', 'Automatique']] });
        add(training, 'neph', 'Numéro NEPH (facultatif, 12 chiffres)', { required: false, max: 12, pattern: '[0-9]{12}' });
        fields.neph.inputMode = 'numeric';
        const yesNo = [['', 'À préciser'], ['true', 'Oui'], ['false', 'Non']];
        add(training, 'code_obtenu', 'Code de la route déjà obtenu ?', { required: fridayCode, options: yesNo });
        add(training, 'finance_par_organisme', 'Formation financée par un organisme ?', { required: fridayCode, options: yesNo });
        add(training, 'organisme_financeur', 'Organisme financeur (si connu)', { required: false, max: 180 });
        fields.organisme_financeur.parentElement.hidden = true;
        fields.organisme_financeur.disabled = true;
        form.append(training);

        const representative = node('section', null, 'pcs-minor');
        representative.hidden = true;
        representative.append(node('h3', fridayCode ? 'Représentant légal' : 'Représentant légal (facultatif)'),
            node('p', fridayCode ? 'Renseignez le prénom et le nom du représentant.' : 'Renseignez les informations connues pour cet élève mineur.', 'pcs-help'));
        const parentIdentity = node('div', null, 'pcs-fields');
        for (const [name, label, type, max] of [['prenom', 'Prénom du représentant', 'text', 100], ['nom', 'Nom du représentant', 'text', 100],
            ['email', 'E-mail du représentant (facultatif)', 'email', 254], ['telephone', 'Téléphone du représentant (facultatif)', 'tel', 30],
            ['lien', 'Lien avec l’élève (facultatif)', 'text', 80]]) {
            parentFields[name] = field(parentIdentity, `representant_${name}`, label, { required: false, type, max });
        }
        representative.append(parentIdentity);
        const sameAddressLabel = node('label', null, 'pcs-check');
        const sameAddress = node('input');
        sameAddress.type = 'checkbox';
        sameAddress.name = 'representant_meme_adresse';
        sameAddressLabel.append(sameAddress, node('span', 'Le représentant habite à la même adresse que l’élève.'));
        const parentAddress = node('div', null, 'pcs-fields');
        for (const [name, label, max] of [['adresse', 'Adresse du représentant (facultatif)', 300], ['code_postal', 'Code postal (facultatif)', 20], ['ville', 'Ville (facultatif)', 100]]) {
            parentFields[name] = field(parentAddress, `representant_${name}`, label, { required: false, max, wide: name === 'adresse' });
        }
        representative.append(sameAddressLabel, parentAddress);
        form.append(representative);
        function updateRepresentative() {
            const isMinor = minor(fields.date_naissance.value);
            representative.hidden = !isMinor;
            const hasDetails = isMinor && (fridayCode || sameAddress.checked || Object.values(parentFields).some(input => input.value.trim()));
            for (const [name, input] of Object.entries(parentFields)) {
                input.disabled = !isMinor || sameAddress.checked && ['adresse', 'code_postal', 'ville'].includes(name);
                input.required = hasDetails && ['prenom', 'nom'].includes(name);
            }
            sameAddress.disabled = !isMinor;
            parentAddress.hidden = sameAddress.checked;
        }
        fields.date_naissance.addEventListener('change', updateRepresentative);
        for (const input of Object.values(parentFields)) input.addEventListener('input', updateRepresentative);
        sameAddress.addEventListener('change', updateRepresentative);
        updateRepresentative();
        function updateTransmission() {
            const code = fields.formation.value === 'code';
            fields.transmission.parentElement.hidden = code;
            fields.transmission.disabled = code;
            fields.transmission.required = !code;
        }
        fields.formation.addEventListener('change', updateTransmission);
        if (fridayCode) fields.formation.querySelector('option[value="code"]').selected = true;
        updateTransmission();
        fields.finance_par_organisme.addEventListener('change', () => {
            const enabled = fields.finance_par_organisme.value === 'true';
            fields.organisme_financeur.parentElement.hidden = !enabled;
            fields.organisme_financeur.disabled = !enabled;
        });
        const actions = node('div', null, 'pcs-actions');
        const submit = button('Envoyer à l’agence', () => {}, true);
        submit.type = 'submit';
        actions.append(submit);
        form.append(actions);
        const submissionId = window.crypto?.randomUUID?.();
        const yesNoValue = value => value === 'true' ? true : value === 'false' ? false : null;
        form.addEventListener('submit', async event => {
            event.preventDefault();
            updateRepresentative();
            if (submitting || !form.reportValidity() || !uuid.test(submissionId || '')) return;
            const values = Object.fromEntries(Object.entries(fields).map(([name, input]) => [name, input.value.trim()]));
            let representant = null;
            if (minor(values.date_naissance) && (sameAddress.checked || Object.values(parentFields).some(input => input.value.trim()))) {
                representant = Object.fromEntries(Object.entries(parentFields).map(([name, input]) => [name, input.value.trim()]));
                if (sameAddress.checked) for (const name of ['adresse', 'code_postal', 'ville']) representant[name] = values[name];
            }
            const payload = { action: 'submit', submission_id: submissionId, prenom: values.prenom, nom: values.nom,
                email: values.email, telephone: values.telephone, genre: values.genre, date_naissance: values.date_naissance,
                lieu_naissance: values.lieu_naissance, adresse: values.adresse, code_postal: values.code_postal, ville: values.ville,
                formation: values.formation, transmission: values.formation === 'code' ? null : values.transmission,
                neph: values.neph || null, representant, code_obtenu: yesNoValue(values.code_obtenu),
                finance_par_organisme: yesNoValue(values.finance_par_organisme),
                organisme_financeur: values.finance_par_organisme === 'true' ? values.organisme_financeur : '' };
            submitting = true;
            submit.disabled = closeButton.disabled = true;
            const controls = [...form.querySelectorAll('input,select')];
            const previouslyDisabled = new Set(controls.filter(input => input.disabled));
            for (const input of controls) input.disabled = true;
            feedback(dialogFeedback, 'Envoi du profil…');
            try {
                const result = await request(payload);
                if (result.submission_id !== submissionId || !uuid.test(result.item?.id || '')) throw Error('SUBMISSION_NOT_CONFIRMED');
                dialogBody.replaceChildren(node('p', sentMessage, 'pcs-confirmation'));
                if (fridayCode) dialogBody.append(button('Choisir son horaire préféré', () => dialog.close(), true));
                feedback(dialogFeedback, '');
                feedback(confirmation, sentMessage);
                void refresh();
                window.dispatchEvent(new CustomEvent('partner-candidate-submitted', { detail: {
                    submissionId: result.item.id, requestId: submissionId, candidateId: result.item.candidate_id,
                    ...(fridayCode ? { context: 'friday-code', displayName: [values.prenom, values.nom].join(' ') } : {})
                } }));
            } catch (error) {
                feedback(dialogFeedback, errorText(error), true);
            } finally {
                submitting = false;
                submit.disabled = closeButton.disabled = false;
                for (const input of controls) input.disabled = previouslyDisabled.has(input);
            }
        });
        dialogBody.replaceChildren(form);
    }
    async function open({ formation } = {}) {
        await mounted;
        if (!panel || submitting) return;
        if (!available) { feedback(status, 'L’envoi de profils sera disponible après la mise à jour de la base.', true); return; }
        createDialog();
        buildForm(formation);
        feedback(dialogFeedback, '');
        if (!dialog.open) dialog.showModal();
    }
    async function mount() {
        root.hidden = true;
        if (!preview) {
            const user = await window.authSession?.requireRole?.(['partner']);
            if (!user || user.role !== 'partner') return;
            token = window.authSession?.getToken?.() || '';
            if (!token) return;
        }
        panel = node('section', null, 'pcs-panel');
        panel.setAttribute('aria-labelledby', 'partnerCandidateProfilesTitle');
        const heading = node('div', null, 'pcs-heading');
        const title = node('div');
        const titleText = node('h2', 'Profils élèves envoyés');
        titleText.id = 'partnerCandidateProfilesTitle';
        title.append(titleText, node('p', 'Transmettez un nouveau profil à l’agence et retrouvez son suivi ici.'));
        openButton = button('Envoyer un profil élève', () => void open(), true);
        openButton.hidden = Boolean(document.querySelector('[data-partner-candidate-open]'));
        heading.append(title, openButton);
        confirmation = node('p', '', 'pcs-feedback');
        confirmation.hidden = true;
        confirmation.setAttribute('role', 'status');
        count = node('p', '', 'pcs-count');
        list = node('div', null, 'pcs-list');
        status = node('p', '', 'pcs-feedback');
        status.setAttribute('role', 'status');
        const actions = node('div', null, 'pcs-actions');
        refreshButton = button('Actualiser les profils', () => void refresh());
        actions.append(refreshButton);
        panel.append(heading, confirmation, count, list, status, actions);
        root.replaceChildren(panel);
        root.hidden = false;
        await refresh();
    }
    document.addEventListener('click', event => {
        if (event.target.closest?.('[data-partner-candidate-open]')) { event.preventDefault(); void open(); }
    });
    window.BreteuilPartnerCandidateSubmissions = Object.freeze({ open, refresh });
    mounted = mount().catch(() => {});
})();

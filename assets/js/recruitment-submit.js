(function bindRecruitmentForm() {
    const form = document.querySelector('form[name="recrutement"]');
    if (!form) return;

    const maxFileSize = 1_500_000;
    const detailsApi = window.BreteuilRecruitmentDetails;
    const teacher = form.querySelector('#recruitTeacherFields');
    const communicationPosition = 'Communication et réseaux';
    const communication = form.querySelector('#recruitCommunicationFields');
    const communicationVideos = form.querySelector('[name="communication_video_urls"]');
    const availabilityBlocks = [...form.querySelectorAll('[data-recruit-availability]')];
    const availabilityRequired = new Map();
    availabilityBlocks.forEach(block => block.querySelectorAll('input, select, textarea').forEach(input => {
        availabilityRequired.set(input, input.hasAttribute('required'));
    }));
    function updateAvailability() {
        const visible = form.querySelector('[name="poste"]')?.value !== communicationPosition;
        availabilityBlocks.forEach(block => {
            block.hidden = !visible;
            if (block.tagName === 'FIELDSET') block.disabled = !visible;
            block.querySelectorAll('input, select, textarea').forEach(input => {
                input.disabled = !visible;
                input.required = visible && availabilityRequired.get(input);
                input.setCustomValidity('');
            });
        });
    }
    function conditional(id, visible, required = false) {
        const wrapper = form.querySelector('#' + id);
        if (!wrapper) return;
        wrapper.hidden = !visible;
        const input = wrapper.querySelector('input');
        input.disabled = !visible; input.required = visible && required;
    }
    function updateTeacher() {
        if (!teacher) return;
        const isTeacher = form.querySelector('[name="poste"]').value === 'Moniteur';
        teacher.hidden = !isTeacher; teacher.disabled = !isTeacher;
        const status = form.querySelector('[name="authorization_status"]').value;
        const pending = ['initial_pending', 'renewal_pending'].includes(status);
        conditional('recruitOtherDiploma', isTeacher && form.querySelector('[name="diploma"]').value === 'other', true);
        conditional('recruitAuthorizationExpiry', isTeacher && ['valid', 'expired', 'renewal_pending'].includes(status), status !== 'renewal_pending');
        const expiryLabel = form.querySelector('#recruitAuthorizationExpiry span');
        expiryLabel.textContent = status === 'renewal_pending' ? 'Date d’expiration (si connue)' : 'Date d’expiration *';
        conditional('recruitAuthorizationRenewed', isTeacher && ['valid', 'expired', 'renewal_pending'].includes(status));
        conditional('recruitAuthorizationRequested', isTeacher && pending, true);
        conditional('recruitAuthorizationExpected', isTeacher && pending);
    }
    function updateCommunication() {
        if (!communication) return;
        const visible = form.querySelector('[name="poste"]').value === communicationPosition;
        communication.hidden = !visible;
        communication.disabled = !visible;
        communication.querySelectorAll('input, textarea, select').forEach(input => { input.disabled = !visible; });
        const internship = visible && form.querySelector('[name="communication_profile"]:checked')?.value === 'internship';
        const stage = form.querySelector('#recruitInternshipFields');
        stage.hidden = !internship;
        stage.disabled = !internship;
        stage.querySelectorAll('input').forEach(input => { input.disabled = !internship; input.required = internship; });
        communicationVideos.required = internship;
        communicationVideos.setCustomValidity('');
        form.querySelector('#recruitCommunicationVideosLabel').textContent = internship
            ? 'Portfolio : au moins 4 vidéos montées *' : 'Liens de vos vidéos montées (facultatif)';
    }
    function updateRole() { updateAvailability(); updateTeacher(); updateCommunication(); }
    form.addEventListener('change', () => {
        form.querySelectorAll('[name="weekdays"], [name="periods"]').forEach(input => input.setCustomValidity(''));
        updateRole();
    });
    communication?.addEventListener('input', () => communicationVideos.setCustomValidity(''));
    document.querySelectorAll('[data-recruit-position]').forEach(link => link.addEventListener('click', event => {
        event.preventDefault();
        const position = form.querySelector('[name="poste"]');
        position.value = link.getAttribute('data-recruit-position');
        updateRole();
        form.querySelector('.local-msg')?.remove();
        document.getElementById('candidature')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        position.focus({ preventScroll: true });
    }));
    updateRole();
    function readDetails(data) {
        const values = { version: 1, start_date: data.get('start_date') };
        if (data.get('poste') === communicationPosition) {
            const profile = data.get('communication_profile');
            values.communication = { profile,
                internship_duration: profile === 'internship' ? data.get('communication_internship_duration') : '',
                school: profile === 'internship' ? data.get('communication_school') : '',
                study_program: profile === 'internship' ? data.get('communication_study_program') : '',
                portfolio_url: data.get('communication_portfolio_url'),
                video_urls: String(data.get('communication_video_urls') || '').split(/\r?\n/).map(value => value.trim()).filter(Boolean) };
        } else {
            Object.assign(values, { workload: data.get('workload'), weekdays: data.getAll('weekdays'),
                periods: data.getAll('periods'), saturday: data.get('saturday') === 'yes' ? true : data.get('saturday') === 'no' ? false : null,
                hours_note: data.get('hours_note') });
            for (const name of ['diploma', 'diploma_other', 'authorization_status', 'authorization_expiry',
                'authorization_renewed', 'authorization_requested', 'authorization_expected']) values[name] = data.get(name);
        }
        return detailsApi.normalize(values, data.get('poste'));
    }
    const toDataUrl = (file) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });

    const showMessage = (message, error = false) => {
        form.querySelector('.local-msg')?.remove();
        const node = document.createElement('div');
        node.className = 'local-msg';
        node.setAttribute('role', error ? 'alert' : 'status');
        if (error) {
            node.style.background = 'rgba(239, 68, 68, 0.08)';
            node.style.borderColor = 'rgba(239, 68, 68, 0.45)';
        }
        node.textContent = message;
        form.appendChild(node);
    };

    function detailsError(code) {
        if (code === 'AUTHORIZATION_DATE_MISMATCH') return 'Vérifiez la date d’expiration : elle doit correspondre à l’état de votre autorisation.';
        if (form.querySelector('[name="poste"]')?.value === communicationPosition) return 'Vérifiez votre profil, votre date de début et le lien obligatoire vers votre portfolio. Pour un stage, indiquez aussi la durée, l’école, la filière et au moins 4 liens distincts vers des vidéos que vous avez montées. Utilisez des liens https:// ou http:// consultables par notre équipe.';
        return 'Vérifiez vos disponibilités et les informations de qualification avant l’envoi.';
    }

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const isCommunication = form.querySelector('[name="poste"]')?.value === communicationPosition;
        for (const [name, message] of [['weekdays', 'Choisissez au moins un jour de semaine ou indiquez votre disponibilité le samedi.'],
            ['periods', 'Choisissez au moins un horaire.']]) {
            const first = form.querySelector(`[name="${name}"]`);
            if (first) first.setCustomValidity(isCommunication || form.querySelector(`[name="${name}"]:checked`)
                || (name === 'weekdays' && form.querySelector('[name="saturday"]:checked')?.value === 'yes') ? '' : message);
        }
        if (!form.checkValidity()) {
            form.reportValidity();
            return;
        }

        const submitButton = form.querySelector('button[type="submit"]');
        if (submitButton.disabled) return;
        const originalText = submitButton.innerHTML;
        const data = new FormData(form);
        let details;
        try { details = readDetails(data); }
        catch (error) {
            showMessage(detailsError(error.message), true);
            return;
        }
        const cv = data.get('cv');
        const lettre = data.get('lettre');
        if (!cv || !cv.size) {
            showMessage('Ajoute ton CV avant d\'envoyer la candidature.', true);
            return;
        }
        if (cv.size > maxFileSize || (lettre && lettre.size > maxFileSize)) {
            showMessage('Chaque document doit peser 1,5 Mo maximum.', true);
            return;
        }

        submitButton.disabled = true;
        submitButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Envoi en cours...';
        try {
            const response = await fetch('/.netlify/functions/submit-candidature', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    prenom: data.get('prenom'),
                    nom: data.get('nom'),
                    email: data.get('email'),
                    telephone: data.get('telephone'),
                    poste: data.get('poste'),
                    disponibilites: isCommunication ? '' : detailsApi.fields(details, data.get('poste')).slice(0, 6).map(([label, value]) => `${label} : ${value}`).join('\n'),
                    recruitment_details: details,
                    message: data.get('message'),
                    cv: await toDataUrl(cv),
                    lettre: lettre && lettre.size ? await toDataUrl(lettre) : null
                })
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.ok) {
                throw new Error(result.error === 'INVALID_DOCUMENT'
                    ? 'Le format ou la taille d\'un document n\'est pas accepté.'
                    : result.error === 'TOO_MANY_REQUESTS'
                        ? 'Trop de candidatures ont été envoyées. Réessayez plus tard.'
                        : result.error === 'AUTHORIZATION_DATE_MISMATCH'
                            ? 'Vérifiez la date d’expiration : elle doit correspondre à l’état de votre autorisation.'
                            : ['INVALID_RECRUITMENT_DETAILS', 'INVALID_COMMUNICATION_DETAILS', 'INVALID_PORTFOLIO_URL', 'INSUFFICIENT_PORTFOLIO_VIDEOS'].includes(result.error)
                                ? detailsError(result.error)
                                : 'Une erreur est survenue. Réessayez ou contactez-nous directement.');
            }
            form.reset(); updateRole();
            form.querySelectorAll('[name="weekdays"], [name="periods"]').forEach(input => input.setCustomValidity(''));
            showMessage('Candidature enregistrée ! L’équipe de l’Auto-École Breteuil peut maintenant consulter votre dossier. '
                + (result.receipt_email_sent ? 'Un accusé de réception a été envoyé à votre adresse email.'
                    : 'Un accusé de réception vous sera envoyé par email.'));
        } catch (error) {
            console.error('Recruitment submission:', error);
            showMessage(error.message || 'Une erreur est survenue. Reessaie plus tard.', true);
        } finally {
            submitButton.disabled = false;
            submitButton.innerHTML = originalText;
        }
    });
})();

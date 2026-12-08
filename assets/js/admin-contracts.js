(function () {
    'use strict';

    const state = {
        students: [], requests: [], classicSwitchRequests: [], contracts: [], settings: {}, settingsMissing: [],
        selectedEmail: '', selectedRequestId: '', signedCopySource: null, pdfUrl: '', previewFingerprint: '', conventionProgramError: '', initialized: false
    };
    const DEFAULT_THEORY_DESCRIPTION = 'Accès individuel à distance à la plateforme Code Rousseau pendant 12 mois à compter de la date d’inscription, sous réserve de l’activation du compte.';
    const DEFAULT_DELIVERY_METHOD = 'L’enseignement théorique est dispensé à distance sur la plateforme Code Rousseau pendant la durée d’accès prévue au contrat. L’enseignement pratique est réalisé en véhicule-école à double commande, principalement sur voies ouvertes à la circulation, selon une progression adaptée aux acquis constatés. Les leçons sont planifiées du lundi au samedi, de 7 h à 19 h, parmi les créneaux effectivement publiés, sous réserve des disponibilités des enseignants et des véhicules. Le rythme dépend des disponibilités communiquées par l’élève, de sa progression, des fermetures de l’établissement, des conditions de circulation et de sécurité, ainsi que des contraintes administratives. Toute réservation, modification ou annulation reste soumise aux délais et conditions prévus au présent contrat et au règlement intérieur.';
    const conventionMinuteFields = {
        practical_minutes: 'frameworkPracticalMinutes',
        road_minutes: 'frameworkRoadMinutes',
        distance_minutes: 'frameworkDistanceMinutes',
        other_in_person_minutes: 'frameworkOtherInPersonMinutes',
        supervised_simulator_minutes: 'frameworkSupervisedSimulatorMinutes'
    };
    const conventionPercent = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 2 });
    const classicSwitchEndpoint = '/.netlify/functions/admin-classic-contract-switch';
    const classicSwitchWrites = new Set();
    let classicSwitchRead = 0;

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, (character) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    function normalize(value) {
        return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    }

    function dateFr(value) {
        if (!value) return 'Non renseignée';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return 'Non renseignée';
        return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
    }

    function money(cents) {
        return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(Number(cents || 0) / 100);
    }

    function toCents(value) {
        const amount = Number(String(value ?? '').replace(',', '.'));
        return Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100)) : 0;
    }

    function addMonths(dateValue, months) {
        if (!dateValue) return '';
        const date = new Date(`${dateValue}T12:00:00`);
        if (Number.isNaN(date.getTime())) return '';
        date.setMonth(date.getMonth() + Number(months || 12));
        return date.toISOString().slice(0, 10);
    }

    function syncContractDates() {
        const signingDate = document.getElementById('signingDate').value;
        const duration = document.getElementById('trainingDuration').value;
        document.getElementById('trainingStart').value = signingDate;
        document.getElementById('trainingEnd').value = addMonths(signingDate, duration);
    }

    async function api(options = {}, endpoint = '/.netlify/functions/admin-contracts') {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('AUTH_REQUIRED');
        const request = await fetch(endpoint, {
            cache: 'no-store', ...options,
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(options.headers || {}) }
        });
        const result = await request.json().catch(() => ({}));
        if (!request.ok || !result.ok) {
            const error = new Error(result.error || 'CONTRACT_REQUEST_FAILED');
            error.status = request.status;
            error.missing = result.missing || [];
            throw error;
        }
        return result;
    }

    function setFeedback(id, message = '', type = '') {
        const element = document.getElementById(id);
        if (!element) return;
        element.textContent = message;
        element.className = `form-feedback${type ? ` ${type}` : ''}`;
    }

    function clearConfirmationError(input) {
        input.removeAttribute('aria-invalid');
        input.closest('.annex-confirmation')?.classList.remove('needs-confirmation');
    }

    function requireConfirmation(id, message) {
        const input = document.getElementById(id);
        if (input.checked) {
            clearConfirmationError(input);
            return true;
        }
        input.setAttribute('aria-invalid', 'true');
        input.closest('.annex-confirmation')?.classList.add('needs-confirmation');
        setFeedback('contractFeedback', message, 'error');
        document.getElementById('contractAnnexes')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        window.setTimeout(() => input.focus({ preventScroll: true }), 250);
        return false;
    }

    function switchTab(name) {
        document.querySelectorAll('[data-contract-tab]').forEach((button) => {
            const active = button.dataset.contractTab === name;
            button.classList.toggle('active', active);
            button.setAttribute('aria-selected', String(active));
        });
        document.querySelectorAll('[data-contract-view]').forEach((view) => { view.hidden = view.dataset.contractView !== name; });
        if (name === 'classic-switch') void loadClassicSwitches();
    }

    function renderRequestCounts() {
        const pending = state.requests.filter(request => request.status === 'pending').length;
        const classicPending = state.classicSwitchRequests.filter(change => ['pending', 'approved', 'payment_review'].includes(change.state)).length;
        const classicPaymentsToReview = state.classicSwitchRequests.filter(change => change.state === 'payment_review').length;
        document.getElementById('metricRequests').textContent = pending + classicPaymentsToReview;
        document.getElementById('classicSwitchBadge').textContent = classicPending ? ` (${classicPending})` : '';
        document.getElementById('classicSwitchCount').textContent = `${classicPending} en cours`;
    }

    function renderMetrics() {
        renderRequestCounts();
        document.getElementById('metricContracts').textContent = state.contracts.length;
        document.getElementById('metricWithout').textContent = state.students.filter((student) => !student.contract_count).length;
        const verified = state.settings.legal_confirmed === true && state.settingsMissing.length === 0;
        const legal = document.getElementById('metricLegal');
        const card = document.getElementById('metricLegalCard');
        legal.textContent = verified ? 'Validée' : `${state.settingsMissing.length} manque${state.settingsMissing.length > 1 ? 's' : ''}`;
        card.classList.toggle('ready', verified);
        card.classList.toggle('attention', !verified);
        const alert = document.getElementById('legalAlert');
        alert.classList.toggle('success', verified);
        alert.querySelector('i').className = `fas ${verified ? 'fa-circle-check' : 'fa-triangle-exclamation'}`;
        alert.querySelector('strong').textContent = verified ? 'Fiche établissement vérifiée' : 'Vérification juridique requise';
        document.getElementById('legalAlertText').textContent = verified
            ? 'La génération définitive est autorisée. Chaque contrat reste à relire avant attribution.'
            : state.settingsMissing.length
                ? `Complétez ${state.settingsMissing.slice(0, 3).map((item) => item.label).join(', ')}${state.settingsMissing.length > 3 ? ` et ${state.settingsMissing.length - 3} autre(s) mention(s)` : ''}.`
                : 'Enregistrez la fiche en confirmant que les informations ont été contrôlées sur les documents à jour.';
    }

    function renderStudentOptions() {
        const select = document.getElementById('studentEmail');
        const selected = state.selectedEmail || select.value;
        const professional = state.students.filter(student => student.framework?.purpose === 'professional');
        const others = state.students.filter(student => student.framework?.purpose !== 'professional');
        const options = (students) => students.map(student =>
            `<option value="${escapeHtml(student.email)}">${escapeHtml(`${student.last_name} ${student.first_name}`.trim() || student.email)} · ${escapeHtml(student.email)}</option>`
        ).join('');
        select.innerHTML = '<option value="">Sélectionner un élève</option>' +
            (professional.length ? `<optgroup label="Formation professionnelle">${options(professional)}</optgroup>` : '') +
            options(others);
        select.value = selected;
    }

    function renderRequests() {
        const professionalEmails = new Set(state.students.filter(student => student.framework?.purpose === 'professional')
            .map(student => student.email));
        const isProfessional = request => professionalEmails.has(String(request.user_email || '').trim().toLowerCase());
        const pending = state.requests.filter(request => request.status === 'pending').sort((left, right) =>
            Number(isProfessional(right)) - Number(isProfessional(left)));
        document.getElementById('requestCount').textContent = `${pending.length} en attente`;
        const list = document.getElementById('contractRequests');
        if (!pending.length) {
            list.innerHTML = '<div class="empty-panel"><i class="fas fa-circle-check"></i>Aucune demande de contrat en attente.</div>';
            return;
        }
        list.innerHTML = pending.map((request) => `<button class="contract-request${String(request.id) === String(state.selectedRequestId) ? ' active' : ''}" type="button" data-request-id="${escapeHtml(request.id)}" data-email="${escapeHtml(request.user_email)}">
            <span class="contract-request-icon"><i class="fas fa-file-signature"></i></span>
            <span><strong>${escapeHtml(request.user_name || request.user_email)}</strong><span>${escapeHtml(request.user_email)}</span>${isProfessional(request) ? '<span>Formation professionnelle</span>' : ''}</span>
            <time>${escapeHtml(dateFr(request.created_at))}</time>
        </button>`).join('');
        list.querySelectorAll('[data-request-id]').forEach((button) => button.addEventListener('click', () => {
            state.selectedRequestId = button.dataset.requestId;
            document.getElementById('requestTicketId').value = state.selectedRequestId;
            selectStudent(button.dataset.email, true);
            renderRequests();
        }));
    }

    function renderClassicSwitches() {
        const root = document.getElementById('classicSwitchRequests');
        if (!root) return;
        const status = { pending: 'Vérification automatique', approved: 'Vérifiée', declined: 'Clôturée',
            payment_review: 'Paiement reçu · dossier à vérifier', activated: 'Formation classique active' };
        const personalChoices = { selection_error: 'Formation professionnelle choisie par erreur',
            purpose_changed: 'Projet modifié · poursuite à titre personnel' };
        const amount = cents => Number.isSafeInteger(cents) && cents >= 0 ? escapeHtml(money(cents)) : 'À vérifier';
        const courses = value => Number.isSafeInteger(value) && value >= 0 ? value : 'À vérifier';
        root.innerHTML = state.classicSwitchRequests.map(change => {
            const evidence = ['pending', 'approved', 'payment_review', 'activated'].includes(change.state);
            const personalChoice = Object.hasOwn(personalChoices, change.personal_choice) ? personalChoices[change.personal_choice] : '';
            const label = change.state === 'pending' && !personalChoice ? 'Déclaration de l’élève attendue'
                : change.state === 'approved' && change.approval_source === 'automatic' ? 'Vérifiée automatiquement'
                : status[change.state] || 'En vérification';
            const canClose = change.state === 'pending' || (change.state === 'approved' && !change.signed);
            const closeForm = canClose ? `<details><summary>Clôturer la demande</summary>
                <form data-classic-switch-close="${escapeHtml(change.id)}">
                    <label class="field"><span>Motif de la clôture</span><textarea name="reason" minlength="5" maxlength="1000" rows="2" required></textarea><small>Ce motif est visible par l’élève.</small></label>
                    <div class="contract-action-buttons"><button class="secondary-action" type="submit">Fermer la demande</button></div>
                </form></details>` : '';
            return `<article class="contract-step classic-switch-item">
                <div class="classic-switch-head"><h3>${escapeHtml(change.email)}</h3><span class="status-pill">${escapeHtml(label)}</span></div>
                ${personalChoice ? `<p>${escapeHtml(personalChoice)}</p>` : ''}
                ${change.reason ? `<p>${escapeHtml(change.reason)}</p>` : ''}
                ${change.verification_message ? `<p>${escapeHtml(change.verification_message)}</p>` : ''}
                ${evidence ? `<dl class="field-grid three contract-framework-facts">
                    <div><dt>Prix du forfait</dt><dd>${amount(change.total_cents)}</dd></div>
                    <div><dt>${change.state === 'pending' ? 'Versements enregistrés' : 'Déjà encaissé'}</dt><dd>${amount(change.paid_cents)}</dd></div>
                    <div><dt>Solde à régler</dt><dd>${amount(change.remaining_cents)}</dd></div>
                    <div><dt>Cours effectués</dt><dd>${courses(change.completed_courses)}</dd></div>
                    <div><dt>Cours réservés</dt><dd>${courses(change.reserved_courses)}</dd></div>
                </dl>` : ''}
                ${closeForm}
            </article>`;
        }).join('') || '<p role="status">Aucune demande de changement de parcours.</p>';
        root.querySelectorAll('[data-classic-switch-close]').forEach(form => form.addEventListener('submit', closeClassicSwitch));
    }

    async function loadClassicSwitches({ quiet = false } = {}) {
        const root = document.getElementById('classicSwitchRequests');
        if (!root) return;
        const revision = ++classicSwitchRead;
        const token = window.authSession?.getToken?.();
        try {
            const result = await api({}, classicSwitchEndpoint);
            if (revision !== classicSwitchRead || token !== window.authSession?.getToken?.()) return;
            state.classicSwitchRequests = Array.isArray(result.requests) ? result.requests : [];
            renderClassicSwitches();
            renderRequestCounts();
            if (!quiet) setFeedback('classicSwitchFeedback');
        } catch {
            if (revision !== classicSwitchRead || token !== window.authSession?.getToken?.()) return;
            root.innerHTML = '<p role="status">Les demandes de passage en formation classique sont indisponibles pour le moment.</p>';
        }
    }

    async function closeClassicSwitch(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const id = form.dataset.classicSwitchClose;
        const reason = form.querySelector('[name="reason"]').value.trim();
        if (classicSwitchWrites.has(id)) return;
        if (reason.length < 5) {
            setFeedback('classicSwitchFeedback', 'Renseigne le motif de la clôture.', 'error');
            return;
        }
        const token = window.authSession?.getToken?.();
        const buttons = form.querySelectorAll('button');
        classicSwitchWrites.add(id);
        buttons.forEach(button => { button.disabled = true; });
        setFeedback('classicSwitchFeedback', 'Clôture de la demande…');
        try {
            await api({ method: 'POST', body: JSON.stringify({ action: 'decline', id, reason }) }, classicSwitchEndpoint);
            if (token !== window.authSession?.getToken?.()) return;
            await loadClassicSwitches({ quiet: true });
            if (token !== window.authSession?.getToken?.()) return;
            setFeedback('classicSwitchFeedback', 'La demande a été clôturée.', 'success');
        } catch (error) {
            if (token !== window.authSession?.getToken?.()) return;
            const conflict = error.status === 409;
            if (conflict) await loadClassicSwitches({ quiet: true });
            if (token !== window.authSession?.getToken?.()) return;
            setFeedback('classicSwitchFeedback', conflict ? 'Le dossier a changé. Vérifie son statut avant de réessayer.'
                : 'La clôture n’a pas pu être confirmée. Actualise les demandes avant de réessayer.', 'error');
        } finally {
            classicSwitchWrites.delete(id);
            buttons.forEach(button => { button.disabled = false; });
        }
    }

    function renderHistory() {
        const query = normalize(document.getElementById('historySearch')?.value);
        const isProfessional = contract => ['self_funded_professional', 'funded_professional'].includes(contract.framework?.kind);
        const visible = state.contracts.filter(contract => !query || normalize(`${contract.student_email} ${contract.contract_reference} ${contract.label}`).includes(query))
            .sort((left, right) => Number(isProfessional(right)) - Number(isProfessional(left)));
        const tbody = document.getElementById('contractHistory');
        if (!visible.length) {
            tbody.innerHTML = '<tr><td colspan="6">Aucun contrat attribué.</td></tr>';
            return;
        }
        tbody.innerHTML = visible.map((contract) => `<tr>
            <td><strong>${escapeHtml(contract.student_email)}</strong><br><small>${escapeHtml(contract.label || '')}</small>${contract.framework?.kind && contract.framework.kind !== 'unclassified' ? `<br><small>${escapeHtml(contract.framework.payer)} · ${escapeHtml(contract.framework.conclusion)}</small>` : ''}</td>
            <td>${escapeHtml(contract.contract_reference || 'Ancien document')}</td>
            <td>${escapeHtml(dateFr(contract.issued_at || contract.created_at))}</td>
            <td>${contract.email_sent_at ? '<span class="status-pill"><i class="fas fa-check"></i>Envoyé</span>' : '<span>À vérifier</span>'}</td>
            <td><span class="status-pill"><i class="fas fa-lock"></i>${escapeHtml(contract.internal_funding_draft ? 'Projet interne · accord du financeur à vérifier' : contract.paper_copy_deposited ? 'Copie signée déposée' : contract.awaiting_paper_signature ? 'Signatures sur place en attente' : contract.status === 'fully_signed' ? 'Signé par les deux parties' : contract.status === 'accepted_online' ? 'Signature de l’auto-école en attente' : contract.status === 'declined' ? 'Refusé - remboursement à vérifier' : contract.status === 'signed_copy' ? 'Copie signée' : 'Disponible')}</span></td>
            <td>${contract.file_url ? `<a class="table-link" href="${escapeHtml(contract.file_url)}" target="_blank" rel="noopener" title="Ouvrir le PDF"><i class="fas fa-file-pdf"></i></a>` : '–'}${contract.contract_review && ['fully_signed', 'signed_copy'].includes(contract.status) ? ` <button class="table-link" type="button" data-review-contract="${escapeHtml(contract.id)}">Suivi du dossier</button>` : ''}${contract.awaiting_paper_signature && !contract.internal_funding_draft ? ` <button class="table-link" type="button" data-upload-paper-contract="${escapeHtml(contract.id)}">Déposer la copie signée</button>` : ''}</td>
        </tr>`).join('');
    }

    function renderSettings() {
        document.querySelectorAll('[data-setting]').forEach((field) => {
            const value = state.settings[field.dataset.setting];
            if (field.type === 'checkbox') field.checked = value === true;
            else field.value = value || '';
        });
        document.getElementById('confirmAccuracy').checked = state.settings.legal_confirmed === true;
        updateGuaranteeRequirements();
        updateQualityLabelRequirements();
        renderSettingsChecklist();
    }

    function renderSettingsChecklist() {
        const list = document.getElementById('settingsChecklist');
        if (!state.settingsMissing.length && state.settings.legal_confirmed) {
            list.innerHTML = '<li class="complete"><i class="fas fa-circle-check"></i>Toutes les mentions obligatoires ont été renseignées et confirmées.</li>';
            return;
        }
        const missing = state.settingsMissing.length ? state.settingsMissing : [{ label: 'Confirmation finale de l’exactitude' }];
        list.innerHTML = missing.map((item) => `<li><i class="fas fa-circle-exclamation"></i>${escapeHtml(item.label)}</li>`).join('');
    }

    function radioValue(name) {
        return document.querySelector(`input[name="${name}"]:checked`)?.value || '';
    }

    function checkRadio(name, value) {
        const field = document.querySelector(`input[name="${name}"][value="${value}"]`);
        if (field) field.checked = true;
    }

    function contractFramework() {
        return state.students.find(student => student.email === state.selectedEmail)?.framework || {};
    }

    function conventionCourseCount(student) {
        const terms = student?.contract_terms;
        return terms?.convention_per_course === true && Number.isSafeInteger(terms.practical_lessons) && terms.practical_lessons > 0
            ? terms.practical_lessons : 0;
    }

    function conventionMinutes() {
        return Object.fromEntries(Object.entries(conventionMinuteFields).filter(([, id]) => !document.getElementById(id).disabled).map(([key, id]) => {
            const value = document.getElementById(id).value.trim();
            const minutes = Number(value);
            return [key, value && Number.isSafeInteger(minutes) && minutes >= 0 && minutes <= 60000 ? minutes : null];
        }));
    }

    function durationLabel(minutes) {
        const hours = Math.floor(minutes / 60);
        const remainder = minutes % 60;
        return hours ? `${hours} h${remainder ? ` ${remainder} min` : ''}` : `${remainder} min`;
    }

    function updateConventionProgram() {
        const student = state.students.find(item => item.email === state.selectedEmail);
        const count = conventionCourseCount(student);
        const practice = document.getElementById('frameworkPracticalMinutes');
        const road = document.getElementById('frameworkRoadMinutes');
        const exception = document.getElementById('frameworkPracticeException');
        const explanation = document.getElementById('frameworkPracticeExplanation');
        const included = document.getElementById('frameworkPracticeIncluded');
        const distanceDelivery = document.getElementById('frameworkDistanceDelivery');
        const warning = document.getElementById('frameworkProgramWarning');
        const summary = document.getElementById('frameworkProgramSummary');
        const programStatus = document.getElementById('frameworkProgramStatus');
        const pack = document.getElementById('frameworkProgramPack');
        const evaluation = document.getElementById('frameworkProgramEvaluation');
        const calculated = !exception.disabled && count > 0;
        document.querySelectorAll('[data-framework-manual-duration]').forEach(field => {
            field.hidden = calculated;
            const input = field.querySelector('input');
            input.disabled = exception.disabled || calculated;
            input.required = !input.disabled;
        });
        document.getElementById('frameworkCalculatedProgram').hidden = !calculated;
        summary.hidden = calculated;
        programStatus.hidden = calculated;
        document.getElementById('frameworkProgramHelp').textContent = calculated
            ? 'Chaque cours comprend 45 minutes de pratique et 15 minutes d’enseignement à distance. Indique la part de pratique prévue en circulation et, le cas échéant, sur simulateur avec enseignant.'
            : 'Renseigne toutes les durées prévues au programme, en minutes. Saisis 0 pour une modalité absente. Pour le code en ligne, indique le temps d’apprentissage prévu.';
        if (calculated) {
            document.getElementById('frameworkCalculatedPractice').textContent = durationLabel(count * 45);
            document.getElementById('frameworkCalculatedDistance').textContent = durationLabel(count * 15);
            document.getElementById('frameworkCalculatedTotal').textContent = `${durationLabel(count * 60)} · 25 % à distance`;
        }
        practice.setCustomValidity('');
        road.setCustomValidity('');
        explanation.setCustomValidity('');
        warning.hidden = true;
        state.conventionProgramError = '';
        const { practical_minutes = calculated ? count * 45 : null, road_minutes = null,
            distance_minutes = calculated ? count * 15 : null, other_in_person_minutes = calculated ? 0 : null,
            supervised_simulator_minutes = null } = conventionMinutes();
        distanceDelivery.required = !exception.disabled && distance_minutes > 0;
        distanceDelivery.disabled = !distanceDelivery.required;
        document.getElementById('frameworkDistanceDeliveryField').hidden = distanceDelivery.disabled;
        const lessons = Number(document.getElementById('practicalLessons').value);
        const lessonMinutes = Number(document.getElementById('lessonMinutes').value);
        const packMinutes = Number.isSafeInteger(lessons) && lessons > 0 && Number.isSafeInteger(lessonMinutes) && lessonMinutes > 0
            ? lessons * lessonMinutes : null;
        pack.textContent = packMinutes === null
            ? 'Durée pratique du forfait à vérifier. Renseigne la durée prévue pour l’ensemble du programme.'
            : `Forfait inscrit · ${lessons} cours de ${lessonMinutes} min, soit ${durationLabel(packMinutes)} de pratique.`;
        const evaluationHours = student?.evaluation?.source === 'student_questionnaire' ? 0 : Number(student?.evaluation?.recommended_hours);
        const evaluationMinutes = Number.isFinite(evaluationHours) && evaluationHours > 0 ? evaluationHours * 60 : 0;
        evaluation.textContent = evaluationMinutes ? `Évaluation de départ · ${durationLabel(evaluationMinutes)} de formation pratique prévisionnelle.` : '';
        evaluation.hidden = !evaluationMinutes;
        const extra = !exception.disabled && !calculated && packMinutes !== null && practical_minutes > packMinutes;
        const exceptionSelected = exception.value === 'other_licence';
        const simulator = supervised_simulator_minutes || 0;
        included.required = extra;
        included.disabled = !extra;
        document.getElementById('frameworkPracticeIncludedField').hidden = !extra;
        if (!extra) included.checked = false;
        explanation.required = !exception.disabled && (exceptionSelected || simulator > 0 || extra);
        explanation.disabled = exception.disabled || (calculated && !explanation.required);
        if (calculated && explanation.disabled) explanation.value = '';
        document.getElementById('frameworkPracticeExplanationField').hidden = calculated && !explanation.required;
        document.getElementById('frameworkPracticeExplanationRequired').hidden = !explanation.required;

        const required = [practical_minutes, distance_minutes, other_in_person_minutes];
        if (required.includes(null)) {
            const legacy = contractFramework().distance_teaching_percent;
            summary.textContent = required.every(value => value === null) && road_minutes === null && supervised_simulator_minutes === null && Number.isFinite(legacy)
                ? `Ancienne part à distance déclarée · ${conventionPercent.format(legacy / 100)}. Durées à renseigner.`
                : 'Durée et part à distance à calculer';
            return;
        }
        const total = practical_minutes + distance_minutes + other_in_person_minutes;
        summary.textContent = total > 0 ? `${durationLabel(total)} au total · ${conventionPercent.format(distance_minutes / total)} à distance`
            : 'Vérifie les durées du programme';
        const automatic = radioValue('transmission') === 'automatic';
        const minimumPractice = automatic ? 780 : 1200;
        const minimumRoad = automatic ? 600 : 900;
        const minimumRoadWithSimulator = automatic ? 420 : 600;
        const practiceError = practical_minutes <= 0 ? 'La durée pratique doit dépasser 0 minute.'
            : practical_minutes < packMinutes ? `Prévois au moins ${durationLabel(packMinutes)} pour couvrir les cours du forfait.`
            : practical_minutes < evaluationMinutes ? `Prévois au moins ${durationLabel(evaluationMinutes)} selon l’évaluation de départ.`
            : !exceptionSelected && practical_minutes < minimumPractice ? `Prévois au moins ${durationLabel(minimumPractice)} de formation pratique.` : '';
        const roadError = road_minutes === null ? '' : road_minutes + simulator > practical_minutes
            ? 'La conduite en circulation et le simulateur avec enseignant doivent tenir dans la durée pratique totale.'
            : !exceptionSelected && (road_minutes < minimumRoadWithSimulator || road_minutes + simulator < minimumRoad)
                ? `Prévois ${durationLabel(minimumRoad)} en circulation. Le simulateur avec enseignant peut couvrir une partie, avec au moins ${durationLabel(minimumRoadWithSimulator)} en circulation.` : '';
        const explanationError = explanation.required && !explanation.value.trim()
            ? 'Précise l’organisation et le règlement des heures complémentaires, le simulateur ou le justificatif de l’exception.' : '';
        if (calculated && practiceError) {
            state.conventionProgramError = `Ce forfait prévoit ${durationLabel(practical_minutes)} de pratique. ${practiceError} L’aperçu reste disponible.`;
        } else {
            practice.setCustomValidity(practiceError);
        }
        road.setCustomValidity(roadError);
        explanation.setCustomValidity(explanationError);
        warning.textContent = [state.conventionProgramError || practiceError, roadError, explanationError].filter(Boolean).join(' ');
        warning.hidden = !warning.textContent;
        programStatus.hidden = calculated && warning.hidden;
    }

    function fundingEvidence() {
        const framework = contractFramework();
        if (!['employer', 'organization', 'mixed'].includes(framework.payer)) return undefined;
        const amount = document.getElementById('frameworkCoverageAmount').value.trim();
        const funderType = document.getElementById('frameworkFunderType').value;
        const buyerIsFunder = document.getElementById('frameworkBuyerIsFunder').value;
        const convention = funderType && funderType !== 'cpf';
        const calculated = conventionCourseCount(state.students.find(item => item.email === state.selectedEmail)) > 0;
        return {
            funder_name: document.getElementById('frameworkFunderName').value.trim(),
            address: document.getElementById('frameworkFunderAddress').value.trim(),
            contact: document.getElementById('frameworkFunderContact').value.trim(),
            funder_type: funderType,
            agreement_reference: document.getElementById('frameworkAgreementReference').value.trim(),
            payment_terms: document.getElementById('frameworkPaymentTerms').value.trim(),
            ...(amount ? { coverage_amount_cents: toCents(amount) } : {}),
            ...(convention ? {
                ...(buyerIsFunder === 'yes' ? { buyer_is_funder: true } : buyerIsFunder === 'no' ? {
                    buyer_is_funder: false,
                    buyer_name: document.getElementById('frameworkBuyerName').value.trim(),
                    buyer_address: document.getElementById('frameworkBuyerAddress').value.trim()
                } : {}),
                buyer_representative: document.getElementById('frameworkBuyerRepresentative').value.trim(),
                ...conventionMinutes(),
                distance_delivery: document.getElementById('frameworkDistanceDelivery').value.trim(),
                practice_exception: document.getElementById('frameworkPracticeException').value,
                practice_explanation: document.getElementById('frameworkPracticeExplanation').disabled ? '' : document.getElementById('frameworkPracticeExplanation').value.trim(),
                ...(!calculated
                    ? { practice_included_in_price: document.getElementById('frameworkPracticeIncluded').checked === true } : {})
            } : {})
        };
    }

    function renderFrameworkSummary(framework) {
        const target = document.getElementById('contractFrameworkSummary');
        const complete = framework.purpose && framework.payer && framework.conclusion_mode;
        let title = 'Cadre à préciser';
        let detail = state.selectedEmail
            ? 'Demande à l’élève de transmettre les informations manquantes avant de préparer le contrat à signer.'
            : 'Choisis un élève pour afficher les informations transmises.';
        const mode = { agency: 'Conclusion à l’agence.', distance: 'Conclusion à distance.', off_premises: 'Conclusion hors établissement.' }[framework.conclusion_mode] || '';
        document.getElementById('frameworkPurpose').textContent = { personal: 'Permis B classique', professional: 'Formation professionnelle' }[framework.purpose] || 'À préciser';
        document.getElementById('frameworkPayer').textContent = { student: 'L’élève', relative: framework.funder_name || 'Un proche', employer: 'Un employeur', organization: 'Un organisme', mixed: 'Plusieurs financeurs' }[framework.payer] || 'À préciser';
        document.getElementById('frameworkConclusion').textContent = mode.replace(/\.$/, '').replace(/^Conclusion /, '') || 'À préciser';
        if (complete && framework.purpose === 'personal' && ['student', 'relative'].includes(framework.payer)) {
            title = 'Permis B classique';
            detail = `Contrat de conduite classique et règles de consommation applicables. ${mode}`;
        } else if (complete && framework.purpose === 'professional' && framework.payer === 'student') {
            title = 'Formation professionnelle autofinancée';
            detail = `Contrat individuel avec objectif professionnel, rétractation et versements liés à l’avancement. ${mode}`;
        } else if (complete && framework.purpose === 'professional' && ['employer', 'organization', 'mixed'].includes(framework.payer)) {
            title = framework.payer === 'mixed' ? 'Formation professionnelle · financement mixte' : 'Formation professionnelle financée par un tiers';
            detail = `Aperçu préparatoire : convention ou accord du financeur à vérifier. ${framework.payer === 'mixed' ? 'La part éventuelle de l’élève nécessite aussi son contrat adapté. ' : ''}Le circuit du dispositif reste à finaliser avec le financeur ; aucun paiement élève n’est déclenché. ${mode}`;
        } else if (complete) {
            title = 'Financement à examiner';
            detail = 'Ce cas doit être vérifié avant de retenir un contrat ou un paiement. Aucun cadre n’est présumé.';
        }
        target.classList.toggle('is-pending', !complete || title === 'Financement à examiner');
        target.innerHTML = `<strong>${escapeHtml(title)}</strong><p>${escapeHtml(detail)}</p>`;
    }

    function updateProfessionalPurpose() {
        const framework = contractFramework();
        const purpose = framework.purpose;
        const enabled = purpose === 'professional';
        const funded = ['employer', 'organization', 'mixed'].includes(framework.payer);
        document.getElementById('professionalPurposeSection').hidden = !enabled;
        document.getElementById('professionalPurposeDetails').hidden = !enabled;
        document.getElementById('frameworkFunderDetails').hidden = !funded;
        ['frameworkFunderName', 'frameworkFunderAddress', 'frameworkFunderContact'].forEach(id => {
            const input = document.getElementById(id); input.disabled = !funded; input.required = funded;
        });
        document.querySelectorAll('[data-framework-funding]').forEach(field => { field.hidden = !funded; });
        document.getElementById('frameworkFunderTypeField').hidden = !funded;
        ['frameworkFunderType', 'frameworkAgreementReference', 'frameworkCoverageAmount', 'frameworkPaymentTerms'].forEach(id => {
            const input = document.getElementById(id); input.disabled = !funded; input.required = funded;
        });
        const funderType = document.getElementById('frameworkFunderType');
        for (const option of funderType.options) option.disabled = framework.payer === 'organization' && option.value === 'employer';
        if (framework.funder_type) funderType.value = framework.funder_type;
        else if (framework.payer === 'employer') funderType.value = 'employer';
        else if (framework.payer === 'organization' && funderType.value === 'employer') funderType.value = '';
        funderType.disabled = !funded || Boolean(framework.funder_type) || framework.payer === 'employer';
        const convention = funded && Boolean(funderType.value) && funderType.value !== 'cpf';
        const buyerIsFunder = document.getElementById('frameworkBuyerIsFunder');
        const separateBuyer = convention && buyerIsFunder.value === 'no';
        document.querySelectorAll('[data-framework-convention]').forEach(field => { field.hidden = !convention; });
        document.querySelectorAll('[data-framework-buyer]').forEach(field => { field.hidden = !separateBuyer; });
        for (const id of ['frameworkBuyerName', 'frameworkBuyerAddress']) {
            const input = document.getElementById(id);
            input.disabled = !separateBuyer;
            input.required = separateBuyer;
        }
        for (const id of ['frameworkBuyerIsFunder', 'frameworkBuyerRepresentative', ...Object.values(conventionMinuteFields), 'frameworkPracticeException', 'frameworkPracticeExplanation']) {
            document.getElementById(id).disabled = !convention;
        }
        buyerIsFunder.required = convention;
        document.getElementById('frameworkBuyerRepresentative').required = convention;
        for (const [key, id] of Object.entries(conventionMinuteFields)) {
            document.getElementById(id).required = convention && key !== 'supervised_simulator_minutes';
        }
        updateConventionProgram();
        const selfFunded = enabled && framework.payer === 'student';
        const review = document.getElementById('professionalScheduleConfirmed');
        document.getElementById('professionalScheduleReview').hidden = !selfFunded;
        review.disabled = !selfFunded;
        review.required = selfFunded;
        document.getElementById('trainerReferences').disabled = !enabled;
        document.getElementById('trainerReferences').required = enabled;
        if (!selfFunded) review.checked = false;
        const plan = document.getElementById('paymentPlan');
        for (const option of plan.options) option.disabled = selfFunded && option.value !== 'installments';
        if (selfFunded) plan.value = 'installments';
        if (funded) plan.value = 'other';
        const offPremises = purpose === 'personal' && framework.conclusion_mode === 'off_premises';
        if (offPremises) plan.value = 'single';
        plan.disabled = funded || offPremises;
        for (const id of ['paymentMethod', 'paymentSchedule']) {
            const field = document.getElementById(id);
            field.disabled = selfFunded || funded || offPremises;
            field.required = !field.disabled;
            field.closest('label').hidden = field.disabled;
        }
        const remote = framework.conclusion_mode === 'distance' || framework.conclusion_mode === 'off_premises';
        document.getElementById('remoteContract').checked = remote;
        ['earlyStart', 'waiver'].forEach(id => {
            const input = document.getElementById(id);
            input.disabled = framework.conclusion_mode !== 'off_premises' || purpose !== 'personal';
            input.closest('label').hidden = input.disabled;
            if (input.disabled) input.checked = false;
        });
        const publishButton = document.getElementById('publishContract');
        const fundedButton = document.getElementById('recordFundedContract');
        const exportButton = document.getElementById('exportFundingConvention');
        const student = state.students.find(student => student.email === state.selectedEmail);
        const storedPurpose = student?.professional_purpose;
        const qualified = Boolean(purpose && framework.payer && framework.conclusion_mode
            && (!enabled || (storedPurpose?.project && storedPurpose?.permit_role)));
        const unsupported = (enabled && framework.payer === 'relative') || (!enabled && funded);
        if (fundedButton) fundedButton.hidden = !qualified || unsupported || !funded;
        exportButton.hidden = !qualified || unsupported || !convention;
        publishButton.hidden = funded;
        publishButton.disabled = funded || unsupported || !qualified || student?.automatic_contract_ready === true;
        publishButton.textContent = framework.conclusion_mode === 'distance' ? 'Générer et attribuer' : 'Générer pour signature sur place';
        publishButton.title = student?.automatic_contract_ready === true ? 'Le dossier a déjà été préparé. Retrouve le PDF dans l’historique.'
            : funded ? 'Le financement et le circuit du financeur doivent être vérifiés avant attribution.' : unsupported ? 'Ce financement doit être examiné avant attribution.' : '';
        renderFrameworkSummary(framework);
    }

    function teacherAnswers() {
        return window.evaluationPaperRubric.fields.map(field => {
            const inputs = [...document.querySelectorAll(`[data-teacher-criterion="${field.id}"] input:checked, select[data-teacher-criterion="${field.id}"]`)];
            const selection = inputs.filter(input => !input.disabled && input.value).map(input => input.value);
            return { id: field.id, selection: selection.length ? selection : null };
        });
    }

    function syncTeacherCriteria() {
        const active = new Set(window.evaluationPaperRubric.activeFields(teacherAnswers()).map(field => field.id));
        document.querySelectorAll('[data-teacher-field]').forEach(field => {
            field.hidden = !active.has(field.dataset.teacherField);
            field.querySelectorAll('input,select').forEach(input => { input.disabled = field.hidden; });
        });
    }

    function renderTeacherCriteria() {
        const rubric = window.evaluationPaperRubric;
        const sections = [...new Set(rubric.fields.map(field => field.section))];
        document.getElementById('teacherEvaluationCriteria').innerHTML = sections.map(section =>
            `<fieldset class="contract-subsection"><legend>${escapeHtml(section)}</legend><div class="field-grid">${rubric.fields.filter(field => field.section === section).map(field => field.multiple
                ? `<fieldset class="field" data-teacher-field="${field.id}" data-teacher-criterion="${field.id}"><legend>${escapeHtml(field.label)}</legend>${field.options.map(option => `<label class="form-check"><input type="checkbox" value="${escapeHtml(option.id)}"><span>${escapeHtml(option.label)}</span></label>`).join('')}</fieldset>`
                : `<label class="field" data-teacher-field="${field.id}"><span>${escapeHtml(field.label)}</span><select data-teacher-criterion="${field.id}"><option value="">À renseigner</option>${field.options.map(option => `<option value="${escapeHtml(option.id)}">${escapeHtml(option.label)}</option>`).join('')}</select></label>`
            ).join('')}</div></fieldset>`
        ).join('');
        syncTeacherCriteria();
    }

    function resetTeacherEvaluation() {
        ['teacherEvaluationDate', 'teacherEvaluationMethod', 'teacherEvaluationName', 'teacherEvaluationAuthorization',
            'teacherEvaluationAuthorizationDate', 'teacherEvaluationHours', 'teacherEvaluationNotes'].forEach(id => { document.getElementById(id).value = ''; });
        renderTeacherCriteria();
        document.getElementById('teacherEvaluationEditor').open = false;
        setFeedback('teacherEvaluationFeedback');
    }

    async function saveTeacherEvaluation() {
        const studentEmail = state.selectedEmail;
        if (!studentEmail) { setFeedback('teacherEvaluationFeedback', 'Choisis l’élève concerné avant de saisir son évaluation.', 'error'); return; }
        const button = document.getElementById('saveTeacherEvaluation');
        if (button.disabled) return;
        const rubric = window.evaluationPaperRubric;
        let answers;
        try { answers = rubric.calculate(teacherAnswers(), { complete: true }).answers; }
        catch (error) { setFeedback('teacherEvaluationFeedback', 'Renseigne chaque critère applicable à la séance d’évaluation.', 'error'); return; }
        const evaluation = {
            evaluated_at: document.getElementById('teacherEvaluationDate').value,
            method: document.getElementById('teacherEvaluationMethod').value.trim(),
            evaluator_name: document.getElementById('teacherEvaluationName').value.trim(),
            authorization_number: document.getElementById('teacherEvaluationAuthorization').value.trim(),
            authorization_date: document.getElementById('teacherEvaluationAuthorizationDate').value,
            recommended_hours: Number(document.getElementById('teacherEvaluationHours').value),
            transmission: radioValue('transmission'),
            notes: document.getElementById('teacherEvaluationNotes').value.trim(),
            rubric_version: rubric.version,
            answers
        };
        const minimum = evaluation.transmission === 'automatic' ? 13 : 20;
        if (!evaluation.evaluated_at || !evaluation.method || !evaluation.evaluator_name || !evaluation.authorization_number
            || !evaluation.authorization_date || !Number.isFinite(evaluation.recommended_hours)
            || evaluation.recommended_hours < minimum || evaluation.recommended_hours > 60 || evaluation.notes.length < 30) {
            setFeedback('teacherEvaluationFeedback', `Vérifie la date, l’enseignant et son autorisation. L’estimation doit être comprise entre ${minimum} et 60 heures et les observations comporter au moins 30 caractères.`, 'error');
            return;
        }
        button.disabled = true;
        setFeedback('teacherEvaluationFeedback', 'Enregistrement de l’évaluation…');
        try {
            const result = await api({ method: 'POST', body: JSON.stringify({ action: 'save_evaluation', student_email: studentEmail, evaluation }) });
            if (state.selectedEmail !== studentEmail) return;
            const student = state.students.find(item => item.email === studentEmail);
            if (student) { student.evaluation = result.evaluation; selectStudent(studentEmail, true); }
            state.previewFingerprint = '';
            setFeedback('teacherEvaluationFeedback', result.contractInvitation?.ready
                ? 'Évaluation enregistrée. Le contrat est disponible pour relecture.'
                : 'Évaluation enregistrée. Ouvre l’aperçu du contrat avant de l’attribuer.', 'success');
        } catch (error) {
            if (state.selectedEmail !== studentEmail) return;
            setFeedback('teacherEvaluationFeedback', error.message === 'INVALID_EVALUATION'
                ? 'L’évaluation est incomplète ou comporte une valeur invalide. Vérifie les critères et les informations de l’enseignant.'
                : 'L’enregistrement n’a pas pu être confirmé. Les saisies restent disponibles.', 'error');
        } finally { button.disabled = false; }
    }

    function checkedPracticalLocations() {
        return [
            ['locationOpenRoads', 'open_roads'],
            ['locationTrack', 'track'],
            ['locationSimulatorInstructor', 'simulator_with_instructor'],
            ['locationSimulatorSolo', 'simulator_without_instructor']
        ].filter(([id]) => document.getElementById(id).checked).map(([, value]) => value);
    }

    function updateTrainingRequirements() {
        const theoryIncluded = document.getElementById('includeTheory').checked;
        const practicalIncluded = document.getElementById('includePractical').checked;
        const subscriptionMessage = !theoryIncluded && !practicalIncluded ? 'Sélectionnez au moins un enseignement.' : '';
        document.getElementById('includeTheory').setCustomValidity(subscriptionMessage);

        document.querySelector('[data-training-theory]').classList.toggle('is-disabled', !theoryIncluded);
        ['theoryDescription'].forEach((id) => {
            const field = document.getElementById(id);
            field.disabled = !theoryIncluded;
            field.required = theoryIncluded;
        });

        document.querySelector('[data-training-practical]').classList.toggle('is-disabled', !practicalIncluded);
        ['practicalLessons', 'practicalFormat'].forEach((id) => {
            const field = document.getElementById(id);
            field.disabled = !practicalIncluded;
            field.required = practicalIncluded;
        });
        ['locationOpenRoads', 'locationTrack', 'locationSimulatorInstructor', 'locationSimulatorSolo'].forEach((id) => {
            document.getElementById(id).disabled = !practicalIncluded;
        });
        const locationField = document.getElementById('locationOpenRoads');
        locationField.setCustomValidity(practicalIncluded && !checkedPracticalLocations().length ? 'Sélectionnez au moins un lieu de formation pratique.' : '');
        document.getElementById('deliveryMethod').required = true;
    }

    function updateGuaranteeRequirements() {
        const guaranteeField = document.querySelector('[data-setting="financial_guarantee"]');
        const enabled = guaranteeField?.value === 'Oui';
        ['guarantor_name', 'guarantor_address', 'guarantee_contract_number', 'guarantee_valid_from', 'guarantee_valid_until', 'guarantee_amount', 'guarantee_renewal_date'].forEach((key) => {
            const field = document.querySelector(`[data-setting="${key}"]`);
            if (!field) return;
            field.required = enabled && key !== 'guarantee_renewal_date';
            field.closest('.field')?.classList.toggle('is-disabled', !enabled);
        });
    }

    function updateQualityLabelRequirements() {
        const labelField = document.querySelector('[data-setting="quality_label"]');
        const enabled = labelField?.value === 'Oui';
        ['quality_label_authority', 'quality_label_valid_until'].forEach((key) => {
            const field = document.querySelector(`[data-setting="${key}"]`);
            if (!field) return;
            field.required = enabled;
            field.closest('.field')?.classList.toggle('is-disabled', !enabled);
        });
        const guaranteeField = document.querySelector('[data-setting="financial_guarantee"]');
        if (enabled && guaranteeField?.value === 'Non') guaranteeField.setCustomValidity('Une école labellisée doit déclarer une garantie financière.');
        else guaranteeField?.setCustomValidity('');
    }

    function addPriceRow(item = {}) {
        const row = document.createElement('tr');
        row.innerHTML = `<td><input class="price-label" value="${escapeHtml(item.label || '')}" readonly></td>
            <td><input class="price-quantity" type="number" min="1" max="100" value="${Number(item.quantity || 1)}" readonly></td>
            <td><input class="price-unit" type="number" min="0" step="0.01" value="${(Number(item.unit_cents || 0) / 100).toFixed(2)}" readonly></td>
            <td><strong class="price-row-total">${money(Number(item.total_cents ?? item.unit_cents ?? 0))}</strong></td>`;
        document.getElementById('priceRows').appendChild(row);
        updatePriceTotal();
    }

    function priceItems() {
        return Array.from(document.querySelectorAll('#priceRows tr')).map((row) => {
            const quantity = Math.max(1, Number(row.querySelector('.price-quantity').value || 1));
            const unit = toCents(row.querySelector('.price-unit').value);
            return { label: row.querySelector('.price-label').value.trim(), quantity, unit_cents: unit, total_cents: unit * quantity };
        }).filter((item) => item.label);
    }

    function updatePriceTotal() {
        let total = 0;
        document.querySelectorAll('#priceRows tr').forEach((row) => {
            const quantity = Math.max(1, Number(row.querySelector('.price-quantity').value || 1));
            const rowTotal = toCents(row.querySelector('.price-unit').value) * quantity;
            total += rowTotal;
            row.querySelector('.price-row-total').textContent = money(rowTotal);
        });
        document.getElementById('priceTotal').textContent = money(total);
        return total;
    }

    function renderStudentSummary(student) {
        const summary = document.getElementById('studentSummary');
        if (!student) { summary.hidden = true; summary.innerHTML = ''; return; }
        summary.hidden = false;
        const rows = [
            ['Identité', `${student.first_name} ${student.last_name}`],
            ['Naissance', dateFr(student.birth_date)],
            ['Adresse', `${student.address || 'Manquante'}, ${student.postal_code || ''} ${student.city || ''}`],
            ['Contact', `${student.phone || 'Manquant'} · ${student.email}`],
            ['NEPH', student.neph || 'Non renseigné'],
            ['Formule', student.pack_label || 'Non renseignée'],
            ['Transmission', student.transmission || 'Non renseignée'],
            ['Première leçon', student.first_lesson ? `${dateFr(student.first_lesson.date)} · ${student.first_lesson.instructor_name || 'enseignant inconnu'}` : 'Aucune leçon réalisée'],
            ['Dernier montant', money(student.amount_cents)]
        ];
        if (student.is_minor) rows.splice(5, 0, ['Représentant légal', student.legal_representative || 'Manquant dans l’inscription']);
        summary.innerHTML = rows.map(([label, value]) => `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('')
            + `<div><span>Évaluation de départ</span><strong id="adminEvaluationStatus">${student.evaluation ? `Réalisée le ${escapeHtml(dateFr(student.evaluation.evaluated_at))}` : 'Vérification…'}</strong></div>`;
        const token = window.authSession?.getToken?.();
        if (!token) return;
        fetch(`/.netlify/functions/student-evaluation-intake?student=${encodeURIComponent(student.email)}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
            .then((response) => response.ok ? response.json() : null)
            .then((data) => {
                if (state.selectedEmail !== student.email) return;
                const target = document.getElementById('adminEvaluationStatus');
                if (!target) return;
                const status = data?.officialEvaluation ? `Réalisée le ${dateFr(data.officialEvaluation.evaluated_at)}`
                    : data?.evaluation ? `Fiche initiale reçue le ${dateFr(data.evaluation.submittedAt)}`
                    : 'Aucune fiche retrouvée';
                target.innerHTML = `${escapeHtml(status)} · <a href="admin-evaluation.html?student=${encodeURIComponent(student.email)}">Consulter la fiche</a>`;
            }).catch(() => { const target = document.getElementById('adminEvaluationStatus'); if (target && state.selectedEmail === student.email) target.textContent = 'Information indisponible'; });
    }

    function setAutomaticDecision(id, title, detail, attention = false) {
        const element = document.getElementById(id);
        if (!element) return;
        element.classList.toggle('attention', attention);
        element.querySelector('strong').textContent = title;
        element.querySelector('em').textContent = detail;
    }

    function renderAutomaticData(student) {
        const identity = document.getElementById('studentIdentitySource');
        const authorization = document.getElementById('evaluatorAuthorizationStatus');
        if (!student) {
            setAutomaticDecision('theoryExamDecision', 'Élève à sélectionner', 'Décision fondée sur le compte Easy Système actif.', true);
            setAutomaticDecision('practicalExamDecision', 'Élève à sélectionner', 'Décision fondée sur l’origine de l’inscription.', true);
            return;
        }

        const identityDetails = [
            `NEPH : ${student.neph || 'non renseigné'}`,
            student.is_minor ? `Représentant légal : ${student.legal_representative || 'manquant'}` : 'Élève majeur : aucun représentant légal'
        ].join(' · ');
        identity.querySelector('small').textContent = identityDetails;
        identity.classList.toggle('success', Boolean(student.neph) && (!student.is_minor || Boolean(student.legal_representative)));

        const lesson = student.first_lesson;
        if (student.evaluation?.source === 'digital_assessment') {
            authorization.classList.add('success');
            authorization.querySelector('strong').textContent = 'Évaluation en ligne terminée';
            authorization.querySelector('small').textContent = 'Le résultat des exercices et la fiche d’évaluation sont enregistrés.';
        } else if (student.evaluation?.source === 'student_questionnaire') {
            authorization.classList.add('success');
            authorization.querySelector('strong').textContent = 'Fiche initiale transmise par l’élève';
            authorization.querySelector('small').textContent = 'Estimation calculée avec le barème et PDF conservé. Aucune nouvelle saisie de la fiche par l’agence.';
        } else if (!lesson) {
            authorization.classList.remove('success');
            authorization.querySelector('strong').textContent = 'Évaluation préalable à vérifier';
            authorization.querySelector('small').textContent = 'L’élève complète son évaluation initiale depuis son espace.';
        } else if (lesson.instructor_profile_complete) {
            authorization.classList.add('success');
            authorization.querySelector('strong').textContent = `Autorisation ${lesson.authorization_number}`;
            authorization.querySelector('small').textContent = `${lesson.instructor_name} · délivrée le ${dateFr(lesson.authorization_date)} · reprise automatiquement dans le PDF.`;
        } else {
            authorization.classList.remove('success');
            authorization.querySelector('strong').textContent = 'Fiche moniteur incomplète';
            authorization.querySelector('small').textContent = `${lesson.instructor_name || 'Enseignant non identifié'} : renseignez son nom complet et son autorisation dans la page Moniteurs.`;
        }
        authorization.querySelector('a').hidden = ['student_questionnaire', 'digital_assessment'].includes(student.evaluation?.source);

        const codeActive = student.code_access?.active === true;
        setAutomaticDecision(
            'theoryExamDecision',
            codeActive ? 'Par l’auto-école' : 'Par ses propres moyens',
            codeActive
                ? `Compte Easy Système actif${student.code_access.expires_at ? ` jusqu’au ${dateFr(student.code_access.expires_at)}` : ''}.`
                : 'Aucun compte Easy Système actif et non expiré n’a été trouvé.'
        );

        const origin = student.registration_origin;
        setAutomaticDecision(
            'practicalExamDecision',
            origin === 'admin' ? 'Par l’auto-école' : 'Par ses propres moyens',
            origin === 'admin'
                ? 'Inscription créée depuis la page administrateur.'
                : origin === 'self'
                    ? 'Inscription effectuée par l’élève sur le site.'
                    : 'Origine non prouvée : le choix le plus prudent est appliqué.',
            origin === 'unknown'
        );
    }

    function selectStudent(studentEmail, preserveEvaluation = false) {
        const previousEmail = state.selectedEmail;
        const student = state.students.find((item) => item.email === String(studentEmail || '').toLowerCase());
        const preserveManualFields = preserveEvaluation && previousEmail === student?.email;
        if (!preserveManualFields) state.previewFingerprint = '';
        if (!preserveManualFields) resetTeacherEvaluation();
        state.selectedEmail = student?.email || '';
        document.getElementById('studentEmail').value = state.selectedEmail;
        renderStudentSummary(student);
        renderAutomaticData(student);
        if (!student) {
            ['frameworkFunderType', 'frameworkFunderName', 'frameworkFunderAddress', 'frameworkFunderContact', 'frameworkAgreementReference', 'frameworkPaymentTerms', 'frameworkCoverageAmount', 'frameworkBuyerIsFunder', 'frameworkBuyerName', 'frameworkBuyerAddress', 'frameworkBuyerRepresentative', ...Object.values(conventionMinuteFields), 'frameworkPracticeException', 'frameworkPracticeExplanation', 'professionalProject', 'professionalPermitRole'].forEach(id => { document.getElementById(id).value = ''; });
            updateProfessionalPurpose();
            return;
        }

        const terms = student.contract_terms || {};
        document.getElementById('studentBirthPlace').value = student.birth_place || '';
        if (!preserveManualFields) {
            const purpose = student.professional_purpose || {};
            const framework = student.framework || {};
            document.getElementById('frameworkPracticeIncluded').checked = framework.practice_included_in_price === true;
            document.getElementById('frameworkDistanceDelivery').value = framework.distance_delivery || '';
            document.getElementById('frameworkFunderType').value = ['employer', 'opco', 'cpf', 'france_travail', 'other'].includes(framework.funder_type) ? framework.funder_type : '';
            for (const [id, key] of [['frameworkFunderName', 'funder_name'], ['frameworkFunderAddress', 'address'], ['frameworkFunderContact', 'contact'], ['frameworkAgreementReference', 'agreement_reference'], ['frameworkPaymentTerms', 'payment_terms'], ['frameworkBuyerName', 'buyer_name'], ['frameworkBuyerAddress', 'buyer_address'], ['frameworkBuyerRepresentative', 'buyer_representative']]) {
                document.getElementById(id).value = typeof framework[key] === 'string' ? framework[key] : '';
            }
            document.getElementById('frameworkCoverageAmount').value = Number.isSafeInteger(framework.coverage_amount_cents) && framework.coverage_amount_cents > 0 ? (framework.coverage_amount_cents / 100).toFixed(2) : '';
            document.getElementById('frameworkBuyerIsFunder').value = typeof framework.buyer_is_funder === 'boolean' ? (framework.buyer_is_funder ? 'yes' : 'no') : '';
            for (const [key, id] of Object.entries(conventionMinuteFields)) {
                document.getElementById(id).value = Number.isSafeInteger(framework[key]) ? String(framework[key]) : '';
            }
            document.getElementById('frameworkPracticeException').value = framework.practice_exception === 'other_licence' ? 'other_licence' : '';
            document.getElementById('frameworkPracticeExplanation').value = framework.practice_explanation || '';
            document.getElementById('professionalProject').value = purpose.project || 'À préciser par l’élève';
            document.getElementById('professionalPermitRole').value = purpose.permit_role || 'À préciser par l’élève';
            document.getElementById('trainerReferences').value = student.trainer_references || terms.trainer_references || '';
        }
        document.getElementById('trainingPack').value = terms.pack_label || student.pack_label || '';
        document.getElementById('trainingDuration').value = '12';
        document.getElementById('practicalLessons').value = terms.practical_lessons || student.practical_lessons || '';
        document.getElementById('estimatedHours').value = terms.estimated_hours || '';
        document.getElementById('lessonMinutes').value = String(terms.lesson_unit_minutes || 45);
        document.getElementById('paymentMethod').value = student.payment_method || '';
        document.getElementById('paymentSchedule').value = terms.total_cents ? 'Montant enregistré dans le dossier de l’élève; à vérifier avec la comptabilité.' : '';
        document.getElementById('paymentPlan').value = '';
        document.getElementById('paidAmount').value = student.paid_cents ? (student.paid_cents / 100).toFixed(2) : '0.00';
        document.getElementById('includeTheory').checked = terms.includes_theory !== false;
        document.getElementById('includePractical').checked = terms.includes_practical === true;
        document.getElementById('theoryDescription').value = DEFAULT_THEORY_DESCRIPTION;
        document.getElementById('deliveryMethod').value = document.getElementById('deliveryMethod').value || DEFAULT_DELIVERY_METHOD;
        document.getElementById('practicalFormat').value = document.getElementById('includePractical').checked ? 'individual' : '';
        document.getElementById('locationOpenRoads').checked = document.getElementById('includePractical').checked;
        document.getElementById('locationTrack').checked = false;
        document.getElementById('locationSimulatorInstructor').checked = false;
        document.getElementById('locationSimulatorSolo').checked = false;
        document.getElementById('evaluationDate').value = terms.evaluation_date || '';
        const evaluation = student.evaluation || {};
        document.getElementById('evaluationDate').value = evaluation.evaluated_at || '';
        document.getElementById('evaluationMethod').value = evaluation.method || '';
        document.getElementById('estimatedHours').value = evaluation.recommended_hours || '';
        document.getElementById('evaluatorName').value = evaluation.evaluator_name || '';
        const questionnaire = evaluation.source === 'student_questionnaire';
        const sourceField = document.getElementById('evaluatorName');
        const digitalAssessment = evaluation.source === 'digital_assessment';
        sourceField.required = !questionnaire;
        sourceField.closest('label').querySelector('span').textContent = questionnaire || digitalAssessment
            ? 'Source de l’évaluation' : 'Enseignant de l’évaluation *';
        if (questionnaire) {
            sourceField.value = 'Réponses transmises par l’élève';
            const ranges = evaluation.questionnaire_data?.estimate?.ranges || {};
            document.getElementById('estimatedHours').value = Object.entries(ranges).map(([key, range]) =>
                `${range.minLessons === range.maxLessons ? range.minLessons : range.minLessons + ' à ' + range.maxLessons} cours de 45 min (${range.minHours === range.maxHours ? range.minHours : range.minHours + ' à ' + range.maxHours} h)${Object.keys(ranges).length > 1 ? key === 'auto' ? ' auto' : ' manuelle' : ''}`).join(' · ');
        }
        const evaluationLink = document.getElementById('openEvaluationSheet');
        if (evaluationLink) evaluationLink.href = `admin-evaluation.html?student=${encodeURIComponent(student.email)}`;
        if (!preserveManualFields) {
            ['signingDate'].forEach((id) => {
                document.getElementById(id).value = '';
            });
            document.getElementById('signingDate').value = new Date().toISOString().slice(0, 10);
            ['evaluationSheet', 'adminMandate', 'remoteContract', 'earlyStart', 'waiver', 'programAttached', 'marketingConsent'].forEach((id) => {
                document.getElementById(id).checked = false;
            });
            ['evaluationSheet', 'programAttached'].forEach((id) => clearConfirmationError(document.getElementById(id)));
        }
        syncContractDates();
        const sheet = document.getElementById('evaluationSheet');
        sheet.disabled = questionnaire;
        if (questionnaire) sheet.checked = evaluation.pdf_available === true;
        checkRadio('transmission', terms.transmission || (/auto/i.test(student.transmission) ? 'automatic' : 'manual'));
        checkRadio('trainingMode', terms.mode || (/accompagn/i.test(student.pack_label) ? 'aac' : /supervis/i.test(student.pack_label) ? 'supervised' : 'standard'));
        document.getElementById('priceRows').innerHTML = '';
        (terms.pricing_items || []).forEach((item) => addPriceRow(item));
        if (!(terms.pricing_items || []).length) addPriceRow({ label: student.pack_label || 'Forfait non renseigné', quantity: 1, unit_cents: student.amount_cents, total_cents: student.amount_cents });
        updateTrainingRequirements();
        updateProfessionalPurpose();
    }

    function contractPayload(action) {
        const student = state.students.find((item) => item.email === document.getElementById('studentEmail').value);
        return {
            action,
            student_email: student?.email || '',
            request_ticket_id: document.getElementById('requestTicketId').value || null,
            contract: {
                funding_evidence: fundingEvidence(),
                document: {
                    signing_city: 'Marseille', signing_date: document.getElementById('signingDate').value,
                    early_start_requested: document.getElementById('earlyStart').checked,
                    full_performance_waiver: document.getElementById('waiver').checked,
                    program_attached: document.getElementById('programAttached').checked,
                    marketing_consent: document.getElementById('marketingConsent').checked
                },
                student: {
                    birth_place: document.getElementById('studentBirthPlace').value
                },
                training: {
                    mode: radioValue('trainingMode'), transmission: radioValue('transmission'),
                    includes_theory: document.getElementById('includeTheory').checked,
                    includes_practical: document.getElementById('includePractical').checked,
                    pack_label: document.getElementById('trainingPack').value,
                    start_date: document.getElementById('trainingStart').value,
                    end_date: document.getElementById('trainingEnd').value,
                    duration_months: document.getElementById('trainingDuration').value,
                    practical_lessons: document.getElementById('practicalLessons').value,
                    lesson_unit_minutes: document.getElementById('lessonMinutes').value,
                    theory_description: document.getElementById('theoryDescription').value,
                    practical_locations: checkedPracticalLocations(),
                    practical_format: document.getElementById('practicalFormat').value,
                    delivery_method: document.getElementById('deliveryMethod').value,
                    trainer_references: document.getElementById('trainerReferences').value
                },
                evaluation: {
                    evaluated_at: document.getElementById('evaluationDate').value,
                    method: document.getElementById('evaluationMethod').value,
                    evaluator_name: document.getElementById('evaluatorName').value,
                    recommended_hours: document.getElementById('estimatedHours').value,
                    authorization_number: student?.evaluation?.authorization_number || '',
                    authorization_date: student?.evaluation?.authorization_date || '',
                    score_total: student?.evaluation?.score_total || 0,
                    score_max: student?.evaluation?.score_max || 0,
                    notes: student?.evaluation?.notes || '',
                    sheet_attached: document.getElementById('evaluationSheet').checked
                },
                pricing: { items: priceItems(), total_cents: updatePriceTotal() },
                payment: {
                    method: document.getElementById('paymentMethod').value,
                    plan: document.getElementById('paymentPlan').value,
                    schedule: document.getElementById('paymentSchedule').value,
                    paid_cents: toCents(document.getElementById('paidAmount').value),
                    professional_schedule_confirmed: document.getElementById('professionalScheduleConfirmed').checked
                },
                mandates: {
                    administration: document.getElementById('adminMandate').checked
                }
            }
        };
    }

    function pdfUrl(base64) {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    }

    function showPdf(base64, fileName) {
        if (state.pdfUrl) URL.revokeObjectURL(state.pdfUrl);
        state.pdfUrl = pdfUrl(base64);
        document.getElementById('pdfFrame').src = state.pdfUrl;
        const download = document.getElementById('downloadContractPreview');
        download.href = state.pdfUrl;
        if (fileName) download.download = fileName;
        document.getElementById('pdfModal').hidden = false;
        document.body.style.overflow = 'hidden';
    }

    function previewFingerprint() {
        const payload = contractPayload('preview');
        delete payload.contract.payment.professional_schedule_confirmed;
        return JSON.stringify(payload);
    }

    function closePdf() {
        document.getElementById('pdfModal').hidden = true;
        document.getElementById('pdfFrame').src = 'about:blank';
        document.getElementById('downloadContractPreview').removeAttribute('href');
        if (state.pdfUrl) URL.revokeObjectURL(state.pdfUrl);
        state.pdfUrl = null;
        document.body.style.overflow = '';
    }

    async function preview() {
        if (!document.getElementById('studentEmail').value) {
            setFeedback('contractFeedback', 'Sélectionnez d’abord un élève.', 'error');
            return;
        }
        const button = document.getElementById('previewContract');
        button.disabled = true;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Préparation…';
        setFeedback('contractFeedback', 'Création de l’aperçu filigrané…');
        const fingerprint = previewFingerprint();
        try {
            const result = await api({ method: 'POST', body: JSON.stringify(contractPayload('preview')) });
            showPdf(result.pdf_base64, result.file_name);
            state.previewFingerprint = fingerprint;
            setFeedback('contractFeedback', result.missing.length ? `Aperçu créé. ${result.missing.length} information(s) restent obligatoires avant attribution.` : 'Aperçu complet créé.', result.missing.length ? '' : 'success');
        } catch (error) {
            setFeedback('contractFeedback', error.message === 'CONTRACT_SCHEMA_REQUIRED' ? 'La migration de la base contrats doit être appliquée.' : 'Impossible de créer l’aperçu.', 'error');
        } finally {
            button.disabled = false;
            button.innerHTML = '<i class="fas fa-eye"></i> Aperçu filigrané';
        }
    }

    async function exportFundingConvention(event) {
        const button = event.currentTarget;
        if (button.hidden || button.disabled || !validateConventionForSignature()) return;
        if (!requireConfirmation('evaluationSheet', 'Confirme la fiche d’évaluation préalable dans les annexes.')) return;
        if (!requireConfirmation('programAttached', 'Confirme le programme et le calendrier prévisionnel dans les annexes.')) return;
        const payload = contractPayload('export_funding_convention');
        const token = window.authSession?.getToken?.();
        button.disabled = true;
        setFeedback('contractFeedback', 'Préparation de la convention pour signature…');
        try {
            const result = await api({ method: 'POST', body: JSON.stringify(payload) });
            if (payload.student_email !== state.selectedEmail || token !== window.authSession?.getToken?.()) return;
            const url = pdfUrl(result.pdf_base64);
            const link = document.createElement('a');
            link.href = url;
            link.download = result.file_name || 'Convention-de-formation.pdf';
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            setFeedback('contractFeedback', 'Convention prête à signer. Dépose ensuite le dossier signé.', 'success');
        } catch (error) {
            if (payload.student_email === state.selectedEmail && token === window.authSession?.getToken?.()) {
                if (error.message === 'CONTRACT_INCOMPLETE') {
                    const details = error.missing?.length ? ' ' + error.missing.slice(0, 5).join(' · ') : '';
                    setFeedback('contractFeedback', 'Complète le dossier avant de télécharger la convention.' + details, 'error');
                } else {
                    reviewError('contractFeedback', error);
                }
            }
        } finally {
            button.disabled = false;
        }
    }

    async function publish(event) {
        event.preventDefault();
        if (!document.getElementById('contractForm').reportValidity()) return;
        if (!state.previewFingerprint || state.previewFingerprint !== previewFingerprint()) {
            setFeedback('contractFeedback', 'Ouvre l’aperçu du contrat avec les informations actuelles avant de l’attribuer.', 'error');
            document.getElementById('previewContract').focus();
            return;
        }
        if (!requireConfirmation('evaluationSheet', 'Cochez « Fiche d’évaluation préalable » dans le bloc Annexes obligatoires ci-dessus.')) return;
        if (!requireConfirmation('programAttached', 'Cochez « Programme et calendrier prévisionnel » dans le bloc Annexes obligatoires ci-dessus.')) return;
        if (!state.settings.legal_confirmed || state.settingsMissing.length) {
            setFeedback('contractFeedback', 'Validez d’abord la fiche Établissement. Aucune mention légale ne doit rester incertaine.', 'error');
            switchTab('settings');
            return;
        }
        const paper = ['agency', 'off_premises'].includes(contractFramework().conclusion_mode);
        if (!window.confirm(paper ? 'Confirmez-vous que le PDF peut être préparé pour les signatures sur place ?'
            : 'Confirmez-vous que toutes les informations affichées sont exactes et que ce contrat peut être attribué à l’élève ?')) return;
        const button = document.getElementById('publishContract');
        button.disabled = true;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Génération et envoi…';
        setFeedback('contractFeedback', 'Création du PDF privé et attribution à l’élève…');
        try {
            const result = await api({ method: 'POST', body: JSON.stringify(contractPayload('publish')) });
            setFeedback('contractFeedback', result.awaiting_paper_signature ? 'PDF disponible dans l’historique. Dépose l’exemplaire après les signatures sur place.' : result.email_sent
                ? 'Contrat attribué et envoyé par e-mail. Il est aussi disponible dans l’espace élève.'
                : 'Contrat attribué dans l’espace élève. L’envoi par e-mail devra être vérifié.', result.awaiting_paper_signature || result.email_sent ? 'success' : 'error');
            await loadData({ preserveForm: true });
            switchTab('history');
        } catch (error) {
            const details = error.missing?.length ? ` ${error.missing.slice(0, 5).join(' · ')}` : '';
            const messages = {
                CONTRACT_FRAMEWORK_REQUIRED: `Demande à l’élève de transmettre les informations manquantes.${details}`,
                CONTRACT_ALREADY_PREPARED: 'Ce contrat est déjà disponible dans l’historique. Ouvre le dossier existant.',
                CONTRACT_FUNDER_WORKFLOW_REQUIRED: 'Dépose le dossier signé et l’accord du financeur.',
                CONTRACT_INCOMPLETE: `Le contrat n’est pas complet.${details}`,
                VALIDATED_EVALUATION_REQUIRED: 'La fiche d’évaluation de départ doit être disponible. Si le questionnaire a déjà été rempli, consulte son état dans le dossier élève.',
                INVALID_CONTRACT_REQUEST: 'Cette demande ne correspond plus à l’élève sélectionné. Rechargez les demandes avant de continuer.',
                REQUEST_ALREADY_FULFILLED: 'Cette demande possède déjà un contrat attribué.',
                CONTRACT_SCHEMA_REQUIRED: 'La migration de la base contrats doit être appliquée.'
            };
            setFeedback('contractFeedback', messages[error.message] || 'Le contrat n’a pas pu être attribué.', 'error');
        } finally {
            button.disabled = false;
            button.innerHTML = '<i class="fas fa-paper-plane"></i> Générer et attribuer';
            updateProfessionalPurpose();
        }
    }

    const reviewErrors = {
        SIGNED_EVIDENCE_REQUIRED: 'Vérifie le mode de conclusion et les signatures datées avant de déposer le PDF.',
        CONTRACT_PREPARATION_OUTDATED: 'Le dossier a changé depuis la préparation de ce PDF. Ouvre le contrat associé à l’évaluation actuelle.',
        FUNDING_EVIDENCE_REQUIRED: 'Vérifie la date, les signatures et l’accord du financeur.',
        FUNDING_PDF_INVALID: 'Le fichier doit être un PDF lisible de 3 Mo maximum.',
        FUNDING_CONVENTION_NOT_AVAILABLE: 'Ce financement utilise les documents propres au dispositif.',
        CONTRACT_FRAMEWORK_REQUIRED: 'Complète les informations du cadre et du financement.',
        CONTRACT_INCOMPLETE: 'Complète le dossier avant le dépôt.',
        VALIDATED_EVALUATION_REQUIRED: 'Enregistre l’évaluation officielle avant de continuer.',
        CONTRACT_REVIEW_SIGNATURES_REQUIRED: 'Le dossier doit d’abord être signé par les parties.',
        CONTRACT_REVIEW_NOT_AVAILABLE: 'Ce suivi est réservé aux inscriptions enregistrées avec un contrat à préparer.',
        CONTRACT_REVIEW_ALREADY_ACTIVE: 'Le forfait a déjà été activé depuis un autre contrat de ce dossier.',
        CONTRACT_REVIEW_BALANCE_CHANGED: 'Le solde ou le forfait de l’élève a changé. Vérifie le dossier avant l’activation.',
        CONTRACT_REVIEW_PRICE_CHANGED: 'Le prix ou le nombre de cours diffère du forfait enregistré.',
        CONTRACT_PAYMENT_SCHEDULE_REQUIRED: 'Le document signé doit reprendre le nouvel échéancier avant d’activer le forfait.',
        CONTRACT_PAYMENT_SCHEDULE_UNAVAILABLE: 'Le forfait ne permet pas de répartir les cours sur les trois versements.',
        CONTRACT_RECEIPT_WITHDRAWAL_ACTIVE: 'La date d’encaissement tombe pendant le délai applicable.',
        CONTRACT_RECEIPT_PROGRESS_REQUIRED: 'Les présences et bilans nécessaires à cet échéancier ne sont pas confirmés.',
        CONTRACT_RECEIPT_PREVIOUS_REQUIRED: 'Enregistre le versement précédent.',
        CONTRACT_RECEIPT_AMOUNT_EXCEEDED: 'Ce montant dépasse le reste dû pour cette échéance.',
        CONTRACT_RECEIPT_STRIPE_PENDING: 'Un règlement par carte est en cours pour cette échéance. Actualise son statut avant de confirmer un encaissement en agence.',
        CONTRACT_RECEIPT_ENTRY_NOT_FOUND: 'Ce règlement est introuvable dans le dossier. Actualise le suivi.',
        CONTRACT_RECEIPT_REFERENCE_DUPLICATE: 'Cette référence correspond déjà à un encaissement de ce dossier.',
        CONTRACT_RECEIPT_INVALID: 'Vérifie le montant, le mode de règlement, la date et la référence du justificatif.',
        CONTRACT_REVIEW_ACTIVATION_REQUIRED: 'Active d’abord le forfait pour suivre ses règlements.',
        CONTRACT_RECEIPT_ALREADY_CONFIRMED: 'Ce règlement est déjà confirmé avec des informations différentes.',
        CONTRACT_SCHEMA_REQUIRED: 'Le suivi nécessite l’installation de la migration des contrats.'
    };

    function reviewError(id, error) {
        const details = error.missing?.length ? ' ' + error.missing.slice(0, 5).join(' · ') : '';
        setFeedback(id, (reviewErrors[error.message] || 'Impossible de terminer cette opération.') + details, 'error');
    }

    function validateConventionForSignature() {
        if (state.conventionProgramError) {
            setFeedback('contractFeedback', state.conventionProgramError, 'error');
            document.getElementById('frameworkProgramWarning').scrollIntoView({ behavior: 'smooth', block: 'center' });
            return false;
        }
        return document.getElementById('contractForm').reportValidity();
    }

    function openFundingEvidence(source = null) {
        if (!source && !validateConventionForSignature()) return;
        if (!source && (!state.previewFingerprint || state.previewFingerprint !== previewFingerprint())) {
            setFeedback('contractFeedback', 'Ouvre l’aperçu du dossier avec les informations actuelles.', 'error');
            return;
        }
        state.signedCopySource = source;
        const framework = source ? { conclusion_mode: source.conclusion_mode } : contractFramework();
        const funded = ['employer', 'organization', 'mixed'].includes(framework.payer);
        const share = framework.payer === 'mixed' && fundingEvidence()?.funder_type !== 'cpf';
        document.getElementById('fundingEvidenceForm').reset();
        document.getElementById('signedEvidenceInstruction').textContent = funded
            ? 'Dépose l’exemplaire signé destiné à l’élève, avec son évaluation. Garde les pièces réservées au financeur dans le dossier de l’agence.'
            : 'Dépose le PDF avec les signatures datées de l’élève et de l’auto-école, ainsi que la fiche d’évaluation.';
        const mode = { agency: 'à l’agence', distance: 'à distance', off_premises: 'hors établissement' }[framework.conclusion_mode];
        document.getElementById('signedEvidenceConfirmation').textContent = funded
            ? `J’ai vérifié les signatures datées, la conclusion ${mode} et l’accord de prise en charge. Ce PDF peut être remis à l’élève.`
            : `J’ai vérifié les signatures datées de l’élève et de l’auto-école et la conclusion ${mode}. Ce PDF peut être remis à l’élève.`;
        document.getElementById('studentShareEvidenceRow').hidden = !share;
        document.getElementById('studentShareEvidence').required = share;
        setFeedback('fundingEvidenceFeedback');
        document.getElementById('fundingEvidenceDialog').showModal();
    }

    async function recordFunded(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('[type=submit]');
        const pdf = document.getElementById('fundingEvidenceFile').files[0];
        if (!pdf || pdf.size > 3 * 1024 * 1024) {
            return reviewError('fundingEvidenceFeedback', { message: 'FUNDING_PDF_INVALID' });
        }
        button.disabled = true;
        try {
            const pdfData = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onerror = reject;
                reader.onload = () => resolve(String(reader.result).split(',')[1]);
                reader.readAsDataURL(pdf);
            });
            const source = state.signedCopySource;
            const framework = source ? { conclusion_mode: source.conclusion_mode } : contractFramework();
            const funded = ['employer', 'organization', 'mixed'].includes(framework.payer);
            const result = await api({ method: 'POST', body: JSON.stringify({
                ...(source ? { action: 'record_signed', contract_id: source.id } : contractPayload('record_signed')), pdf_base64: pdfData,
                signed_on: document.getElementById('fundingSignedOn').value,
                conclusion_mode: framework.conclusion_mode,
                signatures_verified: document.getElementById('fundingEvidenceVerified').checked,
                funding_verified: funded && document.getElementById('fundingEvidenceVerified').checked,
                student_share_verified: document.getElementById('studentShareEvidence').checked
            }) });
            document.getElementById('fundingEvidenceDialog').close();
            await loadData({ preserveForm: true });
            switchTab('history');
            if (result.activation_pending) {
                document.getElementById('contractReviewDialog').showModal();
                await renderContractReview(result.contract_id);
                setFeedback('contractReviewFeedback', 'Copie signée enregistrée. L’activation du forfait reste à terminer.', 'error');
            }
        } catch (error) {
            reviewError('fundingEvidenceFeedback', error);
        } finally {
            button.disabled = false;
        }
    }

    async function reviewAction(action, contractId, receipt) {
        return api({ method: 'POST', body: JSON.stringify({ action, contract_id: contractId, receipt }) });
    }

    function stripeReviewMarkup(review) {
        const stages = Array.isArray(review.stages) ? review.stages : [];
        const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date());
        const next = stages.find(stage => stage.amount_cents > 0 && !stage.received && stage.status !== 'paid');
        const eligible = Boolean(review.active && next && /^\d{4}-\d{2}-\d{2}$/.test(review.payment_from || '')
            && today >= review.payment_from && Number(review.completed_courses) >= Number(next.completed_courses));
        const states = {
            awaiting_signatures: 'En attente de la signature des deux parties.',
            awaiting_activation: 'Le forfait doit être activé avant que l’élève puisse régler un versement.',
            withdrawal: 'Délai de rétractation en cours.',
            awaiting_progress: 'Le prochain versement dépend des cours confirmés.',
            attendance_review_required: 'Vérifie les absences et les cours du bloc avant le prochain versement.',
            due: 'Le prochain versement est disponible dans l’espace élève.',
            processing: 'Un versement est en cours de vérification par Stripe.',
            paid: 'Tous les versements sont confirmés.'
        };
        const state = review.state || (!review.active ? 'awaiting_activation' : !next ? 'paid'
            : today < review.payment_from ? 'withdrawal' : eligible ? 'due' : 'awaiting_progress');
        const dates = [review.withdrawal_ends_on ? `Rétractation jusqu’au ${dateFr(review.withdrawal_ends_on)} inclus.` : '',
            review.payment_from ? `Premier versement possible à partir du ${dateFr(review.payment_from)}.` : ''].filter(Boolean).join(' ');
        const labels = { paid: 'Confirmé par Stripe', due: 'À régler dans l’espace élève', pending: 'À venir', processing: 'En vérification' };
        const rows = stages.map((stage, index) => {
            const condition = Number(stage.completed_courses) > 0 ? `Après ${stage.completed_courses} cours confirmés` : 'Premier versement';
            const stageState = stage.received ? 'paid' : stage.status || (eligible && stage === next ? 'due' : 'pending');
            const status = Object.hasOwn(labels, stageState) ? labels[stageState] : labels.pending;
            const blockCourses = stage.unlocked_courses - (stages[index - 1]?.unlocked_courses ?? 0);
            const courseLabel = Number.isSafeInteger(blockCourses) && blockCourses > 0 ? ` · ${blockCourses} cours débloqués après règlement` : '';
            return `<li><strong>${escapeHtml(money(stage.amount_cents))}</strong> · ${escapeHtml(stage.label || condition)}${courseLabel} · ${escapeHtml(status)}</li>`;
        }).join('');
        const validAmounts = stages.length > 0 && stages.every(stage => Number.isSafeInteger(stage.amount_cents) && stage.amount_cents >= 0);
        const totalCents = review.total_cents ?? (validAmounts ? stages.reduce((sum, stage) => sum + stage.amount_cents, 0) : null);
        const paidCents = review.paid_cents ?? (validAmounts ? stages.filter(stage => stage.received || stage.status === 'paid').reduce((sum, stage) => sum + stage.amount_cents, 0) : null);
        const total = Number.isSafeInteger(paidCents) && Number.isSafeInteger(totalCents)
            ? `<p><strong>${escapeHtml(money(paidCents))}</strong> confirmés sur ${escapeHtml(money(totalCents))}.</p>` : '';
        const balance = Number.isSafeInteger(review.available_courses) ? `<p><strong>${review.available_courses}</strong> ${review.available_courses === 1 ? 'cours réservable' : 'cours réservables'}.</p>` : '';
        return `<section data-review-stripe><h3>Versements Stripe</h3><p>L’élève règle les échéances disponibles depuis « Mon contrat ». Les encaissements et factures sont enregistrés après confirmation de Stripe.</p>${Object.hasOwn(states, state) ? `<p>${escapeHtml(states[state])}</p>` : ''}${dates ? `<p>${escapeHtml(dates)}</p>` : ''}${total}${balance}${rows ? `<ol>${rows}</ol>` : ''}<button class="secondary-action" type="button" data-review-stripe-refresh>Actualiser les versements</button></section>`;
    }

    function professionalStageName(stage) {
        return stage.completed_courses > 0 ? `Après ${stage.completed_courses} cours confirmés` : 'Premier versement';
    }

    function renderProfessionalReceipts(target, review, contractId) {
        const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date());
        const paymentFrom = /^\d{4}-\d{2}-\d{2}$/.test(review.payment_from || '') ? review.payment_from : '';
        const stages = (Array.isArray(review.stages) ? review.stages : []).map((stage, index) => ({
            ...stage, stage: Number(stage.stage ?? index + 1), receivedCents: Number(stage.received_cents ?? (stage.received ? stage.amount_cents : 0))
        }));
        const entries = Array.isArray(review.manual_entries) ? review.manual_entries : [];
        const openStages = stages.filter(stage => stage.receivedCents < stage.amount_cents);
        const next = openStages[0];
        const canManage = review.active && review.agency_editable === true;
        const canPlan = Boolean(canManage && paymentFrom && openStages.length);
        const checkoutPending = stage => stage?.checkout_pending === true || ['checkout_pending', 'processing'].includes(stage?.status)
            || (stage === next && ['checkout_pending', 'processing'].includes(review.state));
        const canConfirm = stage => canPlan && stage === next && today >= paymentFrom
            && Number(review.completed_courses) >= Number(stage.completed_courses) && !checkoutPending(stage)
            && review.state !== 'attendance_review_required';
        const planningOptions = openStages.map(stage => `<option value="${escapeHtml(stage.stage)}">${escapeHtml(professionalStageName(stage))} · ${escapeHtml(money(stage.amount_cents))}</option>`).join('');
        const scheduledEntries = entries.filter(entry => !entry.paid_on);
        const chequeCount = entries.filter(entry => entry.method === 'cheque').length;
        const cashCount = entries.filter(entry => entry.method === 'cash').length;
        const counts = [chequeCount && `${chequeCount} chèque${chequeCount > 1 ? 's' : ''}`,
            cashCount && `${cashCount} versement${cashCount > 1 ? 's' : ''} en espèces`].filter(Boolean).join(' · ');
        const stageRows = stages.map(stage => {
            const remaining = Math.max(0, stage.amount_cents - stage.receivedCents);
            const planned = scheduledEntries.filter(item => Number(item.stage) === stage.stage)
                .reduce((amount, item) => amount + Number(item.amount_cents), 0);
            const details = [`${money(stage.receivedCents)} encaissés`, `${money(remaining)} restant à encaisser`,
                planned > 0 && `${money(planned)} prévus en agence`, checkoutPending(stage) && 'Carte en cours de vérification'].filter(Boolean).join(' · ');
            return `<li><strong>${escapeHtml(professionalStageName(stage))}</strong> · ${escapeHtml(money(stage.amount_cents))}<br>${escapeHtml(details)}</li>`;
        }).join('');
        const entryRows = entries.map((entry, index) => {
            const stage = stages.find(item => item.stage === Number(entry.stage));
            const label = entry.method === 'cheque' ? 'Chèque' : 'Espèces';
            const details = [stage && professionalStageName(stage), entry.planned_on && `Prévu le ${dateFr(entry.planned_on)}`,
                entry.paid_on && `Encaissé le ${dateFr(entry.paid_on)}`, entry.reference && `Réf. ${entry.reference}`].filter(Boolean).join(' · ');
            const note = !canManage ? 'Suivi en lecture seule pour ce forfait.'
                : stage?.receivedCents >= stage?.amount_cents ? 'Cette échéance est déjà réglée.'
                : checkoutPending(stage) ? 'Règlement par carte en cours de vérification.'
                : stage !== next ? 'Attends l’échéance correspondante.'
                : today < paymentFrom ? 'Encaissement possible à la fin du délai de rétractation.'
                : 'Encaissement disponible après confirmation des cours requis.';
            return `<li><strong>${escapeHtml(label)} · ${escapeHtml(money(entry.amount_cents))}</strong><br>${escapeHtml(details)}${entry.paid_on ? '' : `
                <div>${canPlan ? `<button class="secondary-action" type="button" data-edit-review-payment="${index}">Modifier</button>` : ''}
                ${canManage ? `<button class="secondary-action" type="button" data-remove-review-payment="${index}">Supprimer le règlement prévu</button>` : ''}</div>
                ${canConfirm(stage) ? `<details><summary>Confirmer l’encaissement</summary>
                    <form data-confirm-review-payment="${index}">
                        <label>Date d’encaissement <input name="paid_on" type="date" min="${escapeHtml(paymentFrom)}" max="${escapeHtml(today)}" required></label>
                        <label>Référence du justificatif <input name="reference" minlength="3" maxlength="180" required></label>
                        <button class="primary-action" type="submit">Enregistrer l’encaissement</button>
                    </form></details>` : `<p>${escapeHtml(note)}</p>`}`}</li>`;
        }).join('');
        const available = Number.isSafeInteger(review.available_courses) ? `<p><strong>${review.available_courses}</strong> ${review.available_courses === 1 ? 'cours réservable' : 'cours réservables'}.</p>` : '';
        target.insertAdjacentHTML('beforeend', `<section data-review-professional>
            <h3>Échéancier signé</h3>
            ${paymentFrom ? `<p>Premier encaissement possible à partir du <strong>${escapeHtml(dateFr(paymentFrom))}</strong>.</p>` : ''}
            ${stageRows ? `<ol>${stageRows}</ol>` : ''}${available}
            <h3>Règlements en agence</h3>
            ${counts ? `<p>${escapeHtml(counts)}</p>` : ''}${entryRows ? `<ol>${entryRows}</ol>` : '<p>Aucun règlement en agence enregistré.</p>'}
            ${canPlan ? `<details data-review-payment-editor><summary>Ajouter un règlement</summary>
                <p>Saisis chaque chèque ou versement en espèces. Les cours de l’échéance sont débloqués une fois le montant complet encaissé.</p>
                <form data-save-review-payment>
                    <label>Échéance <select name="stage" required>${planningOptions}</select></label>
                    <label>Mode de règlement <select name="method" required><option value="cheque">Chèque</option><option value="cash">Espèces</option></select></label>
                    <label>Montant en euros <input name="amount" type="number" min="0.01" step="0.01" required></label>
                    <label>Date prévue d’encaissement <input name="planned_on" type="date" min="${escapeHtml(paymentFrom)}" required></label>
                    <button class="primary-action" type="submit">Enregistrer la date prévue</button>
                    <button class="secondary-action" type="button" data-cancel-review-edit hidden>Annuler la modification</button>
                </form></details>` : ''}
            <button class="secondary-action" type="button" data-refresh-review-payments>Actualiser les versements</button>
        </section>`);

        const section = target.querySelector('[data-review-professional]');
        const editor = section.querySelector('[data-review-payment-editor]');
        const planForm = section.querySelector('[data-save-review-payment]');
        const cancelEdit = section.querySelector('[data-cancel-review-edit]');
        const draftId = window.crypto?.randomUUID?.();
        let editingEntry = null;
        let busy = false;

        async function apply(button, action, receipt, feedback = '') {
            if (busy) return;
            busy = true;
            button.disabled = true;
            setFeedback('contractReviewFeedback');
            let recorded = false;
            try {
                if (action) {
                    await reviewAction(action, contractId, receipt);
                    recorded = true;
                }
                if (!section.isConnected) return;
                await renderContractReview(contractId, { keepVisible: true });
                if (feedback) setFeedback('contractReviewFeedback', feedback, 'success');
            } catch (error) {
                if (!section.isConnected) return;
                if (recorded) setFeedback('contractReviewFeedback', `${feedback} Actualise les versements pour afficher le suivi à jour.`, 'success');
                else reviewError('contractReviewFeedback', error);
            } finally {
                busy = false;
                button.disabled = false;
            }
        }

        function editEntry(entry) {
            if (!planForm) return;
            editingEntry = entry;
            planForm.reset();
            editor.open = Boolean(entry);
            editor.querySelector('summary').textContent = entry ? 'Modifier le règlement prévu' : 'Ajouter un règlement';
            cancelEdit.hidden = !entry;
            if (!entry) return;
            const stage = planForm.querySelector('[name=stage]');
            if (openStages.some(item => item.stage === Number(entry.stage))) stage.value = String(entry.stage);
            planForm.querySelector('[name=method]').value = entry.method;
            planForm.querySelector('[name=amount]').value = (Number(entry.amount_cents) / 100).toFixed(2);
            planForm.querySelector('[name=planned_on]').value = entry.planned_on || '';
            stage.focus();
        }

        section.addEventListener('click', event => {
            const button = event.target.closest('button');
            if (!button || busy) return;
            if (button.hasAttribute('data-edit-review-payment')) editEntry(entries[Number(button.dataset.editReviewPayment)]);
            if (button === cancelEdit) editEntry(null);
            if (button.hasAttribute('data-refresh-review-payments')) void apply(button);
            if (button.hasAttribute('data-remove-review-payment')) {
                const entry = entries[Number(button.dataset.removeReviewPayment)];
                void apply(button, 'remove_review_payment', { entry_id: entry.id }, 'Règlement prévu retiré.');
            }
        });
        section.addEventListener('submit', event => {
            event.preventDefault();
            if (busy) return;
            const form = event.target;
            const button = event.submitter || form.querySelector('button[type=submit]');
            const fields = new FormData(form);
            if (form === planForm) {
                void apply(button, 'save_review_payment', { entry_id: editingEntry?.id || draftId,
                    stage: Number(fields.get('stage')), method: fields.get('method'),
                    amount_cents: toCents(fields.get('amount')), planned_on: fields.get('planned_on') }, 'Règlement prévu enregistré.');
            } else if (form.hasAttribute('data-confirm-review-payment')) {
                const entry = entries[Number(form.dataset.confirmReviewPayment)];
                void apply(button, 'record_review_receipt', { entry_id: entry.id,
                    paid_on: fields.get('paid_on'), reference: fields.get('reference') }, 'Encaissement enregistré.');
            }
        });
    }

    async function renderContractReview(contractId, { keepVisible = false } = {}) {
        const target = document.getElementById('contractReviewBody');
        if (!keepVisible) target.textContent = 'Chargement…';
        const { review } = await reviewAction('review_status', contractId, { agency_protocol: true });
        const activation = ['stripe', 'professional'].includes(review.payment)
            ? 'Le dossier est signé. Active le forfait pour ouvrir l’échéancier.'
            : 'Le dossier est signé. Active le forfait pour donner accès aux cours prévus.';
        target.innerHTML = review.active ? '<p>Forfait activé.</p>'
            : `<p>${activation}</p><button class="primary-action" type="button" data-activate-review>Activer le forfait</button>`;
        if (review.payment === 'funding_agreement') {
            target.insertAdjacentHTML('beforeend', '<p>Le règlement suit l’accord du financeur et les modalités du dispositif.</p>');
        } else if (review.payment === 'stripe') {
            target.insertAdjacentHTML('beforeend', stripeReviewMarkup(review));
            target.querySelector('[data-review-stripe-refresh]').addEventListener('click', async () => {
                setFeedback('contractReviewFeedback');
                try { await renderContractReview(contractId); }
                catch (error) { reviewError('contractReviewFeedback', error); }
            });
        } else if (review.payment === 'professional') {
            renderProfessionalReceipts(target, review, contractId);
        } else {
            const stages = review.stages || [];
            const next = stages.find(stage => stage.amount_cents > 0 && !stage.received);
            target.insertAdjacentHTML('beforeend', `<p>Encaissement en agence à partir du <strong>${escapeHtml(dateFr(review.payment_from))}</strong></p>
                <ol>${stages.map(stage => `<li><strong>${escapeHtml(money(stage.amount_cents))}</strong> · ${stage.received ? 'Encaissé' : stage.completed_courses ? `Après ${stage.completed_courses} cours confirmés` : 'Premier versement'}</li>`).join('')}</ol>`);
            const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date());
            if (review.active && next && today >= review.payment_from && review.completed_courses >= next.completed_courses) {
                target.insertAdjacentHTML('beforeend', `<form data-contract-receipt><p><strong>Confirmer le versement reçu de ${escapeHtml(money(next.amount_cents))}</strong></p>
                    <label>Date d’encaissement <input name="paid_on" type="date" min="${escapeHtml(review.payment_from)}" max="${escapeHtml(today)}" required></label>
                    <label>Mode de règlement <select name="method" required><option value="cash">Espèces</option><option value="cheque">Chèque</option><option value="virement">Virement</option></select></label>
                    <label>Référence du justificatif <input name="reference" minlength="3" maxlength="180" required></label>
                    <button class="primary-action" type="submit">Enregistrer l’encaissement</button></form>`);
                target.querySelector('[data-contract-receipt]').addEventListener('submit', async event => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    const button = form.querySelector('button');
                    button.disabled = true;
                    setFeedback('contractReviewFeedback');
                    try {
                        await reviewAction('record_review_receipt', contractId, { ...Object.fromEntries(new FormData(form)), stage: next.stage });
                        await renderContractReview(contractId);
                        setFeedback('contractReviewFeedback', 'Encaissement enregistré.', 'success');
                    } catch (error) { reviewError('contractReviewFeedback', error); }
                    finally { button.disabled = false; }
                });
            }
        }
        target.querySelector('[data-activate-review]')?.addEventListener('click', async event => {
            const button = event.currentTarget;
            button.disabled = true;
            setFeedback('contractReviewFeedback');
            try {
                await reviewAction('activate_review', contractId);
                await renderContractReview(contractId);
            } catch (error) { reviewError('contractReviewFeedback', error); }
            finally { button.disabled = false; }
        });
    }

    function collectSettings() {
        const settings = {};
        document.querySelectorAll('[data-setting]').forEach((field) => {
            settings[field.dataset.setting] = field.type === 'checkbox' ? field.checked : field.value.trim();
        });
        return settings;
    }

    async function saveSettings() {
        if (document.getElementById('confirmAccuracy').checked && !document.getElementById('settingsForm').reportValidity()) return;
        const button = document.getElementById('saveSettings');
        button.disabled = true;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Enregistrement…';
        setFeedback('settingsFeedback', 'Contrôle des mentions…');
        try {
            const result = await api({
                method: 'POST',
                body: JSON.stringify({ action: 'save_settings', settings: collectSettings(), confirm_accuracy: document.getElementById('confirmAccuracy').checked })
            });
            state.settings = result.settings;
            state.settingsMissing = result.missing || [];
            renderMetrics();
            renderSettings();
            setFeedback('settingsFeedback', result.verified_at ? 'Fiche vérifiée et activée pour la génération définitive.' : 'Brouillon enregistré. La génération définitive reste bloquée.', result.verified_at ? 'success' : '');
        } catch (error) {
            state.settingsMissing = error.missing || state.settingsMissing;
            renderSettingsChecklist();
            const details = error.missing?.length ? ` ${error.missing.slice(0, 4).map((item) => item.label || item).join(', ')}.` : '';
            setFeedback('settingsFeedback', error.message === 'SCHOOL_SETTINGS_INCOMPLETE' ? `Complétez les mentions obligatoires avant confirmation.${details}` : 'Impossible d’enregistrer la fiche.', 'error');
        } finally {
            button.disabled = false;
            button.innerHTML = '<i class="fas fa-floppy-disk"></i> Enregistrer la fiche';
        }
    }

    function clearForm() {
        state.selectedEmail = '';
        state.previewFingerprint = '';
        state.selectedRequestId = '';
        document.getElementById('contractForm').reset();
        document.getElementById('requestTicketId').value = '';
        document.getElementById('studentSummary').hidden = true;
        document.getElementById('priceRows').innerHTML = '';
        updatePriceTotal();
        document.getElementById('theoryDescription').value = DEFAULT_THEORY_DESCRIPTION;
        document.getElementById('deliveryMethod').value = DEFAULT_DELIVERY_METHOD;
        document.getElementById('evaluationMethod').value = 'Évaluation en véhicule';
        renderAutomaticData(null);
        ['evaluationSheet', 'programAttached'].forEach((id) => clearConfirmationError(document.getElementById(id)));
        checkRadio('trainingMode', 'standard');
        checkRadio('transmission', 'manual');
        updateTrainingRequirements();
        updateProfessionalPurpose();
        resetTeacherEvaluation();
        renderRequests();
        setFeedback('contractFeedback');
    }

    async function loadData(options = {}) {
        const refresh = document.querySelector('#refreshContracts i');
        refresh?.classList.add('fa-spin');
        try {
            const result = await api();
            state.students = result.students || [];
            state.requests = result.requests || [];
            state.contracts = result.contracts || [];
            state.settings = result.settings || {};
            state.settingsMissing = result.settings_missing || [];
            renderStudentOptions();
            renderRequests();
            renderHistory();
            renderSettings();
            renderMetrics();
            if (!options.preserveForm && !state.selectedEmail) {
                const params = new URLSearchParams(window.location.search);
                if (params.get('tab') === 'history') {
                    switchTab('history');
                    return;
                }
                const requestedEmail = String(params.get('student') || '').trim().toLowerCase();
                if (requestedEmail) {
                    const requestedStudent = state.students.find(student => student.email === requestedEmail);
                    if (requestedStudent) {
                        selectStudent(requestedStudent.email);
                        switchTab('prepare');
                        setFeedback('contractFeedback', 'Vérifie le dossier sélectionné, puis ouvre l’aperçu avant attribution.');
                        if (window.location.hash === '#teacherEvaluationEditor') {
                            const editor = document.getElementById('teacherEvaluationEditor');
                            editor.open = true;
                            const summary = editor.querySelector('summary');
                            summary.scrollIntoView({ block: 'center' });
                            summary.focus({ preventScroll: true });
                        } else if (window.location.hash === '#previewContract') {
                            const button = document.getElementById('previewContract');
                            button.scrollIntoView({ block: 'center' });
                            button.focus({ preventScroll: true });
                        }
                    } else {
                        setFeedback('contractFeedback', 'Cet élève n’a pas été retrouvé. Choisis le dossier à préparer.', 'error');
                    }
                    return;
                }
                const firstPending = state.requests.find((request) => request.status === 'pending');
                if (firstPending) {
                    state.selectedRequestId = firstPending.id;
                    document.getElementById('requestTicketId').value = firstPending.id;
                    selectStudent(firstPending.user_email);
                    renderRequests();
                }
            }
        } catch (error) {
            console.error('Contrats admin:', error);
            const message = error.message === 'CONTRACT_SCHEMA_REQUIRED'
                ? 'La migration « student-contract-workflow.sql » doit être appliquée avant d’utiliser les contrats.'
                : 'Impossible de charger l’espace contrats. Vérifiez la session administrateur.';
            document.getElementById('legalAlertText').textContent = message;
            document.getElementById('contractRequests').innerHTML = `<div class="empty-panel"><i class="fas fa-triangle-exclamation"></i>${escapeHtml(message)}</div>`;
        } finally {
            refresh?.classList.remove('fa-spin');
        }
    }

    function bind() {
        document.getElementById('recordFundedContract').addEventListener('click', () => openFundingEvidence());
        document.getElementById('fundingEvidenceForm').addEventListener('submit', recordFunded);
        document.querySelectorAll('[data-close-dialog]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
        document.getElementById('contractHistory').addEventListener('click', async event => {
            const paperButton = event.target.closest('[data-upload-paper-contract]');
            if (paperButton) {
                const source = state.contracts.find(contract => contract.id === paperButton.dataset.uploadPaperContract);
                if (source?.awaiting_paper_signature && !source.internal_funding_draft) openFundingEvidence(source);
                return;
            }
            const button = event.target.closest('[data-review-contract]');
            if (!button) return;
            setFeedback('contractReviewFeedback');
            document.getElementById('contractReviewDialog').showModal();
            try { await renderContractReview(button.dataset.reviewContract); }
            catch (error) {
                document.getElementById('contractReviewBody').textContent = '';
                reviewError('contractReviewFeedback', error);
            }
        });
        document.querySelectorAll('[data-contract-tab]').forEach((button) => button.addEventListener('click', () => switchTab(button.dataset.contractTab)));
        document.getElementById('studentEmail').addEventListener('change', (event) => {
            state.selectedRequestId = '';
            document.getElementById('requestTicketId').value = '';
            selectStudent(event.target.value);
            renderRequests();
        });
        ['includeTheory', 'includePractical'].forEach((id) => document.getElementById(id).addEventListener('change', updateTrainingRequirements));
        document.getElementById('frameworkFunderType').addEventListener('change', updateProfessionalPurpose);
        document.getElementById('frameworkBuyerIsFunder').addEventListener('change', updateProfessionalPurpose);
        [...Object.values(conventionMinuteFields), 'frameworkPracticeException', 'frameworkPracticeExplanation'].forEach(id => {
            document.getElementById(id).addEventListener('input', () => {
                if (id === 'frameworkPracticalMinutes') document.getElementById('frameworkPracticeIncluded').checked = false;
                updateConventionProgram();
            });
        });
        document.getElementById('teacherEvaluationCriteria').addEventListener('change', syncTeacherCriteria);
        document.getElementById('saveTeacherEvaluation').addEventListener('click', saveTeacherEvaluation);
        ['frameworkFunderType', 'frameworkFunderName', 'frameworkFunderAddress', 'frameworkFunderContact', 'frameworkAgreementReference', 'frameworkPaymentTerms', 'frameworkCoverageAmount', 'trainerReferences', 'paymentSchedule', 'trainingStart', 'trainingEnd', 'trainingDuration'].forEach(id => {
            document.getElementById(id).addEventListener('input', () => { document.getElementById('professionalScheduleConfirmed').checked = false; });
        });
        ['locationOpenRoads', 'locationTrack', 'locationSimulatorInstructor', 'locationSimulatorSolo'].forEach((id) => document.getElementById(id).addEventListener('change', updateTrainingRequirements));
        ['evaluationSheet', 'programAttached'].forEach((id) => document.getElementById(id).addEventListener('change', (event) => {
            clearConfirmationError(event.currentTarget);
            if (document.getElementById('evaluationSheet').checked && document.getElementById('programAttached').checked && document.getElementById('contractFeedback').classList.contains('error')) {
                setFeedback('contractFeedback', 'Annexes confirmées. Vous pouvez maintenant générer et attribuer le contrat.', 'success');
            }
        }));
        document.querySelector('[data-setting="financial_guarantee"]').addEventListener('change', () => { updateGuaranteeRequirements(); updateQualityLabelRequirements(); });
        document.querySelector('[data-setting="quality_label"]').addEventListener('change', updateQualityLabelRequirements);
        document.getElementById('signingDate').addEventListener('change', syncContractDates);
        document.getElementById('trainingDuration').addEventListener('change', syncContractDates);
        document.getElementById('clearContractForm').addEventListener('click', clearForm);
        document.getElementById('previewContract').addEventListener('click', preview);
        document.getElementById('exportFundingConvention').addEventListener('click', exportFundingConvention);
        document.getElementById('contractForm').addEventListener('submit', publish);
        document.getElementById('saveSettings').addEventListener('click', saveSettings);
        document.getElementById('historySearch').addEventListener('input', renderHistory);
        document.getElementById('refreshContracts').addEventListener('click', () => {
            void loadData({ preserveForm: true });
            void loadClassicSwitches();
        });
        document.getElementById('closePdfModal').addEventListener('click', closePdf);
        document.getElementById('pdfModal').addEventListener('click', (event) => { if (event.target.id === 'pdfModal') closePdf(); });
        document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !document.getElementById('pdfModal').hidden) closePdf(); });
        document.getElementById('logoutBtn').addEventListener('click', () => { window.authSession?.logout?.(); window.location.href = 'index.html'; });
    }

    async function init() {
        if (state.initialized || !window.authSession?.getToken?.()) return;
        state.initialized = true;
        bind();
        document.getElementById('theoryDescription').value = DEFAULT_THEORY_DESCRIPTION;
        document.getElementById('deliveryMethod').value = DEFAULT_DELIVERY_METHOD;
        document.getElementById('evaluationMethod').value = 'Évaluation en véhicule';
        renderAutomaticData(null);
        updateTrainingRequirements();
        updateProfessionalPurpose();
        renderTeacherCriteria();
        updateQualityLabelRequirements();
        await Promise.all([loadData(), loadClassicSwitches()]);
    }

    window.addEventListener('auth-session-ready', init);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(init, 120), { once: true });
    else setTimeout(init, 120);
})();

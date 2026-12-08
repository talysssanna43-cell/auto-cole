(function () {
    const questions = [
        { key: 'experience', title: 'As-tu déjà conduit une voiture ?', options: [['never', 'Jamais'], ['private', 'Seulement sur terrain privé'], ['school', 'Oui, en auto-école'], ['other', 'Oui, dans un autre cadre']] },
        { key: 'previousLessons', title: 'Combien de cours de conduite as-tu déjà suivis ?', options: [['none', 'Aucun'], ['one-to-five', '1 à 5'], ['six-to-nineteen', '6 à 19'], ['twenty-plus', '20 ou plus']] },
        { key: 'previousExam', title: 'As-tu déjà passé l’examen pratique du permis B ?', options: [['never', 'Non'], ['yes', 'Oui']] },
        { key: 'otherPermit', title: 'As-tu déjà obtenu un autre permis ?', options: [['none', 'Aucun'], ['am', 'AM / cyclomoteur'], ['motorcycle', 'Moto'], ['other', 'Un autre permis']] },
        { key: 'code', title: 'Où en es-tu avec le code de la route ?', options: [['obtained', 'Déjà obtenu'], ['preparing', 'En préparation'], ['not-started', 'Pas encore commencé']] },
        { key: 'transmission', title: 'Quelle boîte de vitesses envisages-tu ?', options: [['manual', 'Manuelle'], ['auto', 'Automatique'], ['undecided', 'Je ne sais pas encore']] },
        { key: 'vehicleControls', title: 'Connais-tu déjà les commandes principales d’une voiture ?', options: [['yes', 'Oui'], ['a-little', 'Un peu'], ['no', 'Pas encore']] },
        { key: 'roadExperience', title: 'Circules-tu déjà dans la rue à vélo, à cyclomoteur ou à moto ?', options: [['regular', 'Régulièrement'], ['occasional', 'Parfois'], ['none', 'Non']] },
        { key: 'confidence', title: 'Comment abordes-tu tes premiers cours ?', options: [['comfortable', 'À l’aise'], ['some-concern', 'Un peu inquiet ou inquiète'], ['very-concerned', 'Très inquiet ou inquiète'], ['unsure', 'Je ne sais pas encore']] },
        { key: 'goal', title: 'Quel est ton principal objectif ?', options: [['work', 'Travail'], ['studies', 'Études'], ['daily-life', 'Déplacements personnels'], ['other', 'Autre']] },
        { key: 'availability', title: 'Quelles sont tes disponibilités habituelles ?', options: [['weekday', 'En semaine'], ['evening', 'En soirée'], ['weekend', 'Le week-end'], ['variable', 'Variables']] },
        { key: 'passengerExperience', title: 'Voyages-tu souvent à l’avant d’une voiture, comme passager ou passagère ?', options: [['frequent', 'Souvent'], ['occasional', 'Parfois'], ['rare', 'Rarement ou jamais']] },
        { key: 'learningInterest', title: 'Quelle place a pour toi l’apprentissage de la conduite ?', options: [['high', 'J’ai très envie d’apprendre'], ['moderate', 'C’est utile pour moi'], ['unsure', 'Je ne sais pas encore']] },
        { key: 'learningFeeling', title: 'Qu’imagines-tu ressentir en apprenant à conduire ?', options: [['pleased', 'De l’enthousiasme'], ['mixed', 'Un mélange d’envie et d’appréhension'], ['concerned', 'Plutôt de l’inquiétude'], ['unsure', 'Je ne sais pas encore']] },
        { key: 'setbackReaction', title: 'Quand un exercice est difficile, qu’est-ce qui t’aide le plus ?', options: [['ask-and-retry', 'Une explication puis réessayer'], ['need-a-break', 'Faire une pause avant de reprendre'], ['unsure', 'Je ne sais pas encore']] },
        { key: 'learningConfidence', title: 'Comment te sens-tu face à un nouvel apprentissage ?', options: [['confident', 'Plutôt confiant ou confiante'], ['need-support', 'J’ai besoin d’être accompagné ou accompagnée'], ['unsure', 'Je ne sais pas encore']] },
        { key: 'safetyKnowledge', title: 'Connais-tu déjà quelques réflexes de sécurité avant de partir en voiture ?', options: [['some', 'Oui, quelques-uns'], ['none', 'Pas encore'], ['unsure', 'Je ne sais pas']] },
        { key: 'selfAssessment', title: 'Comment décrirais-tu ton expérience actuelle de la conduite ?', options: [['beginner', 'Je débute complètement'], ['some-experience', 'J’ai déjà un peu pratiqué'], ['experienced', 'J’ai déjà beaucoup pratiqué'], ['unsure', 'Je ne sais pas me situer']] }
    ];
    const content = document.getElementById('evContent');
    const status = document.getElementById('evStatus');
    const endpoint = '/.netlify/functions/student-evaluation-intake';
    const needsEndpoint = '/.netlify/functions/student-evaluation-needs';
    const contractPath = 'espace-eleve.html#mon-parcours-contract';
    let officialEvaluation = null;
    let confirmationTimer;
    const needsQuestions = [
        ['visionFar', 'As-tu des difficultés pour voir de loin, même avec tes lunettes ou lentilles habituelles ?'],
        ['visionNear', 'As-tu des difficultés pour voir de près, même avec tes lunettes ou lentilles habituelles ?'],
        ['hearing', 'As-tu une difficulté auditive ou portes-tu un appareil auditif qui nécessite une adaptation des consignes ?'],
        ['comprehension', 'As-tu besoin de consignes adaptées pour lire ou comprendre (par exemple en cas de dyslexie) ?'],
        ['leftRight', 'T’arrive-t-il de confondre ta gauche et ta droite ?'],
        ['mobility', 'As-tu un handicap ou une limitation qui pourrait nécessiter une adaptation du véhicule ou des exercices ?'],
        ['enclosedSpaces', 'As-tu une phobie ou une forte appréhension susceptible de gêner la conduite (par exemple dans un tunnel ou un espace clos) ?']
    ];
    const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
    const label = (question, value) => question.options.find(([code]) => code === value)?.[1] || 'Non renseigné';
    const needsFields = (saved = {}) => needsQuestions.map(([key, title]) => `<fieldset><legend>${escape(title)}</legend><div class="ev-choices">${[['yes', 'Oui'], ['no', 'Non'], ['prefer-not-to-say', 'Je préfère ne pas répondre']].map(([value, text]) => `<label><input type="radio" name="${key}" value="${value}" ${saved[key] === value ? 'checked' : ''}><span>${escape(text)}</span></label>`).join('')}</div></fieldset>`).join('');
    const consentCopy = 'J’accepte expressément que l’Auto-École Breteuil conserve ces réponses sensibles pendant 12 mois pour adapter mon évaluation et ma formation. Une purge quotidienne les supprime à l’échéance. Les personnes chargées de mon évaluation peuvent les consulter. Je peux retirer cet accord et supprimer mes réponses. Cette section est facultative.';

    function estimateMarkup(official, provisional) {
        if (official?.source === 'digital_assessment') {
            const hours = Number(official.recommended_hours);
            return hours > 0 ? `<section class="ev-estimate ev-estimate-ready"><p>Durée de formation recommandée</p><h2>${escape(hours.toLocaleString('fr-FR'))} h de conduite</h2><p>Estimation issue de ton évaluation en ligne.</p></section>` : '';
        }
        const initialEstimate = official?.source === 'student_questionnaire' ? official.questionnaire_data?.estimate : provisional;
        if (initialEstimate?.provisional === false && initialEstimate.ranges) return `<section class="ev-estimate ev-estimate-ready"><p>Ton estimation de formation</p><h2>${escape(window.evaluationInitial.summary(initialEstimate))}</h2><p>Calculée à partir de tes réponses avec le barème de l’évaluation initiale. Le nombre de cours acheté dans ton forfait reste distinct de cette estimation.</p></section>`;
        const hours = Number(official?.recommended_hours);
        if (Number.isFinite(hours) && hours > 0) {
            const date = new Date(`${official.evaluated_at}T12:00:00`).toLocaleDateString('fr-FR');
            return `<section class="ev-estimate ev-estimate-ready"><p>Ton estimation de formation</p><h2>${escape(hours.toLocaleString('fr-FR'))} heures de conduite</h2><p>Évaluation réalisée le ${escape(date)} par ${escape(official.evaluator_name || 'ton moniteur')}.</p></section>`;
        }
        if (provisional?.ranges) return `<section class="ev-estimate ev-estimate-ready"><p>Ton estimation provisoire</p><h2>${escape(window.evaluationProvisional.summary(provisional))}</h2><p>Un premier repère pour préparer ta formation. Ton moniteur l’ajustera après les exercices pratiques.</p><a href="bareme-evaluation-depart.html#provisoire">Comment cette estimation est-elle calculée ?</a></section>`;
        return '<section class="ev-estimate"><p>Ton évaluation initiale</p><h2>Complète ton questionnaire</h2><p>Ton estimation et le barème s’afficheront après l’enregistrement de tes réponses.</p></section>';
    }

    function setFeedback(element, message, kind = '') {
        element.textContent = message;
        element.dataset.state = kind;
    }

    function clearSaveConfirmation() {
        clearTimeout(confirmationTimer);
        const confirmation = document.getElementById('evConfirmation');
        if (confirmation) confirmation.hidden = true;
    }

    function showSaveConfirmation(message, kind = 'success') {
        clearSaveConfirmation();
        const confirmation = document.getElementById('evConfirmation');
        if (!confirmation) return;
        confirmation.querySelector('span').textContent = `✓ ${message}`;
        confirmation.dataset.state = kind;
        confirmation.hidden = false;
        confirmationTimer = setTimeout(clearSaveConfirmation, 8000);
    }

    async function request(method, body) {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('Connecte-toi à ton espace élève pour ouvrir cette fiche.');
        const res = await fetch(endpoint, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (token !== window.authSession?.getToken?.()) throw new Error('Ta session a changé. Recharge la fiche depuis ton espace élève.');
        if (!res.ok || !data.ok) {
            if (method === 'POST' && data.error === 'ALREADY_SUBMITTED') {
                const saved = await request('GET');
                if (saved.evaluation) return saved;
            }
            if (res.status === 401) throw new Error('Ta session a expiré. Reconnecte-toi pour continuer.');
            throw new Error('L’évaluation n’a pas pu être enregistrée pour le moment. Réessaie dans un instant.');
        }
        return data;
    }

    function notifyGeneralSaved() {
        const user = window.authSession?.getCachedUser?.();
        let storedUser = null;
        if (!user?.email) {
            try { storedUser = JSON.parse(localStorage.getItem('ae_user') || 'null'); } catch (error) { /* No questionnaire answers are stored here. */ }
        }
        const email = String(user?.email || storedUser?.email || '').trim().toLowerCase();
        if (!email) return;
        const message = { email, savedAt: Date.now() };
        window.dispatchEvent(new CustomEvent('student-evaluation-saved', { detail: message }));
        try { localStorage.setItem('ae_evaluation_saved', JSON.stringify(message)); } catch (error) { /* A blocked cache does not undo a confirmed save. */ }
    }

    function experienceFields() {
        const choices = questions.map((question, index) => `<fieldset><legend>${index + 1}. ${escape(question.title)}</legend><div class="ev-choices">${question.options.map(([value, text]) => `<label><input type="radio" name="${question.key}" value="${value}" required><span>${escape(text)}</span></label>`).join('')}</div></fieldset>`).join('');
        return `<div class="ev-section-heading"><div><h2>Ton expérience</h2><p>Choisis la réponse qui te correspond, même si tu n’as jamais conduit.</p></div></div>${choices}<label class="ev-note">Une précision utile pour ta formation ? <small>Facultatif, 500 caractères maximum. N’indique pas de données médicales ici.</small><textarea name="note" maxlength="500" rows="4"></textarea></label>`;
    }

    function inlineNeeds() {
        return `<div class="ev-needs" id="evNewNeeds"><div class="ev-section-heading"><div><h2>Besoins à signaler au moniteur</h2><p>Cette section facultative sert à adapter ta formation. Tes réponses n’entrent pas dans le calcul du résultat.</p></div></div><p class="ev-needs-status" role="status">Vérification de l’enregistrement confidentiel…</p>${needsFields()}<div class="ev-consent"><label><input type="checkbox" name="explicitConsent"><span>${escape(consentCopy)}</span></label></div></div>`;
    }

    function showForm() {
        content.hidden = false;
        status.textContent = '';
        content.innerHTML = `<form id="evForm">
            ${experienceFields()}
            ${inlineNeeds()}
            <div class="ev-submit"><button type="submit">Enregistrer mes réponses</button><p id="evFormFeedback" class="ev-feedback" role="status" aria-live="polite"></p></div>
        </form>`;
        content.querySelectorAll('#evNewNeeds input').forEach((input) => { input.disabled = true; });
        needsRequest('GET').then(() => { const panel = document.getElementById('evNewNeeds'); if (!panel) return; panel.querySelector('.ev-needs-status').textContent = 'Section facultative : tes réponses ne sont enregistrées qu’avec ton accord.'; panel.querySelectorAll('input').forEach((input) => { input.disabled = false; }); })
            .catch(() => { const panel = document.getElementById('evNewNeeds'); if (!panel) return; panel.querySelector('.ev-needs-status').textContent = 'Cette section confidentielle n’est pas encore activée. Tu peux transmettre le questionnaire général et parler de ces besoins directement à ton moniteur.'; panel.querySelectorAll('input').forEach((input) => { input.disabled = true; }); });
        content.querySelector('form').addEventListener('submit', async (event) => {
            event.preventDefault();
            clearSaveConfirmation();
            const form = event.currentTarget;
            const button = form.querySelector('button[type="submit"]');
            const feedback = form.querySelector('#evFormFeedback');
            const data = new FormData(form);
            const answers = {
                ...Object.fromEntries(questions.map(({ key }) => [key, data.get(key)])),
                note: String(data.get('note') || '').trim()
            };
            const needsAnswers = Object.fromEntries(needsQuestions.map(([key]) => [key, data.get(key)]));
            const needsStarted = Object.values(needsAnswers).some(Boolean);
            const consented = data.get('explicitConsent') === 'on';
            const needsReady = consented && Object.values(needsAnswers).every(Boolean);
            const needsDeferred = (needsStarted || consented) && !needsReady;
            button.disabled = true;
            status.textContent = 'Enregistrement en cours…';
            setFeedback(feedback, status.textContent);
            try {
                const saved = await request('POST', { answers });
                // Confirm the general fiche immediately. An incomplete optional
                // section or its unavailable service cannot block a first lesson.
                officialEvaluation = saved.officialEvaluation || null;
                const completedDigital = officialEvaluation?.source === 'digital_assessment';
                if (completedDigital) showDigitalSaved(saved.evaluation, saved.contractPreparation, { deferLoad: true });
                else if (saved.evaluation) showSaved(saved.evaluation, { deferLoad: true });
                else { showOfficial(officialEvaluation); notifyGeneralSaved(); return; }
                notifyGeneralSaved();
                if (completedDigital) content.querySelector('.ev-saved h2')?.focus();
                let needsFailed = false;
                let knownNeeds = null;
                if (needsReady) {
                    status.textContent = 'Ta fiche est enregistrée. Enregistrement des réponses facultatives…';
                    try { knownNeeds = (await needsRequest('POST', { answers: needsAnswers, explicitConsent: true })).needs; }
                    catch (error) { needsFailed = true; }
                }
                loadNeeds({ knownNeeds, draft: needsFailed || needsDeferred ? needsAnswers : null, draftConsent: consented });
                if (needsFailed) status.textContent = 'Ta fiche est enregistrée. Tu peux réessayer les réponses facultatives dans la section prévue à cet effet.';
                else status.textContent = '';
                showSaveConfirmation(needsFailed ? 'Fiche enregistrée. Réponses facultatives à réessayer.' : needsReady ? 'Ta fiche et tes réponses facultatives sont enregistrées.' : 'Ta fiche est enregistrée.', needsFailed ? 'warning' : 'success');
            }
            catch (error) { status.textContent = error.message; setFeedback(feedback, error.message, 'error'); button.disabled = false; }
        });
    }

    function showSaved(evaluation, needsDelivery = {}) {
        content.hidden = false;
        const date = new Date(evaluation.submittedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
        status.textContent = 'Ta fiche est enregistrée. Tu peux la consulter ici à tout moment.';
        const details = officialEvaluation?.source === 'student_questionnaire' ? officialEvaluation.questionnaire_data?.details || [] : [];
        content.innerHTML = `<section class="ev-saved"><div class="ev-saved-heading"><span aria-hidden="true">✓</span><div><h2>Questionnaire initial transmis · provisoire</h2><p>Enregistrée le ${escape(date)}</p></div></div>${evaluation.pdfReady ? '<button type="button" class="ev-retry" data-initial-evaluation-pdf>Télécharger ma fiche et son barème en PDF</button><p data-initial-pdf-status role="status"></p>' : ''}<dl>${questions.map((question) => { const detail = details.find(row => row.id === question.key); return `<div><dt>${escape(question.title)}</dt><dd>${escape(label(question, evaluation.answers?.[question.key]))}${detail ? `<p><strong>${detail.score > 0 ? '+' : ''}${escape(String(detail.score))} points</strong><br>Barème : ${escape(detail.scoring_rule)}</p>` : ''}</dd></div>`; }).join('')}${evaluation.answers?.note ? `<div><dt>Précision donnée à l’enseignant</dt><dd>${escape(evaluation.answers.note)}</dd></div>` : ''}</dl><a href="espace-eleve.html#mon-parcours-contract">Voir mon contrat dans Mon parcours →</a></section><section class="ev-needs" id="evNeeds"><h2>Besoins à signaler à l’enseignant</h2><p>Facultatif. Tu peux aussi en parler directement lors du rendez-vous, sans rien inscrire ici. Ces réponses ne servent pas à établir un diagnostic ni à décider automatiquement de ton aptitude à conduire.</p><p class="ev-needs-status" role="status">Chargement…</p></section>`;
        content.insertAdjacentHTML('afterbegin', estimateMarkup(officialEvaluation, evaluation.initialEstimate || evaluation.provisionalEstimate));
        content.querySelector('[data-initial-evaluation-pdf]')?.addEventListener('click', downloadInitialPdf);
        if (!needsDelivery.deferLoad) loadNeeds(needsDelivery);
    }

    function renderContractPreparation(preparation = {}, { reviewExisting = false } = {}) {
        const panel = content.querySelector('[data-ev-contract]');
        if (!panel) return;
        if (preparation.ready) {
            panel.innerHTML = `<p>Ton contrat est disponible dans ton espace élève.</p><a class="ev-contract-link" href="${contractPath}">${reviewExisting || preparation.signed ? 'Voir mon contrat' : 'Lire et signer mon contrat'}</a>`;
            return;
        }
        if (preparation.reason === 'pack_contract_details_required') {
            panel.innerHTML = `<p>Ton évaluation est enregistrée. Complète les informations de ton nouveau forfait pour préparer le contrat.</p><a class="ev-contract-link" href="${contractPath}">Compléter mon dossier dans Mon contrat</a>`;
            return;
        }
        if (preparation.reason === 'not_eligible' || preparation.reason === 'missing_contract_data') {
            const message = preparation.reason === 'missing_contract_data'
                ? 'Des informations de ton dossier sont nécessaires pour préparer le contrat.'
                : 'Aucun contrat à signer n’est disponible pour ce dossier.';
            panel.innerHTML = `<p>${message}</p><a href="tel:+33491533698">Contacter l’agence</a>`;
            return;
        }
        panel.innerHTML = '<p>Ta fiche est enregistrée. Ton contrat est en préparation.</p><button type="button" class="ev-retry" data-contract-retry>Vérifier mon contrat</button><p data-contract-preparation-feedback role="status"></p>';
        panel.querySelector('[data-contract-retry]').addEventListener('click', () => refreshContractPreparation());
    }

    async function refreshContractPreparation() {
        const button = content.querySelector('[data-contract-retry]');
        const feedback = content.querySelector('[data-contract-preparation-feedback]');
        if (!button || button.disabled) return;
        button.disabled = true;
        feedback.textContent = 'Vérification en cours…';
        try {
            const result = await request('POST', { action: 'prepare_contract' });
            if (button.isConnected) renderContractPreparation(result.contractPreparation);
        } catch (error) {
            if (button.isConnected) feedback.textContent = 'Ton contrat n’a pas encore pu être chargé. Réessaie dans un instant.';
        } finally {
            button.disabled = false;
        }
    }

    function showDigitalSaved(evaluation, preparation, needsDelivery = {}) {
        content.hidden = false;
        status.textContent = '';
        const snapshot = officialEvaluation.questionnaire_data;
        const date = new Date(evaluation?.submittedAt || snapshot?.submitted_at || `${officialEvaluation.evaluated_at}T12:00:00`);
        const dateText = Number.isNaN(date.getTime()) ? '' : `Enregistrée le ${date.toLocaleDateString('fr-FR', { dateStyle: 'long' })}`;
        const score = snapshot?.exercises?.score;
        const total = snapshot?.exercises?.total;
        const hasScore = Number.isInteger(score) && Number.isInteger(total) && total > 0;
        content.innerHTML = `<section class="ev-saved">
            <div class="ev-saved-heading"><span aria-hidden="true">✓</span><div><h2 tabindex="-1">Évaluation de départ terminée</h2><p>${escape(dateText)}</p></div></div>
            <div class="ev-contract-action" data-ev-contract aria-live="polite"></div>
            ${hasScore ? `<p>Mises en situation · <strong>${score} / ${total}</strong></p>` : ''}
            ${evaluation?.pdfReady ? '<button type="button" class="ev-retry" data-initial-evaluation-pdf>Télécharger ma fiche d’évaluation</button><p data-initial-pdf-status role="status"></p>' : ''}
        </section>
        ${estimateMarkup(officialEvaluation)}
        <section class="ev-needs" id="evNeeds"><h2>Besoins à signaler au moniteur</h2><p class="ev-needs-status" role="status">Chargement…</p></section>`;
        renderContractPreparation(preparation, { reviewExisting: needsDelivery.reviewExisting });
        content.querySelector('[data-initial-evaluation-pdf]')?.addEventListener('click', downloadInitialPdf);
        if (!needsDelivery.deferLoad) loadNeeds(needsDelivery);
    }

    async function downloadInitialPdf(event) {
        const button = event.currentTarget;
        const token = window.authSession?.getToken?.();
        const feedback = content.querySelector('[data-initial-pdf-status]');
        button.disabled = true;
        try {
            const result = await fetch('/.netlify/functions/student-evaluation-pdf', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
            if (!result.ok) throw new Error('PDF_UNAVAILABLE');
            if (token !== window.authSession?.getToken?.()) throw new Error('SESSION_CHANGED');
            const url = URL.createObjectURL(await result.blob());
            const link = document.createElement('a'); link.href = url; link.download = 'Evaluation_initiale_Breteuil.pdf'; link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch (error) { if (feedback) feedback.textContent = 'Le PDF n’a pas pu être chargé. Réessaie dans un instant.'; }
        finally { button.disabled = false; }
    }

    function showOfficial(official) {
        content.hidden = false;
        content.innerHTML = `${estimateMarkup(official)}<p>Ton évaluation est conservée dans ton dossier.</p><p><a href="${contractPath}">Accéder à mon contrat</a></p>`;
    }

    async function needsRequest(method, body) {
        const token = window.authSession?.getToken?.();
        const result = await fetch(needsEndpoint, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
        const data = await result.json().catch(() => ({}));
        if (!result.ok || !data.ok) throw new Error(data.error === 'AUTH_REQUIRED'
            ? 'Ta session a expiré. Reconnecte-toi avant d’enregistrer ces réponses.'
            : 'L’enregistrement n’a pas pu être confirmé. Tes choix restent affichés : réessaie dans un instant.');
        return data;
    }

    const needsIntro = '<h2>Besoins à signaler à l’enseignant</h2><p>Facultatif. Tu peux en parler directement au moniteur. Ces réponses servent à adapter les consignes et les exercices.</p>';

    function renderNeedsSaved(section, needs) {
        const values = { yes: 'Oui', no: 'Non', 'prefer-not-to-say': 'Je préfère ne pas répondre' };
        section.innerHTML = `${needsIntro}<p class="ev-feedback" data-state="success" role="status">✓ Tes réponses facultatives sont enregistrées.</p><dl class="ev-needs-summary">${needsQuestions.map(([key, title]) => `<div><dt>${escape(title)}</dt><dd>${escape(values[needs.answers?.[key]] || 'Non renseigné')}</dd></div>`).join('')}</dl><div class="ev-submit"><button type="button" id="evEditNeeds">Modifier mes réponses facultatives</button><button type="button" class="ev-delete" id="evDeleteNeeds">Retirer mon accord et supprimer ces réponses</button><p class="ev-feedback" id="evNeedsFeedback" role="status" aria-live="polite"></p></div>`;
        section.querySelector('#evEditNeeds').addEventListener('click', () => { clearSaveConfirmation(); renderNeedsForm(section, needs.answers, needs); });
        section.querySelector('#evDeleteNeeds').addEventListener('click', async (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            try { await needsRequest('DELETE'); renderNeedsForm(section); setFeedback(section.querySelector('#evNeedsFeedback'), 'Tes réponses facultatives ont été supprimées.', 'success'); }
            catch (error) { setFeedback(section.querySelector('#evNeedsFeedback'), error.message, 'error'); button.disabled = false; }
        });
    }

    function renderNeedsForm(section, answers = {}, savedNeeds = null, retry = false, draftConsent = false) {
        section.innerHTML = `${needsIntro}<form id="evNeedsForm">${needsFields(answers)}<div class="ev-consent"><label><input type="checkbox" name="explicitConsent" ${retry && draftConsent ? 'checked' : ''}><span>${escape(consentCopy)}</span></label><p>Coche cet accord pour enregistrer ${savedNeeds ? 'tes modifications' : 'ces réponses'}.</p></div><div class="ev-submit"><button type="submit">${savedNeeds ? 'Enregistrer mes modifications' : 'Enregistrer ces réponses facultatives'}</button>${savedNeeds ? '<button type="button" class="ev-cancel" id="evCancelNeeds">Annuler les modifications</button>' : ''}<p class="ev-feedback" id="evNeedsFeedback" role="status" aria-live="polite"></p></div></form>`;
        const feedback = section.querySelector('#evNeedsFeedback');
        if (retry) setFeedback(feedback, 'Le questionnaire général est enregistré. Tes choix facultatifs sont conservés ici. Tu peux compléter cette section avec ton accord, ou la laisser de côté.', 'info');
        section.querySelector('#evCancelNeeds')?.addEventListener('click', () => renderNeedsSaved(section, savedNeeds));
        section.querySelector('form').addEventListener('submit', async (event) => {
            event.preventDefault();
            clearSaveConfirmation();
            const form = event.currentTarget;
            const data = new FormData(form);
            const answers = Object.fromEntries(needsQuestions.map(([key]) => [key, data.get(key)]));
            const missing = needsQuestions.find(([key]) => !answers[key]);
            if (missing) {
                setFeedback(feedback, `Il manque une réponse : ${missing[1]} Tu peux choisir « Je préfère ne pas répondre ».`, 'error');
                form.querySelector(`[name="${missing[0]}"]`).focus();
                return;
            }
            if (!form.querySelector('[name="explicitConsent"]').checked) {
                setFeedback(feedback, 'Coche la case d’accord au-dessus pour enregistrer ces réponses facultatives.', 'error');
                form.querySelector('[name="explicitConsent"]').focus();
                return;
            }
            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            button.textContent = 'Enregistrement…';
            setFeedback(feedback, 'Enregistrement en cours…');
            try {
                const result = await needsRequest('POST', { answers, explicitConsent: true });
                renderNeedsSaved(section, result.needs);
                showSaveConfirmation('Tes réponses facultatives sont enregistrées.');
            } catch (error) {
                setFeedback(feedback, error.message, 'error');
                button.disabled = false;
                button.textContent = savedNeeds ? 'Enregistrer mes modifications' : 'Enregistrer ces réponses facultatives';
            }
        });
    }

    async function loadNeeds(delivery = {}) {
        const section = document.getElementById('evNeeds');
        if (!section) return;
        try {
            const data = delivery.knownNeeds ? { needs: delivery.knownNeeds } : await needsRequest('GET');
            if (delivery.draft) renderNeedsForm(section, delivery.draft, data.needs, true, delivery.draftConsent);
            else if (data.needs) renderNeedsSaved(section, data.needs);
            else renderNeedsForm(section);
        } catch (error) {
            if (delivery.draft) renderNeedsForm(section, delivery.draft, null, true, delivery.draftConsent);
            else section.innerHTML = `${needsIntro}<p class="ev-feedback" data-state="error" role="alert">Impossible de charger cette section pour le moment. Tes réponses générales restent enregistrées.</p><button type="button" class="ev-retry">Réessayer le chargement</button>`;
            section.querySelector('.ev-retry')?.addEventListener('click', () => loadNeeds());
        }
    }

    async function init() {
        document.getElementById('evConfirmation')?.querySelector('button')?.addEventListener('click', clearSaveConfirmation);
        try {
            let data = await request('GET');
            const reviewExisting = !data.needsPdfPreparation && !data.canPrepareContract;
            if (data.needsPdfPreparation && data.evaluation?.answers) {
                status.textContent = 'Préparation du PDF à partir de tes réponses déjà enregistrées…';
                data = await request('POST', { action: 'prepare_existing' });
            } else if (data.canPrepareContract) {
                status.textContent = 'Préparation du contrat à partir de ta fiche enregistrée…';
                data = await request('POST', { action: 'prepare_contract' });
            }
            officialEvaluation = data.officialEvaluation || null;
            if (officialEvaluation?.source === 'digital_assessment') {
                showDigitalSaved(data.evaluation, data.contractPreparation, { reviewExisting });
                if (data.contractPreparation?.pending) refreshContractPreparation();
            } else if (data.evaluation) {
                showSaved(data.evaluation);
            } else if (officialEvaluation) {
                status.textContent = 'Ton évaluation de départ est conservée dans ton dossier.';
                showOfficial(officialEvaluation);
            } else {
                showForm();
            }
        } catch (error) {
            status.textContent = error.message;
        }
    }
    init();
})();

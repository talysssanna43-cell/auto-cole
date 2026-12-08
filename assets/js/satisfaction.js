(() => {
    const themes = [
        ['accueil', "Accueil et information avant l'inscription"], ['tarifs', 'Clarté des tarifs et du contrat'],
        ['evaluation', 'Évaluation de départ et explications'], ['code', 'Qualité des cours de code'],
        ['conduite', 'Qualité des leçons de conduite'], ['suivi', 'Disponibilité et suivi pédagogique'],
        ['organisation', 'Respect des horaires et organisation'], ['examen', "Préparation à l'examen"],
        ['besoins', 'Prise en compte des besoins particuliers'], ['global', 'Satisfaction globale']
    ];
    const choices = [['tres-satisfait', 'Très satisfait'], ['satisfait', 'Satisfait'], ['peu-satisfait', 'Peu satisfait'], ['non-concerne', 'Non concerné']];
    const questions = [['aide', 'Ce qui vous a le plus aidé pendant la formation'], ['ameliorations', 'Ce qui pourrait être amélioré'],
        ['recommandation', "Recommanderiez-vous l'Auto-École Breteuil ? Pourquoi ?"], ['remarque', 'Autre remarque']];
    const form = document.getElementById('survey-form');
    const status = document.getElementById('survey-status');
    const login = document.getElementById('survey-login');
    const retry = document.getElementById('survey-retry');
    let surveyId;
    const localPreview = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
        && new URLSearchParams(window.location.search).get('apercu') === '1';
    document.getElementById('survey-themes').innerHTML = themes.map(([key, label]) => `<fieldset class="survey-theme"><legend>${label}</legend>
        <div class="survey-choices">${choices.map(([value, text]) => `<label><input type="radio" name="${key}" value="${value}" required>${text}</label>`).join('')}</div>
        <label for="comment-${key}">Commentaire (facultatif)</label><textarea id="comment-${key}" name="comment-${key}" maxlength="1000" rows="2"></textarea></fieldset>`).join('');
    document.getElementById('survey-questions').innerHTML = questions.map(([key, label]) => `<label class="survey-open-question">${label}<textarea name="${key}" maxlength="2000" rows="3"></textarea></label>`).join('');

    async function request(options = {}) {
        const token = window.authSession?.getToken();
        if (!token) throw new Error('AUTH_REQUIRED');
        const res = await fetch('/.netlify/functions/student-satisfaction', {
            ...options, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, cache: 'no-store'
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'TEMPORARILY_UNAVAILABLE');
        return data;
    }
    function showError(error) {
        login.hidden = error.message !== 'AUTH_REQUIRED';
        retry.hidden = ['AUTH_REQUIRED', 'NOT_ELIGIBLE', 'EXPIRED'].includes(error.message);
        status.textContent = ({ AUTH_REQUIRED: 'Connectez-vous avec votre compte élève pour retrouver votre questionnaire.',
            NOT_ELIGIBLE: "Aucun questionnaire n'est disponible pour ce compte. Il est proposé après l'enregistrement d'un résultat favorable.",
            EXPIRED: 'La période de réponse est terminée. Vous pouvez toujours contacter notre équipe.' })[error.message]
            || 'Le questionnaire est momentanément indisponible. Réessayez dans un instant.';
    }
    async function load() {
        retry.hidden = true;
        if (localPreview) {
            status.textContent = "Aperçu local du questionnaire : aucun compte élève n'est utilisé et aucune réponse ne sera envoyée.";
            form.hidden = false;
            return;
        }
        try {
            const { survey } = await request();
            surveyId = survey.id;
            login.hidden = true;
            if (survey.answered) { status.textContent = 'Merci ! Vos réponses ont bien été enregistrées.'; return; }
            if (survey.expired) throw new Error('EXPIRED');
            status.textContent = '';
            form.hidden = false;
        } catch (error) { showError(error); }
    }
    retry.addEventListener('click', load);
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (localPreview) {
            document.getElementById('survey-submit-status').textContent = "Aperçu uniquement : vos réponses n'ont pas été enregistrées ni envoyées.";
            return;
        }
        const button = form.querySelector('button[type=submit]');
        const message = document.getElementById('survey-submit-status');
        if (button.disabled) return;
        button.disabled = true;
        const fields = new FormData(form);
        const answers = { themes: {}, questions: {} };
        themes.forEach(([key]) => { answers.themes[key] = { rating: fields.get(key), comment: fields.get(`comment-${key}`) }; });
        questions.forEach(([key]) => { answers.questions[key] = fields.get(key); });
        try {
            await request({ method: 'POST', body: JSON.stringify({ id: surveyId, answers }) });
            form.hidden = true;
            status.textContent = 'Merci ! Vos réponses ont bien été enregistrées. Bonne route !';
            status.scrollIntoView({ block: 'center' });
        } catch (error) {
            message.textContent = "L'envoi n'a pas abouti. Vos réponses sont conservées dans cette page ; réessayez sans la fermer.";
            if (error.message === 'AUTH_REQUIRED') { login.hidden = false; message.textContent += ' Votre session a expiré : reconnectez-vous dans un autre onglet.'; login.target = '_blank'; login.rel = 'noopener'; }
        } finally { button.disabled = false; }
    });
    load();
})();

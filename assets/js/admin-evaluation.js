(function () {
    'use strict';
    const email = (new URLSearchParams(location.search).get('student') || '').trim().toLowerCase();
    let initialized = false;
    const escape = value => String(value || '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
    async function request(name, params = '') {
        const token = window.authSession?.getToken?.();
        if (!token) throw Error('AUTH_REQUIRED');
        const res = await fetch(`/.netlify/functions/${name}${params}`, { headers:{ Authorization:`Bearer ${token}` }, cache:'no-store' });
        if (!res.ok) throw Error('LOAD_FAILED');
        const data = await res.json();
        if (!data.ok) throw Error('LOAD_FAILED');
        return data;
    }
    async function load() {
        const target = document.getElementById('evaluationContent');
        const pdf = document.getElementById('evaluationPdf');
        const prepare = document.getElementById('prepareInitialPdf');
        const contract = document.getElementById('prepareStudentContract');
        target.textContent = 'Chargement de la fiche…';
        pdf.hidden = true; prepare.hidden = true; contract.hidden = true;
        try {
            const [general, needs, workflowState] = await Promise.allSettled([
                request('student-evaluation-intake', `?student=${encodeURIComponent(email)}`),
                request('student-evaluation-needs', `?student=${encodeURIComponent(email)}`),
                request('admin-student-contract', `?email=${encodeURIComponent(email)}`)
            ]);
            if (general.status !== 'fulfilled') throw general.reason;
            target.innerHTML = window.evaluationProfile.render(general.value, needs.status === 'fulfilled' ? needs.value : null, needs.status === 'rejected');
            const official = general.value.officialEvaluation;
            if (workflowState.status !== 'fulfilled') throw Error('WORKFLOW_LOAD_FAILED');
            const evaluationState = workflowState.value.workflow.evaluation;
            const questionnaireReady = evaluationState.provisional && evaluationState.pdfReady;
            const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
            const teacherReady = evaluationState.confirmed === true;
            pdf.hidden = !(questionnaireReady || teacherReady);
            prepare.hidden = evaluationState.needsPdfPreparation !== true;
            contract.hidden = !teacherReady;
            contract.href = `admin-contracts.html?student=${encodeURIComponent(email)}&tab=prepare#viewPrepare`;
            document.getElementById('feedback').textContent = questionnaireReady
                ? 'Questionnaire provisoire et PDF disponibles. Une évaluation réalisée par un enseignant reste nécessaire avant le contrat.'
                : teacherReady ? 'Évaluation réalisée par un enseignant, conservée dans le dossier.'
                : general.value.evaluation ? 'Réponses de l’élève reçues. Prépare leur PDF provisoire, puis fais réaliser l’évaluation préalable par un enseignant.'
                : 'Évaluation préalable à réaliser avec un enseignant. Le questionnaire initial peut être rempli depuis l’espace élève.';
        } catch (error) {
            target.innerHTML = '<p role="alert">La fiche n’a pas pu être chargée.</p><button type="button" id="evaluationRetry">Réessayer</button>';
            document.getElementById('evaluationRetry').addEventListener('click', load);
        }
    }
    async function prepareExisting() {
        const button = document.getElementById('prepareInitialPdf');
        button.disabled = true;
        try {
            const token = window.authSession?.getToken?.();
            if (!token) throw Error('AUTH_REQUIRED');
            const res = await fetch(`/.netlify/functions/student-evaluation-intake?student=${encodeURIComponent(email)}`, {
                method:'POST', headers:{ Authorization:`Bearer ${token}`, 'Content-Type':'application/json' },
                body:JSON.stringify({ action:'prepare_existing' })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw Error('PREPARATION_FAILED');
            await load();
        } catch (error) { document.getElementById('feedback').textContent = 'La préparation du PDF n’a pas abouti. Les réponses existantes sont conservées ; réessaie.'; }
        finally { button.disabled = false; }
    }
    async function download() {
        const button = document.getElementById('evaluationPdf');
        button.disabled = true;
        try {
            const token = window.authSession?.getToken?.();
            if (!token) throw Error('AUTH_REQUIRED');
            const res = await fetch(`/.netlify/functions/student-evaluation-pdf?student=${encodeURIComponent(email)}`, { headers:{ Authorization:`Bearer ${token}` }, cache:'no-store' });
            if (!res.ok || !res.headers.get('content-type')?.includes('application/pdf')) throw Error('PDF_UNAVAILABLE');
            const url = URL.createObjectURL(await res.blob());
            const link = document.createElement('a'); link.href = url; link.download = 'Evaluation_initiale_Breteuil.pdf'; link.click();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            document.getElementById('feedback').textContent = 'PDF de l’évaluation téléchargé.';
        } catch (error) { document.getElementById('feedback').textContent = 'Le PDF n’est pas disponible pour le moment. Réessaie.'; }
        finally { button.disabled = false; }
    }
    async function search(event) {
        event.preventDefault();
        const query = document.getElementById('studentSearch').value.trim();
        const status = document.getElementById('studentSearchStatus');
        const target = document.getElementById('studentSearchResults');
        if (query.length < 2) return;
        status.textContent = 'Recherche…'; target.replaceChildren();
        try {
            const data = await request('search-students', `?q=${encodeURIComponent(query)}`);
            const students = data.students || data.results || [];
            target.innerHTML = students.map(student => `<a href="admin-evaluation.html?student=${encodeURIComponent(student.email)}">${escape([student.prenom,student.nom].filter(Boolean).join(' ') || student.email)} · ${escape(student.email)}</a>`).join('');
            status.textContent = students.length ? `${students.length} élève(s) trouvé(s).` : 'Aucun élève trouvé.';
        } catch (error) { status.textContent = 'La recherche est indisponible. Réessaie.'; }
    }
    function init() {
        if (initialized || !window.authenticatedUser) return;
        initialized = true;
        document.getElementById('studentPicker').hidden = Boolean(email);
        document.getElementById('evaluationRecord').hidden = !email;
        document.getElementById('studentLabel').textContent = email || 'Choisis un élève pour consulter sa fiche.';
        document.getElementById('studentSearchForm').addEventListener('submit', search);
        document.getElementById('evaluationPdf').addEventListener('click', download);
        document.getElementById('prepareInitialPdf').addEventListener('click', prepareExisting);
        if (email) load();
    }
    window.addEventListener('auth-session-ready', init);
    document.addEventListener('DOMContentLoaded', init);
    init();
})();

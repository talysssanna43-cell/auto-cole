(function () {
    'use strict';
    const token = () => window.authSession?.getToken?.() || '';
    function mount(container, student) {
        const host = container?.querySelector('[data-profile-evaluation-actions]');
        if (!host || !student?.email) return;
        const email = String(student.email).trim().toLowerCase();
        const owner = token();
        const requestId = container.dataset.profileRequest;
        const current = () => host.isConnected && token() === owner && container.dataset.profileRequest === requestId
            && container.dataset.studentEmail?.toLowerCase() === email
            && (!container.closest('#studentDetailsModal') || container.closest('#studentDetailsModal').classList.contains('active'));
        const notice = document.createElement('small');
        notice.className = 'ap-evaluation-action-note';
        notice.setAttribute('role', 'status');
        notice.textContent = 'Vérification de l’évaluation…';
        host.append(notice);
        async function request(endpoint, options = {}) {
            const key = endpoint === 'admin-student-contract' ? 'email' : 'student';
            const response = await fetch(`/.netlify/functions/${endpoint}?${key}=${encodeURIComponent(email)}`, {
                ...options, cache: 'no-store', headers: { Authorization: `Bearer ${owner}`, ...options.headers }
            });
            if (!response.ok) throw Error('EVALUATION_UNAVAILABLE');
            return response;
        }
        async function load() {
            try {
                const result = await (await request('admin-student-contract')).json();
                if (!current()) return;
                if (!result.ok || !result.workflow?.evaluation) throw Error('EVALUATION_UNAVAILABLE');
                host.replaceChildren(notice);
                const evaluation = result.workflow.evaluation;
                const pdfReady = evaluation.pdfReady === true;
                if (pdfReady) {
                    const download = document.createElement('button');
                    download.type = 'button'; download.className = 'ap-action-button';
                    download.textContent = 'Télécharger la fiche d’évaluation';
                    download.addEventListener('click', async () => {
                        if (!current() || download.disabled) return;
                        download.disabled = true;
                        try {
                            const response = await request('student-evaluation-pdf');
                            if (!response.headers.get('content-type')?.includes('application/pdf')) throw Error('PDF_UNAVAILABLE');
                            const blob = await response.blob();
                            if (!current()) return;
                            const url = URL.createObjectURL(blob);
                            const link = document.createElement('a');
                            link.href = url; link.download = 'Fiche_evaluation_Breteuil.pdf'; link.click();
                            setTimeout(() => URL.revokeObjectURL(url), 30000);
                        } catch {
                            if (current()) notice.textContent = 'Le PDF n’a pas pu être chargé. Réessaie depuis la fiche d’évaluation.';
                        } finally { download.disabled = false; }
                    });
                    host.prepend(download);
                }
                if (evaluation.needsPdfPreparation === true) {
                    const prepare = document.createElement('button');
                    prepare.type = 'button'; prepare.className = 'ap-action-button';
                    prepare.textContent = 'Préparer le PDF des réponses transmises';
                    prepare.addEventListener('click', async () => {
                        if (!current() || prepare.disabled) return;
                        prepare.disabled = true;
                        try {
                            const response = await request('student-evaluation-intake', { method: 'POST',
                                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'prepare_existing' }) });
                            const result = await response.json();
                            if (!result.ok) throw Error('PREPARATION_FAILED');
                            if (current()) await load();
                        } catch {
                            if (current()) notice.textContent = 'La préparation du PDF a échoué. Les réponses sont conservées.';
                        } finally { prepare.disabled = false; }
                    });
                    host.prepend(prepare);
                }
                if (evaluation.provisional) {
                    notice.textContent = 'Questionnaire de départ enregistré.';
                } else if (evaluation.confirmed) notice.textContent = 'Évaluation préalable disponible dans le dossier.';
                else notice.textContent = 'Évaluation à réaliser. Ouvre la fiche d’évaluation pour consulter la prochaine étape.';
            } catch {
                if (!current()) return;
                notice.textContent = 'L’état de l’évaluation n’a pas pu être chargé.';
                const retry = document.createElement('button');
                retry.type = 'button'; retry.className = 'ap-action-button'; retry.textContent = 'Réessayer';
                retry.addEventListener('click', () => { host.replaceChildren(notice); load(); }); host.append(retry);
            }
        }
        load();
    }
    window.adminProfileEvaluation = { mount };
})();

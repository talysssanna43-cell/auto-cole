(function () {
    'use strict';
    const questions = window.evaluationDisplay.questions;
    const needsQuestions = [
        ['visionFar', 'As-tu des difficultés pour voir de loin, même avec tes lunettes ou lentilles habituelles ?'],
        ['visionNear', 'As-tu des difficultés pour voir de près, même avec tes lunettes ou lentilles habituelles ?'],
        ['hearing', 'As-tu une difficulté auditive ou portes-tu un appareil auditif qui nécessite une adaptation des consignes ?'],
        ['comprehension', 'As-tu besoin de consignes adaptées pour lire ou comprendre (par exemple en cas de dyslexie) ?'],
        ['leftRight', 'T’arrive-t-il de confondre ta gauche et ta droite ?'],
        ['mobility', 'As-tu un handicap ou une limitation qui pourrait nécessiter une adaptation du véhicule ou des exercices ?'],
        ['enclosedSpaces', 'As-tu une phobie ou une forte appréhension susceptible de gêner la conduite (par exemple dans un tunnel ou un espace clos) ?']
    ];
    const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    const number = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
    const points = value => number(value) === null ? 'Note non disponible' : `${number(value) > 0 ? '+' : ''}${number(value)} points`;
    function date(value) {
        if (!value) return '';
        const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value);
        return Number.isNaN(parsed.getTime()) ? '' : parsed.toLocaleDateString('fr-FR');
    }

    function renderQuestionnaire(evaluation) {
        if (!evaluation?.answers || !Object.keys(evaluation.answers).length) return '<p class="evaluation-profile-message">L’élève n’a pas encore transmis son questionnaire.</p>';
        const answers = evaluation.answers;
        return `<h3>Questionnaire provisoire · réponses de l’élève</h3><p class="evaluation-profile-note">${evaluation.submittedAt ? `Transmis le ${escape(date(evaluation.submittedAt))}.` : ''}</p><dl class="evaluation-profile-answers">${questions.map((question, index) => {
            const label = question.options.find(([key]) => key === answers[question.key])?.[1] || 'Réponse non renseignée';
            return `<div><dt>${index + 1}. ${escape(question.title)}</dt><dd>${escape(label)}</dd></div>`;
        }).join('')}${answers.note ? `<div><dt>Précision donnée à l’enseignant</dt><dd>${escape(answers.note)}</dd></div>` : ''}</dl>`;
    }

    function renderDigitalEvaluation(record) {
        const score = number(record.score_total);
        const max = number(record.score_max);
        const hours = number(record.recommended_hours);
        const result = score !== null && max > 0 ? `${score} / ${max} points` : 'Non disponible';
        const duration = hours > 0 ? `${hours.toLocaleString('fr-FR')} heures` : 'Non renseignée';
        const details = [date(record.evaluated_at), record.method, record.evaluator_name].filter(Boolean).join(' · ');
        const exercises = Array.isArray(record.answers) ? record.answers : [];
        let html = `<h3>Évaluation de départ en ligne</h3><div class="evaluation-profile-summary"><div class="evaluation-profile-metric"><span>Résultat des exercices</span><strong>${escape(result)}</strong></div><div class="evaluation-profile-metric"><span>Formation pratique estimée</span><strong>${escape(duration)}</strong></div></div><p class="evaluation-profile-note">${escape(details)}</p>`;
        if (exercises.length) {
            html += `<details class="evaluation-profile-details"><summary>Voir les exercices et leurs résultats</summary><dl class="evaluation-profile-answers">${exercises.map((exercise, index) => `<div><dt>${index + 1}. ${escape(exercise.question)}</dt><dd>Réponse de l’élève : ${escape(exercise.response)}<span class="evaluation-profile-points">${escape(`${exercise.score} / ${exercise.points}`)}</span><p class="evaluation-profile-note">Réponse attendue : ${escape(exercise.expected)}</p></dd></div>`).join('')}</dl></details>`;
        }
        return html;
    }

    function renderOfficial(record) {
        if (record.source === 'digital_assessment') return renderDigitalEvaluation(record);
        if (record.source === 'student_questionnaire') {
            const snapshot = record.questionnaire_data;
            const estimate = snapshot?.estimate;
            if (!estimate?.ranges) return '<p class="evaluation-profile-message">La fiche initiale doit être rechargée.</p>';
            return `<h3>Questionnaire initial provisoire</h3><div class="evaluation-profile-summary"><div class="evaluation-profile-metric"><span>Formation estimée</span><strong>${escape(window.evaluationInitial.summary(estimate))}</strong></div><div class="evaluation-profile-metric"><span>Note du questionnaire</span><strong>${escape(points(estimate.score))}</strong></div></div><p class="evaluation-profile-note">Transmis le ${escape(date(snapshot.submitted_at))}. Calcul automatique avec le barème ${escape(snapshot.rubric_version)}. L’estimation ne modifie pas les cours achetés.</p><h3>Réponses et barème par question</h3><dl class="evaluation-profile-answers">${(snapshot.details || []).map((answer, index) => `<div><dt>${index + 1}. ${escape(answer.question)}</dt><dd>${escape(answer.response)}<span class="evaluation-profile-points">${escape(points(answer.score))}</span><p class="evaluation-profile-note">${escape(answer.scoring_rule)}</p></dd></div>`).join('')}</dl>${snapshot.answers.note ? `<h3>Précision de l’élève</h3><p class="evaluation-profile-observation">${escape(snapshot.answers.note)}</p>` : ''}`;
        }
        const score = number(record.score_total);
        const max = number(record.score_max);
        const hours = number(record.recommended_hours);
        let html = `<h3>Évaluation du moniteur</h3><div class="evaluation-profile-summary"><div class="evaluation-profile-metric"><span>Note enregistrée</span><strong>${escape(score === null ? 'Non disponible' : max > 0 ? `${score} / ${max} points` : points(score))}</strong></div><div class="evaluation-profile-metric"><span>Formation estimée</span><strong>${hours > 0 ? escape(`${hours.toLocaleString('fr-FR')} heures`) : 'Non renseignée'}</strong></div></div><p class="evaluation-profile-note">${escape([record.evaluator_name ? `Par ${record.evaluator_name}` : '', date(record.evaluated_at) ? `le ${date(record.evaluated_at)}` : '', record.method].filter(Boolean).join(' · '))}</p>`;
        const answers = Array.isArray(record.answers) ? record.answers : [];
        const paper = window.evaluationPaperRubric;
        const active = paper.isPaper(answers) ? new Set(paper.activeFields(answers).map(field => field.id)) : null;
        const detailed = answers.filter(answer => !active || active.has(answer.id));
        if (detailed.length) html += `<details class="evaluation-profile-details"><summary>Voir les critères et les notes du moniteur</summary><dl class="evaluation-profile-answers">${detailed.map(answer => {
            const field = paper.fields.find(item => item.id === answer.id);
            const legacyIndex = /^q\d+$/.test(answer.id) ? Number(answer.id.slice(1)) - 1 : -1;
            const legacy = window.evaluationRubric.questions[legacyIndex];
            const question = answer.question || field?.label || legacy?.[2] || 'Critère enregistré';
            let response = 'Non observé';
            if (field && Array.isArray(answer.selection)) response = answer.selection.map(id => field.options.find(option => option.id === id)?.label || id).join(' · ');
            else if (number(answer.score) !== null) response = window.evaluationRubric.scale.find(item => item.score === number(answer.score))?.label || 'Note enregistrée';
            return `<div><dt>${escape(question)}</dt><dd>${escape(response)}<span class="evaluation-profile-points">${escape(number(answer.score) === null ? 'Non noté' : points(answer.score))}</span></dd></div>`;
        }).join('')}</dl></details>`;
        else html += '<p class="evaluation-profile-message">Cette ancienne évaluation est conservée, mais ses critères détaillés n’ont pas été enregistrés.</p>';
        if (record.notes) html += `<h3>Observation du moniteur</h3><p class="evaluation-profile-observation">${escape(record.notes)}</p>`;
        return html;
    }

    function render(payload, needsPayload, needsFailed = false) {
        const evaluation = payload?.evaluation;
        const official = payload?.officialEvaluation;
        const estimate = evaluation?.provisionalEstimate;
        let html = official ? renderOfficial(official) : '';
        if (estimate?.ranges && official?.source !== 'student_questionnaire') {
            const provisional = `<h3>Estimation avant la conduite</h3><div class="evaluation-profile-summary"><div class="evaluation-profile-metric"><span>Estimation provisoire</span><strong>${escape(window.evaluationProvisional.summary(estimate))}</strong></div><div class="evaluation-profile-metric"><span>Note du questionnaire</span><strong>${escape(points(estimate.score))}</strong></div></div><p class="evaluation-profile-note">Calcul à partir des réponses de l’élève. Les exercices pratiques ne sont pas encore notés dans cette estimation.</p><details class="evaluation-profile-details"><summary>Voir le calcul de la note provisoire</summary><ul class="evaluation-profile-calculation">${(estimate.breakdown || []).map(row => `<li>${escape(row.label)} : <strong>${escape(points(row.points))}</strong></li>`).join('')}</ul></details>`;
            html += official ? `<details class="evaluation-profile-details"><summary>Questionnaire : estimation provisoire d’origine</summary>${provisional}</details>` : provisional;
        }
        if (official?.source !== 'student_questionnaire') html += renderQuestionnaire(evaluation);
        if (!official && !evaluation) html += '<p class="evaluation-profile-note">Aucune évaluation de départ enregistrée pour cet élève.</p>';
        if (needsFailed) html += '<p class="evaluation-profile-note" role="status">Les réponses facultatives sont momentanément indisponibles.</p>';
        else if (needsPayload?.needs?.answers) {
            const labels = { yes: 'Oui', no: 'Non', 'prefer-not-to-say': 'Je préfère ne pas répondre' };
            html += `<details class="evaluation-profile-details"><summary>Besoins signalés à l’enseignant · facultatif</summary><dl class="evaluation-profile-answers">${needsQuestions.map(([key, question]) => `<div><dt>${escape(question)}</dt><dd>${escape(labels[needsPayload.needs.answers[key]] || 'Réponse non renseignée')}</dd></div>`).join('')}</dl></details>`;
        }
        return html;
    }

    let dialog = null;
    let controller = null;
    let generation = 0;
    let lastTrigger = null;
    let viewingToken = '';
    function discardChangedSession() {
        if (!dialog?.open || viewingToken === (window.authSession?.getToken?.() || '')) return false;
        dialog.close();
        return true;
    }
    function getDialog() {
        if (dialog?.isConnected) return dialog;
        dialog = document.createElement('dialog');
        dialog.className = 'evaluation-profile-dialog';
        dialog.id = 'evaluationProfileDialog';
        dialog.setAttribute('aria-labelledby', 'evaluationProfileTitle');
        dialog.innerHTML = '<header class="evaluation-profile-header"><div><h2 id="evaluationProfileTitle">Évaluation de départ</h2><p data-evaluation-student></p></div><button type="button" class="evaluation-profile-close" aria-label="Fermer l’évaluation de départ">×</button></header><div class="evaluation-profile-content" data-evaluation-content></div>';
        dialog.querySelector('.evaluation-profile-close').addEventListener('click', () => dialog.close());
        dialog.addEventListener('click', event => {
            if (event.target !== dialog) return;
            const bounds = dialog.getBoundingClientRect();
            if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
        });
        dialog.addEventListener('close', () => {
            generation++;
            controller?.abort();
            dialog.querySelector('[data-evaluation-content]').replaceChildren();
            dialog.querySelector('[data-evaluation-student]').textContent = '';
            viewingToken = '';
            lastTrigger?.focus();
        });
        document.body.appendChild(dialog);
        return dialog;
    }

    async function open(student, trigger) {
        const popup = getDialog();
        controller?.abort();
        controller = new AbortController();
        const signal = controller.signal;
        const current = ++generation;
        lastTrigger = trigger;
        const token = window.authSession?.getToken?.() || '';
        viewingToken = token;
        popup.querySelector('[data-evaluation-student]').textContent = [student.prenom, student.nom].filter(Boolean).join(' ') || student.name || student.email || '';
        const content = popup.querySelector('[data-evaluation-content]');
        content.innerHTML = '<p class="evaluation-profile-message" role="status">Chargement de la fiche…</p>';
        if (!popup.open) popup.showModal();
        try {
            if (!token || !student.email) throw Error('AUTH_REQUIRED');
            if (student.role === 'instructor' && !student.slotId) throw Error('SLOT_REQUIRED');
            const params = new URLSearchParams({ student: student.email });
            if (student.slotId) params.set('slot_id', student.slotId);
            const request = async endpoint => {
                const response = await fetch(`/.netlify/functions/${endpoint}?${params}`, { method: 'GET', headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal });
                const payload = await response.json().catch(() => ({}));
                if (!response.ok || !payload.ok) throw Error(payload.error || 'LOAD_FAILED');
                return payload;
            };
            const [general, confidential] = await Promise.allSettled([request('student-evaluation-intake'), request('student-evaluation-needs')]);
            if (current !== generation || !popup.open) return;
            if (discardChangedSession()) return;
            if (general.status === 'rejected') throw general.reason;
            content.innerHTML = render(general.value, confidential.status === 'fulfilled' ? confidential.value : null, confidential.status === 'rejected');
            const official = general.value.officialEvaluation;
            const studentPdf = ['student_questionnaire', 'digital_assessment'].includes(official?.source);
            const teacherPdf = Boolean(official && !studentPdf && official.evaluated_at);
            if ((studentPdf && general.value.evaluation?.pdfReady) || teacherPdf) {
                const download = document.createElement('button');
                download.type = 'button'; download.className = 'evaluation-profile-retry';
                download.textContent = teacherPdf ? 'Télécharger la fiche du moniteur en PDF'
                    : official.source === 'digital_assessment' ? 'Télécharger la fiche d’évaluation en ligne' : 'Télécharger la fiche et son barème en PDF';
                download.addEventListener('click', async () => {
                    download.disabled = true;
                    try {
                        const result = await fetch(`/.netlify/functions/student-evaluation-pdf?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
                        if (!result.ok || !result.headers.get('content-type')?.includes('application/pdf')) throw new Error('PDF_UNAVAILABLE');
                        if (discardChangedSession()) return;
                        const url = URL.createObjectURL(await result.blob());
                        const link = document.createElement('a'); link.href = url; link.download = 'Evaluation_initiale_Breteuil.pdf'; link.click();
                        setTimeout(() => URL.revokeObjectURL(url), 30000);
                    } catch (error) { download.textContent = 'PDF indisponible · Réessayer'; }
                    finally { download.disabled = false; }
                });
                content.prepend(download);
            }
            content.scrollTop = 0;
        } catch (error) {
            if (signal.aborted || current !== generation || !popup.open) return;
            if (discardChangedSession()) return;
            const forbidden = ['FORBIDDEN', 'SLOT_REQUIRED'].includes(error.message);
            content.innerHTML = `<div class="evaluation-profile-message" role="alert">${forbidden ? 'Cette évaluation est accessible au moniteur chargé de la séance.' : error.message === 'AUTH_REQUIRED' ? 'Reconnecte-toi pour consulter cette évaluation.' : 'La fiche n’a pas pu être chargée. Réessaie.'}${forbidden || error.message === 'AUTH_REQUIRED' ? '' : '<br><button type="button" class="evaluation-profile-retry">Réessayer</button>'}</div>`;
            content.querySelector('.evaluation-profile-retry')?.addEventListener('click', () => open(student, trigger), { once: true });
        }
    }

    function mount(target, student, position = 'prepend') {
        if (!target || !student?.email) return;
        target.querySelector('.evaluation-profile-entry')?.remove();
        const entry = document.createElement('div');
        entry.className = 'evaluation-profile-entry';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'evaluation-profile-button';
        button.setAttribute('aria-haspopup', 'dialog');
        button.innerHTML = 'Évaluation de départ <span>Voir la fiche →</span>';
        button.addEventListener('click', () => open({ ...student }, button));
        entry.appendChild(button);
        if (position === 'append') target.appendChild(entry);
        else target.prepend(entry);
    }
    window.addEventListener('auth-session-ready', discardChangedSession);
    window.addEventListener('storage', discardChangedSession);
    window.addEventListener('focus', discardChangedSession);
    window.evaluationProfile = { mount, render };
})();

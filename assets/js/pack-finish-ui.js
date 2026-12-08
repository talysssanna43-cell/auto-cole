(function () {
    'use strict';
    const ENDPOINT = '/.netlify/functions/pack-finish';
    const CRITERIA = [
        { key: 'installation', title: 'S’installer et assurer la sécurité à bord', max: 2, group: 'Connaître et maîtriser son véhicule' },
        { key: 'checks', title: 'Effectuer des vérifications du véhicule', max: 3 },
        { key: 'controls', title: 'Connaître et utiliser les commandes', max: 3 },
        { key: 'information', title: 'Prendre l’information', max: 3, eliminatory: true, group: 'Appréhender la route' },
        { key: 'pace', title: 'Adapter son allure aux circonstances', max: 3, eliminatory: true },
        { key: 'regulations', title: 'Appliquer la réglementation', max: 3, eliminatory: true },
        { key: 'communication', title: 'Communiquer avec les autres usagers', max: 3, group: 'Partager la route avec les autres usagers' },
        { key: 'road_sharing', title: 'Partager la chaussée', max: 3, eliminatory: true },
        { key: 'safety_spaces', title: 'Maintenir des espaces de sécurité', max: 3, eliminatory: true }
    ];
    const AUTONOMY = [
        { key: 'analysis', title: 'Analyse des situations' },
        { key: 'adaptation', title: 'Adaptation aux situations' },
        { key: 'independent', title: 'Conduite autonome' }
    ];
    let requestId = 0;
    let current = null;
    let busy = false;
    let lastStudentState = null;
    const mountedStudentPanels = new Set();
    const token = () => window.authSession?.getToken?.() || '';
    const escape = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const active = (version, auth) => version === requestId && auth && auth === token();
    const dateLabel = value => {
        const date = new Date(value || '');
        return Number.isNaN(date.getTime()) ? 'Date du cours à confirmer' : date.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    };
    const examEnd = mode => mode === 'lesson' ? 'la fin du cours' : 'la fin des deux séances';
    const message = (error, mode) => ({
        PACK_FINISH_MIGRATION_REQUIRED: 'La mise à jour Supabase doit être installée avant l’enregistrement.',
        REPORT_CHANGED_RELOAD: 'Cette fiche a changé dans une autre fenêtre. Ferme-la puis rouvre-la.',
        REPORT_VERSION_CONFLICT: 'Cette fiche a changé dans une autre fenêtre. Ferme-la puis rouvre-la.',
        REPORT_ALREADY_TRANSFERRED: 'Cette fiche a déjà été transférée à l’élève. Elle est conservée dans son espace.',
        CHOICE_LOCKED: 'Les derniers cours ont déjà commencé ou une fiche est préparée. Contacte l’auto-école pour adapter ton choix.',
        FINISH_CHOICE_LOCKED: 'Les derniers cours ont déjà commencé ou une fiche est préparée. Contacte l’auto-école pour adapter ton choix.',
        MOCK_REPORT_STALE: 'Cette fiche a changé dans une autre fenêtre. Ferme-la puis rouvre-la.',
        MOCK_EXAM_PAIR_REQUIRED: 'Les deux derniers cours de 45 minutes doivent être présents dans le planning pour compléter cette fiche.',
        FINAL_PAIR_OVERLAP: 'Les créneaux des deux derniers cours se chevauchent. Corrige leurs horaires dans le planning.',
        MOCK_EXAM_INSTRUCTORS_DIFFER: 'Un ancien contrôle du planning bloque encore cette fiche. Réessaie après la mise à jour.',
        MOCK_EXAM_NOT_FINISHED: `Le transfert à l’élève sera disponible après ${examEnd(mode)}.`,
        PACK_FINISH_NOT_ELIGIBLE: 'Ce choix concerne les packs de 13 cours en automatique et de 20 cours en manuelle.',
        PACK_FINISH_USAGE_REQUIRES_REVIEW: 'Le relevé de ce pack doit être vérifié par l’auto-école avant de préparer les deux derniers cours.',
        MOCK_REPORT_INCOMPLETE: 'Renseigne chaque note avant de transférer la fiche.',
        LESSON_NOT_STARTED: 'La fiche peut être enregistrée dès le début du cours.',
        LESSON_MARKED_ABSENT: 'Élève absent : cette fiche ne peut pas être complétée pour ce cours.',
        AUTH_REQUIRED: 'Reconnecte-toi pour accéder à cette fiche.',
        FORBIDDEN: 'Tu n’as pas accès à cette fiche.'
    }[error?.message] || 'L’enregistrement n’a pas pu être confirmé. Tes réponses sont conservées : réessaie.');

    async function request(query = {}, body = null) {
        const auth = token();
        if (!auth) throw new Error('AUTH_REQUIRED');
        const url = ENDPOINT + (Object.keys(query).length ? '?' + new URLSearchParams(query).toString() : '');
        const response = await fetch(url, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${auth}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), cache: 'no-store' });
        const payload = await response.json().catch(() => ({}));
        if (auth !== token()) throw new Error('AUTH_REQUIRED');
        if (!response.ok || !payload.ok) throw new Error(payload.error || 'PACK_FINISH_FAILED');
        return payload;
    }

    async function downloadPdf(reportId, button) {
        if (!reportId || button?.dataset.busy === 'true') return;
        const auth = token();
        if (!auth) return;
        const original = button?.textContent;
        if (button) { button.dataset.busy = 'true'; button.disabled = true; button.textContent = 'Préparation du PDF…'; }
        try {
            const response = await fetch(ENDPOINT + '?' + new URLSearchParams({ report_id: reportId, pdf: '1' }).toString(), { headers: { Authorization: `Bearer ${auth}` }, cache: 'no-store' });
            if (auth !== token()) throw new Error('AUTH_REQUIRED');
            if (!response.ok || !String(response.headers?.get('content-type') || '').toLowerCase().includes('application/pdf')) throw new Error('PDF_UNAVAILABLE');
            const blob = await response.blob();
            if (auth !== token()) throw new Error('AUTH_REQUIRED');
            const href = URL.createObjectURL(blob);
            const link = document.createElement('a'); link.href = href; link.download = 'Examen-blanc-Breteuil.pdf';
            document.body.appendChild(link); link.click(); link.remove();
            setTimeout(() => URL.revokeObjectURL(href), 1000);
        } catch (error) {
            const section = button?.closest('.pkf-card, .pkf-dialog');
            const feedback = section?.querySelector('[data-pkf-feedback]');
            if (feedback) { feedback.textContent = error.message === 'AUTH_REQUIRED' ? message(error) : 'Le PDF ne peut pas être chargé. Réessaie.'; feedback.className = 'pkf-feedback error'; }
        } finally { if (button) { button.disabled = false; button.dataset.busy = 'false'; button.textContent = original; } }
    }

    function reportsMarkup(reports) {
        const published = (reports || []).filter(report => report.status === 'transferred');
        if (!published.length) return '';
        return `<div class="pkf-published"><h3>Mon examen blanc</h3>${published.map(report => `<div class="pkf-pdf-row"><span>${escape(dateLabel(report.snapshot?.date || report.snapshot?.start_at || report.transferred_at))}${report.score_summary?.total != null ? `<strong>${Number(report.score_summary.total)} / 31</strong>` : ''}</span><button class="pkf-secondary" type="button" data-pkf-pdf="${escape(report.id)}">Télécharger le PDF</button></div>`).join('')}</div>`;
    }

    function bindPdf(container) {
        container.querySelectorAll('[data-pkf-pdf]').forEach(button => button.addEventListener('click', () => downloadPdf(button.dataset.pkfPdf, button)));
    }

    function bookingInstruction(choice) {
        return choice === 'refinement'
            ? 'Réserve tes deux cours de perfectionnement dans « Conduite → Planifier ».'
            : 'Réserve tes deux derniers cours pour l’examen blanc dans « Conduite → Planifier ». Ils peuvent se dérouler à des dates différentes et avec des moniteurs différents.';
    }

    function renderStudent(panel, state) {
        panel.querySelector('[data-pkf-student]')?.remove();
        if (!state) return;
        const showChoice = state.eligible && !(state.choice_locked === true && !state.choice);
        if (!showChoice && !(state.reports || []).some(report => report.status === 'transferred')) return;
        const card = document.createElement('section');
        card.className = 'pkf-card'; card.dataset.pkfStudent = 'true';
        const locked = state.choice_locked === true;
        const choice = state.choice;
        card.innerHTML = `${showChoice ? `<header><div><p class="pkf-eyebrow">À la fin de ton pack</p><h2>Tes 2 derniers cours · 1 h 30</h2><p>À toi de choisir pour finir ta formation avec confiance.</p></div></header><div class="pkf-choices"><button type="button" class="pkf-choice ${choice === 'mock_exam' ? 'selected' : ''}" data-pkf-choice="mock_exam" aria-pressed="${choice === 'mock_exam'}" ${locked ? 'disabled' : ''}><span class="pkf-choice-icon" aria-hidden="true">✓</span><strong>Examen blanc</strong><span>Entraîne-toi sur le lieu de l’examen. Ton moniteur te note comme le jour du permis.</span><small>Ta fiche PDF sera disponible ici.</small></button><button type="button" class="pkf-choice ${choice === 'refinement' ? 'selected' : ''}" data-pkf-choice="refinement" aria-pressed="${choice === 'refinement'}" ${locked ? 'disabled' : ''}><span class="pkf-choice-icon" aria-hidden="true">↗</span><strong>Perfectionnement</strong><span>Retravaille les thèmes non acquis avec ton moniteur.</span><small>Au maximum 1 thème validé par cours.</small></button></div><p class="pkf-choice-note">${choice ? `Ton choix : <strong>${choice === 'mock_exam' ? 'examen blanc' : 'perfectionnement'}</strong>. ${locked ? 'Ton choix est enregistré pour tes deux derniers cours.' : 'Tu peux le modifier avant la préparation de tes derniers cours.'}` : 'Choisis une option. Tu réserveras ensuite tes derniers cours dans « Conduite → Planifier ».'}</p>` : ''}${reportsMarkup(state.reports)}<p class="pkf-feedback" data-pkf-feedback role="status" aria-live="polite"></p>`;
        // The choice configures the last two course units; it never creates a reservation.
        card.querySelectorAll('[data-pkf-choice]').forEach(button => button.addEventListener('click', async () => {
            if (button.disabled || card.dataset.busy === 'true' || button.dataset.pkfChoice === state.choice) return;
            const auth = token();
            const choice = button.dataset.pkfChoice;
            const feedback = card.querySelector('[data-pkf-feedback]');
            card.dataset.busy = 'true'; card.querySelectorAll('[data-pkf-choice]').forEach(control => { control.disabled = true; });
            feedback.textContent = 'Enregistrement de ton choix…';
            try {
                const payload = await request({}, { action: 'choose', choice });
                if (auth !== token() || !card.isConnected) return;
                const updated = payload.state || payload;
                lastStudentState = { ...state, ...updated, choice, reports: updated.reports || state.reports || [] };
                mountedStudentPanels.forEach(target => { if (target.isConnected) renderStudent(target, lastStudentState); });
                const notice = panel.querySelector('[data-pkf-feedback]');
                if (notice) { notice.textContent = `Ton choix est enregistré. ${bookingInstruction(choice)}`; notice.className = 'pkf-feedback success'; }
                document.dispatchEvent(new CustomEvent('pack-finish-choice-updated', { detail: { choice } }));
            } catch (error) {
                if (auth !== token() || !card.isConnected) return;
                feedback.textContent = message(error); feedback.className = 'pkf-feedback error';
                card.querySelectorAll('[data-pkf-choice]').forEach(control => { control.disabled = locked; });
            } finally { card.dataset.busy = 'false'; }
        }));
        bindPdf(card);
        const anchor = panel.querySelector('.sj-home-summary, .sj-competency-list');
        if (anchor) anchor.before(card); else panel.appendChild(card);
    }

    function mountStudent(panel, state) {
        if (!panel) return;
        mountedStudentPanels.add(panel);
        if (state !== undefined) lastStudentState = state;
        renderStudent(panel, state === undefined ? lastStudentState : state);
    }

    function identity(student = {}) {
        return { ...(student.email || student.studentEmail ? { email: student.email || student.studentEmail } : {}), ...(student.slotId || student.slot_id ? { slot_id: student.slotId || student.slot_id } : {}) };
    }

    async function mountLessonButton(container, student) {
        if (!container || !identity(student).slot_id) return null;
        container.querySelector('[data-pkf-lesson]')?.remove();
        const holder = document.createElement('section'); holder.className = 'pkf-lesson'; holder.dataset.pkfLesson = 'true';
        container.appendChild(holder);
        const auth = token();
        try {
            const state = await request(identity(student));
            if (!holder.isConnected || auth !== token()) return null;
            const finalPair = state.eligible && state.lesson?.in_final_pair;
            const lessonMockAvailable = state.lesson?.mock_exam_available === true;
            if (!finalPair && !lessonMockAvailable) { holder.remove(); return state; }
            const render = () => {
                const finalMock = finalPair && state.choice === 'mock_exam';
                const finalPairDetails = finalPair ? `<strong>Les 2 derniers cours du pack</strong><p>${finalMock ? 'Examen blanc · fiche à remplir pendant la séance.' : state.choice === 'refinement' ? 'Perfectionnement · au maximum 1 thème validé par cours.' : 'L’élève n’a pas encore choisi entre examen blanc et perfectionnement.'}</p>${state.can_choose && !state.choice_locked ? '<div class="pkf-lesson-choices"><button class="pkf-secondary" type="button" data-pkf-admin-choice="mock_exam">Choisir examen blanc</button><button class="pkf-secondary" type="button" data-pkf-admin-choice="refinement">Choisir perfectionnement</button></div>' : ''}` : '';
                const examButton = finalMock || lessonMockAvailable ? `<button class="pkf-primary" type="button" data-pkf-open>${finalMock ? 'Examen blanc' : 'Faire un examen blanc'}</button>` : '';
                holder.innerHTML = `${finalPairDetails}${examButton}<p class="pkf-feedback" data-pkf-feedback role="status"></p>`;
                holder.querySelector('[data-pkf-open]')?.addEventListener('click', () => openMockExam(student, finalMock ? undefined : 'lesson'));
                holder.querySelectorAll('[data-pkf-admin-choice]').forEach(button => button.addEventListener('click', async () => {
                    if (holder.dataset.busy === 'true' || button.dataset.pkfAdminChoice === state.choice) return;
                    const choice = button.dataset.pkfAdminChoice;
                    holder.dataset.busy = 'true';
                    holder.querySelectorAll('button').forEach(control => { control.disabled = true; });
                    const notice = holder.querySelector('[data-pkf-feedback]'); notice.textContent = 'Enregistrement du choix…';
                    try {
                        const payload = await request({}, { action: 'choose', ...identity(student), choice });
                        if (!holder.isConnected || auth !== token()) return;
                        Object.assign(state, payload.state || payload, { choice });
                        render();
                        const feedback = holder.querySelector('[data-pkf-feedback]'); feedback.textContent = 'Choix enregistré pour les deux derniers cours.'; feedback.className = 'pkf-feedback success';
                        if (choice === 'mock_exam') holder.closest('#lessonReportForm')?.querySelectorAll('.lr-primary,button[value="prepare"]').forEach(control => { control.disabled = true; });
                        document.dispatchEvent(new CustomEvent('pack-finish-choice-updated', { detail: { choice, slotId: identity(student).slot_id } }));
                    } catch (error) { if (holder.isConnected && auth === token()) { notice.textContent = message(error); notice.className = 'pkf-feedback error'; holder.querySelectorAll('button').forEach(control => { control.disabled = false; }); } }
                    finally { holder.dataset.busy = 'false'; }
                }));
            };
            render();
            return state;
        } catch (error) { holder.remove(); return null; }
    }

    function mountProfile(container, student) {
        if (!container || !student?.email) return;
        container.querySelector('[data-pkf-profile]')?.remove();
        const card = document.createElement('section'); card.className = 'pkf-card pkf-profile'; card.dataset.pkfProfile = 'true';
        card.innerHTML = '<header><h3>Examen blanc</h3><button type="button" class="pkf-secondary" aria-expanded="false">Détails</button></header><div data-pkf-profile-content hidden></div>';
        container.appendChild(card);
        const button = card.querySelector('button'), content = card.querySelector('[data-pkf-profile-content]');
        let state = null, loading = false;
        button.addEventListener('click', async () => {
            if (loading) return;
            if (!content.hidden) { content.hidden = true; button.textContent = 'Détails'; button.setAttribute('aria-expanded', 'false'); return; }
            content.hidden = false; button.textContent = 'Masquer'; button.setAttribute('aria-expanded', 'true');
            if (state) return;
            const auth = token(); loading = true; content.textContent = 'Chargement…';
            try {
                state = await request(identity(student));
                if (!card.isConnected || auth !== token()) return;
                content.innerHTML = `${state.eligible ? `<p>Choix des derniers cours : <strong>${state.choice === 'mock_exam' ? 'examen blanc' : state.choice === 'refinement' ? 'perfectionnement' : 'pas encore choisi'}</strong>.</p>` : ''}${reportsMarkup(state.reports) || '<p>Aucune fiche transférée pour le moment.</p>'}<p class="pkf-feedback" data-pkf-feedback role="status"></p>`;
                bindPdf(content);
            } catch (error) { if (card.isConnected && auth === token()) { state = null; content.textContent = 'Impossible de charger les fiches. Referme puis réessaie.'; } }
            finally { loading = false; }
        });
    }

    function ensureModal() {
        if (document.getElementById('packFinishModal')) return;
        const overlay = document.createElement('div'); overlay.id = 'packFinishModal'; overlay.className = 'pkf-overlay'; overlay.hidden = true;
        overlay.innerHTML = '<div class="pkf-dialog" role="dialog" aria-modal="true" aria-labelledby="packFinishTitle"><header class="pkf-modal-header"><div><p class="pkf-eyebrow">Entraînement au permis</p><h2 id="packFinishTitle">EXAMEN BLANC</h2></div><button type="button" class="pkf-close" aria-label="Fermer la fiche">×</button></header><div id="packFinishBody"></div></div>';
        document.body.appendChild(overlay);
        overlay.querySelector('.pkf-close').addEventListener('click', closeMock);
        overlay.addEventListener('click', event => { if (event.target === overlay) closeMock(); });
        overlay.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !busy) { event.preventDefault(); closeMock(); }
            if (event.key !== 'Tab') return;
            const controls = [...overlay.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled)')].filter(control => !control.closest('[hidden]'));
            const first = controls[0], last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        });
    }

    function closeMock() {
        if (busy) return;
        ++requestId;
        const overlay = document.getElementById('packFinishModal');
        if (overlay) overlay.hidden = true;
        current?.trigger?.focus?.();
        current = null;
    }

    function choices(name, values, value, disabled) {
        return `<div class="pkf-score-options">${values.map(score => `<label class="pkf-score ${score === 'E' ? 'eliminatory' : ''}"><input type="radio" name="${escape(name)}" value="${score}" ${value != null && String(value) === String(score) ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span>${score === 'E' ? 'E' : String(score).replace('.', ',')}</span></label>`).join('')}</div>`;
    }

    function recordingMessage(lesson = {}, mode) {
        if (lesson.recording_block_reason === 'LESSON_MARKED_ABSENT') return 'Élève absent : cette fiche ne peut pas être complétée pour ce cours.';
        if (mode !== 'lesson') {
            if (['MOCK_EXAM_INSTRUCTORS_DIFFER', 'FINAL_PAIR_OVERLAP'].includes(lesson.recording_block_reason)) return message({ message: lesson.recording_block_reason });
            if (lesson.recording_block_reason === 'FINAL_PAIR_INCOMPLETE' || lesson.recordable === false || lesson.mock_ready === false && lesson.recordable !== true) return message({ message: 'MOCK_EXAM_PAIR_REQUIRED' });
        }
        return 'La fiche pourra être complétée dès le début du cours.';
    }

    function sessionsMarkup(sessions) {
        if (!Array.isArray(sessions) || !sessions.length) return '';
        const timeLabel = value => { const date = new Date(value || ''); return Number.isFinite(date.getTime()) ? date.toLocaleTimeString('fr-FR', { timeZone:'Europe/Paris', hour:'2-digit', minute:'2-digit' }) : 'heure à confirmer'; };
        return `<section class="pkf-sessions" aria-label="Séances de l’examen blanc"><h3>Séances de l’examen blanc</h3><ol>${sessions.map((session, index) => `<li><strong>Séance ${index + 1} · ${escape(dateLabel(session.start_at))} – ${escape(timeLabel(session.end_at))}</strong><span>${escape(session.instructor_name || session.instructor || 'Moniteur à confirmer')}</span></li>`).join('')}</ol><p>Les notes concernent ces cours réellement planifiés. Les dates de chaque séance sont conservées sur la fiche.</p></section>`;
    }

    function renderMock(state) {
        const report = state.lesson?.report || null;
        const data = report?.report_data || {};
        const snapshot = report?.snapshot || state.lesson?.snapshot || state.snapshot || {};
        const readonly = report?.status === 'transferred' || state.lesson?.can_edit === false;
        const mode = current.examContext.mode;
        const readonlyMessage = recordingMessage(state.lesson, mode);
        const transferBlocked = !readonly && state.lesson?.can_transfer === false;
        const transferMessage = `Brouillon modifiable. Le transfert à l’élève sera disponible après ${examEnd(mode)}.`;
        const status = report?.status === 'transferred' ? 'Fiche transférée · consultation uniquement' : readonly ? readonlyMessage : transferBlocked ? transferMessage : 'Fiche modifiable · clique sur les notes pour compléter le bilan.';
        const sessions = [snapshot.sessions, state.lesson?.sessions].find(Array.isArray) || [];
        const instructorNames = [...new Set(sessions.map(session => String(session.instructor_name || session.instructor || '').trim()).filter(Boolean))];
        const instructorLabel = instructorNames.length > 1 ? 'Moniteurs' : 'Moniteur';
        const instructorName = instructorNames.join(', ') || snapshot.instructor_name || state.lesson?.instructor_name || current.student.instructor || 'Moniteur de la séance';
        const recordingStatus = `<p class="pkf-recording-status ${readonly ? 'readonly' : 'editable'}" role="status">${escape(status)}</p>`;
        current.version = Number(report?.version || 0);
        current.state = state;
        const rows = CRITERIA.map(item => `${item.group ? `<h3 class="pkf-group-title">${escape(item.group)}</h3>` : ''}<fieldset class="pkf-score-row"><legend>${escape(item.title)}</legend>${choices('score_' + item.key, [...Array.from({ length: item.max + 1 }, (_, index) => index), ...(item.eliminatory ? ['E'] : [])], data.scores?.[item.key], readonly)}</fieldset>`).join('');
        const body = document.getElementById('packFinishBody');
        const studentName = snapshot.student_name || state.student_name || [current.student.prenom, current.student.nom].filter(Boolean).join(' ') || 'Élève';
        body.innerHTML = `<form class="pkf-form" id="packFinishForm">${recordingStatus}<p class="pkf-training-note">Fiche d’entraînement · ce document ne remplace pas le résultat officiel du permis.</p><div class="pkf-identity"><div><small>Élève</small><strong>${escape(studentName)}</strong></div><div><small>${instructorLabel}</small><strong>${escape(instructorName)}</strong></div><div><small>${sessions.length > 1 ? 'Première séance' : 'Date de la séance'}</small><strong>${escape(dateLabel(snapshot.start_at || snapshot.date || state.lesson?.start_at || state.lesson?.date || state.lesson?.lesson_date))}</strong></div><div><small>Boîte</small><strong>${state.pack?.transmission === 'auto' ? 'Automatique' : 'Manuelle'}</strong></div></div>${sessionsMarkup(sessions)}<label class="pkf-field">Centre d’examen<input name="centre" maxlength="200" value="${escape(data.centre || snapshot.centre || '')}" placeholder="Lieu de l’examen blanc" ${readonly ? 'disabled' : ''}></label><p class="pkf-scale-note">Note chaque critère. « E » signale une erreur éliminatoire. L’installation est notée sur 2 ; les autres critères sur 3.</p>${rows}<h3 class="pkf-group-title">Autonomie et conscience du risque</h3>${AUTONOMY.map(item => `<fieldset class="pkf-score-row"><legend>${escape(item.title)}</legend>${choices('autonomy_' + item.key, [0, 0.5, 1], data.autonomy?.[item.key], readonly)}</fieldset>`).join('')}<h3 class="pkf-group-title">Points complémentaires</h3><fieldset class="pkf-score-row"><legend>Courtoisie au volant</legend>${choices('courtesy', [0, 1], data.courtesy, readonly)}</fieldset><fieldset class="pkf-score-row"><legend>Conduite économique et respectueuse de l’environnement</legend>${choices('eco_driving', [0, 1], data.eco_driving, readonly)}</fieldset><label class="pkf-check"><input type="checkbox" name="not_completed" ${data.not_completed ? 'checked' : ''} ${readonly ? 'disabled' : ''}> Examen blanc non mené à son terme</label><label class="pkf-field">Observations<textarea name="observations" maxlength="2000" rows="4" placeholder="Points forts et points à retravailler…" ${readonly ? 'disabled' : ''}>${escape(data.observations || '')}</textarea></label><div class="pkf-result" id="packFinishScore" aria-live="polite"></div><p class="pkf-feedback" data-pkf-feedback role="status" aria-live="polite"></p><div class="pkf-form-actions">${report?.status === 'transferred' ? `<strong>Fiche transférée à l’élève</strong><button type="button" class="pkf-primary" data-pkf-pdf="${escape(report.id)}">Télécharger le PDF</button>` : readonly ? `<p>${escape(readonlyMessage)}</p>` : `<button type="button" class="pkf-secondary" data-pkf-save>Enregistrer le brouillon</button><button type="submit" class="pkf-primary" data-pkf-transfer ${transferBlocked ? 'disabled aria-describedby="packFinishTransferNote"' : ''}>Transférer à l’élève</button>${transferBlocked ? `<p id="packFinishTransferNote">Disponible après ${examEnd(mode)}.</p>` : ''}`}</div></form>`;
        const form = document.getElementById('packFinishForm');
        form.addEventListener('change', updateScore);
        form.addEventListener('submit', event => { event.preventDefault(); saveMock(true); });
        form.querySelector('[data-pkf-save]')?.addEventListener('click', () => saveMock(false));
        bindPdf(form); updateScore();
    }

    function readReport() {
        const form = document.getElementById('packFinishForm');
        const radio = name => {
            const value = form.querySelector(`input[name="${name}"]:checked`)?.value;
            return value === undefined ? null : value === 'E' ? 'E' : Number(value);
        };
        return {
            scores: Object.fromEntries(CRITERIA.map(item => [item.key, radio('score_' + item.key)])),
            autonomy: Object.fromEntries(AUTONOMY.map(item => [item.key, radio('autonomy_' + item.key)])),
            courtesy: radio('courtesy'), eco_driving: radio('eco_driving'),
            not_completed: form.querySelector('[name="not_completed"]').checked,
            centre: form.querySelector('[name="centre"]').value.trim(), observations: form.querySelector('[name="observations"]').value.trim()
        };
    }

    function summary(data) {
        const values = [...Object.values(data.scores || {}), ...Object.values(data.autonomy || {}), data.courtesy, data.eco_driving];
        const complete = values.length === 14 && values.every(value => value !== null && value !== undefined);
        const eliminatory = Object.values(data.scores || {}).includes('E');
        const total = values.reduce((sum, value) => sum + (typeof value === 'number' ? value : 0), 0);
        return { complete, eliminatory, total, favourable: complete && !eliminatory && !data.not_completed && total >= 20 };
    }

    function updateScore() {
        const target = document.getElementById('packFinishScore');
        if (!target) return;
        const data = readReport(), score = summary(data);
        target.className = 'pkf-result' + (score.complete || data.not_completed ? score.favourable ? ' favourable' : ' insufficient' : '');
        target.textContent = `${String(score.total).replace('.', ',')} / 31 · ${data.not_completed ? 'Examen blanc non terminé' : !score.complete ? 'Grille à compléter' : score.favourable ? 'Favorable à cet examen blanc' : 'Insuffisant à cet examen blanc'}${score.eliminatory ? ' · erreur éliminatoire' : ''}`;
    }

    async function saveMock(transfer) {
        if (!current || busy || current.state?.lesson?.can_edit === false || current.state?.lesson?.report?.status === 'transferred') return;
        const report = readReport(), score = summary(report);
        const feedback = document.getElementById('packFinishForm')?.querySelector('[data-pkf-feedback]');
        const examContext = current.examContext;
        if (transfer && current.state?.lesson?.can_transfer === false) { feedback.textContent = message({ message:'MOCK_EXAM_NOT_FINISHED' }, examContext.mode); feedback.className = 'pkf-feedback error'; return; }
        if (transfer && !score.complete && !report.not_completed) { feedback.textContent = 'Renseigne chaque note avant de transférer la fiche.'; feedback.className = 'pkf-feedback error'; return; }
        const auth = token(), version = requestId;
        const form = document.getElementById('packFinishForm');
        busy = true; form.querySelectorAll('button').forEach(button => { button.disabled = true; });
        feedback.className = 'pkf-feedback'; feedback.textContent = transfer ? 'Transfert à l’élève…' : 'Enregistrement du brouillon…';
        try {
            const payload = await request({}, { action: transfer ? 'transfer_report' : 'save_report', ...examContext, expected_version: current.version, report });
            if (!active(version, auth)) return;
            const state = payload.state || payload;
            if (state.lesson) renderMock(state);
            else {
                const stored = payload.report;
                if (!stored?.id || !Number.isInteger(stored.version)) throw new Error('SAVE_NOT_CONFIRMED');
                renderMock({ ...current.state, lesson: { ...current.state.lesson, report: { ...stored, report_data: stored.report_data || report } } });
            }
            const notice = document.getElementById('packFinishForm')?.querySelector('[data-pkf-feedback]');
            if (notice) { notice.textContent = transfer ? 'Fiche transférée. L’élève peut maintenant télécharger son PDF.' : 'Brouillon enregistré. Tu peux continuer à compléter la fiche.'; notice.className = 'pkf-feedback success'; }
            document.dispatchEvent(new CustomEvent('pack-finish-report-updated', { detail: { slotId: examContext.slot_id, transferred: transfer } }));
        } catch (error) { if (active(version, auth) && feedback?.isConnected) { feedback.textContent = message(error, examContext.mode); feedback.className = 'pkf-feedback error'; } }
        finally { busy = false; if (active(version, auth)) document.getElementById('packFinishForm')?.querySelectorAll('button').forEach(button => { button.disabled = button.hasAttribute('data-pkf-transfer') && current?.state?.lesson?.can_transfer === false; }); }
    }

    async function openMockExam(student, mode) {
        if (busy) return;
        ensureModal();
        const version = ++requestId, auth = token();
        const examContext = { ...identity(student), ...(mode === 'lesson' ? { mode } : {}) };
        current = { student, examContext, version: 0, trigger: document.activeElement };
        const overlay = document.getElementById('packFinishModal'); overlay.hidden = false;
        document.getElementById('packFinishBody').innerHTML = '<p class="pkf-loading" role="status">Chargement de la fiche d’examen blanc…</p>';
        overlay.querySelector('.pkf-close').focus();
        try {
            const state = await request(examContext);
            if (!active(version, auth)) return;
            if (!state.eligible || !state.lesson?.in_final_pair || state.choice !== 'mock_exam') {
                const note = mode === 'lesson'
                    ? 'L’examen blanc est disponible depuis une séance de conduite attribuée.'
                    : 'Cette fiche est disponible pour les deux derniers cours lorsque l’élève choisit l’examen blanc.';
                document.getElementById('packFinishBody').innerHTML = `<p class="pkf-loading">${note}</p>`;
                return;
            }
            renderMock(state);
        } catch (error) { if (active(version, auth)) document.getElementById('packFinishBody').innerHTML = '<p class="pkf-loading" role="alert">Impossible de charger la fiche. Ferme-la puis réessaie.</p>'; }
    }

    window.packFinishUI = { mountStudent, mountLessonButton, mountProfile, openMockExam, downloadPdf };
})();

(function () {
    let curriculum = [];
    const LEVELS = [
        { value: 1, label: 'En cours d’acquisition' },
        { value: 3, label: 'Acquis' }
    ];
    const SLOT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const INTERNAL_NOTE_LIMIT = 1500;
    let currentStudent = null;
    let currentRecommendation = null;
    let requestVersion = 0;
    let canAssess = false;
    let expectedUpdatedAt = null;
    let currentLessonDate = null;
    let lessonObjectiveIds = [];
    let singleSupplementalTheme = false;
    let supplementalThemeIds = null;
    let supplementalFirstAssessment = false;
    let allowSummaryWithoutTheme = false;
    let revisingThemes = false;
    let themesChanged = false;
    let saving = false;
    let pendingReportItems = [];
    let pendingReportsVersion = 0;
    let pendingReportsOwner = '';
    let pendingReportsRead = null;
    let pendingReportsReady = false;
    let pendingPanelSignature = '';
    let currentPackFinish = null;
    let unitReportDetails = null;
    let consecutiveReports = [];
    let completedConsecutive = false;
    let groupedReport = null;
    let groupedRefreshTimer = null;
    let internalNote = { value: '', updatedAt: null, reservationId: null };

    function escapeHtml(value) {
        return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function token() { return window.authSession?.getToken?.() || ''; }
    function canOpenReportHere() {
        if (!document.body.classList.contains('admin-app')) return true;
        const user = window.authenticatedUser || window.authSession?.getCachedUser?.();
        return (user?.app_role || user?.role) === 'admin';
    }
    function ensureStyles() {
        if (document.getElementById('lessonReportStyles')) return;
        const style = document.createElement('style');
        style.id = 'lessonReportStyles';
        style.textContent = `
            .lr-launch { width:100%;min-height:44px;margin-top:16px;border:0;border-radius:8px;background:#f00078;color:#fff;font:inherit;font-size:.82rem;font-weight:800;cursor:pointer; }
            .lr-overlay { position:fixed;z-index:10020;inset:0;display:none;align-items:center;justify-content:center;padding:18px;background:rgba(15,23,42,.55); }
            .lr-overlay.active { display:flex; }
            .lr-modal { width:min(720px,100%);max-height:92vh;overflow:auto;border-radius:10px;background:#fff;box-shadow:0 24px 70px rgba(0,0,0,.25); }
            .lr-header { position:sticky;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:20px;padding:18px 22px;border-bottom:1px solid #e5e7eb;background:#fff; }
            .lr-header h2 { margin:0;font-size:1.05rem; }
            .lr-close { width:34px;height:34px;border:0;border-radius:50%;background:#f1f5f9;color:#334155;cursor:pointer; }
            .lr-form { padding:20px 22px; }
            .lr-student { margin-bottom:18px;padding:12px 14px;border-left:3px solid #f00078;background:#f5f5f7;color:#24324a;font-size:.86rem;font-weight:700; }
            .lr-field { display:grid;gap:6px;margin-bottom:15px; }
            .lr-field label { color:#23314a;font-size:.8rem;font-weight:800; }
            .lr-field textarea,.lr-field select { width:100%;border:1px solid #cfd6e2;border-radius:7px;background:#fff;padding:10px 11px;font:inherit;font-size:.82rem; }
            .lr-field textarea { min-height:82px;resize:vertical; }
            .lr-authority { display:flex;gap:10px;margin:8px 0 16px;padding:12px 13px;border-left:3px solid #16b763;background:#effbf4;color:#145b39;font-size:.75rem;line-height:1.5; }
            .lr-authority i { margin-top:2px; }
            .lr-guidance { margin:0 0 16px;padding:15px;border:1px solid #f5f5f7;border-left:4px solid #f00078;border-radius:8px;background:#f5f5f7;color:#24324a; }
            .lr-guidance strong { display:block;font-size:.88rem;color:#17172d; }
            .lr-guidance p { margin:5px 0 0;font-size:.75rem;line-height:1.5; }
            .lr-guidance-meta { display:flex;flex-wrap:wrap;gap:7px;margin-top:10px; }
            .lr-guidance-meta span { padding:5px 8px;border-radius:999px;background:#fff;border:1px solid #f5f5f7;font-size:.68rem;font-weight:800; }
            .lr-guidance-meta .warning { color:#a33a00;border-color:#f6c98d;background:#fff9ef; }
            .lr-competencies { display:grid;gap:10px;margin:8px 0 18px; }
            .lr-competency-group { overflow:hidden;border:1px solid #e5e9f0;border-radius:8px;background:#f8fafc; }
            .lr-competency-group summary { display:flex;align-items:center;justify-content:space-between;gap:15px;padding:13px 14px;color:#17223d;font-size:.78rem;font-weight:900;cursor:pointer;list-style:none; }
            .lr-competency-group summary::-webkit-details-marker { display:none; }
            .lr-competency-group summary span { color:#64748b;font-size:.68rem;font-weight:700; }
            .lr-objectives { display:grid;gap:1px;border-top:1px solid #e5e9f0;background:#e5e9f0; }
            .lr-competency { display:grid;grid-template-columns:28px minmax(0,1fr) 190px;align-items:center;gap:10px;padding:11px 13px;background:#fff; }
            .lr-competency label { color:#344258;font-size:.72rem;font-weight:700;line-height:1.45; }
            .lr-previous-level { display:block;margin-top:3px;color:#087443;font-size:.68rem;font-weight:800; }
            .lr-previous-level.later { color:#825d16; }
            .lr-competency select { width:100%;border:1px solid #cfd6e2;border-radius:7px;background:#fff;padding:9px 10px;font:inherit;font-size:.72rem; }
            .lr-competency input { width:18px;height:18px;accent-color:#f00078; }
            .lr-competencies:not(.lr-edit-themes) .lr-competency:not(.selected),.lr-competencies:not(.lr-edit-themes) .lr-competency-group:not(.lr-assigned-group) { display:none; }
            .lr-competencies:not(.lr-edit-themes) .lr-competency input { visibility:hidden; }
            .lr-history { display:grid;gap:8px;margin:8px 0 18px; }
            .lr-history article { padding:11px 13px;border:1px solid #e5e9f0;border-radius:8px;background:#fff; }
            .lr-history strong { display:block;font-size:.75rem;color:#17223d; }
            .lr-history p { margin:4px 0 0;font-size:.7rem;color:#64748b;line-height:1.4; }
            .lr-actions { display:flex;justify-content:flex-end;gap:10px;padding-top:4px; }
            .lr-secondary,.lr-primary { min-height:42px;padding:0 16px;border-radius:7px;font:inherit;font-size:.8rem;font-weight:800;cursor:pointer; }
            .lr-secondary { border:1px solid #cfd6e2;background:#fff;color:#475569; }
            .lr-primary { border:0;background:#16b763;color:#fff; }
            .lr-feedback { min-height:20px;margin:12px 0;font-size:.78rem;font-weight:700;line-height:1.5; }
            .lr-feedback:empty { display:none; }
            .lr-feedback.error { padding:10px 12px;border-left:3px solid #b42318;background:#fff1f0;color:#b42318; }.lr-feedback.success { color:#087443; }
            .lr-field [aria-invalid="true"],.lr-competency [aria-invalid="true"],.lr-unit-card [aria-invalid="true"] { border-color:#b42318;outline:2px solid #b42318;outline-offset:2px; }
            .lr-unit-reports { margin:16px 0;font-size:16px;line-height:1.55; }
            .lr-unit-reports h3 { font-size:20px;margin:0 0 10px; }
            .lr-unit-card { padding:16px;margin:12px 0;border:1px solid #f5f5f7;border-left:4px solid #f00078;border-radius:10px;background:#f5f5f7; }
            .lr-unit-card h4 { margin:0 0 8px;font-size:17px; }
            .lr-unit-card p { margin:8px 0; }
            .lr-unit-card label { display:block;font-weight:700;margin:12px 0 6px; }
            .lr-unit-card select { display:block;width:100%;box-sizing:border-box;padding:12px;min-height:48px;background:#fff;border:1px solid #cfd6e2;border-radius:7px;font:inherit; }
            .lr-group-themes { display:grid;gap:10px;margin-bottom:12px; }
            .lr-group-theme { display:grid;grid-template-columns:minmax(0,1fr) minmax(0,11rem);gap:8px;align-items:center; }
            .lr-group-theme label { display:flex;gap:8px;align-items:center;margin:0; }
            .lr-group-theme input[type="checkbox"] { accent-color:#f00078; }
            .lr-group-theme select:disabled { background:#f1f5f9;color:#526078; }
            .lr-unit-card .lr-disclosure { padding:0 10px; }
            @media(max-width:600px){.lr-group-theme{grid-template-columns:1fr}}
            .lr-unit-card button { min-height:48px;min-width:48px;width:100%;padding:12px;margin-top:14px;border:0;border-radius:8px;background:#f00078;color:#fff;font:inherit;font-weight:800;cursor:pointer; }
            .lr-unit-card button:disabled { background:#e2e8f0;color:#526078;cursor:default; }
            .lr-unit-card select:focus-visible,.lr-unit-card button:focus-visible { outline:3px solid #f00078;outline-offset:3px; }
            .lr-competencies[hidden],.lr-unit-reports[hidden],.lr-authority[hidden] { display:none!important; }
            .lr-form label[hidden],.lr-actions button[hidden] { display:none!important; }
            .lr-section-title { margin:18px 0 10px;font-size:.88rem;color:#17223d; }
            .lr-disclosure { border:1px solid #e5e9f0;border-radius:8px;margin:0 0 14px;background:#fff;overflow:hidden; }
            .lr-disclosure > summary { cursor:pointer;padding:12px 14px;font-size:.83rem;font-weight:800;color:#263248; }
            .lr-disclosure[open] > summary { border-bottom:1px solid #e5e9f0; }
            .lr-disclosure .lr-guidance,.lr-disclosure .lr-history { margin:0;border:0;border-radius:0; }
            .lr-disclosure .lr-history { padding:12px; }
            .lr-internal { margin:18px 0;padding:14px;border:1px solid #e5e9f0;border-radius:8px;background:#f5f5f7; }
            .lr-internal h3 { margin:0;font-size:.88rem;color:#17223d; }
            .lr-internal h4 { margin:0;color:#23314a;font-size:.8rem; }
            .lr-internal-help,.lr-internal-status { margin:6px 0 12px;color:#475569;font-size:.78rem;line-height:1.5; }
            .lr-internal-status { margin:8px 0 0; }
            .lr-internal-status:empty { display:none; }
            .lr-internal-status.error { color:#b42318; }
            .lr-internal-status.success { color:#087443; }
            .lr-internal .lr-history { margin:7px 0 14px; }
            .lr-internal .lr-history p { white-space:pre-wrap;overflow-wrap:anywhere; }
            .lr-internal .lr-secondary:disabled { opacity:.55;cursor:default; }
            .lr-actions { position:static;flex-wrap:wrap;margin:20px 0 0;padding:12px 0 0;background:#fff;border-top:1px solid #e5e9f0; }
            .lr-field textarea:focus-visible,.lr-competency select:focus-visible,.lr-actions button:focus-visible,.lr-disclosure summary:focus-visible,.lr-internal button:focus-visible { outline:2px solid #f00078;outline-offset:2px; }
            @media(max-width:600px){.lr-overlay{align-items:flex-end;padding:0}.lr-modal{max-height:94vh;border-radius:8px 8px 0 0}.lr-form{padding:16px}.lr-competency{grid-template-columns:26px 1fr}.lr-competency select{grid-column:2}.lr-actions{margin:16px 0 0;padding:10px 0 calc(10px + env(safe-area-inset-bottom));flex-direction:column-reverse}.lr-actions button{width:100%}}
        `;
        document.head.appendChild(style);
    }
    function ensureModal() {
        ensureStyles();
        if (document.getElementById('lessonReportModal')) return;
        document.body.insertAdjacentHTML('beforeend', `<div class="lr-overlay" id="lessonReportModal" aria-hidden="true"><div class="lr-modal" role="dialog" aria-modal="true" aria-labelledby="lessonReportTitle"><header class="lr-header"><h2 id="lessonReportTitle">Bilan du cours de 45 minutes</h2><button class="lr-close" type="button" data-lr-close aria-label="Fermer"><i class="fas fa-times"></i></button></header><form class="lr-form" id="lessonReportForm" novalidate><div class="lr-student" id="lessonReportStudent"></div><div class="lr-guidance" id="lessonReportGuidance"></div><h3 style="font-size:.88rem;margin:18px 0 8px">Thème et savoir-faire travaillés</h3><div class="lr-authority"><i class="fas fa-user-shield"></i><span><strong>Validation réservée au moniteur.</strong> Coche les savoir-faire réellement travaillés puis indique uniquement « En cours d’acquisition » ou « Acquis ».</span></div><div class="lr-competencies" id="lessonReportCompetencies"><div class="lr-empty">Chargement du référentiel…</div></div><div class="lr-field"><label for="lessonReportSummary">Résumé du cours *</label><textarea id="lessonReportSummary" maxlength="1200" required placeholder="Déroulement du cours et difficultés rencontrées..."></textarea></div><div class="lr-field"><label for="lessonReportStrengths">Points positifs</label><textarea id="lessonReportStrengths" maxlength="1200" placeholder="Les progrès et acquis constatés..."></textarea></div><div class="lr-field"><label for="lessonReportObjective">Objectif du prochain cours *</label><textarea id="lessonReportObjective" maxlength="1200" required placeholder="Le point prioritaire à travailler ensuite..."></textarea></div><label style="display:flex;align-items:center;gap:8px;margin-bottom:18px;font-size:.78rem;font-weight:700"><input type="checkbox" id="lessonReportPublished" checked> Visible immédiatement par l'élève</label><h3 style="font-size:.88rem;margin:18px 0 8px">Bilans précédents</h3><div class="lr-history" id="lessonReportHistory"></div><p class="lr-feedback" id="lessonReportFeedback" role="status"></p><div class="lr-actions"><button class="lr-secondary" type="button" data-lr-close>Annuler</button><button class="lr-primary" type="submit"><i class="fas fa-save"></i> Enregistrer le bilan</button></div></form></div></div>`);
        document.querySelectorAll('[data-lr-close]').forEach((button) => button.addEventListener('click', close));
        document.getElementById('lessonReportModal').addEventListener('click', (event) => { if (event.target.id === 'lessonReportModal') close(); });
        document.getElementById('lessonReportForm').addEventListener('submit', save);
        // Keep required fields semantic, but validate explicitly so an error is
        // visible beside the missing value in this scrollable dialog.
        document.getElementById('lessonReportForm').addEventListener('input', (event) => {
            if (event.target?.getAttribute('aria-invalid') !== 'true') return;
            event.target.removeAttribute('aria-invalid');
            if (event.target.getAttribute('aria-describedby') === 'lessonReportFeedback') event.target.removeAttribute('aria-describedby');
        });
        const guidance = document.getElementById('lessonReportGuidance');
        const guidanceDetails = document.createElement('details');
        guidanceDetails.className = 'lr-disclosure';
        guidanceDetails.innerHTML = '<summary>Conseils pédagogiques et questions de révision</summary>';
        guidance.replaceWith(guidanceDetails);
        guidanceDetails.appendChild(guidance);
        const history = document.getElementById('lessonReportHistory');
        const historyHeading = history.previousElementSibling;
        const historyDetails = document.createElement('details');
        historyDetails.className = 'lr-disclosure';
        historyDetails.innerHTML = '<summary>Consulter les bilans précédents</summary>';
        historyHeading.replaceWith(historyDetails);
        historyDetails.appendChild(history);
        const competencies = document.getElementById('lessonReportCompetencies');
        competencies.previousElementSibling.previousElementSibling.textContent = 'Thèmes de ce cours à évaluer';
        competencies.previousElementSibling.querySelector('span').innerHTML = '<strong>Bilan des thèmes attribués à ce cours.</strong> Indique « En cours d’acquisition » ou « Acquis » pour chaque thème affiché. Les autres acquis restent conservés.';
        const editThemes = document.createElement('button');
        editThemes.type = 'button'; editThemes.className = 'lr-secondary'; editThemes.id = 'lessonReportEditThemes';
        editThemes.textContent = 'Adapter les thèmes de ce cours';
        editThemes.addEventListener('click', () => {
            revisingThemes = !revisingThemes;
            competencies.classList.toggle('lr-edit-themes', revisingThemes);
            editThemes.textContent = revisingThemes ? 'Revenir au bilan des thèmes sélectionnés' : 'Adapter les thèmes de ce cours';
        });
        competencies.after(editThemes);
        const summary = document.getElementById('lessonReportSummary').closest('.lr-field');
        const sectionTitle = document.createElement('h3');
        sectionTitle.className = 'lr-section-title';
        sectionTitle.textContent = '2. Bilan à transmettre à l’élève';
        summary.before(sectionTitle);
        const published = document.getElementById('lessonReportPublished');
        published.closest('label').style.display = 'none';
        published.closest('label').insertAdjacentHTML('afterend', `
            <section class="lr-internal" aria-labelledby="lessonReportInternalTitle">
                <h3 id="lessonReportInternalTitle">Remarques internes</h3>
                <p class="lr-internal-help" id="lessonReportInternalHelp">Visibles uniquement par les moniteurs autorisés et l’administration.</p>
                <div id="lessonReportInternalHistory" hidden>
                    <h4>Remarques de l’équipe</h4>
                    <div id="lessonReportInternalList" class="lr-history"></div>
                </div>
                <div id="lessonReportInternalEditor" hidden>
                    <div class="lr-field">
                        <label for="lessonReportInternalNote">Ma remarque pour ce cours (facultative)</label>
                        <textarea id="lessonReportInternalNote" maxlength="${INTERNAL_NOTE_LIMIT}" aria-describedby="lessonReportInternalHelp" disabled></textarea>
                    </div>
                    <button class="lr-secondary" type="button" id="lessonReportInternalSave" disabled>Enregistrer la remarque</button>
                </div>
                <p class="lr-internal-status" id="lessonReportInternalStatus" role="status"></p>
            </section>`);
        const noteField = document.getElementById('lessonReportInternalNote');
        const noteButton = document.getElementById('lessonReportInternalSave');
        noteField.addEventListener('input', () => {
            noteButton.disabled = noteField.disabled || noteField.readOnly || noteField.value.trim() === internalNote.value;
        });
        noteButton.addEventListener('click', saveInternalNote);
        document.querySelector('.lr-actions').insertAdjacentHTML('afterbegin', '<button class="lr-secondary" type="submit" name="action" value="prepare" formnovalidate><i class="fas fa-list-check"></i> Préparer les thèmes</button>');
        document.querySelector('.lr-actions').insertAdjacentHTML('afterbegin', '<button class="lr-secondary" type="button" id="lessonReportSaveDraft" hidden>Enregistrer le brouillon</button>');
        document.getElementById('lessonReportSaveDraft').addEventListener('click', saveGroupedDraft);
    }
    function close() {
        requestVersion++;
        clearGroupedRefresh();
        groupedReport = null;
        const modal = document.getElementById('lessonReportModal');
        modal?.classList.remove('active');
        modal?.setAttribute('aria-hidden', 'true');
        renderInternalNotes();
    }
    function setInternalNoteStatus(message, type = '') {
        const status = document.getElementById('lessonReportInternalStatus');
        status.textContent = message;
        status.className = `lr-internal-status ${type}`;
    }
    function renderInternalNotes(payload) {
        const field = document.getElementById('lessonReportInternalNote');
        if (!field) return;
        const ready = payload?.internal_notes_ready === true;
        internalNote = {
            value: ready && typeof payload.internal_note === 'string' ? payload.internal_note : '',
            updatedAt: ready ? payload.internal_note_updated_at || null : null,
            reservationId: ready ? payload.lesson?.reservation_id || internalNote.reservationId : null
        };
        const editable = ready && payload.internal_notes_can_edit === true && Boolean(internalNote.reservationId);
        field.value = internalNote.value;
        field.disabled = !editable;
        field.readOnly = false;
        document.getElementById('lessonReportInternalEditor').hidden = !editable;
        document.getElementById('lessonReportInternalSave').disabled = true;
        const list = document.getElementById('lessonReportInternalList');
        const notes = ready && Array.isArray(payload.internal_notes) ? payload.internal_notes : [];
        list.innerHTML = notes.length ? notes.map((note) => {
            const date = new Date(note.lesson_date || note.updated_at);
            const day = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
            const title = [note.author_name || 'Équipe', day && `Cours du ${day}`].filter(Boolean).join(' · ');
            return `<article><strong>${escapeHtml(title)}</strong><p>${escapeHtml(note.note)}</p></article>`;
        }).join('') : '<p>Aucune remarque interne enregistrée.</p>';
        list.parentElement.hidden = !ready || (editable && notes.length === 0);
        if (payload && !ready) setInternalNoteStatus('Les remarques internes sont temporairement indisponibles.', 'error');
        else setInternalNoteStatus('');
    }
    async function saveInternalNote() {
        const field = document.getElementById('lessonReportInternalNote');
        const button = document.getElementById('lessonReportInternalSave');
        const owner = token();
        if (!owner || !currentStudent?.slotId || field.disabled || button.disabled) return;
        const version = requestVersion;
        const current = () => version === requestVersion && owner === token();
        const payload = {
            action: 'save_internal_note',
            slot_id: currentStudent.slotId,
            reservation_id: internalNote.reservationId,
            internal_note: field.value.trim(),
            expected_note_updated_at: internalNote.updatedAt
        };
        button.disabled = true;
        field.readOnly = true;
        setInternalNoteStatus('Enregistrement de la remarque…');
        try {
            const result = await fetch('/.netlify/functions/instructor-lesson-report', {
                method: 'POST',
                headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const response = await result.json().catch(() => ({}));
            if (!current()) return;
            if (!result.ok || response.ok !== true || response.internal_notes_ready !== true) {
                const error = new Error(response.error || 'INTERNAL_NOTE_UNAVAILABLE');
                error.httpStatus = result.status;
                throw error;
            }
            renderInternalNotes(response);
            setInternalNoteStatus(payload.internal_note ? 'Remarque interne enregistrée.' : 'Remarque interne supprimée.', 'success');
        } catch (error) {
            if (!current()) return;
            const messages = {
                INTERNAL_NOTE_CHANGED: 'Cette remarque a changé dans une autre fenêtre. Copie ta saisie puis rouvre le bilan pour vérifier la version enregistrée.',
                INTERNAL_NOTE_INVALID: 'La remarque doit contenir au maximum 1 500 caractères.',
                LESSON_NOT_FOUND: 'La séance a changé. Copie ta saisie puis rouvre le bilan de l’élève.',
                LESSON_NOT_STARTED: 'Tu pourras enregistrer cette remarque dès le début du cours. Ta saisie est conservée.',
                LESSON_MARKED_ABSENT: 'Le cours est signalé absent. Ta saisie est conservée.'
            };
            const message = messages[error.message] || ([401, 403].includes(error.httpStatus)
                ? 'Rétablis ton accès pour enregistrer la remarque. Ta saisie est conservée.'
                : 'L’enregistrement de la remarque interne n’a pas pu être confirmé. Ta saisie est conservée.');
            setInternalNoteStatus(message, 'error');
        } finally {
            if (current()) {
                field.readOnly = false;
                button.disabled = field.disabled || field.value.trim() === internalNote.value;
            }
        }
    }
    function feedback(message, type = '') {
        const element = document.getElementById('lessonReportFeedback');
        if (!element) return;
        const actions = document.querySelector('#lessonReportForm > .lr-actions');
        if (actions) actions.before(element);
        element.textContent = message;
        element.className = `lr-feedback ${type}`;
    }
    function clearInvalidFields() {
        document.querySelectorAll('#lessonReportForm [aria-invalid="true"]').forEach((field) => {
            field.removeAttribute('aria-invalid');
            if (field.getAttribute('aria-describedby') === 'lessonReportFeedback') field.removeAttribute('aria-describedby');
        });
    }
    function validationFeedback(message, field) {
        feedback(message, 'error');
        if (!field) return;
        field.setAttribute('aria-invalid', 'true');
        field.setAttribute('aria-describedby', 'lessonReportFeedback');
        field.closest('details')?.setAttribute('open', '');
        const anchor = field.closest('.lr-field, .lr-competency') || field;
        anchor.before(document.getElementById('lessonReportFeedback'));
        field.focus?.({ preventScroll: true });
        field.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }
    function safeSaveFailure(error) {
        const status = Number.isInteger(error?.httpStatus) && error.httpStatus >= 400 && error.httpStatus <= 599 ? error.httpStatus : null;
        const code = typeof error?.message === 'string' && /^[A-Z][A-Z0-9_]{2,79}$/.test(error.message) ? error.message : '';
        return { status, code: code || 'REPORT_SAVE_FAILED' };
    }
    function saveFailureMessage(error) {
        const info = safeSaveFailure(error);
        const messages = {
            REPORT_CHANGED_RELOAD: 'Ce bilan a changé dans une autre fenêtre. Tes saisies sont conservées ici ; vérifie la version enregistrée avant de réessayer.',
            REPORT_REQUIRED: 'Le résumé du cours et l’objectif du prochain cours sont obligatoires. Tes saisies sont conservées.',
            LESSON_OBJECTIVES_REQUIRED: 'Choisis au moins un savoir-faire réellement travaillé pendant ce cours.',
            ASSESSMENT_REQUIRED: 'Indique « En cours d’acquisition » ou « Acquis » pour chaque savoir-faire coché.',
            LESSON_NOT_STARTED: 'La séance n’a pas encore commencé. Tu peux préparer ses thèmes et enregistrer le bilan dès son début.',
            LESSON_NOT_FOUND: 'Le cours sélectionné n’est plus accessible. Tes saisies sont conservées ; vérifie le créneau avant de réessayer.',
            LESSON_MARKED_ABSENT: 'Ce cours est signalé absent. Vérifie ce signalement avant de compléter un bilan. Tes saisies sont conservées.',
            LESSON_REPORTS_STORAGE_MISSING: 'L’enregistrement des bilans est temporairement indisponible. Tes saisies sont conservées.',
            SUPPLEMENTAL_PLAN_UNAVAILABLE: 'Le suivi des cours complémentaires est temporairement indisponible. Tes saisies sont conservées.',
            SUPPLEMENTAL_UNIT_NOT_ENDED: 'Ce cours de 45 minutes n’est pas encore terminé.',
            SUPPLEMENTAL_THEME_ASSESSMENT_PENDING: 'Complète d’abord le bilan du cours précédent.',
            SUPPLEMENTAL_ONE_THEME_PER_COURSE_REQUIRED: 'Il faut un thème par cours supplémentaire de 45 minutes. Dans « Adapter les thèmes de ce cours », vérifie le thème prévu pour la partie supplémentaire. Si le créneau comprend aussi un cours du forfait, conserve ses thèmes. Tes saisies sont conservées.',
            SUPPLEMENTAL_THEME_COUNT: 'Vérifie qu’un thème est sélectionné pour chaque cours supplémentaire de 45 minutes. Tes saisies sont conservées.',
            SUPPLEMENTAL_UNIT_ASSESSMENT_REQUIRED: 'Utilise le bouton du cours de 45 minutes à évaluer. Tes saisies sont conservées.',
            SUPPLEMENTAL_UNIT_ALREADY_ASSESSED: 'Ce cours a déjà été évalué. Tes saisies sont conservées ; vérifie son bilan enregistré.',
            SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID: 'Vérifie le thème et le niveau de chaque cours. Tes saisies sont conservées.',
            CONSECUTIVE_REPORTS_CHANGED: 'Les séances de ce groupe ont changé. Tes saisies sont conservées. Vérifie le planning avant de réessayer.',
            CONSECUTIVE_REPORTS_INVALID: 'Il manque une évaluation pour l’une des séances. Vérifie les thèmes et les niveaux sélectionnés.',
            CONSECUTIVE_REPORTS_UNAVAILABLE: 'Le bilan groupé est temporairement indisponible. Tes saisies sont conservées.',
            CONSECUTIVE_REPORTS_NOT_ENDED: 'Tu pourras transmettre le bilan à la fin du dernier cours. Tes saisies sont conservées.',
            CONSECUTIVE_DRAFT_CHANGED: 'Le brouillon a changé dans une autre fenêtre. Tes saisies sont conservées ici.',
            CONSECUTIVE_DRAFTS_UNAVAILABLE: 'L’enregistrement du brouillon est temporairement indisponible. Garde cette fenêtre ouverte pour conserver ta saisie.',
            SUPPLEMENTAL_THEMES_CHANGED_RELOAD: 'Les thèmes enregistrés pour ce cours ont changé. Tes saisies sont conservées ; vérifie la version enregistrée.',
            REFINEMENT_THEME_LIMIT: 'Le nombre de thèmes validés dépasse celui autorisé pour ce cours de perfectionnement. Tes saisies sont conservées.',
            MANUAL_OBJECTIVE_NOT_APPLICABLE: 'Ce thème de boîte manuelle ne peut pas être validé pour ce cours en boîte automatique.'
        };
        const message = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(info.code)
            ? 'L’accès à ton compte doit être rétabli avant l’enregistrement. Garde cette fenêtre ouverte pour conserver tes saisies.'
            : messages[info.code] || (!info.status && ['TypeError', 'AbortError'].includes(error?.name)
                ? 'La connexion n’a pas permis de confirmer l’enregistrement. Tes saisies sont conservées ; réessaie quand la connexion est rétablie.'
                : "Le compte rendu n’a pas pu être enregistré. Tes saisies sont conservées.");
        const reference = [info.status ? `HTTP ${info.status}` : '', info.code !== 'REPORT_SAVE_FAILED' ? info.code : ''].filter(Boolean).join(' · ');
        return reference ? `${message} Référence : ${reference}.` : message;
    }
    function renderGuidance(recommendation, pedagogical) {
        const target = document.getElementById('lessonReportGuidance');
        if (!target) return;
        target.innerHTML = window.BreteuilLessonUI?.summary(pedagogical) || '';
        if (allowSummaryWithoutTheme) return;
        const guidance = supplementalThemeIds === null ? 'Le moniteur choisit librement les thèmes à travailler.'
            : 'Évalue le thème de ce cours supplémentaire à partir des bilans précédents.';
        if (!supplementalFirstAssessment) target.insertAdjacentHTML('beforeend', `<p>${guidance}</p>`);
        target.insertAdjacentHTML('beforeend', '<div id="lessonReportQuestions"></div>');
    }
    function renderQuestions() {
        const target = document.getElementById('lessonReportQuestions');
        const ids = new Set([...document.querySelectorAll('[data-lr-objective]:checked')].map((input) => input.dataset.lrObjective));
        const objectives = curriculum.flatMap((group) => group.objectives.map((objective) => ({ ...objective, competency: group.id }))).filter((objective) => ids.has(objective.id));
        if (target) target.innerHTML = window.BreteuilLessonUI?.revisions({ ...currentRecommendation, objectives }, true) || '';
    }
    function renderHistory(reports) {
        const target = document.getElementById('lessonReportHistory');
        if (!target) return;
        const history = [...(reports || [])].reverse();
        target.innerHTML = history.length ? history.map((item) => {
            const label = item.assessment_source === 'standalone_admin' ? 'Bilan hors séance · Administration'
                : `Cours ${Number(item.course_number || 0) || '-'} · ${item.is_correction ? 'Correction' : 'Progression'}`;
            return `<article><strong>${label} · ${escapeHtml(new Date(item.lesson_date).toLocaleDateString('fr-FR'))}</strong><p>${escapeHtml(item.summary || 'Bilan enregistré')}</p></article>`;
        }).join('') : '<div class="lr-empty">Aucun bilan précédent.</div>';
        target.querySelectorAll('article').forEach((article, index) => {
            const item = history[index];
            if (item.is_preparation) article.querySelector('strong').textContent = 'Thèmes préparés · ' + new Date(item.lesson_date).toLocaleDateString('fr-FR');
            article.insertAdjacentHTML('beforeend', `<p>${escapeHtml(item.instructor_name || '')}</p><ul>${(item.objective_assessments || []).map((objective) => `<li>${escapeHtml(objective.title)} <strong>${objective.level === 3 ? 'Acquis' : objective.level > 0 ? 'En cours d’acquisition' : 'À travailler'}</strong></li>`).join('')}</ul>${item.next_objective ? `<p>Prochain cours : ${escapeHtml(item.next_objective)}</p>` : ''}`);
        });
    }
    function batchUnits(details, indexes = details?.batch_unit_indexes) {
        if (!Array.isArray(indexes) || indexes.length < 2) return [];
        const units = indexes.map(index => details.supplemental_units?.find(unit => Number(unit.unit_index) === index));
        return units.every(unit => unit && !unit.assessment) ? units : [];
    }
    function plannedBatchUnits(lesson) {
        return batchUnits(lesson, lesson?.planned_batch_unit_indexes ?? lesson?.batch_unit_indexes);
    }
    function unassessedUnits(lesson) {
        const grouped = plannedBatchUnits(lesson);
        return grouped.length ? grouped : (lesson.supplemental_units || []).filter(unit => unit.can_assess && !unit.assessment);
    }
    function lessonClock(value) {
        const date = new Date(value);
        return Number.isFinite(date.getTime()) ? date.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }) : 'horaire à vérifier';
    }
    function gradeSelect(id, disabled = false, label = '') {
        return `<select id="${id}" ${disabled ? 'disabled' : ''}${label ? ` aria-label="${escapeHtml(label)}"` : ''}><option value="">Choisir le bilan</option>${LEVELS.map(level => `<option value="${level.value}">${escapeHtml(level.label)}</option>`).join('')}</select>`;
    }
    function unitFields(unit, prefix, disabled, suffix = '') {
        if (unit.allow_summary_without_theme === true) return '';
        const theme = `${prefix}Theme${suffix}`;
        const grade = `${prefix}Level${suffix}`;
        const options = (unit.objective_options || []).map(objective => `<option value="${escapeHtml(objective.id)}">${escapeHtml(objective.title)}</option>`).join('');
        const objectives = unit.objective_id ? '' : `<label for="${theme}">Thème réellement travaillé</label><select id="${theme}" ${disabled ? 'disabled' : ''}><option value="">Choisir le thème</option>${options}</select>`;
        return `${objectives}<label for="${grade}">Bilan de ce cours</label>${gradeSelect(grade, disabled)}`;
    }
    function supplementalObjective(lesson) {
        return lesson.themes_saved && lesson.objective_ids?.length === 1 ? lesson.objective_ids[0] : null;
    }
    function renderConsecutiveControls(holder, entries) {
        holder.innerHTML = '<h3>Thèmes des séances consécutives</h3><p>Le résumé et l’objectif du prochain cours sont communs à ces séances.</p>' + entries.map(({ slot, report }, index) => {
            const lesson = report.lesson;
            const prefix = `lessonReportConsecutive${index}`;
            const title = `<h4>Cours ${index + 1} · ${escapeHtml(lessonClock(slot.start_at))} – ${escapeHtml(lessonClock(slot.end_at))}</h4>`;
            let fields;
            if (lesson.per_unit_reporting) {
                fields = unassessedUnits(lesson).map(unit => `<div><p><strong>${escapeHtml(lessonClock(unit.start_at))} – ${escapeHtml(lessonClock(unit.end_at))}</strong>${unit.objective_title ? ` · ${escapeHtml(unit.objective_title)}` : ''}</p>${unitFields(unit, `${prefix}Unit${Number(unit.unit_index)}`, false)}</div>`).join('');
            } else if (lesson.allow_summary_without_theme) {
                fields = '<p>Tous les savoir-faire sont déjà acquis. Le résumé suffit pour ce cours.</p>';
            } else if (lesson.single_supplemental_theme) {
                const available = new Set(lesson.supplemental_theme_ids || []);
                const objectiveOptions = (report.curriculum || []).flatMap(group => group.objectives || []).filter(item => available.has(item.id));
                const assigned = supplementalObjective(lesson);
                const title = objectiveOptions.find(item => item.id === assigned)?.title;
                fields = (assigned ? `<p><strong>${escapeHtml(title || 'Thème préparé')}</strong></p>` : '')
                    + unitFields({ objective_id: assigned, objective_options: objectiveOptions }, prefix, false);
            } else {
                const selected = new Set(lesson.objective_ids || []);
                const objectives = (report.curriculum || []).filter(group => group.id !== 'c4').flatMap(group => group.objectives || []);
                const rows = objectives.map((objective, itemIndex) => {
                    const isSelected = selected.has(objective.id);
                    const grade = `${prefix}Grade${itemIndex}`;
                    return { isSelected, html: `<div class="lr-group-theme"><label><input type="checkbox" data-lr-group-objective value="${escapeHtml(objective.id)}" ${isSelected ? 'checked' : ''}>${escapeHtml(objective.title)}</label>${gradeSelect(grade, !isSelected, `Bilan · ${objective.title}`)}</div>` };
                });
                const defaults = rows.filter(row => row.isSelected).map(row => row.html).join('');
                const choices = rows.filter(row => !row.isSelected).map(row => row.html).join('');
                fields = `<div class="lr-group-themes">${defaults}</div>${choices ? `<details class="lr-disclosure" ${defaults ? '' : 'open'}><summary>Choisir d’autres savoir-faire</summary><div class="lr-group-themes">${choices}</div></details>` : ''}`;
            }
            return `<article class="lr-unit-card" id="${prefix}">${title}${fields}</article>`;
        }).join('');
        holder.querySelectorAll('[data-lr-group-objective]').forEach(input => input.addEventListener('change', () => {
            input.closest('.lr-group-theme').querySelector('select').disabled = !input.checked;
        }));
    }
    function renderUnitControls(details, consecutive = []) {
        unitReportDetails = details?.per_unit_reporting ? details : null;
        consecutiveReports = consecutive;
        const competencies = document.getElementById('lessonReportCompetencies');
        if (!competencies) return;
        let holder = document.getElementById('lessonReportUnits');
        if (!holder) {
            holder = document.createElement('section'); holder.id = 'lessonReportUnits'; holder.className = 'lr-unit-reports';
            document.getElementById('lessonReportFeedback').before(holder);
        }
        const alternateControls = Boolean(unitReportDetails || consecutiveReports.length);
        holder.hidden = !alternateControls;
        competencies.hidden = alternateControls;
        const hideThemeInstructions = alternateControls || allowSummaryWithoutTheme;
        const themeInstructions = competencies.previousElementSibling;
        themeInstructions.hidden = hideThemeInstructions;
        themeInstructions.previousElementSibling.hidden = alternateControls;
        themeInstructions.previousElementSibling.textContent = allowSummaryWithoutTheme ? 'Suivi des savoir-faire' : 'Thèmes de ce cours à évaluer';
        document.getElementById('lessonReportEditThemes').hidden = hideThemeInstructions;
        const grouped = plannedBatchUnits(unitReportDetails);
        const singleSubmission = consecutiveReports.length || grouped.length;
        const primary = document.querySelector('.lr-primary');
        primary.hidden = alternateControls && !singleSubmission;
        primary.value = consecutiveReports.length ? 'assess_consecutive' : grouped.length ? 'assess_units' : 'complete';
        primary.innerHTML = `<i class="fas fa-save"></i> ${singleSubmission ? 'Enregistrer le bilan groupé' : 'Enregistrer le bilan'}`;
        document.getElementById('lessonReportPublished').closest('label').hidden = Boolean(singleSubmission);
        document.querySelector('button[value="prepare"]').hidden = alternateControls || allowSummaryWithoutTheme || supplementalFirstAssessment;
        if (consecutiveReports.length) { renderConsecutiveControls(holder, consecutiveReports); return; }
        if (!unitReportDetails) { holder.innerHTML = ''; return; }
        const heading = grouped.length ? '<h3>Thèmes des cours à évaluer</h3><p>Le résumé et l’objectif du prochain cours sont communs à ces cours.</p>'
            : '<h3>Un bilan par cours de 45 minutes</h3><p>Enregistre chaque cours après sa fin. Le suivi du créneau se termine une fois tous les cours évalués.</p>';
        holder.innerHTML = heading + (details.supplemental_units || []).map(unit => {
            const index = Number(unit.unit_index);
            const assessed = unit.assessment;
            const summaryOnly = unit.allow_summary_without_theme === true || assessed?.summary_only === true;
            const theme = unit.objective_title ? `<p><strong>${escapeHtml(unit.objective_title)}</strong></p>`
                : summaryOnly ? '<p>Tous les savoir-faire sont déjà acquis.</p>'
                    : '<p>Thème non préparé à l’avance : précise uniquement le thème réellement retravaillé.</p>';
            const title = `<h4>Cours ${index} · ${escapeHtml(lessonClock(unit.start_at))} – ${escapeHtml(lessonClock(unit.end_at))}</h4>`;
            if (assessed) {
                const status = assessed.summary_only ? 'Bilan enregistré' : `Bilan enregistré : ${Number(assessed.level) === 3 ? 'Acquis' : 'En cours d’acquisition'}`;
                return `<article class="lr-unit-card">${title}${theme}<p><strong>${status}</strong></p></article>`;
            }
            const inGroup = grouped.includes(unit);
            const reason = unit.status === 'not_ended' ? 'Le bilan sera disponible après la fin de ce cours.'
                : unit.status === 'awaiting_prior_assessment' ? 'Complète d’abord le bilan du cours précédent.'
                    : unit.status === 'storage_unavailable' ? 'Le suivi pédagogique est temporairement indisponible. Recharge la fiche avant de poursuivre.'
                    : unit.status === 'needs_instructor_review' ? 'Aucun thème non acquis disponible. Vérifie la préparation avec l’agence.' : '';
            const disabled = !inGroup && (!unit.can_assess || grouped.length > 0);
            const saveButton = grouped.length ? '' : `<button type="submit" data-lr-unit="${index}" ${disabled ? 'disabled' : ''}>Enregistrer le bilan du cours ${index}</button>`;
            return `<article class="lr-unit-card">${title}${theme}${reason && !inGroup ? `<p>${reason}</p>` : ''}${unitFields(unit, 'lessonReportUnit', disabled, index)}${saveButton}</article>`;
        }).join('');
    }
    function renderCompetencies(report, reports = []) {
        const target = document.getElementById('lessonReportCompetencies');
        if (!target) return;
        if (allowSummaryWithoutTheme) {
            target.classList.remove('lr-edit-themes');
            target.innerHTML = '<div class="lr-empty">Tous les savoir-faire sont déjà acquis. Renseigne le bilan de ce cours.</div>';
            return;
        }
        const values = report?.competencies || {};
        const previousLevels = new Map();
        const laterLevels = new Map();
        for (const item of [...reports].sort((a, b) => new Date(a.lesson_date) - new Date(b.lesson_date))) {
            if (item.is_preparation || String(item.reservation_id) === String(report?.reservation_id || '')) continue;
            const destination = new Date(item.lesson_date) < new Date(currentLessonDate) ? previousLevels : laterLevels;
            for (const assessment of item.objective_assessments || []) {
                if ([1, 3].includes(Number(assessment.level))) destination.set(assessment.id, Number(assessment.level));
            }
        }
        const selectedIds = new Set(lessonObjectiveIds);
        const allowedIds = supplementalThemeIds === null ? null : new Set(supplementalThemeIds);
        const groups = curriculum.map(group => allowedIds
            ? { ...group, objectives: (group.objectives || []).filter(objective => allowedIds.has(objective.id)) } : group);
        const firstSelectedGroup = groups.findIndex((group) => (group.objectives || []).some((objective) => selectedIds.has(objective.id)));
        const firstAvailableGroup = groups.findIndex(group => group.objectives?.length);
        const acquiredBefore = [...previousLevels.values()].filter((level) => level === 3).length;
        const selectionHelp = supplementalFirstAssessment
            ? '<p>Choisis un savoir-faire travaillé pendant ce cours qui n’a pas encore été évalué.</p>'
            : '<p>Aucun thème enregistré pour ce cours. Utilise « Adapter les thèmes de ce cours » pour choisir les savoir-faire travaillés.</p>';
        const progressNote = `<p style="margin:0 0 5px;font-size:.78rem;font-weight:800;color:#087443">${acquiredBefore} savoir-faire acquis avant ce cours</p>${selectedIds.size ? '' : selectionHelp}`;
        target.innerHTML = firstAvailableGroup >= 0 ? progressNote + groups.map((group, index) => {
            if (!group.objectives?.length) return '';
            const groupSelected = (group.objectives || []).some((objective) => selectedIds.has(objective.id));
            return `<details class="lr-competency-group" ${index === (firstSelectedGroup < 0 ? firstAvailableGroup : firstSelectedGroup) ? 'open' : ''}><summary><strong>Compétence ${index + 1} · ${escapeHtml(group.short || group.title)}</strong><span>${(group.objectives || []).length} savoir-faire${groupSelected ? ' · sélectionnés' : ''}</span></summary><div class="lr-objectives">${(group.objectives || []).map((objective) => { const selected = selectedIds.has(objective.id); const value = Number(values[objective.id]) >= 3 ? 3 : 1; const previous = previousLevels.get(objective.id); const later = laterLevels.get(objective.id); const history = previous ? `<small class="lr-previous-level">Bilan précédent : ${previous === 3 ? 'Acquis' : 'En cours d’acquisition'}</small>` : later ? `<small class="lr-previous-level later">Bilan d’un cours ultérieur : ${later === 3 ? 'Acquis' : 'En cours d’acquisition'}</small>` : ''; return `<div class="lr-competency ${selected ? 'selected' : ''}"><input type="checkbox" id="lessonReportCheck_${escapeHtml(objective.id)}" data-lr-objective="${escapeHtml(objective.id)}" ${selected ? 'checked' : ''}><label for="lessonReportCheck_${escapeHtml(objective.id)}">${escapeHtml(objective.title)}${history}</label><select data-lr-competency="${escapeHtml(objective.id)}" ${selected ? '' : 'disabled'}>${LEVELS.map((level) => `<option value="${level.value}" ${value === level.value ? 'selected' : ''}>${escapeHtml(level.label)}</option>`).join('')}</select></div>`; }).join('')}</div></details>`;
        }).join('') : allowedIds ? '<div class="lr-empty">Aucun thème disponible pour ce cours. Vérifie que les bilans précédents sont enregistrés.</div>'
            : '<div class="lr-empty">Le référentiel ne peut pas être chargé pour le moment.</div>';
        target.classList.toggle('lr-edit-themes', revisingThemes);
        target.querySelectorAll('.lr-competency-group').forEach(group => {
            const assigned = Boolean(group.querySelector('[data-lr-objective]:checked'));
            group.classList.toggle('lr-assigned-group', assigned);
            if (assigned) group.querySelector('summary span').textContent = `${group.querySelectorAll('[data-lr-objective]:checked').length} thème(s) à évaluer`;
            if (assigned) group.setAttribute('open', '');
        });
        target.querySelectorAll('[data-lr-competency]').forEach((select) => {
            select.insertAdjacentHTML('afterbegin', '<option value="">Choisir le bilan</option>');
            select.value = [1, 3].includes(Number(values[select.dataset.lrCompetency])) ? String(values[select.dataset.lrCompetency]) : '';
        });
        target.querySelectorAll('[data-lr-objective]').forEach((checkbox) => checkbox.addEventListener('change', () => {
            themesChanged = true;
            const row = checkbox.closest('.lr-competency');
            row?.classList.toggle('selected', checkbox.checked);
            const select = row?.querySelector('[data-lr-competency]');
            if (select) select.disabled = !checkbox.checked;
            checkbox.closest('.lr-competency-group')?.classList.toggle('lr-assigned-group', Boolean(checkbox.closest('.lr-competency-group')?.querySelector('[data-lr-objective]:checked')));
            renderQuestions();
        }));
        renderQuestions();
    }
    function fill(report, nextCurriculum, recommendation, pedagogical, reports, preserveDraft = false) {
        expectedUpdatedAt = report?.updated_at || null;
        if (Array.isArray(nextCurriculum) && nextCurriculum.length) curriculum = nextCurriculum;
        currentRecommendation = recommendation || null;
        for (const [id, key] of [['lessonReportSummary', 'summary'], ['lessonReportStrengths', 'strengths'], ['lessonReportObjective', 'next_objective']]) {
            if (!preserveDraft || report && Object.prototype.hasOwnProperty.call(report, key)) {
                document.getElementById(id).value = report?.[key] || '';
            }
        }
        document.getElementById('lessonReportPublished').checked = report?.published !== false;
        renderGuidance(recommendation, pedagogical);
        renderCompetencies(report, reports);
        renderHistory(reports);
    }

    function reportParams(student) {
        const params = new URLSearchParams({ slot_id: student.slotId || '' });
        if (student.reservationId) params.set('reservation_id', student.reservationId);
        return params;
    }

    function groupedTiming(lesson, spansReservations) {
        const members = spansReservations ? lesson?.consecutive_slots : plannedBatchUnits(lesson);
        if (!Array.isArray(members) || members.length < 2) return null;
        const flag = spansReservations ? lesson.consecutive_can_publish : lesson.batch_can_publish;
        return {
            signature: JSON.stringify(members.map(item => [item.reservation_id, item.slot_id, item.unit_index, item.start_at, item.end_at])),
            endAt: Math.max(...members.map(item => Date.parse(item.end_at))),
            canPublish: flag === true || flag == null && (spansReservations || !Array.isArray(lesson.planned_batch_unit_indexes))
        };
    }

    function updateGroupedActions() {
        const group = groupedReport;
        const draftButton = document.getElementById('lessonReportSaveDraft');
        draftButton.hidden = !group?.draftReady;
        if (!group) return;
        const mockFinal = currentPackFinish?.eligible && currentPackFinish.lesson?.in_final_pair && currentPackFinish.choice === 'mock_exam';
        const locked = group.changed || mockFinal || saving || completedConsecutive || group.savingDraft;
        draftButton.disabled = Boolean(locked);
        const primary = document.querySelector('.lr-primary');
        primary.disabled = Boolean(locked || !group.canPublish);
        primary.innerHTML = '<i class="fas fa-save"></i> Transmettre le bilan groupé';
    }

    function groupedFields() {
        return [...document.querySelectorAll('#lessonReportUnits [data-lr-group-objective], #lessonReportUnits select')];
    }

    function groupedFieldKey(field) {
        return field.id || `${field.closest('.lr-unit-card').id}:${field.value}`;
    }

    function restoreGroupedDraft(draft) {
        if (!draft) return;
        for (const [id, key] of [['lessonReportSummary', 'summary'], ['lessonReportStrengths', 'strengths'], ['lessonReportObjective', 'next_objective']]) {
            if (typeof draft[key] === 'string') document.getElementById(id).value = draft[key];
        }
        groupedFields().forEach(field => {
            const value = draft.fields?.[groupedFieldKey(field)];
            if (field.hasAttribute('data-lr-group-objective')) {
                if (typeof value !== 'boolean') return;
                field.checked = value;
                field.dispatchEvent(new CustomEvent('change'));
            } else if (typeof value === 'string') field.value = value;
        });
    }

    async function saveGroupedDraft() {
        const group = groupedReport;
        if (!group?.draftReady || group.changed || group.savingDraft || saving) return;
        const owner = token(), version = requestVersion;
        if (!owner || owner !== group.owner) return;
        const draft = {
            summary: document.getElementById('lessonReportSummary').value,
            strengths: document.getElementById('lessonReportStrengths').value,
            next_objective: document.getElementById('lessonReportObjective').value,
            fields: Object.fromEntries(groupedFields().map(field => [groupedFieldKey(field), field.hasAttribute('data-lr-group-objective') ? field.checked : field.value]))
        };
        group.savingDraft = true;
        updateGroupedActions();
        feedback('Enregistrement du brouillon…');
        try {
            const response = await fetch('/.netlify/functions/instructor-lesson-report', {
                method: 'POST', headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'save_consecutive_draft', slot_id: group.anchor.slotId, reservation_id: group.anchor.reservationId,
                    draft_group: group.draftKey, expected_draft_revision: group.draftRevision, draft })
            });
            const result = await response.json().catch(() => ({}));
            if (version !== requestVersion || owner !== token()) return;
            if (!response.ok || !result.ok || !Number.isSafeInteger(result.draft?.revision)) {
                throw Object.assign(new Error(result.error || 'SAVE_FAILED'), { httpStatus: response.status });
            }
            group.draftRevision = result.draft.revision;
            feedback('Brouillon enregistré. Il reste privé jusqu’au transfert du bilan.', 'success');
        } catch (error) {
            if (version === requestVersion && owner === token()) feedback(saveFailureMessage(error), 'error');
        } finally {
            group.savingDraft = false;
            if (version === requestVersion && owner === token()) updateGroupedActions();
        }
    }

    function clearGroupedRefresh() {
        if (groupedRefreshTimer !== null) clearTimeout(groupedRefreshTimer);
        groupedRefreshTimer = null;
    }

    function scheduleGroupedRefresh(group, version, delay = Math.max(1000, group.endAt - Date.now() + 300)) {
        clearGroupedRefresh();
        if (group.canPublish || group.changed || !Number.isFinite(delay)) return;
        groupedRefreshTimer = setTimeout(async () => {
            groupedRefreshTimer = null;
            const active = () => version === requestVersion && group.owner === token() && groupedReport === group;
            if (!active()) return;
            try {
                const response = await fetch(`/.netlify/functions/instructor-lesson-report?${reportParams(group.anchor)}`, {
                    headers: { Authorization: `Bearer ${group.owner}` }, cache: 'no-store'
                });
                const payload = await response.json();
                if (!active()) return;
                if (!response.ok || !payload.ok || !payload.storage_ready) throw new Error('LOAD_FAILED');
                const timing = groupedTiming(payload.lesson, group.spansReservations);
                if (!timing || timing.signature !== group.signature) {
                    group.changed = true;
                    updateGroupedActions();
                    feedback(saveFailureMessage(new Error('CONSECUTIVE_REPORTS_CHANGED')), 'error');
                    return;
                }
                group.canPublish = timing.canPublish;
                updateGroupedActions();
                if (group.canPublish && !group.savingDraft) feedback('Les cours sont terminés. Tu peux transmettre le bilan groupé.');
            } catch {
                // Keep the form and its current entries while availability is rechecked.
            }
            if (active() && !group.canPublish) scheduleGroupedRefresh(group, version, 15000);
        }, delay);
    }

    async function loadConsecutiveReports(payload, student, owner) {
        const slots = payload.lesson?.consecutive_slots;
        if (!Array.isArray(slots) || slots.length < 2) return [];
        if (!slots.every(slot => SLOT_ID.test(slot.slot_id) && SLOT_ID.test(slot.reservation_id))) return [];
        if (!slots.some(slot => slot.slot_id === student.slotId && slot.reservation_id === payload.lesson.reservation_id)) return [];
        try {
            const entries = await Promise.all(slots.map(async slot => {
                let data = payload;
                if (slot.slot_id !== student.slotId || slot.reservation_id !== payload.lesson.reservation_id) {
                    const params = new URLSearchParams({ slot_id: slot.slot_id, reservation_id: slot.reservation_id, individual: '1' });
                    const response = await fetch(`/.netlify/functions/instructor-lesson-report?${params}`, {
                        headers: { Authorization: `Bearer ${owner}` }, cache: 'no-store'
                    });
                    if (!response.ok) return null;
                    data = await response.json();
                }
                const lesson = data?.lesson;
                if (!data?.ok || !data.storage_ready || !lesson || lesson.report_completed
                    || lesson.attendance_status === 'absent' || lesson.attendance?.status === 'absent'
                    || data.pack_finish?.in_final_pair && data.pack_finish.choice === 'mock_exam'
                    || lesson.reservation_id !== slot.reservation_id) return null;
                if (lesson.per_unit_reporting) {
                    const pending = (lesson.supplemental_units || []).filter(unit => !unit.assessment);
                    if (!pending.length || unassessedUnits(lesson).length !== pending.length) return null;
                }
                return { slot, report: data };
            }));
            return entries.every(Boolean) ? entries : [];
        } catch {
            return [];
        }
    }
    async function open(student) {
        if (!canOpenReportHere()) return;
        clearGroupedRefresh();
        groupedReport = null;
        currentStudent = student;
        currentPackFinish = null;
        unitReportDetails = null;
        completedConsecutive = false;
        singleSupplementalTheme = false;
        supplementalThemeIds = null;
        supplementalFirstAssessment = false;
        allowSummaryWithoutTheme = false;
        lessonObjectiveIds = []; revisingThemes = false; themesChanged = false; currentLessonDate = null;
        const version = ++requestVersion;
        canAssess = false;
        ensureModal();
        renderUnitControls(null);
        updateGroupedActions();
        document.getElementById('lessonReportEditThemes').textContent = 'Adapter les thèmes de ce cours';
        const modal = document.getElementById('lessonReportModal');
        document.getElementById('lessonReportPackFinish')?.remove();
        modal.classList.add('active'); modal.setAttribute('aria-hidden', 'false');
        document.getElementById('lessonReportStudent').textContent = `${student.prenom || ''} ${student.nom || ''} · cours du ${student.date || '-'}`;
        renderInternalNotes();
        fill(null); feedback('Chargement...');
        document.querySelectorAll('.lr-actions button[type="submit"]').forEach((button) => { button.disabled = true; });
        try {
            const params = new URLSearchParams({ slot_id: student.slotId || '' });
            if (student.reservationId) params.set('reservation_id', student.reservationId);
            const owner = token();
            const response = await fetch(`/.netlify/functions/instructor-lesson-report?${params}`, { headers: { Authorization: `Bearer ${owner}` }, cache: 'no-store' });
            const payload = await response.json().catch(() => ({}));
            if (version !== requestVersion || owner !== token()) return;
            if (!response.ok || !payload.ok) throw new Error(payload.error || 'LOAD_FAILED');
            renderInternalNotes(payload);
            if (!payload.storage_ready) feedback("Le module sera actif après l'installation de la migration Supabase.", 'error');
            else {
                const consecutive = await loadConsecutiveReports(payload, student, owner);
                if (version !== requestVersion || owner !== token()) return;
                canAssess = payload.lesson?.can_assess === true;
                document.getElementById('lessonReportTitle').textContent = consecutive.length ? `Bilan groupé · ${consecutive.length} séances`
                    : `Thèmes et bilan · ${Number(payload.lesson?.duration_minutes || 45)} minutes`;
                currentLessonDate = payload.lesson?.lesson_date || null;
                const courseNumber = Number(payload.lesson?.course_number);
                const name = payload.lesson?.student_name || '';
                const date = new Date(currentLessonDate).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
                document.getElementById('lessonReportStudent').textContent = [name,
                    Number.isInteger(courseNumber) && courseNumber > 0 ? `Séance n°${courseNumber}` : 'Séance', date].filter(Boolean).join(' · ');
                lessonObjectiveIds = payload.lesson?.objective_ids || [];
                singleSupplementalTheme = payload.lesson?.single_supplemental_theme === true;
                supplementalThemeIds = Array.isArray(payload.lesson?.supplemental_theme_ids) ? payload.lesson.supplemental_theme_ids : null;
                supplementalFirstAssessment = payload.lesson?.supplemental_first_assessment === true;
                allowSummaryWithoutTheme = payload.lesson?.allow_summary_without_theme === true;
                fill(payload.report, payload.curriculum, payload.recommendation, payload.pedagogical, payload.reports);
                renderUnitControls(payload.lesson, consecutive);
                const spansReservations = consecutive.length > 1;
                const timing = groupedTiming(payload.lesson, spansReservations);
                if (timing) {
                    // A unit-only fallback must never load the draft of a different set of reservations.
                    const hasMatchingScope = spansReservations || !payload.lesson.consecutive_slots?.length;
                    const draft = hasMatchingScope ? payload.lesson.consecutive_draft : null;
                    const draftKey = hasMatchingScope ? payload.lesson.consecutive_draft_group : null;
                    groupedReport = { ...timing, spansReservations, owner, anchor: {
                        slotId: student.slotId, reservationId: payload.lesson.reservation_id
                    }, draftKey, draftRevision: draft?.revision || 0,
                    draftReady: Boolean(draftKey && payload.lesson.consecutive_draft_ready) };
                    if (!spansReservations) {
                        document.getElementById('lessonReportTitle').textContent = `Bilan groupé · ${plannedBatchUnits(payload.lesson).length} cours`;
                    }
                    restoreGroupedDraft(draft);
                }
                if (!consecutive.length && !allowSummaryWithoutTheme && !lessonObjectiveIds.length
                    && (supplementalThemeIds?.length || supplementalThemeIds === null && payload.pedagogical?.next?.needsInstructorPreparation)) {
                    document.getElementById('lessonReportEditThemes').click();
                }
                document.querySelector('.lr-primary').disabled = !canAssess;
                document.querySelector('button[value="prepare"]').disabled = allowSummaryWithoutTheme || supplementalFirstAssessment || Boolean(payload.report && Object.values(payload.report.competencies || {}).some((value) => value > 0));
                if (groupedReport) {
                    updateGroupedActions();
                    feedback(groupedReport.canPublish ? 'Les cours sont terminés. Tu peux transmettre le bilan groupé.'
                        : groupedReport.draftReady ? 'Complète le bilan et enregistre ton brouillon. Tu pourras transmettre la fiche après le dernier cours.'
                            : 'Tu peux remplir cette fiche dès maintenant. L’enregistrement du brouillon est indisponible. Garde cette fenêtre ouverte jusqu’à la fin des cours.');
                    scheduleGroupedRefresh(groupedReport, version);
                } else if (unitReportDetails) {
                    feedback(payload.lesson?.report_completed ? 'Tous les cours de ce créneau ont leur bilan enregistré.'
                        : batchUnits(unitReportDetails).length ? 'Un seul bilan pour les cours terminés de ce créneau.'
                            : 'Le bilan est disponible à la fin de chaque cours. Les cours à évaluer restent en attente.');
                } else if (allowSummaryWithoutTheme) {
                    feedback(payload.lesson?.report_completed ? 'Bilan déjà enregistré. Tu peux le corriger ici.'
                        : canAssess ? 'Tu peux enregistrer le bilan de ce cours.' : 'Tu pourras enregistrer le bilan dès le début du cours.');
                } else {
                    feedback(payload.lesson?.report_completed ? 'Bilan déjà enregistré. Les évaluations sont prises en compte ; tu peux les corriger ici.'
                        : canAssess ? 'Tu peux enregistrer le bilan pendant la séance et le modifier ensuite. Évalue uniquement les thèmes de ce cours.'
                            : 'Prépare les thèmes maintenant. Tu pourras enregistrer le bilan dès le début du cours.');
                }
                if (window.packFinishUI) {
                    const holder = document.createElement('div');
                    holder.id = 'lessonReportPackFinish';
                    document.getElementById('lessonReportStudent').after(holder);
                    const state = await window.packFinishUI.mountLessonButton(holder, student);
                    if (version !== requestVersion) return;
                    currentPackFinish = state;
                    if (groupedReport) updateGroupedActions();
                    if (state?.eligible && state.lesson?.in_final_pair && state.choice === 'mock_exam') {
                        document.querySelector('.lr-primary').disabled = true;
                        document.querySelector('button[value="prepare"]').disabled = true;
                        feedback('L’élève a choisi l’examen blanc. Complète sa fiche avec le bouton « Examen blanc » ci-dessus.');
                    }
                }
            }
        } catch (error) {
            if (version !== requestVersion) return;
            feedback(error.message === 'LESSON_NOT_FOUND' ? 'Ce cours a changé ou n’est plus accessible. Rouvre la fiche de l’élève.'
                : 'Impossible de charger le compte rendu.', 'error');
        }
    }
    function readUnitAssessment(unit, prefix = 'lessonReportUnit', suffix = prefix === 'lessonReportUnit' ? Number(unit.unit_index) : '') {
        const index = Number(unit.unit_index);
        if (unit.allow_summary_without_theme === true) return { unit_index: index, summary_only: true };
        const theme = document.getElementById(`${prefix}Theme${suffix}`);
        const grade = document.getElementById(`${prefix}Level${suffix}`);
        const objectiveId = unit.objective_id || theme?.value;
        const level = Number(grade?.value);
        if (!objectiveId || ![1, 3].includes(level)) {
            validationFeedback('Choisis le thème réellement travaillé et son bilan pour ce cours.', !objectiveId ? theme : grade);
            return null;
        }
        return { unit_index: index, objective_id: objectiveId, level };
    }
    function readBatchAssessments(units, prefix = 'lessonReportUnit') {
        const assessments = [];
        const prior = new Map();
        for (const unit of units) {
            const options = unit.objective_options || [];
            const allAcquired = !unit.objective_id && options.length && options.every(option => prior.get(option.id) === 3);
            const fact = allAcquired ? { unit_index: Number(unit.unit_index), summary_only: true }
                : readUnitAssessment(unit, prefix, Number(unit.unit_index));
            if (!fact) return null;
            if (!unit.objective_id && fact.objective_id && prior.get(fact.objective_id) === 3) {
                validationFeedback('Ce savoir-faire est indiqué comme acquis au cours précédent. Choisis un autre thème travaillé.',
                    document.getElementById(`${prefix}Theme${Number(unit.unit_index)}`));
                return null;
            }
            if (fact.objective_id) prior.set(fact.objective_id, fact.level);
            assessments.push(fact);
        }
        return assessments;
    }
    function readConsecutiveReports() {
        const entries = [];
        for (const [index, { slot, report }] of consecutiveReports.entries()) {
            const lesson = report.lesson;
            const prefix = `lessonReportConsecutive${index}`;
            const row = { slot_id: slot.slot_id, reservation_id: slot.reservation_id, expected_updated_at: report.report?.updated_at || null };
            if (lesson.per_unit_reporting) {
                const assessments = readBatchAssessments(unassessedUnits(lesson), `${prefix}Unit`);
                if (!assessments) return null;
                row.unit_assessments = assessments;
            } else if (lesson.allow_summary_without_theme) {
                row.target_objective_ids = [];
                row.competencies = {};
            } else if (lesson.single_supplemental_theme) {
                const fact = readUnitAssessment({ unit_index: 1, objective_id: supplementalObjective(lesson) }, prefix);
                if (!fact) return null;
                row.target_objective_ids = [fact.objective_id];
                row.competencies = { [fact.objective_id]: fact.level };
            } else {
                const card = document.getElementById(prefix);
                const checked = [...card.querySelectorAll('[data-lr-group-objective]:checked')];
                if (!checked.length) {
                    validationFeedback('Coche au moins un savoir-faire travaillé pendant ce cours.', card.querySelector('[data-lr-group-objective]'));
                    return null;
                }
                const competencies = {};
                for (const input of checked) {
                    const select = input.closest('.lr-group-theme').querySelector('select');
                    const level = Number(select.value);
                    if (![1, 3].includes(level)) {
                        validationFeedback('Indique le niveau de chaque savoir-faire coché.', select);
                        return null;
                    }
                    competencies[input.value] = level;
                }
                row.target_objective_ids = Object.keys(competencies);
                row.competencies = competencies;
                const initial = new Set(lesson.objective_ids || []);
                if (row.target_objective_ids.length !== initial.size || row.target_objective_ids.some(id => !initial.has(id))) row.revise_themes = true;
            }
            entries.push(row);
        }
        return entries;
    }
    async function save(event) {
        event.preventDefault();
        if (saving || completedConsecutive || groupedReport?.savingDraft) return;
        clearInvalidFields();
        const button = event.submitter || document.querySelector('.lr-primary');
        const unitIndex = Number(button?.dataset?.lrUnit || 0);
        const unit = unitReportDetails?.supplemental_units?.find(item => Number(item.unit_index) === unitIndex);
        const assessingBatch = button?.value === 'assess_units';
        const unitsToAssess = assessingBatch ? plannedBatchUnits(unitReportDetails) : unit ? [unit] : [];
        const assessingUnit = unitsToAssess.length > 0;
        const assessingConsecutive = button?.value === 'assess_consecutive' && consecutiveReports.length > 1;
        const assessingIndividual = !assessingUnit && !assessingConsecutive;
        const preparation = button?.value === 'prepare';
        if (groupedReport && (groupedReport.changed || !groupedReport.canPublish)) {
            return feedback(saveFailureMessage(new Error(groupedReport.changed ? 'CONSECUTIVE_REPORTS_CHANGED' : 'CONSECUTIVE_REPORTS_NOT_ENDED')), 'error');
        }
        if (preparation && allowSummaryWithoutTheme) return;
        if ((unitReportDetails || consecutiveReports.length) && assessingIndividual) return feedback('Sélectionne les cours à évaluer dans ce bilan.', 'error');
        if (!assessingBatch && assessingUnit && !unit.can_assess) return feedback('Ce cours ne peut pas encore être évalué. Vérifie sa fin et le bilan précédent.', 'error');
        if (!preparation && !canAssess && !groupedReport?.canPublish) return feedback('Le bilan est disponible dès le début du cours.', 'error');
        if (!currentStudent?.slotId) return feedback('Le cours sélectionné est invalide.', 'error');
        const selected = [...document.querySelectorAll('[data-lr-objective]:checked')].map((input) => input.dataset.lrObjective);
        if (assessingIndividual && !allowSummaryWithoutTheme && singleSupplementalTheme && selected.length !== 1) {
            if (supplementalThemeIds?.length === 0) {
                return feedback('Aucun thème disponible pour ce cours. Vérifie que les bilans précédents sont enregistrés. Tes saisies sont conservées.', 'error');
            }
            const editThemes = document.getElementById('lessonReportEditThemes');
            if (!revisingThemes) editThemes.click();
            return validationFeedback('Sélectionne un seul thème pour ce cours supplémentaire de 45 minutes. Tes saisies sont conservées.', editThemes);
        }
        if (assessingIndividual && !allowSummaryWithoutTheme && !selected.length) return validationFeedback('Coche au moins un savoir-faire travaillé pendant ce cours.', document.getElementById('lessonReportEditThemes'));
        const competencies = Object.fromEntries([...document.querySelectorAll('[data-lr-competency]:not(:disabled)')].map((select) => [select.dataset.lrCompetency, Number(select.value)]));
        if (!preparation && currentPackFinish?.eligible && currentPackFinish.lesson?.in_final_pair) {
            if (currentPackFinish.choice === 'mock_exam') return feedback('Complète la fiche d’examen blanc pour cette séance.', 'error');
            const limit = Math.min(2, Math.max(1, currentPackFinish.lesson.course_numbers?.length || 1));
            if (currentPackFinish.choice === 'refinement' && selected.filter(id => competencies[id] === 3).length > limit) return feedback(`Au maximum un thème peut être validé par cours de perfectionnement (${limit} pour cette séance).`, 'error');
        }
        const missingAssessment = assessingIndividual && !preparation && selected.find((id) => ![1, 3].includes(competencies[id]));
        if (missingAssessment) return validationFeedback('Indique « En cours d’acquisition » ou « Acquis » pour chaque savoir-faire coché. Le premier bilan manquant est signalé.',
            [...document.querySelectorAll('[data-lr-competency]')].find((select) => select.dataset.lrCompetency === missingAssessment));
        if (!preparation) {
            for (const [id, message] of [
                ['lessonReportSummary', 'Renseigne le résumé du cours avant d’enregistrer le bilan.'],
                ['lessonReportObjective', 'Renseigne l’objectif du prochain cours avant d’enregistrer le bilan.']
            ]) {
                const field = document.getElementById(id);
                if (!field.value.trim()) return validationFeedback(message, field);
            }
        }
        const payload = { slot_id: currentStudent.slotId, summary: document.getElementById('lessonReportSummary').value, strengths: document.getElementById('lessonReportStrengths').value, next_objective: document.getElementById('lessonReportObjective').value, published: document.getElementById('lessonReportPublished').checked, target_objective_ids: selected, competencies };
        if (currentStudent.reservationId) payload.reservation_id = currentStudent.reservationId;
        payload.action = preparation ? 'prepare' : 'complete';
        payload.expected_updated_at = expectedUpdatedAt;
        payload.revise_themes = themesChanged;
        if (assessingConsecutive) {
            const lessons = readConsecutiveReports();
            if (!lessons) return;
            payload.reservation_id = consecutiveReports.find(({ slot }) => slot.slot_id === payload.slot_id)?.slot.reservation_id;
            payload.action = 'assess_consecutive';
            payload.lesson_reports = lessons;
            delete payload.target_objective_ids; delete payload.competencies; delete payload.revise_themes;
        } else if (assessingUnit) {
            const assessments = readBatchAssessments(unitsToAssess);
            if (!assessments) return;
            payload.reservation_id ||= unitReportDetails.reservation_id;
            payload.action = assessingBatch ? 'assess_units' : 'assess_unit';
            if (assessingBatch) payload.unit_assessments = assessments;
            else Object.assign(payload, assessments[0]);
            delete payload.target_objective_ids; delete payload.competencies; delete payload.revise_themes;
        }
        saving = true;
        button.disabled = true; feedback('Enregistrement...');
        if (groupedReport) updateGroupedActions();
        const version = requestVersion;
        const owner = token();
        let confirmed = false;
        try {
            const response = await fetch('/.netlify/functions/instructor-lesson-report', { method: 'POST', headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.ok) {
                const error = new Error(result.error || 'SAVE_FAILED');
                error.httpStatus = response.status;
                throw error;
            }
            confirmed = true;
            if (owner !== token()) return;
            const saved = assessingConsecutive ? result.saved_lessons || payload.lesson_reports : [payload];
            saved.forEach(item => window.dispatchEvent(new CustomEvent('breteuil:lesson-report-saved', { detail: {
                slotId: item.slot_id, reservationId: item.reservation_id, completed: result.report_completed === true
            } })));
            if (result.report_completed === true && pendingReportsOwner === owner) {
                ++pendingReportsVersion;
                const slots = new Set(saved.map(item => item.slot_id));
                pendingReportItems = pendingReportItems.filter(item => !slots.has(item.slotId));
                renderPendingReports(pendingReportItems);
            }
            if (!preparation) refreshPendingReports({ invalidate: true }).catch(error => console.warn('Bilan enregistré, vérification des notifications:', safeSaveFailure(error)));
            if (version !== requestVersion || currentStudent?.slotId !== payload.slot_id) return;
            const examRequestMessage = result.exam_request?.queued
                ? ' Toutes les compétences pratiques sont acquises : la demande d\'examen a été transmise à l\'admin.'
                : result.exam_request?.ready && result.exam_request?.error
                    ? ' Les compétences sont acquises, mais la notification d\'examen n\'a pas pu être créée.'
                    : '';
            const confirmation = assessingConsecutive ? `Bilan groupé enregistré pour ${saved.length} séances.${examRequestMessage}`
                : assessingBatch ? `Bilan groupé enregistré pour ${unitsToAssess.length} cours.${examRequestMessage}`
                : assessingUnit ? result.report_completed ? `Tous les cours de ce créneau ont leur bilan enregistré.${examRequestMessage}` : 'Bilan de ce cours enregistré. Le créneau reste partiel tant que les autres cours n’ont pas leur bilan.'
                    : preparation ? 'Thèmes préparés et visibles dans l’espace élève.' : `Compte rendu enregistré dans l'espace élève.${examRequestMessage}`;
            const noteField = document.getElementById('lessonReportInternalNote');
            const noteReminder = !noteField.disabled && !noteField.readOnly && noteField.value.trim() !== internalNote.value
                ? ' Utilise « Enregistrer la remarque » pour conserver ta remarque interne.' : '';
            feedback(confirmation + noteReminder, result.exam_request?.error ? 'error' : 'success');
            if (assessingConsecutive) {
                completedConsecutive = true;
                document.querySelectorAll('#lessonReportUnits input, #lessonReportUnits select').forEach(field => { field.disabled = true; });
                return;
            }
            expectedUpdatedAt = result.report?.updated_at || null;
            lessonObjectiveIds = result.report?.target_objective_ids || selected;
            if (!preparation && supplementalThemeIds !== null) {
                supplementalThemeIds = lessonObjectiveIds;
                supplementalFirstAssessment = false;
            }
            revisingThemes = false; themesChanged = false;
            document.getElementById('lessonReportEditThemes').textContent = 'Adapter les thèmes de ce cours';
            fill(result.report, curriculum, currentRecommendation, result.pedagogical, result.reports, true);
            if (assessingUnit) renderUnitControls(result.lesson?.per_unit_reporting ? result.lesson : { ...unitReportDetails,
                supplemental_units: (unitReportDetails.supplemental_units || []).map(item => ({...item,can_assess:false,
                    assessment: result.report?.supplemental_unit_assessments?.find(fact => Number(fact.unit_index) === Number(item.unit_index)) || item.assessment})) });
            if (assessingBatch && groupedReport) {
                clearGroupedRefresh();
                groupedReport = null;
                updateGroupedActions();
            }
            document.querySelector('button[value="prepare"]').disabled = !preparation;
        } catch (error) {
            if (confirmed) {
                console.warn('Bilan enregistré, affichage:', safeSaveFailure(error));
                if (version === requestVersion) feedback('Le bilan est enregistré. Ferme puis rouvre la fiche pour vérifier son affichage.', 'success');
                return;
            }
            if (version !== requestVersion) return;
            console.warn('Bilan non enregistré:', safeSaveFailure(error));
            feedback(saveFailureMessage(error), 'error');
        } finally {
            saving = false;
            if (version === requestVersion) {
                button.disabled = completedConsecutive;
                if (groupedReport) updateGroupedActions();
            }
        }
    }

    function enhanceStudentModal() {
        const original = window.showStudent;
        if (typeof original !== 'function' || original.__lessonReportEnhanced) return;
        const enhanced = async function (student) {
            await original(student);
            const details = document.getElementById('studentDetails');
            const slotId = SLOT_ID.test(student?.slotUuid || '') ? student.slotUuid : student?.slotId;
            if (!canOpenReportHere() || !details || !SLOT_ID.test(slotId || '')) return;
            const lesson = { ...student, slotId };
            const button = document.createElement('button');
            button.type = 'button'; button.className = 'lr-launch';
            button.setAttribute('data-lr-launch', '');
            button.disabled = student.attendance?.status === 'absent';
            if (button.disabled) button.title = 'Annule le signalement d’absence pour compléter un compte rendu.';
            button.innerHTML = '<i class="fas fa-clipboard-check"></i> Compte rendu du cours';
            button.addEventListener('click', () => open(lesson));
            (details.querySelector('[data-lesson-themes]') || details).appendChild(button);
            window.packFinishUI?.mountLessonButton(details, lesson);
        };
        enhanced.__lessonReportEnhanced = true;
        window.showStudent = enhanced;
    }
    function renderPendingReports(items, failed = false) {
        const main = document.querySelector('main.main');
        document.querySelectorAll('[data-im-tab="bilans"]').forEach(button => {
            const dot = button.querySelector('[data-im-pending-report]');
            if (dot) dot.hidden = !items.length;
            button.setAttribute('aria-label', items.length ? `Bilans, ${items.length} à compléter` : 'Bilans');
        });
        if (!main) return;
        let panel = document.getElementById('pendingLessonReports');
        const dedicated = panel?.classList.contains('im-report-panel');
        if (!panel && !pendingReportsReady && !failed) return;
        if (!panel) {
            panel = document.createElement('section');
            panel.id = 'pendingLessonReports';
            panel.style.cssText = 'margin:16px 0;padding:16px;background:#f5f5f7;border-left:4px solid #f00078;border-radius:8px';
            panel.setAttribute('aria-live', 'polite');
            main.prepend(panel);
        }
        const signature = JSON.stringify([pendingReportsReady, failed, items]);
        if (signature === pendingPanelSignature) return panel;
        pendingPanelSignature = signature;
        const title = `Bilans à compléter${pendingReportsReady ? ` (${items.length})` : ''}`;
        const status = failed ? '<p class="im-report-status" role="alert">Impossible de vérifier les bilans à compléter. Réessaie.</p>' : '';
        const retry = '<button type="button" data-pending-refresh class="im-secondary-link im-report-update">Réessayer</button>';
        panel.hidden = !dedicated && !items.length && !failed;
        if (dedicated) {
            const list = items.map((item, index) => `<article class="im-report-row"><div><strong>${escapeHtml([item.prenom,item.nom].filter(Boolean).join(' ') || 'Élève')}</strong><small>Cours du ${escapeHtml(new Date(item.date).toLocaleString('fr-FR', {timeZone:'Europe/Paris',dateStyle:'medium',timeStyle:'short'}))}</small></div><button class="lr-launch" type="button" data-pending-report="${index}">Compléter le bilan</button></article>`).join('');
            const empty = failed ? '' : `<p class="im-report-status" role="status">${pendingReportsReady ? 'Tous tes bilans sont à jour.' : 'Vérification des bilans à compléter…'}</p>`;
            panel.innerHTML = `<header class="section-header"><h2>${title}</h2>${failed ? retry : '<button type="button" data-pending-refresh class="im-secondary-link im-report-update">Actualiser</button>'}</header><div class="section-body">${status}${list || empty}</div>`;
        } else {
            panel.innerHTML = (items.length ? `<details><summary style="cursor:pointer;font-weight:700">${title}</summary><p style="font-size:.78rem;margin:10px 0">Chaque cours a son propre bilan. Les acquis déjà enregistrés restent conservés.</p><div style="max-height:320px;overflow-y:auto">${items.map((item, index) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 0;border-bottom:1px solid #f5f5f7"><span>${escapeHtml(`${item.prenom} ${item.nom}`)} · cours sans bilan du ${escapeHtml(new Date(item.date).toLocaleString('fr-FR', {timeZone:'Europe/Paris'}))}${item.instructor ? ` · ${escapeHtml(item.instructor)}` : ''}</span><button class="lr-launch" type="button" data-pending-report="${index}">Compléter ce cours</button></div>`).join('')}</div></details>` : '') + (failed ? status + retry : '');
        }
        panel.querySelectorAll('[data-pending-report]').forEach(button => {
            const item = items[Number(button.dataset.pendingReport)];
            button.addEventListener('click', () => {
                if (pendingReportsOwner === token()) open({ ...item, date: new Date(item.date).toLocaleDateString('fr-FR', {timeZone:'Europe/Paris'}) });
            });
        });
        panel.querySelector('[data-pending-refresh]')?.addEventListener('click', async (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            try { await refreshPendingReports(); }
            finally { button.disabled = false; }
        });
        return panel;
    }
    function refreshPendingReports({ invalidate = false } = {}) {
        const owner = token();
        if (owner !== pendingReportsOwner) {
            pendingReportsOwner = owner;
            ++pendingReportsVersion;
            pendingReportsRead = null;
            pendingReportsReady = false;
            pendingReportItems = [];
            renderPendingReports(pendingReportItems);
        }
        const user = window.authSession?.getCachedUser?.();
        const isInstructorPrimes = document.body.dataset.instructorPage === 'primes' && (user?.app_role || user?.role) === 'instructor';
        if (!owner || (!document.querySelector('main.main') && !isInstructorPrimes)) return Promise.resolve();
        if (pendingReportsRead && !invalidate) return pendingReportsRead;
        const version = ++pendingReportsVersion;
        const current = () => version === pendingReportsVersion && owner === token();
        const read = (async () => {
            try {
                const response = await fetch('/.netlify/functions/instructor-lesson-report?action=pending', { headers: { Authorization: `Bearer ${owner}` }, cache: 'no-store' });
                const data = await response.json();
                if (!current()) return;
                if (!response.ok || data.ok !== true || !Array.isArray(data.items) || !data.items.every(item => typeof item?.slotId === 'string')) throw new Error('PENDING_REPORTS_FAILED');
                pendingReportItems = data.items;
                pendingReportsReady = true;
                renderPendingReports(pendingReportItems);
            } catch (error) {
                if (current()) renderPendingReports(pendingReportItems, true);
            }
        })();
        pendingReportsRead = read;
        const release = () => { if (pendingReportsRead === read) pendingReportsRead = null; };
        read.then(release, release);
        return read;
    }
    window.BreteuilLessonReports = { open, refreshPending: refreshPendingReports };
    const initialize = () => {
        const primes = document.body.dataset.instructorPage === 'primes';
        if (!primes) { ensureStyles(); enhanceStudentModal(); }
        if (document.body.classList.contains('instructor-app')) {
            const wake = () => { if (!document.hidden) refreshPendingReports(); };
            const poll = () => setTimeout(() => { wake(); poll(); }, 60000);
            document.addEventListener('visibilitychange', wake);
            window.addEventListener?.('auth-session-ready', wake);
            document.addEventListener('pack-finish-report-updated', event => {
                if (event.detail?.transferred) refreshPendingReports({ invalidate: true });
            });
            wake(); poll();
        } else refreshPendingReports();
        if (primes) return;
        const slotId = new URLSearchParams(location.search).get('bilanSlot');
        if (SLOT_ID.test(slotId || '')) open({slotId});
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(initialize, 100), { once: true });
    else setTimeout(initialize, 100);
})();

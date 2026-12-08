(() => {
    'use strict';

    const endpoint = '/.netlify/functions/admin-student-competencies';
    const dialog = document.getElementById('adminStudentCompetenciesDialog');
    if (!dialog) return;

    const form = dialog.querySelector('form');
    const studentName = dialog.querySelector('[data-ac-student]');
    const content = dialog.querySelector('[data-ac-content]');
    const closeButton = dialog.querySelector('[data-ac-close]');
    const retry = dialog.querySelector('[data-ac-retry]');
    const save = dialog.querySelector('button[type="submit"]');
    const feedback = dialog.querySelector('[data-ac-feedback]');
    const token = () => window.authSession?.getToken?.();
    let active;

    function setFeedback(message, error = false) {
        feedback.textContent = message;
        feedback.toggleAttribute('data-error', error);
    }

    function isCurrent(state) {
        return dialog.open && active === state && state.token === token() && state.isCurrent();
    }

    async function request(state, body) {
        const url = body ? endpoint : `${endpoint}?${new URLSearchParams(state.student)}`;
        const options = { headers: { Authorization: `Bearer ${state.token}` }, cache: 'no-store' };
        if (body) {
            options.method = 'POST';
            options.headers['Content-Type'] = 'application/json';
            options.body = JSON.stringify(body);
        }
        const response = await fetch(url, options);
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload.ok !== true) throw Object.assign(new Error('REQUEST_FAILED'), { status: response.status, code: payload.error });
        return payload;
    }

    function render(state, payload) {
        if (!Array.isArray(payload.groups) || !payload.student_id || !Number.isSafeInteger(payload.revision)) throw new Error('INVALID_COMPETENCIES');
        state.revision = payload.revision;
        state.studentId = String(payload.student_id);
        state.levels = new Map();
        content.replaceChildren();
        const instruction = document.createElement('p');
        instruction.textContent = 'Modifie les thèmes que tu souhaites évaluer. Les autres niveaux sont conservés.';
        content.append(instruction);
        for (const [index, group] of payload.groups.entries()) {
            const details = document.createElement('details');
            details.className = 'ap-course-details';
            details.open = index === 0;
            const heading = document.createElement('summary');
            heading.textContent = group.title;
            details.append(heading);
            for (const objective of group.objectives) {
                const row = document.createElement('label');
                row.className = 'ap-competencies-row';
                const label = document.createElement('span');
                label.textContent = objective.title;
                const select = document.createElement('select');
                select.dataset.theme = objective.id;
                const level = [1, 3].includes(Number(objective.level)) ? String(objective.level) : '';
                state.levels.set(objective.id, level);
                const levels = level ? [['1', 'En cours d’acquisition'], ['3', 'Acquis']]
                    : [['', 'À évaluer'], ['1', 'En cours d’acquisition'], ['3', 'Acquis']];
                for (const [value, text] of levels) {
                    const option = document.createElement('option');
                    option.value = value;
                    option.textContent = text;
                    option.selected = value === level;
                    select.append(option);
                }
                row.append(label, select);
                details.append(row);
            }
            content.append(details);
        }
        save.disabled = true;
    }

    async function load(state) {
        retry.hidden = true;
        save.disabled = true;
        state.levels = null;
        content.replaceChildren();
        setFeedback('Chargement des thèmes…');
        try {
            const data = await request(state);
            if (!isCurrent(state)) return;
            render(state, data);
            setFeedback('');
        } catch (error) {
            if (!isCurrent(state)) return;
            const message = error.status === 404 ? 'Fiche élève introuvable.'
                : error.code === 'COMPETENCY_REVIEW_NOT_AVAILABLE' ? 'L’évaluation hors séance sera disponible après la mise à jour de la base.'
                    : 'Les thèmes sont temporairement indisponibles.';
            setFeedback(message, true);
            retry.hidden = error.status === 404;
        }
    }

    function changedLevels(state) {
        return [...content.querySelectorAll('[data-theme]')].flatMap(select => {
            if (!['1', '3'].includes(select.value) || select.value === state.levels.get(select.dataset.theme)) return [];
            return [[select.dataset.theme, Number(select.value)]];
        });
    }

    function open(student, { isCurrent: profileIsCurrent, onSaved } = {}) {
        const sessionToken = token();
        if (!sessionToken || typeof dialog.showModal !== 'function') return;
        const state = {
            token: sessionToken,
            student: student.id ? { student_id: String(student.id) } : { email: student.email },
            isCurrent: profileIsCurrent || (() => true), onSaved, saving: false
        };
        active = state;
        studentName.textContent = [student.prenom, student.nom].filter(Boolean).join(' ');
        if (!dialog.open) dialog.showModal();
        void load(state);
    }

    dialog.addEventListener('close', () => { if (!dialog.open) active = null; });
    dialog.addEventListener('cancel', event => { if (active?.saving) event.preventDefault(); });
    closeButton.addEventListener('click', () => { if (!active?.saving) dialog.close(); });
    retry.addEventListener('click', () => { if (active && isCurrent(active)) void load(active); });
    form.addEventListener('change', () => {
        if (active?.levels && !active.saving) save.disabled = !changedLevels(active).length;
    });
    form.addEventListener('submit', async event => {
        event.preventDefault();
        const state = active;
        if (!state?.levels || state.saving || !isCurrent(state)) return;
        const changes = changedLevels(state);
        if (!changes.length) return;
        state.saving = true;
        save.disabled = true;
        closeButton.disabled = true;
        content.querySelectorAll('select').forEach(select => { select.disabled = true; });
        setFeedback('Enregistrement en cours…');
        try {
            const data = await request(state, { student_id: state.studentId, expected_version: state.revision, assessments: Object.fromEntries(changes) });
            if (!isCurrent(state)) return;
            if (Array.isArray(data.groups)) {
                render(state, data);
                setFeedback('Évaluations enregistrées.');
            } else {
                state.levels = null;
                retry.hidden = false;
                setFeedback('Évaluations enregistrées. Recharge les thèmes pour continuer.');
            }
            Promise.resolve().then(() => state.onSaved?.()).catch(error => console.warn('Évaluations enregistrées, actualisation de la fiche:', error));
        } catch (error) {
            if (!isCurrent(state)) return;
            const conflict = error.status === 409;
            setFeedback(conflict ? 'Ces niveaux ont changé. Recharge les thèmes avant de modifier le bilan.' : 'Les évaluations n’ont pas pu être enregistrées. Réessaie.', true);
            retry.hidden = !conflict;
            if (conflict) state.levels = null;
        } finally {
            state.saving = false;
            if (active === state) {
                closeButton.disabled = false;
                content.querySelectorAll('select').forEach(select => { select.disabled = !state.levels; });
                save.disabled = !state.levels || !changedLevels(state).length;
            }
        }
    });

    window.BreteuilAdminStudentCompetencies = { open };
})();

(function (root) {
    'use strict';
    const mounted = new WeakMap();
    const endpoint = '/.netlify/functions/funded-training-evidence';
    const errors = {
        AUTH_REQUIRED: 'Reconnecte-toi pour enregistrer la réalisation du cours.',
        FORBIDDEN: 'Ce cours dépend d’un autre moniteur.',
        FUNDED_LESSON_NOT_ENDED: 'Tu pourras confirmer la séance après la fin du créneau.',
        FUNDED_LESSON_MARKED_ABSENT: 'Le planning indique une absence. Vérifie sa présence avant de confirmer des minutes.',
        FUNDED_LESSON_ALREADY_ASSESSED: 'Un bilan publié confirme cette séance. Vérifie le bilan avant d’enregistrer une absence.',
        FUNDED_CASE_REQUIRED: 'Sélectionne le dossier de financement associé à ce cours.',
        FUNDED_CASE_NOT_FOUND: 'La date de ce cours est hors de la période couverte.',
        FUNDED_EVIDENCE_LOCKED: 'La validation est déjà enregistrée. Elle peut être corrigée en gestion avant la préparation de la facture.',
        FUNDED_EVIDENCE_CONFLICT: 'Une preuve existe déjà pour ce cours. Actualise le planning.',
        INVALID_FUNDED_EVIDENCE: 'Indique la présence et les minutes de conduite réellement effectuées.'
    };

    function mount(host, lesson, options = {}) {
        const reservationId = lesson.reservationId || '';
        const slotId = lesson.slotId || '';
        if (!host || (!reservationId && !slotId)) return null;
        mounted.get(host)?.destroy();

        const section = root.document.createElement('section');
        section.className = 'la-control funded-lesson-evidence';
        section.hidden = true;
        section.setAttribute('aria-label', 'Séance financée');
        const getHeaders = options.getHeaders || (() => ({ Authorization: `Bearer ${root.authSession?.getToken?.() || ''}` }));
        const checkedAuthority = getHeaders().Authorization || getHeaders().authorization;
        let destroyed = false;
        let generation = 0;
        let pending = false;
        let state;
        const current = () => !destroyed && host.isConnected && host.contains(section) &&
            mounted.get(host) === controller && (getHeaders().Authorization || getHeaders().authorization) === checkedAuthority &&
            options.isCurrent?.() !== false;
        const create = (tag, content, parent = section) => {
            const element = root.document.createElement(tag);
            if (content) element.textContent = content;
            parent.appendChild(element);
            return element;
        };
        async function send(init) {
            const query = init ? '' : `?${new URLSearchParams({ reservationId, slotId })}`;
            const result = await root.fetch(endpoint + query, {
                cache: 'no-store', headers: { ...getHeaders(), ...(init ? { 'Content-Type': 'application/json' } : {}) },
                ...(init ? { method: 'POST', body: JSON.stringify(init) } : {})
            });
            const payload = await result.json();
            if (!result.ok || !payload.ok) throw new Error(payload.error || 'FUNDED_EVIDENCE_UNAVAILABLE');
            return payload;
        }
        function row(label, control, parent) {
            const wrapper = create('label', '', parent);
            create('span', label, wrapper);
            wrapper.appendChild(control);
            return wrapper;
        }
        function select(items, value) {
            const control = root.document.createElement('select');
            for (const [id, label] of items) {
                const option = create('option', label, control);
                option.value = id;
                if (id === value) option.selected = true;
            }
            return control;
        }
        function render(message = '') {
            if (!current()) return;
            section.hidden = !state?.funded;
            section.replaceChildren();
            if (!state?.funded) return;
            create('strong', 'Séance financée · conduite', section).className = 'la-status';
            const recorded = state.evidence;
            if (recorded) {
                const details = recorded.attendance === 'absent' ? 'Absence enregistrée · 0 min' : `Présence confirmée · ${recorded.duration_minutes} min`;
                create('p', details, section).className = 'la-detail';
            }
            if (!state.ready || state.locked) {
                if (!state.ready) create('p', 'Validation disponible à la fin du créneau.', section).className = 'la-detail';
                return;
            }
            const form = create('form', '');
            form.className = 'funded-lesson-evidence-form';
            const choices = state.case_options || [];
            const caseSelect = choices.length > 1 && !recorded ? select([['', 'Choisir le dossier'], ...choices.map(item => [item.id, item.reference || item.id])], state.case_id || '') : null;
            if (caseSelect) {
                caseSelect.required = true;
                row('Dossier de financement', caseSelect, form);
            }
            const attendance = select(state.marked_absent ? [['absent', 'Absent']] : [['present', 'Présent'], ['absent', 'Absent']],
                state.marked_absent ? 'absent' : recorded?.attendance || 'present');
            row('Présence', attendance, form);
            const minutes = root.document.createElement('input');
            minutes.type = 'number';
            minutes.min = '1';
            minutes.max = '1440';
            minutes.step = '1';
            minutes.inputMode = 'numeric';
            if (recorded?.attendance === 'present') minutes.value = recorded.duration_minutes;
            const duration = row('Minutes en voiture', minutes, form);
            function updateDuration() {
                duration.hidden = attendance.value === 'absent';
                minutes.required = !duration.hidden;
                minutes.disabled = duration.hidden;
            }
            attendance.addEventListener('change', updateDuration);
            updateDuration();
            const button = create('button', recorded ? 'Enregistrer la correction' : 'Valider la séance', form);
            button.className = 'la-button';
            const feedback = create('p', message, form);
            feedback.className = 'la-feedback';
            feedback.setAttribute('role', 'status');
            feedback.setAttribute('aria-live', 'polite');
            form.addEventListener('submit', async event => {
                event.preventDefault();
                if (!current() || pending) return;
                pending = true;
                button.disabled = true;
                feedback.textContent = 'Enregistrement…';
                const version = ++generation;
                try {
                    const payload = await send({ case_id: caseSelect?.value || state.case_id, delivery_mode: 'driving',
                        reservation_id: state.reservation_id, slot_id: state.slot_id, attendance: attendance.value,
                        duration_minutes: attendance.value === 'absent' ? 0 : Number(minutes.value) });
                    if (!current() || generation !== version) return;
                    state = { ...state, case_id: payload.case_id, evidence: payload.evidence, locked: options.canCorrect !== true };
                    render();
                } catch (error) {
                    if (!current() || generation !== version) return;
                    feedback.setAttribute('role', 'alert');
                    feedback.textContent = errors[error.message] || 'La séance n’a pas pu être enregistrée. Réessaie.';
                } finally {
                    pending = false;
                    button.disabled = false;
                }
            });
        }
        async function refresh() {
            if (pending) return;
            const version = ++generation;
            try {
                const payload = await send();
                if (!current() || generation !== version) return;
                state = payload;
                render();
            } catch (error) {
                if (!current() || generation !== version || !state?.funded) return;
                render(errors[error.message] || 'Impossible de relire la séance. Actualise le planning.');
            }
        }
        const controller = {
            refresh,
            destroy() {
                destroyed = true;
                section.remove();
                if (mounted.get(host) === controller) mounted.delete(host);
            }
        };
        mounted.set(host, controller);
        host.appendChild(section);
        void refresh();
        return controller;
    }

    root.BreteuilFundedTrainingEvidence = { mount };
})(window);

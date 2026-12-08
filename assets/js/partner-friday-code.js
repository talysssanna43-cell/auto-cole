(() => {
    'use strict';

    const root = document.getElementById('partnerFridayCode');
    if (!root || document.body.dataset.partnerView !== 'partner') return;

    const endpoint = '/.netlify/functions/friday-code-sessions';
    const preview = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
        && new URLSearchParams(location.search).get('apercu') === '1';
    const isoDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
    const dateLabel = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'full' });
    const resolve = selector => root.querySelector(selector);
    const buttons = [...root.querySelectorAll('[data-pfc-week-offset]')];
    const title = resolve('[data-pfc-date]');
    const status = resolve('[data-pfc-status]');
    const reload = resolve('[data-pfc-reload]');
    const content = resolve('[data-pfc-content]');
    const sessions = resolve('[data-pfc-sessions]');
    const list = resolve('[data-pfc-list]');
    const form = resolve('[data-pfc-form]');
    const formTitle = resolve('#pfcFormTitle');
    const search = resolve('#pfcSearch');
    const suggestions = resolve('#pfcSuggestions');
    const searchStatus = resolve('[data-pfc-search-status]');
    const createProfile = resolve('[data-pfc-create]');
    const preferredHour = resolve('[name="preferred_hour"]');
    const certainty = resolve('[name="certainty"]');
    const submit = resolve('[data-pfc-submit]');
    const cancel = resolve('[data-pfc-cancel]');
    const refresh = resolve('[data-pfc-refresh]');
    const knownHours = [14, 15, 16];

    let token = '', selected = null, editing = null, busy = false, loading = false;
    let loadRevision = 0, searchRevision = 0, searchTimer, shownWeek;

    function addDays(day, offset) {
        const date = new Date(day + 'T12:00:00Z');
        date.setUTCDate(date.getUTCDate() + offset);
        return date.toISOString().slice(0, 10);
    }

    const today = isoDate.format(new Date());
    const nextFriday = addDays(today, (5 - new Date(today + 'T12:00:00Z').getUTCDay() + 7) % 7);
    let week = nextFriday;

    const hoursText = hour => `${hour} h – ${hour + 1} h`;
    const fullName = candidate => [candidate.first_name, candidate.last_name].filter(Boolean).join(' ');
    const normalizeName = value => String(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const demoCandidate = { id: 'friday-demo-alex', identity_kind: 'candidate', first_name: 'Alex', last_name: 'Exemple' };
    const demoPeople = [demoCandidate, { id: 'friday-demo-camille', identity_kind: 'candidate', first_name: 'Camille', last_name: 'Fictif' }];
    const demoWeeks = new Map([[nextFriday, [{
        ...demoCandidate, candidate_id: demoCandidate.id, id: 'friday-demo-request', preferred_hour: 15,
        certainty: 'sure', assigned_hour: 15, status: 'assigned'
    }]]]);

    function node(tag, text, className) {
        const element = document.createElement(tag);
        if (text) element.textContent = text;
        if (className) element.className = className;
        return element;
    }

    function setStatus(message = '', error = false) {
        status.textContent = message;
        status.classList.toggle('pp-error', error);
    }

    function errorText(error) {
        const code = error?.message || '';
        if (code === 'AUTH_REQUIRED') return 'Votre session a expiré. Reconnectez-vous à votre espace partenaire.';
        if (/INSTALL|MIGRATION/.test(code)) return 'La formation du vendredi sera disponible après la mise à jour de la base.';
        if (/ALREADY|DUPLICATE/.test(code)) return 'Ce candidat figure déjà dans la liste de ce vendredi.';
        if (/CANDIDATE.*NOT_FOUND/.test(code)) return 'Profil introuvable. Recherchez le candidat à nouveau.';
        return 'L’opération n’a pas pu être confirmée. Réessayez.';
    }

    function demonstration(query, body) {
        if (query.search) {
            const terms = normalizeName(query.search).split(/\s+/);
            return { ok: true, candidates: demoPeople.filter(person => terms.every(term => normalizeName(fullName(person)).includes(term))) };
        }
        const selectedWeek = body?.week || query.week;
        const items = demoWeeks.get(selectedWeek) || [];
        if (body) {
            if (body.action === 'remove') {
                demoWeeks.set(selectedWeek, items.filter(item => item.id !== body.id));
            } else if (body.action === 'update') {
                const item = items.find(row => row.id === body.id);
                if (!item) throw new Error('CODE_REQUEST_NOT_FOUND');
                Object.assign(item, { preferred_hour: body.preferred_hour, certainty: body.certainty });
            } else {
                const person = demoPeople.find(row => row.id === body.candidate_id);
                if (!person) throw new Error('CANDIDATE_NOT_FOUND');
                const item = items.find(row => row.candidate_id === person.id);
                if (item) Object.assign(item, { preferred_hour: body.preferred_hour, certainty: body.certainty });
                else items.push({ ...person, id: body.candidate_id, candidate_id: body.candidate_id,
                    preferred_hour: body.preferred_hour, certainty: body.certainty, status: 'pending', assigned_hour: null });
                demoWeeks.set(selectedWeek, items);
            }
            return { ok: true };
        }
        return { ok: true, requests: items, sessions: selectedWeek === nextFriday ? [14, 15].map(hour => ({
            hour, opened: true, count: items.filter(item => item.assigned_hour === hour).length
        })) : [] };
    }

    async function request(query = {}, body) {
        if (preview) return demonstration(query, body);
        if (!token || window.authSession?.getToken?.() !== token) throw new Error('AUTH_REQUIRED');
        const suffix = body ? '' : '?' + new URLSearchParams(query);
        const response = await fetch(endpoint + suffix, {
            method: body ? 'POST' : 'GET', cache: 'no-store',
            headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        if (window.authSession?.getToken?.() !== token || [401, 403].includes(response.status)) throw new Error('AUTH_REQUIRED');
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok) throw new Error(result?.error || 'FRIDAY_CODE_UNAVAILABLE');
        return result;
    }

    function clearSuggestions(message = '') {
        searchRevision += 1;
        clearTimeout(searchTimer);
        suggestions.replaceChildren();
        searchStatus.textContent = message;
    }

    function selectCandidate(candidate, focus = false) {
        selected = candidate;
        search.value = fullName(candidate);
        clearSuggestions();
        if (focus) preferredHour.focus();
    }

    function scheduleSearch() {
        selected = null;
        clearSuggestions();
        const query = search.value.trim();
        if (query.length < 2) return;
        const revision = searchRevision;
        searchTimer = setTimeout(async () => {
            searchStatus.textContent = 'Recherche des candidats…';
            try {
                const data = await request({ search: query });
                if (revision !== searchRevision) return;
                const matches = data.candidates || [];
                searchStatus.textContent = matches.length ? '' : 'Aucun candidat trouvé. Vous pouvez créer un profil.';
                suggestions.replaceChildren(...matches.map(candidate => {
                    const row = node('li');
                    const option = node('button', fullName(candidate), 'pp-secondary');
                    option.type = 'button';
                    if (candidate.phone) option.append(node('small', candidate.phone));
                    option.addEventListener('click', () => selectCandidate(candidate, true));
                    row.append(option);
                    return row;
                }));
            } catch (error) {
                if (revision === searchRevision) searchStatus.textContent = errorText(error);
            }
        }, 220);
    }

    function resetForm(row = null) {
        editing = row;
        selected = null;
        search.value = row ? fullName(row) : '';
        preferredHour.value = row?.preferred_hour ? String(row.preferred_hour) : '';
        certainty.value = row?.certainty || '';
        createProfile.hidden = Boolean(row);
        cancel.hidden = !row;
        formTitle.textContent = row ? 'Modifier la demande' : 'Ajouter un candidat';
        submit.textContent = row ? 'Enregistrer la modification' : 'Envoyer la demande';
        clearSuggestions();
        syncControls();
    }

    function syncControls() {
        const locked = busy || loading;
        for (const control of [preferredHour, certainty, submit, cancel, createProfile, reload, refresh, ...buttons]) control.disabled = locked;
        search.disabled = locked || Boolean(editing);
        for (const control of list.querySelectorAll('button')) control.disabled = locked;
    }

    function renderSessions(items) {
        const open = items.filter(item => item.opened && knownHours.includes(item.hour));
        if (!open.length) {
            sessions.replaceChildren(node('p', 'L’agence ouvrira les créneaux après avoir reçu les demandes.'));
            return;
        }
        sessions.replaceChildren(...open.map(item => {
            const card = node('div', null, 'pfc-slot');
            const remaining = Math.max(0, 10 - (item.count || 0));
            card.append(node('strong', hoursText(item.hour)), node('small', remaining
                ? `${remaining} place${remaining > 1 ? 's' : ''} restante${remaining > 1 ? 's' : ''}` : 'Complet'));
            return card;
        }));
    }

    function value(label, text) {
        const container = node('div');
        container.append(node('small', label), node('strong', text));
        return container;
    }

    function renderRequests(items) {
        if (!items.length) {
            list.replaceChildren(node('p', 'Aucun candidat sur la liste de ce vendredi.'));
            return;
        }
        const rows = node('ul', null, 'pfc-rows');
        for (const row of items) {
            const item = node('li', null, 'pfc-row');
            const identity = node('div');
            identity.append(node('strong', fullName(row)), node('small', row.phone));
            const isAssigned = row.status === 'assigned' && knownHours.includes(row.assigned_hour);
            const assignment = isAssigned ? hoursText(row.assigned_hour)
                : row.status === 'waiting' ? 'Sur liste d’attente' : 'En attente d’affectation';
            const state = value(isAssigned ? 'Créneau attribué' : 'Statut', assignment);
            state.className = `pp-status${isAssigned ? '' : ' pending'}`;
            const actions = node('div', null, 'pfc-actions');
            const edit = node('button', 'Modifier', 'pp-secondary');
            const remove = node('button', 'Annuler la demande', 'pp-secondary');
            edit.type = remove.type = 'button';
            edit.setAttribute('aria-label', `Modifier la demande de ${fullName(row)}`);
            remove.setAttribute('aria-label', `Annuler la participation de ${fullName(row)} au code du vendredi`);
            edit.addEventListener('click', () => {
                resetForm(row);
                preferredHour.focus();
            });
            remove.addEventListener('click', () => {
                if (!window.confirm(`Annuler la demande de participation de ${fullName(row)} ?`)) return;
                void mutate({ action: 'remove', id: row.id }, 'Participation annulée.');
            });
            actions.append(edit, remove);
            if (/^\/code-vendredi\.html#[a-f0-9.-]+\.[A-Za-z0-9_-]+$/i.test(row.student_link || '')) {
                const link = node('a', 'Lien privé pour l’élève', 'pp-secondary');
                link.href = row.student_link;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                actions.append(link);
            }
            item.append(identity, value('Créneau souhaité', knownHours.includes(row.preferred_hour) ? hoursText(row.preferred_hour) : '—'),
                value('Présence', row.certainty === 'sure' ? 'Sûr à 100 %' : 'À confirmer'), state, actions);
            rows.append(item);
        }
        list.replaceChildren(rows);
    }

    async function load(message = '') {
        const revision = ++loadRevision;
        title.textContent = dateLabel.format(new Date(week + 'T12:00:00Z'));
        loading = true;
        reload.hidden = true;
        syncControls();
        setStatus('Chargement de la liste…');
        try {
            const result = await request({ week });
            if (revision !== loadRevision) return;
            renderSessions(result.sessions || []);
            renderRequests(result.requests || []);
            shownWeek = week;
            content.hidden = false;
            setStatus(message);
        } catch (error) {
            if (revision !== loadRevision) return;
            content.hidden = shownWeek !== week;
            reload.hidden = false;
            setStatus([message, errorText(error)].filter(Boolean).join(' '), true);
        } finally {
            if (revision === loadRevision) {
                loading = false;
                syncControls();
            }
        }
    }

    async function mutate(body, success) {
        if (busy || loading) return;
        busy = true;
        syncControls();
        setStatus('Enregistrement…');
        try {
            await request({}, { ...body, week });
            if (body.action !== 'remove' || editing?.id === body.id) resetForm();
            await load(success);
        } catch (error) {
            setStatus(errorText(error), true);
        } finally {
            busy = false;
            syncControls();
        }
    }

    function readForm(event) {
        event.preventDefault();
        if (busy || loading) return;
        if (!editing && !selected) {
            setStatus('Sélectionnez un candidat dans les résultats de recherche.', true);
            search.focus();
            return;
        }
        const preferred = Number(preferredHour.value);
        if (!knownHours.includes(preferred) || !['sure', 'to_confirm'].includes(certainty.value)) return;
        if (editing) void mutate({ action: 'update', id: editing.id, preferred_hour: preferred, certainty: certainty.value }, 'Demande modifiée.');
        else void mutate({ action: 'request', candidate_id: selected.id, identity_kind: selected.identity_kind,
            preferred_hour: preferred, certainty: certainty.value }, 'Demande transmise à l’agence.');
    }

    async function mount() {
        if (!preview) {
            const user = await window.authSession?.requireRole?.(['partner']);
            if (user?.role !== 'partner') return;
            token = window.authSession?.getToken?.() || '';
            if (!token) return;
        }
        root.hidden = false;
        search.addEventListener('input', scheduleSearch);
        form.addEventListener('submit', readForm);
        cancel.addEventListener('click', () => resetForm());
        reload.addEventListener('click', () => void load());
        refresh.addEventListener('click', () => void load());
        document.addEventListener('visibilitychange', () => {
            if (!preview && !document.hidden && !busy && !loading) void load();
        });
        createProfile.addEventListener('click', () => {
            if (window.BreteuilPartnerCandidateSubmissions?.open) {
                void window.BreteuilPartnerCandidateSubmissions.open({ formation: 'code' });
            }
        });
        window.addEventListener('partner-candidate-submitted', event => {
            const profile = event.detail;
            if (profile?.context !== 'friday-code' || !profile.submissionId) return;
            const candidate = { id: profile.candidateId || profile.submissionId,
                identity_kind: profile.candidateId ? 'candidate' : 'submission', first_name: profile.displayName };
            if (preview) demoPeople.push(candidate);
            if (!editing) {
                selectCandidate(candidate);
                setStatus('Profil envoyé. Choisissez son créneau préféré et indiquez si sa présence est confirmée.');
            }
        });
        for (const button of buttons) button.addEventListener('click', () => {
            if (busy || loading) return;
            week = addDays(week, Number(button.dataset.pfcWeekOffset));
            content.hidden = true;
            resetForm();
            void load();
        });
        await load();
    }

    void mount().catch(() => {});
})();

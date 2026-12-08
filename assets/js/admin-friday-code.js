(() => {
    'use strict';

    const byId = id => document.getElementById(id);
    const panel = byId('code-du-vendredi');
    if (!panel || document.body.dataset.partnerView !== 'admin') return;

    const endpoint = '/.netlify/functions/friday-code-sessions';
    const hours = [14, 15, 16];
    const capacity = 10;
    const formatDay = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'full' });
    const parisDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', dateStyle: 'short' });
    const hourLabel = hour => hour + ' h – ' + (hour + 1) + ' h';
    const fullName = row => [row.first_name, row.last_name].filter(Boolean).join(' ');
    const genres = { homme: 'Homme', femme: 'Femme', autre: 'Autre' };
    const demo = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
        && new URLSearchParams(location.search).get('apercu') === '1';
    const dateInput = byId('adminFridayDate');
    const navigation = ['adminFridayPrevious', 'adminFridayDate', 'adminFridayNext', 'adminFridayReload'].map(byId);
    const add = byId('adminFridayAdd');
    const addForm = byId('adminFridayAddForm');
    const search = byId('adminFridaySearch');
    const searchResults = byId('adminFridaySearchResults');
    const searchFeedback = byId('adminFridaySearchFeedback');
    const addSubmit = byId('adminFridayAddSubmit');
    const addHour = byId('adminFridayAddHour');
    const saveHours = byId('adminFridaySaveHours');
    const feedback = byId('adminFridayFeedback');
    const requests = byId('adminFridayRequests');
    const errors = {
        AUTH_REQUIRED: 'Votre session a expiré. Reconnectez-vous.',
        INVALID_FRIDAY_CODE_WEEK: 'Choisissez une date qui tombe un vendredi.',
        FRIDAY_CODE_SESSION_FULL: 'Ce créneau a déjà dix participants. Choisissez un autre horaire ou la liste d’attente.',
        FRIDAY_CODE_SESSION_CLOSED: 'Ouvrez ce créneau avant d’y affecter un élève.',
        FRIDAY_CODE_SESSION_OCCUPIED: 'Déplacez les élèves de ce créneau avant de le fermer.',
        FRIDAY_CODE_DUPLICATE_REQUEST: 'Cet élève est déjà dans la liste de ce vendredi.',
        FRIDAY_CODE_REQUEST_NOT_FOUND: 'Cette demande a été retirée. Actualisez la liste.',
        FRIDAY_CODE_CANDIDATE_NOT_FOUND: 'Ce candidat n’est plus disponible dans le portail.',
        FRIDAY_CODE_MIGRATION_REQUIRED: 'Les demandes seront disponibles après la mise à jour de la base.'
    };
    let token;
    let snapshot;
    let selectedWeek = '';
    let selectedStudent = null;
    let loadVersion = 0;
    let searchVersion = 0;
    let timer;
    let busy = false;
    let reading = false;

    function element(tag, value, className) {
        const node = document.createElement(tag);
        if (value) node.textContent = value;
        if (className) node.className = className;
        return node;
    }

    function message(node, value = '', error = false) {
        node.textContent = value;
        node.hidden = !value;
        node.classList.toggle('pp-error', error);
    }

    function dateObject(value) {
        return new Date(value + 'T12:00:00Z');
    }

    function shiftWeek(value, number) {
        const date = dateObject(value);
        date.setUTCDate(date.getUTCDate() + 7 * number);
        return date.toISOString().slice(0, 10);
    }

    function demoWeek() {
        const date = dateObject(parisDate.format(new Date()));
        date.setUTCDate(date.getUTCDate() + (12 - date.getUTCDay()) % 7);
        return date.toISOString().slice(0, 10);
    }

    function example(week) {
        return {
            week: week || demoWeek(),
            sessions: [{ hour: 14, opened: true, count: 1 }, { hour: 15, opened: true, count: 0 }, { hour: 16, opened: false, count: 0 }],
            requests: [
                { id: 'preview-1', first_name: 'Camille', last_name: 'Exemple', phone: '06 00 00 00 01', certainty: 'sure', preferred_hour: 14, assigned_hour: 14, status: 'assigned', organization_name: 'Organisme Horizon (fictif)' },
                { id: 'preview-2', first_name: 'Samir', last_name: 'Exemple', phone: '06 00 00 00 02', certainty: 'to_confirm', preferred_hour: 15, status: 'pending', organization_name: 'Organisme Horizon (fictif)' },
                { id: 'preview-3', first_name: 'Lina', last_name: 'Exemple', phone: '06 00 00 00 03', certainty: 'sure', preferred_hour: 16, status: 'waiting' }
            ],
            totals: { requested: 3, sure: 2, assigned: 1, pending: 1, waiting: 1, suggested_sessions: 1, overflow: 0 }
        };
    }

    async function request(filters = {}, payload) {
        if (!token || window.authSession?.getToken?.() !== token) throw Error('AUTH_REQUIRED');
        const query = new URLSearchParams(filters).toString();
        const result = await fetch(endpoint + (query ? '?' + query : ''), {
            method: payload ? 'POST' : 'GET',
            cache: 'no-store',
            headers: { Authorization: 'Bearer ' + token, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
            ...(payload ? { body: JSON.stringify(payload) } : {})
        });
        const response = await result.json().catch(() => ({}));
        if (window.authSession?.getToken?.() !== token) throw Error('AUTH_REQUIRED');
        if (!result.ok || !response.ok) throw Error(response.error || 'FRIDAY_CODE_UNAVAILABLE');
        return response;
    }

    function openedHours() {
        return [...byId('adminFridayHours').querySelectorAll('input')].filter(field => field.checked)
            .map(field => Number(field.value));
    }

    function hoursChanged() {
        if (!snapshot) return false;
        return openedHours().join(',') !== snapshot.sessions.filter(slot => slot.opened).map(slot => slot.hour).join(',');
    }

    function renderTotals() {
        const totals = snapshot.totals;
        const figures = [
            ['Demandes reçues', totals.requested],
            ['Présences sûres', totals.sure],
            ['Élèves affectés', totals.assigned],
            ['Liste d’attente', totals.waiting],
            ['Séances à prévoir', totals.suggested_sessions]
        ];
        byId('adminFridayTotals').replaceChildren(...figures.map(([label, count]) => {
            const block = element('div');
            block.append(element('dt', label), element('dd', String(count)));
            return block;
        }));
        const badge = byId('adminFridayBadge');
        const pending = Math.max(0, totals.requested - totals.assigned);
        badge.textContent = String(pending);
        badge.hidden = !pending;
        const navLink = byId('adminFridayLink');
        if (pending) navLink.setAttribute('aria-label', 'Code du vendredi, ' + pending + ' à répartir');
        else navLink.removeAttribute('aria-label');
        const overflow = totals.overflow || Math.max(0, totals.requested - capacity * hours.length);
        message(byId('adminFridayOverflow'), overflow ? overflow + (overflow === 1
            ? ' personne au-delà des 30 places du vendredi.' : ' personnes au-delà des 30 places du vendredi.') : '');
    }

    function renderSessions() {
        const cards = snapshot.sessions.map(slot => {
            const card = element('div', null, 'fc-slot');
            card.dataset.opened = String(slot.opened);
            const count = slot.count + ' / ' + capacity + ' places';
            const label = element('label', null, 'fc-slot-toggle');
            const field = element('input');
            field.type = 'checkbox';
            field.value = String(slot.hour);
            field.defaultChecked = field.checked = slot.opened;
            field.disabled = demo || slot.count > 0;
            field.addEventListener('change', () => { saveHours.disabled = !hoursChanged(); });
            label.append(field, element('span', slot.opened ? 'Créneau ouvert' : 'Ouvrir ce créneau'));
            const progress = element('progress');
            progress.max = capacity;
            progress.value = slot.count;
            progress.setAttribute('aria-label', hourLabel(slot.hour) + ' – ' + count);
            card.append(element('strong', hourLabel(slot.hour)), element('span', count, 'fc-slot-count'), progress, label);
            return card;
        });
        byId('adminFridayHours').replaceChildren(...cards);
        saveHours.disabled = true;
        addHour.replaceChildren(option('', 'À répartir'), ...sessionOptions(null));
    }

    function option(value, label) {
        const choice = element('option', label);
        choice.value = value;
        return choice;
    }

    function sessionOptions(currentHour) {
        return snapshot.sessions.filter(slot => slot.opened).map(slot => {
            const full = slot.count >= capacity && slot.hour !== currentHour;
            const choice = option(String(slot.hour), hourLabel(slot.hour) + (full ? ' · complet' : ''));
            choice.disabled = full;
            return choice;
        });
    }

    function button(label, type = 'button') {
        const control = element('button', label, 'pp-secondary');
        control.type = type;
        return control;
    }

    function requestRow(row) {
        const person = fullName(row);
        const tr = element('tr');
        tr.dataset.fridayRequest = row.id;
        const role = row.organization_name || 'Ajout par l’agence';
        const identity = element('th');
        identity.scope = 'row';
        identity.append(element('strong', person), element('small', role));
        const description = [row.phone, genres[row.genre]].filter(Boolean).join(' · ');
        if (description) identity.append(element('small', description));
        const preference = element('td', row.preferred_hour == null ? 'Sans préférence' : hourLabel(row.preferred_hour));
        preference.dataset.label = 'Horaire préféré';
        const certainty = element('td');
        certainty.dataset.label = 'Présence';
        certainty.append(element('span', row.certainty === 'sure' ? 'Sûre à 100 %' : 'À confirmer',
            'pp-status' + (row.certainty === 'sure' ? '' : ' pending')));
        const assignment = element('td');
        assignment.dataset.label = 'Affectation';
        const status = row.assigned_hour != null ? hourLabel(row.assigned_hour)
            : row.status === 'waiting' ? 'Liste d’attente' : 'À répartir';
        assignment.append(element('strong', status));
        const actions = element('td', null, 'fc-row-actions');
        const form = element('form', null, 'fc-assign-form');
        const select = element('select');
        select.setAttribute('aria-label', 'Affectation de ' + person);
        select.append(option('', 'Choisir'), ...sessionOptions(row.assigned_hour), option('waiting', 'Liste d’attente'));
        const current = row.assigned_hour != null ? String(row.assigned_hour) : '';
        [...select.options].find(choice => choice.value === current).selected = true;
        select.disabled = demo;
        const place = button('Enregistrer', 'submit');
        place.disabled = true;
        place.setAttribute('aria-label', 'Enregistrer l’affectation de ' + person);
        select.addEventListener('change', () => { place.disabled = !select.value || select.value === current; });
        form.addEventListener('submit', event => {
            event.preventDefault();
            if (select.value && select.value !== current) {
                const hour = select.value === 'waiting' ? null : Number(select.value);
                void write({ action: 'assign', id: row.id, hour }, hour == null
                    ? person + ' figure sur la liste d’attente.' : person + ' est affecté au créneau de ' + hourLabel(hour) + '.');
            }
        });
        const remove = button('Retirer');
        remove.classList.add('fc-remove');
        remove.disabled = demo;
        remove.setAttribute('aria-label', 'Retirer ' + person + ' de cette liste');
        remove.addEventListener('click', () => {
            if (window.confirm('Retirer la demande de ' + person + ' pour ce vendredi ?')) {
                void write({ action: 'remove', id: row.id }, 'La demande a été retirée.');
            }
        });
        form.append(select, place);
        actions.append(form, remove);
        tr.append(identity, preference, certainty, assignment, actions);
        return tr;
    }

    function renderRequests() {
        const filter = byId('adminFridayFilter').value || 'all';
        const subset = snapshot.requests.filter(row => filter === 'all'
            || (filter === 'to_confirm' ? row.certainty === filter : row.status === filter));
        if (!subset.length) {
            requests.replaceChildren(element('p', snapshot.requests.length
                ? 'Aucune demande dans cette sélection.' : 'Aucune demande reçue pour ce vendredi.', 'pp-empty'));
            return;
        }
        const table = element('table', null, 'fc-request-table');
        const headers = element('tr');
        for (const label of ['Élève', 'Horaire préféré', 'Présence', 'Affectation', 'Actions']) {
            const th = element('th', label);
            th.scope = 'col';
            headers.append(th);
        }
        const head = element('thead');
        const body = element('tbody');
        head.append(headers);
        body.append(...subset.map(requestRow));
        table.append(head, body);
        requests.replaceChildren(table);
    }

    function render(result) {
        snapshot = result;
        selectedWeek = dateInput.value = result.week;
        panel.dataset.week = selectedWeek;
        byId('adminFridayDateLabel').textContent = formatDay.format(dateObject(result.week));
        renderTotals();
        renderSessions();
        renderRequests();
        byId('adminFridayContent').hidden = false;
    }

    async function load(week, quiet = false) {
        const current = ++loadVersion;
        reading = true;
        if (!quiet) {
            panel.setAttribute('aria-busy', 'true');
            const weekChanged = week && week !== snapshot?.week;
            if (weekChanged) byId('adminFridayContent').hidden = true;
            message(feedback, 'Chargement des demandes…');
        }
        try {
            const result = demo ? example(week) : await request(week ? { week } : {});
            if (current !== loadVersion) return;
            if (quiet && (busy || hoursChanged() || panel.contains(document.activeElement))) return;
            if (!quiet || JSON.stringify(result) !== JSON.stringify(snapshot)) render(result);
            if (!quiet) message(feedback);
        } catch (error) {
            if (current === loadVersion && !quiet) {
                message(feedback, errors[error.message] || 'La liste est indisponible. Actualisez pour réessayer.', true);
                dateInput.value = selectedWeek;
                byId('adminFridayContent').hidden = !snapshot;
            }
        } finally {
            if (current === loadVersion) {
                reading = false;
                panel.removeAttribute('aria-busy');
            }
        }
    }

    function setBusy(value) {
        busy = value;
        navigation.forEach(control => { control.disabled = value; });
        byId('adminFridayContent').inert = value;
    }

    async function write(payload, success) {
        if (busy || !snapshot || demo) return false;
        const week = snapshot.week;
        loadVersion += 1;
        reading = false;
        panel.removeAttribute('aria-busy');
        setBusy(true);
        message(feedback, 'Enregistrement…');
        try {
            await request({}, { ...payload, week });
        } catch (error) {
            try { render(await request({ week })); } catch {}
            message(feedback, errors[error.message] || 'L’enregistrement n’a pas abouti. Réessayez.', true);
            setBusy(false);
            return false;
        }
        try {
            const result = await request({ week });
            render(result);
            message(feedback, success);
        } catch {
            message(feedback, success + ' Actualisez la liste pour voir la mise à jour.');
        } finally {
            setBusy(false);
        }
        return true;
    }

    function showResults(candidates) {
        searchResults.replaceChildren(...candidates.map(candidate => {
            const text = [fullName(candidate), candidate.phone, candidate.organization_name].filter(Boolean).join(' · ');
            const choice = button(text);
            choice.addEventListener('click', () => {
                selectedStudent = candidate;
                search.value = fullName(candidate);
                searchResults.hidden = true;
                message(searchFeedback, 'Élève sélectionné · ' + text);
                addSubmit.disabled = false;
                byId('adminFridayPreference').focus();
            });
            return choice;
        }));
        searchResults.hidden = !candidates.length;
        message(searchFeedback, candidates.length ? '' : 'Aucun élève trouvé dans le portail.');
    }

    function clearSearch() {
        selectedStudent = null;
        searchResults.hidden = true;
        addSubmit.disabled = true;
        message(searchFeedback);
        clearTimeout(timer);
        return ++searchVersion;
    }

    search.addEventListener('input', () => {
        const version = clearSearch();
        const query = search.value.trim();
        if (query.length < 2 || demo) return;
        timer = setTimeout(async () => {
            try {
                const result = await request({ search: query });
                if (version === searchVersion) showResults(result.candidates);
            } catch (error) {
                if (version === searchVersion) message(searchFeedback, errors[error.message]
                    || 'La recherche est indisponible. Réessayez.', true);
            }
        }, 260);
    });

    addForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (!selectedStudent) return;
        const identity = selectedStudent.identity_kind === 'candidate'
            ? { candidate_id: selectedStudent.id, identity_kind: selectedStudent.identity_kind }
            : { student_id: selectedStudent.id };
        const saved = await write({
            action: 'admin_add', ...identity,
            preferred_hour: Number(byId('adminFridayPreference').value) || null,
            certainty: byId('adminFridayCertainty').value,
            hour: Number(addHour.value) || null
        }, 'L’élève a été ajouté à la liste.');
        if (saved) {
            addForm.reset();
            clearSearch();
            add.open = false;
        }
    });

    byId('adminFridaySessions').addEventListener('submit', event => {
        event.preventDefault();
        if (hoursChanged()) void write({ action: 'set_sessions', hours: openedHours() }, 'Les créneaux ont été mis à jour.');
    });
    byId('adminFridayFilter').addEventListener('change', () => { if (snapshot) renderRequests(); });

    function choose(week) {
        addForm.reset();
        clearSearch();
        void load(week);
    }

    dateInput.addEventListener('change', () => {
        if (dateObject(dateInput.value).getUTCDay() === 5) choose(dateInput.value);
        else {
            dateInput.value = selectedWeek;
            message(feedback, errors.INVALID_FRIDAY_CODE_WEEK, true);
        }
    });
    byId('adminFridayPrevious').addEventListener('click', () => { if (selectedWeek) choose(shiftWeek(selectedWeek, -1)); });
    byId('adminFridayNext').addEventListener('click', () => { if (selectedWeek) choose(shiftWeek(selectedWeek, 1)); });
    byId('adminFridayReload').addEventListener('click', () => { void load(selectedWeek); });

    function refresh() {
        if (!document.hidden && !busy && !reading && !hoursChanged() && !panel.contains(document.activeElement)) {
            void load(selectedWeek, true);
        }
    }

    async function start() {
        if (!demo) {
            const auth = await (window.pageAuthGuard?.requireInitialRole('admin') || window.authSession?.requireRole(['admin']));
            if ((auth?.app_role || auth?.role) !== 'admin') return;
            token = window.authSession?.getToken?.();
        }
        panel.hidden = false;
        if (demo) {
            search.disabled = true;
            add.hidden = true;
        }
        await load();
        if (!demo) {
            document.addEventListener('visibilitychange', refresh);
            window.addEventListener('focus', refresh);
            setInterval(refresh, 45000);
        }
    }

    start().catch(() => {});
})();

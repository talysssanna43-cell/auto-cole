(function () {
    'use strict';

    const hours = [14, 15, 16];
    const day = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: 'Europe/Paris' });
    const clock = hour => `${hour} h 00`;
    const cancelledMessage = 'Ta demande de participation a été annulée.';
    const preview = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
        && new URLSearchParams(location.search).get('apercu') === 'vendredi';

    function friday(week) {
        const parsed = new Date(`${week}T12:00:00Z`);
        return /^\d{4}-\d{2}-\d{2}$/.test(week || '') && parsed.getUTCDay() === 5 && parsed.toISOString().slice(0, 10) === week
            ? parsed : null;
    }

    function showRequest(host, week, request) {
        const parsed = friday(week);
        if (!parsed) return false;
        const { assigned_hour: hour, status } = request;
        const assigned = hours.includes(hour);
        const dateLabel = day.format(parsed);
        const time = host.querySelector('[data-friday-code-time]');
        time.dateTime = assigned ? `${week}T${hour}:00` : week;
        time.textContent = dateLabel.charAt(0).toUpperCase() + dateLabel.slice(1);
        host.querySelector('[data-friday-code-hours]').textContent = assigned ? `De ${clock(hour)} à ${clock(hour + 1)}`
            : status === 'waiting' ? 'Sur liste d’attente' : 'En attente d’affectation par l’agence';
        const address = host.querySelector('[data-friday-code-address]');
        if (address) address.hidden = !assigned;
        return true;
    }

    const privatePage = document.querySelector('[data-friday-code-private]');
    if (privatePage) {
        const ticket = location.hash.slice(1);
        const feedback = privatePage.querySelector('[data-friday-code-feedback]');
        const content = privatePage.querySelector('[data-friday-code-content]');
        const cancel = privatePage.querySelector('[data-friday-code-cancel]');
        const endpoint = '/.netlify/functions/friday-code-assignment';
        const send = body => fetch(endpoint, {
            method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ticket, ...body })
        });
        const markCancelled = () => {
            content.hidden = true;
            feedback.hidden = false;
            feedback.textContent = cancelledMessage;
            feedback.focus();
        };
        cancel.addEventListener('click', async () => {
            if (cancel.disabled || !window.confirm('Annuler ta demande de participation au cours de code ?')) return;
            if (preview) return markCancelled();
            cancel.disabled = true;
            try {
                const result = await send({ action: 'remove' });
                const data = await result.json();
                if (!result.ok || !data.ok || !data.cancelled) throw Error('CANCELLATION_UNAVAILABLE');
                markCancelled();
            } catch (_) {
                feedback.hidden = false;
                feedback.textContent = 'L’annulation n’a pas pu être confirmée. Réessaie dans un instant.';
            } finally {
                cancel.disabled = false;
            }
        });
        if (preview) {
            const sample = new Date();
            sample.setUTCDate(sample.getUTCDate() + (5 - sample.getUTCDay() + 7) % 7);
            showRequest(content, sample.toISOString().slice(0, 10), { assigned_hour: 15 });
            feedback.textContent = 'Aperçu du créneau · données fictives';
            content.hidden = false;
            return;
        }
        async function openAssignment() {
            feedback.hidden = false;
            content.hidden = true;
            if (!ticket) {
                feedback.textContent = 'Ce lien ne permet pas de retrouver un créneau.';
                return;
            }
            try {
                const result = await send();
                if (result.status === 404) {
                    feedback.textContent = 'Ce créneau n’est plus disponible. Demande à ton partenaire de vérifier ton inscription.';
                    return;
                }
                const data = await result.json();
                if (result.ok && data.cancelled) return markCancelled();
                if (!result.ok || !data.ok || !showRequest(content, data.week, data)) throw Error('ASSIGNMENT_UNAVAILABLE');
                feedback.hidden = true;
                content.hidden = false;
            } catch (_) {
                feedback.textContent = 'Le créneau ne peut pas être chargé. Réessaie dans un instant.';
            }
        }
        openAssignment();
        return;
    }

    let activeToken;
    let requests = [];
    let selectedId;
    let feedback = '';
    let lastRead = 0;
    let pending;
    let mutation;
    let readVersion = 0;
    const endpoint = '/.netlify/functions/friday-code-sessions';

    function paint() {
        const host = document.querySelector('[data-friday-code-home]');
        if (!host) return;
        const current = requests.find(row => row.id === selectedId) || requests[0];
        selectedId = current?.id;
        const content = host.querySelector('[data-friday-code-content]');
        const message = host.querySelector('[data-friday-code-feedback]');
        const choice = host.querySelector('[data-friday-code-choice]');
        const picker = host.querySelector('[data-friday-code-picker]');
        const cancel = host.querySelector('[data-friday-code-cancel]');
        if (!current) {
            host.hidden = !feedback;
            content.hidden = true;
        } else {
            content.hidden = !showRequest(content, current.week, current);
            host.hidden = content.hidden && !feedback;
        }
        message.textContent = feedback;
        message.hidden = !feedback;
        cancel.disabled = Boolean(mutation);
        choice.hidden = requests.length < 2;
        if ([...picker.options].map(option => option.value).join() !== requests.map(row => row.id).join()) {
            picker.replaceChildren(...requests.map(row => {
                const option = document.createElement('option');
                option.value = row.id;
                option.textContent = day.format(friday(row.week));
                return option;
            }));
        }
        const selectedOption = [...picker.options].find(option => option.value === selectedId);
        if (selectedOption) selectedOption.selected = true;
    }

    function refresh() {
        if (document.hidden || !document.querySelector('[data-friday-code-home]')) return;
        const token = window.authSession?.getToken?.();
        const user = window.authSession?.getCachedUser?.();
        if (!token || (user?.app_role || user?.role) !== 'student') {
            requests = [];
            feedback = '';
            activeToken = null;
            paint();
            return;
        }
        if (activeToken !== token) {
            requests = [];
            feedback = '';
            lastRead = 0;
            pending = null;
            mutation = null;
            activeToken = token;
        }
        paint();
        if (pending || mutation || Date.now() - lastRead < 45000) return;
        lastRead = Date.now();
        const currentRead = ++readVersion;
        const request = fetch(endpoint, {
            headers: { Authorization: `Bearer ${token}` }, cache: 'no-store'
        }).then(async result => {
            if (!result.ok) return;
            const data = await result.json();
            if (window.authSession?.getToken?.() !== token || !data.ok || currentRead !== readVersion) return;
            requests = Array.isArray(data.requests) ? data.requests.map(row => ({ ...row, week: row.week || data.week }))
                .filter(row => typeof row.id === 'string' && friday(row.week) && ['pending', 'waiting', 'assigned'].includes(row.status)) : [];
            paint();
        }).catch(() => {
            // The refresh on the next visit can recover from a temporary failure.
        }).finally(() => {
            if (pending === request) pending = null;
        });
        pending = request;
    }

    document.addEventListener('change', event => {
        if (!event.target.matches('[data-friday-code-picker]')) return;
        selectedId = event.target.value;
        feedback = '';
        paint();
    });
    document.addEventListener('click', async event => {
        if (!event.target.closest('[data-friday-code-home] [data-friday-code-cancel]') || mutation) return;
        const current = requests.find(row => row.id === selectedId);
        const token = window.authSession?.getToken?.();
        if (!current || !token || !window.confirm('Annuler ta demande de participation au cours de code ?')) return;
        const operation = { token };
        mutation = operation;
        readVersion++;
        pending = null;
        feedback = '';
        paint();
        try {
            const result = await fetch(endpoint, {
                method: 'POST', cache: 'no-store',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'remove', id: current.id, week: current.week })
            });
            const data = await result.json();
            if (window.authSession?.getToken?.() !== token || mutation !== operation) return;
            if (!result.ok || !data.ok) throw Error('CANCELLATION_UNAVAILABLE');
            requests = requests.filter(row => row.id !== current.id);
            feedback = cancelledMessage;
            lastRead = 0;
        } catch (_) {
            if (window.authSession?.getToken?.() === token && mutation === operation) {
                feedback = 'L’annulation n’a pas pu être confirmée. Réessaie dans un instant.';
            }
        } finally {
            if (mutation === operation) {
                mutation = null;
                refresh();
                document.querySelector('[data-friday-code-home] [data-friday-code-feedback]:not([hidden])')?.focus();
            }
        }
    });
    document.addEventListener('student-journey-updated', refresh);
    document.addEventListener('student-section-change', event => {
        if (event.detail?.section === 'overview') refresh();
    });
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('auth-session-ready', refresh);
    refresh();
})();

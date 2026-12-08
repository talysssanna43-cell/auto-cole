(function () {
    const endpoint = '/.netlify/functions/student-instructor-chat';
    const paris = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
    });
    const session = () => window.authSession?.getToken?.();
    const today = () => paris.format(new Date());
    let owner, account, day, queue = [], handled = new Set(), dialog, active, busy = false, loading = false;
    let deferred = false, loaded = false;

    function storageKey() {
        return 'breteuil-birthday:' + account;
    }

    function readHandled() {
        try {
            const saved = JSON.parse(localStorage.getItem(storageKey()) || 'null');
            if (saved?.day === day && Array.isArray(saved.peers)) saved.peers.forEach(peer => handled.add(peer));
        } catch { /* The in-memory state still works if storage is unavailable. */ }
    }

    function dismiss(item) {
        readHandled();
        handled.add(item.peer_id);
        try {
            localStorage.setItem(storageKey(), JSON.stringify({ day, peers: [...handled] }));
        } catch { /* This session still remembers the choice. */ }
        dialog.close();
        active = null;
    }

    async function request(token, body) {
        const response = await fetch(endpoint + (body ? '' : '?action=birthdays'), {
            method: body ? 'POST' : 'GET',
            headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            cache: 'no-store',
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        const data = await response.json();
        if (!response.ok || !data.ok) throw Error(data.error || 'BIRTHDAY_REQUEST_FAILED');
        return data;
    }

    function ensureDialog() {
        if (dialog) return;
        dialog = document.createElement('dialog');
        dialog.className = 'instructor-birthday-dialog';
        dialog.setAttribute('aria-labelledby', 'instructor-birthday-title');
        dialog.innerHTML = '<h2 id="instructor-birthday-title">🥳🎉🎈 Anniversaire aujourd’hui</h2><p data-birthday-name></p><blockquote data-birthday-message></blockquote><p data-birthday-status role="status"></p><div class="instructor-birthday-actions"><button type="button" data-birthday-action="send">Envoyer le message</button><button type="button" data-birthday-action="edit">Personnaliser</button><button type="button" data-birthday-action="skip" autofocus>Passer</button></div>';
        dialog.addEventListener('cancel', event => {
            event.preventDefault();
            if (active && !busy) choose('skip');
        });
        dialog.addEventListener('click', event => {
            const action = event.target.closest('[data-birthday-action]')?.dataset.birthdayAction;
            if (action) choose(action);
        });
        document.body.appendChild(dialog);
    }

    function showNext() {
        if (!owner || owner !== session() || day !== today() || document.hidden || busy || active) return;
        if (deferred && document.body.dataset.instructorTab === 'messages') return;
        if (document.querySelector('dialog[open], .modal-overlay.active, .lr-overlay.active, .im-menu-overlay:not([hidden])')) return;
        readHandled();
        const item = queue.find(candidate => !handled.has(candidate.peer_id));
        if (!item) return;
        const message = window.BreteuilLessonMessaging?.birthdayMessage(item);
        if (!message) return;
        ensureDialog();
        active = { item, message };
        dialog.querySelector('[data-birthday-name]').textContent = 'C’est l’anniversaire de ' + item.peer_name + ' !';
        dialog.querySelector('[data-birthday-message]').textContent = message;
        dialog.querySelector('[data-birthday-status]').textContent = '';
        dialog.showModal();
    }

    async function choose(action) {
        if (busy || !active || owner !== session()) return;
        if (day !== today()) { await refresh(); return; }
        const { item, message } = active;
        if (action === 'skip') {
            dismiss(item);
            showNext();
            return;
        }
        const token = owner;
        const feedback = dialog.querySelector('[data-birthday-status]');
        const buttons = dialog.querySelectorAll('button');
        busy = true;
        buttons.forEach(button => { button.disabled = true; });
        try {
            if (action === 'send') {
                feedback.textContent = 'Envoi…';
                await request(token, { action: 'send', peer_id: item.peer_id, body: message,
                    client_message_id: item.client_message_id });
                if (token !== session()) return;
                dismiss(item);
            } else {
                dialog.close();
                const opened = await window.openInstructorBirthdayDraft?.(item.peer_id, message);
                if (token !== session()) return;
                if (!opened) throw Error('THREAD_UNAVAILABLE');
                deferred = true;
                dismiss(item);
            }
        } catch (error) {
            if (token !== session()) return;
            feedback.textContent = error.message === 'THREAD_UNAVAILABLE'
                ? 'La discussion n’a pas pu être ouverte. Réessaie.'
                : 'L’envoi n’a pas pu être confirmé. Tu peux réessayer.';
            if (!dialog.open) dialog.showModal();
        } finally {
            busy = false;
            buttons.forEach(button => { button.disabled = false; });
        }
        if (action === 'send') showNext();
    }

    async function refresh() {
        if (document.hidden || busy || loading) return;
        const token = session();
        const email = window.authSession?.getCachedUser?.()?.email || '';
        const date = today();
        if (owner !== token || account !== email || day !== date) {
            dialog?.close();
            active = null;
            owner = token;
            account = email;
            day = date;
            queue = [];
            handled = new Set();
            deferred = false;
            loaded = false;
        }
        if (!owner || !account) return;
        if (loaded) { showNext(); return; }
        loading = true;
        try {
            const data = await request(token);
            if (token !== session() || data.day !== today() || !Array.isArray(data.items)) return;
            queue = data.items;
            loaded = true;
            showNext();
        } catch { /* The reminders are optional while the chat or migration is unavailable. */ }
        finally { loading = false; }
    }

    window.addEventListener('auth-session-ready', refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    document.addEventListener('DOMContentLoaded', refresh, { once: true });
    window.setInterval(refresh, 60000);
})();

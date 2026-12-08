(function () {
    const API = '/.netlify/functions/admin-review-reminders';
    const PAGE_SIZE = 100;
    const statusNames = {
        pending: 'En attente', sending: 'Envoi en cours', completed: 'Avis signalé',
        optout: 'Relances refusées', replied: 'Élève a répondu', cancelled: 'Annulé',
        review: 'À vérifier : envoi incertain', exhausted: '3 relances envoyées'
    };
    const actionNames = {
        completed: 'Avis confirmé', replied: 'Réponse de l’élève', optout: 'Arrêter les relances'
    };
    const list = document.getElementById('campaignList');
    const feedback = document.getElementById('feedback');
    const previous = document.getElementById('previousButton');
    const next = document.getElementById('nextButton');
    const refresh = document.getElementById('refreshButton');
    let view = 'active';
    let offset = 0;
    let requestSequence = 0;
    let changing = false;

    function setFeedback(message, type = '') {
        feedback.textContent = message;
        feedback.dataset.type = type;
    }

    function dateText(value) {
        if (!value) return '—';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '—';
        return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
    }

    async function request(url, options = {}) {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('AUTH_REQUIRED');
        const response = await fetch(url, {
            ...options,
            headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) }
        });
        const result = await response.json().catch(() => ({ ok: false }));
        if (!response.ok || !result.ok) {
            const error = new Error(result.error || 'REQUEST_FAILED');
            error.status = response.status;
            throw error;
        }
        return result;
    }

    function meta(label, value) {
        const item = document.createElement('span');
        const title = document.createElement('strong');
        title.textContent = `${label} : `;
        item.append(title, document.createTextNode(String(value)));
        return item;
    }

    function card(campaign) {
        const article = document.createElement('article');
        article.className = 'campaign-card';
        const head = document.createElement('div');
        head.className = 'campaign-head';
        const identity = document.createElement('div');
        const name = document.createElement('h2');
        name.className = 'campaign-name';
        name.textContent = campaign.student_name || 'Élève';
        const email = document.createElement('div');
        email.className = 'campaign-email';
        email.textContent = campaign.student_email || '';
        identity.append(name, email);
        const status = document.createElement('span');
        status.className = `campaign-status${view === 'history' ? ' closed' : view === 'review' ? ' warning' : ''}`;
        status.textContent = statusNames[campaign.status] || 'Statut inconnu';
        head.append(identity, status);

        const details = document.createElement('div');
        details.className = 'campaign-meta';
        details.append(
            meta('Invitation', dateText(campaign.started_at)),
            meta('Relances envoyées', `${Number(campaign.send_count || 0)}/3`)
        );
        if (view === 'active') details.append(meta('Prochaine relance', dateText(campaign.next_due_at)));
        if (view === 'review') details.append(meta('Dernière tentative', dateText(campaign.first_attempted_at)));
        if (view === 'history') details.append(meta('Dernière mise à jour', dateText(campaign.updated_at)));
        article.append(head, details);

        if (view === 'review') {
            const warning = document.createElement('p');
            warning.className = 'campaign-warning';
            warning.textContent = 'Vérifier l’envoi avant toute nouvelle sollicitation. Aucune relance automatique n’est prévue.';
            article.append(warning);
        }

        if (view !== 'history' || campaign.status === 'exhausted') {
            const actions = document.createElement('div');
            actions.className = 'campaign-actions';
            for (const reason of ['completed', 'replied', 'optout']) {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = actionNames[reason];
                button.dataset.reason = reason;
                button.dataset.id = campaign.id;
                actions.append(button);
            }
            article.append(actions);
        }
        return article;
    }

    function render(items, hasMore) {
        list.replaceChildren();
        if (!items.length) {
            const empty = document.createElement('p');
            empty.className = 'empty';
            empty.textContent = view === 'active' ? 'Aucune relance en attente.'
                : view === 'review' ? 'Aucun envoi à vérifier.' : 'Aucune invitation dans cet historique.';
            list.append(empty);
        } else {
            for (const item of items) list.append(card(item));
        }
        previous.hidden = offset === 0;
        next.hidden = !hasMore;
    }

    async function load() {
        const sequence = ++requestSequence;
        setFeedback('Chargement des invitations…');
        refresh.disabled = true;
        try {
            const params = new URLSearchParams({ view, offset: String(offset) });
            const result = await request(`${API}?${params}`);
            if (sequence !== requestSequence) return;
            render(result.items || [], Boolean(result.has_more));
            setFeedback('');
            return true;
        } catch (error) {
            if (sequence !== requestSequence) return;
            setFeedback(error.status === 401
                ? 'Votre session a expiré. Reconnectez-vous pour voir les relances.'
                : 'Impossible de charger les relances. Réessayez.', 'error');
            return false;
        } finally {
            if (sequence === requestSequence) refresh.disabled = false;
        }
    }

    async function stopCampaign(button) {
        if (changing) return;
        const { id, reason } = button.dataset;
        if (!actionNames[reason] || !/^[0-9a-f-]{36}$/i.test(id || '')) return;
        const question = reason === 'completed'
            ? 'Confirmer que cet élève a laissé un avis et arrêter ses relances ?'
            : reason === 'replied'
                ? 'Confirmer que cet élève a répondu par e-mail et arrêter ses relances ?'
                : 'Arrêter définitivement les relances pour cet élève ?';
        if (!window.confirm(question)) return;
        changing = true;
        list.querySelectorAll('.campaign-actions button').forEach((action) => { action.disabled = true; });
        setFeedback('Mise à jour…');
        try {
            await request(API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id, reason })
            });
            if (await load()) setFeedback('Relances arrêtées pour cet élève.', 'success');
        } catch (error) {
            setFeedback(error.status === 409
                ? 'Le statut a changé entre-temps. Actualisez la liste.'
                : 'La mise à jour a échoué. Réessayez.', 'error');
        } finally {
            changing = false;
            list.querySelectorAll('.campaign-actions button').forEach((action) => { action.disabled = false; });
        }
    }

    function init() {
        document.querySelectorAll('.view-button').forEach((button) => {
            button.addEventListener('click', () => {
                view = button.dataset.view;
                offset = 0;
                document.querySelectorAll('.view-button').forEach((item) => {
                    item.setAttribute('aria-pressed', String(item === button));
                });
                load();
            });
        });
        refresh.addEventListener('click', load);
        previous.addEventListener('click', () => { offset = Math.max(0, offset - PAGE_SIZE); load(); });
        next.addEventListener('click', () => { offset += PAGE_SIZE; load(); });
        list.addEventListener('click', (event) => {
            const button = event.target.closest('.campaign-actions button');
            if (button && list.contains(button)) stopCampaign(button);
        });
        load();
    }

    window.addEventListener('auth-session-ready', init, { once: true });
})();

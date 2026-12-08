(function () {
    const demo = window.BreteuilIssueDemo;
    const roles = { student: 'Espace élève', instructor: 'Espace moniteur', admin: 'Administration' };
    const back = { student: '/espace-eleve.html', instructor: '/espace-moniteur.html', admin: '/admin-support.html' };
    const statuses = { new: 'Nouveau', in_progress: 'En cours', resolved: 'Résolu' };
    const categories = { tool: 'Outil du site', planning: 'Planning', dossier: 'Dossier', formation: 'Formation', agency: 'Agence', other: 'Autre' };
    const endpoint = demo?.endpoint || '/.netlify/functions/issue-reports';
    const maxBytes = 3 * 1024 * 1024;
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const page = document.querySelector('.issue-workspace');
    const create = page.querySelector('[data-issue-create]');
    const thread = page.querySelector('[data-issue-thread]');
    const manage = page.querySelector('[data-issue-manage]');
    const reply = page.querySelector('[data-issue-reply]');
    const list = page.querySelector('[data-issue-list]');
    const messages = thread.querySelector('[data-issue-messages]');
    const filter = page.querySelector('[data-issue-filter]');
    const newButton = document.querySelector('[data-issue-new]');
    const pageFeedback = document.querySelector('[data-issue-page-feedback]');
    const placeholder = page.querySelector('[data-issue-placeholder]');
    const more = page.querySelector('[data-issue-more]');
    const attachmentUrls = new Set();
    const time = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });
    let actor, currentId, readVersion = 0, listVersion = 0, reports = [], assignees = [], nextOffset;
    const requests = new WeakMap();

    function make(tag, content, className) {
        const node = document.createElement(tag);
        if (content != null) node.textContent = content;
        if (className) node.className = className;
        return node;
    }

    function feedback(node, value = '', error = false) {
        node.textContent = value;
        node.toggleAttribute('data-error', error);
    }

    function errorMessage(error) {
        if (error.status === 401 || error.message === 'SESSION_CHANGED') return 'La session a expiré. Reconnecte-toi pour continuer.';
        if (error.status === 404) return 'Ce signalement ou ce fichier est introuvable ou inaccessible.';
        if (error.status === 403) return 'Ton compte ne permet pas cette action.';
        if (error.status === 429) return 'Trop de demandes rapprochées. Réessaie dans un moment.';
        if (error.status === 413 || error.message === 'FILE_SIZE') return 'Le fichier dépasse la taille autorisée de 3 Mo.';
        if (/ATTACHMENT|FILE_TYPE/.test(error.message)) return 'Choisis une image JPEG, PNG, WebP ou GIF, un PDF ou un fichier texte valide.';
        return 'L’action a échoué. Tes saisies restent disponibles pour réessayer.';
    }

    const token = () => demo?.token || window.authSession?.getToken?.();
    async function request(params = {}, { method = 'GET', body, file = false } = {}) {
        const activeToken = token();
        if (!activeToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
        const query = new URLSearchParams(params);
        const response = await fetch(`${endpoint}${query.size ? `?${query}` : ''}`, {
            method, cache: 'no-store', credentials: 'same-origin', headers: {
                Authorization: `Bearer ${activeToken}`, ...(body ? { 'Content-Type': 'application/json' } : {})
            }, ...(body ? { body: JSON.stringify(body) } : {})
        });
        if (token() !== activeToken) throw Error('SESSION_CHANGED');
        if (file && response.ok) return response.blob();
        const result = await response.json().catch(() => null);
        if (!response.ok || result?.ok !== true) throw Object.assign(Error(result?.error || 'REQUEST_FAILED'), { status: response.status });
        return result;
    }

    function formatTime(date) {
        return Number.isFinite(Date.parse(date)) ? time.format(new Date(date)) : '';
    }

    function status(node, value) {
        node.dataset.status = value;
        node.textContent = statuses[value] || '';
    }

    function releaseFiles() {
        for (const url of attachmentUrls) URL.revokeObjectURL(url);
        attachmentUrls.clear();
    }

    function upload(form) {
        let selected = null;
        const slot = form.querySelector('[data-issue-file-slot]');
        slot.append(document.querySelector('#issue-file-input').content.cloneNode(true));
        const name = slot.querySelector('[data-issue-file-name]');
        const clear = slot.querySelector('[data-issue-clear]');
        const inputs = [...slot.querySelectorAll('[data-issue-pick]')];
        function reset() {
            selected = null;
            inputs.forEach(input => { input.value = ''; });
            name.textContent = 'Images, PDF ou texte · 3 Mo maximum';
            clear.hidden = true;
        }
        clear.addEventListener('click', reset);
        inputs.forEach(input => input.addEventListener('change', () => {
            const file = input.files[0];
            if (!file) return;
            reset();
            selected = file;
            name.textContent = file.name;
            clear.hidden = false;
        }));
        return { reset, async value() {
            if (!selected) return undefined;
            if (!selected.size || selected.size > maxBytes) throw Error('FILE_SIZE');
            const file = selected;
            const data = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result).split(',')[1]);
                reader.onerror = () => reject(Error('ATTACHMENT_READ_FAILED'));
                reader.readAsDataURL(file);
            });
            return { name: file.name, type: file.type || (file.name.toLowerCase().endsWith('.txt') ? 'text/plain' : ''), data };
        } };
    }

    const createFile = upload(create);
    const replyFile = upload(reply);

    function renderList() {
        const filtered = reports.filter(item => filter.value === 'all' || item.status === filter.value);
        list.replaceChildren();
        if (!filtered.length) list.append(make('p', 'Aucun signalement à afficher.'));
        for (const item of filtered) {
            const button = make('button', null, 'issue-list-item');
            button.type = 'button';
            button.setAttribute('aria-pressed', String(item.id === currentId));
            const label = make('span', null, 'issue-status');
            status(label, item.status);
            button.append(make('strong', item.subject), make('small', [categories[item.category], actor.role === 'admin' && item.author_name, formatTime(item.updated_at)].filter(Boolean).join(' · ')), label);
            button.addEventListener('click', () => showThread(item.id, { focus: true }));
            list.append(button);
        }
    }

    async function loadList(offset = 0) {
        const version = ++listVersion;
        more.disabled = true;
        try {
            const result = await request({ offset });
            if (version !== listVersion) return;
            reports = offset ? [...new Map([...reports, ...result.reports].map(item => [item.id, item])).values()] : result.reports;
            nextOffset = result.next_offset;
            more.hidden = nextOffset == null;
            renderList();
            feedback(pageFeedback);
        } catch (error) {
            if (version === listVersion) feedback(pageFeedback, errorMessage(error), true);
        } finally {
            if (version === listVersion) more.disabled = false;
        }
    }

    function fileBlock(file) {
        const block = make('div', null, 'issue-attachment');
        const button = make('button', `Ouvrir ${file.name}`);
        button.type = 'button';
        const preview = make('div');
        const notice = make('p', '', 'issue-feedback');
        notice.setAttribute('role', 'status');
        button.addEventListener('click', async () => {
            button.disabled = true;
            feedback(notice, 'Ouverture…');
            try {
                const data = await request({ attachment: file.id }, { file: true });
                if (!block.isConnected) return;
                const url = URL.createObjectURL(data);
                attachmentUrls.add(url);
                const download = make('a', 'Télécharger la pièce jointe');
                download.href = url;
                download.download = file.name;
                if (/^image\/(jpeg|png|webp|gif)$/.test(data.type)) {
                    const image = make('img');
                    image.src = url;
                    image.alt = file.name;
                    preview.append(image);
                } else if (data.type === 'application/pdf') {
                    const open = make('a', 'Afficher le PDF');
                    open.href = url;
                    open.target = '_blank';
                    open.rel = 'noopener noreferrer';
                    preview.append(open, make('br'));
                } else if (data.type.startsWith('text/plain') && data.size <= 32000) {
                    preview.append(make('p', await data.text(), 'issue-message-text'));
                }
                preview.append(download);
                button.hidden = true;
                feedback(notice);
            } catch (error) { feedback(notice, errorMessage(error), true); }
            finally { button.disabled = false; }
        });
        block.append(button, notice, preview);
        return block;
    }

    function renderThread(report, entries) {
        thread.querySelector('[data-issue-subject]').textContent = report.subject;
        thread.querySelector('[data-issue-meta]').textContent = [categories[report.category], report.author_name, formatTime(report.created_at)].filter(Boolean).join(' · ');
        thread.querySelector('[data-issue-assigned]').textContent = report.assigned_name ? `Pris en charge par ${report.assigned_name}` : '';
        status(thread.querySelector('[data-issue-status]'), report.status);
        reply.querySelector('[name="internal"]').closest('label').hidden = !report.can_note;
        if (!report.can_note) reply.querySelector('[name="internal"]').checked = false;
        manage.hidden = actor.role !== 'admin';
        if (!manage.hidden) {
            manage.elements.status.value = report.status;
            const select = manage.elements.assignee;
            select.replaceChildren(new Option('Personne assignée', ''));
            for (const item of assignees) select.add(new Option(item.name || item.email, item.email));
            if (report.assigned_email && !assignees.some(item => item.email === report.assigned_email)) {
                select.add(new Option(report.assigned_name || report.assigned_email, report.assigned_email));
            }
            select.value = report.assigned_email || '';
        }
        releaseFiles();
        messages.replaceChildren();
        for (const entry of entries) {
            const item = make('li');
            item.toggleAttribute('data-internal', entry.internal === true);
            const header = make('header');
            const stamp = make('time', formatTime(entry.created_at));
            stamp.dateTime = entry.created_at;
            header.append(make('strong', entry.author_name), stamp);
            if (entry.internal) header.append(make('span', 'Note interne'));
            item.append(header, make('p', entry.message, 'issue-message-text'));
            if (entry.attachment) item.append(fileBlock(entry.attachment));
            messages.append(item);
        }
    }

    async function showThread(id, { focus = false, retain = false } = {}) {
        const version = ++readVersion;
        if (currentId !== id) { reply.reset(); replyFile.reset(); feedback(reply.querySelector('.issue-feedback')); }
        currentId = id;
        create.hidden = true;
        thread.hidden = !retain;
        placeholder.hidden = retain;
        placeholder.textContent = 'Ouverture du fil…';
        renderList();
        try {
            const result = await request({ id });
            if (version !== readVersion) return;
            renderThread(result.report, result.messages);
            thread.hidden = false;
            placeholder.hidden = true;
            if (focus) thread.querySelector('[data-issue-subject]').focus();
        } catch (error) {
            if (version !== readVersion) return;
            thread.hidden = true;
            placeholder.hidden = false;
            placeholder.textContent = errorMessage(error);
        }
    }

    function compose() {
        ++readVersion;
        currentId = null;
        releaseFiles();
        messages.replaceChildren();
        thread.hidden = true;
        placeholder.hidden = true;
        create.hidden = false;
        renderList();
        create.querySelector('h2').focus();
    }

    function bind(form, run) {
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const button = form.querySelector('[type="submit"]');
            if (button.disabled) return;
            const notice = form.querySelector('.issue-feedback');
            button.disabled = true;
            feedback(notice, 'Enregistrement…');
            try { await run(); feedback(notice); }
            catch (error) { feedback(notice, errorMessage(error), true); }
            finally { button.disabled = false; }
        });
    }

    async function submitMessage(form, params, body) {
        const snapshot = JSON.stringify({ params, body });
        const previous = requests.get(form);
        const requestId = previous?.snapshot === snapshot ? previous.id : crypto.randomUUID();
        requests.set(form, { snapshot, id: requestId });
        const result = await request(params, { method: 'POST', body: { ...body, request_id: requestId } });
        requests.delete(form);
        return result;
    }

    bind(create, async () => {
        const values = new FormData(create);
        const body = { category: values.get('category'), subject: values.get('subject'), message: values.get('message'), attachment: await createFile.value() };
        const result = await submitMessage(create, {}, body);
        create.reset();
        createFile.reset();
        await Promise.all([loadList(), showThread(result.id, { focus: true })]);
    });
    bind(reply, async () => {
        const id = currentId;
        const body = { message: reply.elements.message.value, internal: reply.elements.internal.checked, attachment: await replyFile.value() };
        await submitMessage(reply, { id }, body);
        if (currentId === id) {
            reply.reset();
            replyFile.reset();
            await showThread(id, { retain: true });
        }
        await loadList();
    });
    bind(manage, async () => {
        const id = currentId;
        await request({ id }, { method: 'PATCH', body: { status: manage.elements.status.value, assigned_email: manage.elements.assignee.value || null } });
        if (currentId === id) await showThread(id, { retain: true });
        await loadList();
    });

    async function init() {
        actor = demo?.user || await window.authSession?.requireRole(Object.keys(roles));
        if (!actor || !Object.hasOwn(roles, actor.role)) {
            const target = location.pathname + location.search;
            location.replace(`/connexion.html?redirect=${encodeURIComponent(target)}`);
            return;
        }
        document.querySelector('[data-issue-role]').textContent = roles[actor.role];
        document.querySelector('[data-issue-demo]').hidden = !demo;
        document.querySelectorAll('[data-issue-back]').forEach(link => { link.href = demo ? '/__apercu' : back[actor.role]; });
        filter.closest('label').hidden = false;
        if (actor.role === 'instructor') document.querySelector('#issue-list-title').textContent = 'Signalements suivis';
        if (actor.role === 'admin') {
            document.querySelector('#issue-list-title').textContent = 'Signalements';
            try { assignees = (await request({ action: 'assignees' })).assignees; }
            catch (error) { feedback(pageFeedback, errorMessage(error), true); }
        }
        filter.addEventListener('change', renderList);
        more.addEventListener('click', () => { if (nextOffset != null) loadList(nextOffset); });
        page.querySelector('[data-issue-refresh]').addEventListener('click', () => {
            loadList();
            if (currentId) showThread(currentId, { retain: true });
        });
        newButton.addEventListener('click', compose);
        create.querySelector('[data-issue-cancel]').addEventListener('click', () => {
            create.hidden = true;
            placeholder.textContent = 'Sélectionne un signalement pour ouvrir le fil.';
            placeholder.hidden = false;
            (document.querySelector('[data-issue-launcher]') || newButton).focus();
        });
        page.hidden = false;
        newButton.hidden = false;
        import('/assets/js/issue-launcher.js?v=20261112')
            .then(({ mountIssueLauncher }) => mountIssueLauncher(actor.role, compose)).catch(() => {});
        await loadList();
        const params = new URLSearchParams(location.search);
        const id = params.get('id');
        if (params.get('new') === '1') compose();
        else if (id && uuid.test(id)) await showThread(id);
    }

    window.addEventListener('pagehide', releaseFiles);
    init().catch(error => feedback(pageFeedback, errorMessage(error), true));
})();

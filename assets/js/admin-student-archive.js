(function () {
    'use strict';

    const endpoint = '/.netlify/functions/admin-student-archive';
    const messages = {
        AUTH_REQUIRED: 'Reconnecte-toi à ton compte admin.',
        STUDENT_NOT_FOUND: 'Ce compte élève est introuvable.',
        STUDENT_ARCHIVE_MIGRATION_REQUIRED: 'La mise à jour Supabase de l’archivage reste à appliquer.',
        LOCAL_SCHEDULE_PREVIEW_READ_ONLY: 'Cet aperçu est en lecture seule.'
    };

    function isAdmin() {
        const user = window.authSession?.getCachedUser?.();
        return (user?.app_role || user?.role) === 'admin';
    }

    async function request(query, data) {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('AUTH_REQUIRED');
        const headers = { Authorization: 'Bearer ' + token };
        if (data) headers['Content-Type'] = 'application/json';
        const response = await fetch(endpoint + query, {
            cache: 'no-store', headers,
            ...(data ? { method: 'POST', body: JSON.stringify(data) } : {})
        });
        const payload = await response.json().catch(() => ({}));
        if (token !== window.authSession?.getToken?.() || !isAdmin()) throw new Error('SESSION_CHANGED');
        if (!response.ok || payload.ok !== true) throw new Error(payload.error || 'STUDENT_ARCHIVE_FAILED');
        return payload;
    }

    function mountProfile(container, student) {
        const actions = container?.querySelector('.ap-profile-actions');
        const grid = actions?.querySelector('.ap-action-grid');
        const id = String(student?.id ?? '');
        if (!isAdmin() || !grid || !/^[1-9]\d*$/.test(id) || grid.querySelector('[data-archive-student]')) return;

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ap-action-button';
        button.dataset.archiveStudent = '';
        button.textContent = 'Archiver l’élève';
        button.disabled = true;
        const status = document.createElement('p');
        status.className = 'student-archive-feedback';
        status.setAttribute('role', 'status');
        grid.append(button);
        actions.append(status);
        let archived = false;

        function render(payload) {
            archived = payload.archived;
            button.textContent = archived ? 'Désarchiver l’élève' : 'Archiver l’élève';
            const readOnly = window.BreteuilLocalLessonSchedulePreview?.readOnly === true;
            button.disabled = readOnly;
            status.textContent = archived ? 'Élève archivé, exclu des infos générales.' : '';
            if (readOnly) status.textContent = [status.textContent, messages.LOCAL_SCHEDULE_PREVIEW_READ_ONLY].filter(Boolean).join(' ');
        }

        const query = '?student_id=' + encodeURIComponent(id);
        request(query).then(payload => {
            if (button.isConnected) render(payload);
        }).catch(error => {
            if (button.isConnected && error.message !== 'SESSION_CHANGED') {
                status.textContent = messages[error.message] || 'Impossible de vérifier l’archivage. Rouvre la fiche pour réessayer.';
            }
        });

        button.addEventListener('click', async () => {
            if (button.disabled) return;
            const nextArchived = !archived;
            const question = nextArchived
                ? 'Archiver cet élève ? Sa fiche reste disponible et son adresse sera retirée de la liste des infos générales.'
                : 'Désarchiver cet élève ? Son adresse sera de nouveau incluse dans la liste des infos générales.';
            if (!window.confirm(question)) return;
            button.disabled = true;
            status.textContent = 'Enregistrement…';
            try {
                const payload = await request('', { studentId: id, archived: nextArchived });
                window.dispatchEvent(new Event('student-archive-changed'));
                if (!button.isConnected) return;
                render(payload);
                if (!archived) status.textContent = 'Élève désarchivé. Il figure de nouveau dans la liste des destinataires.';
            } catch (error) {
                if (!button.isConnected || error.message === 'SESSION_CHANGED') return;
                status.textContent = messages[error.message] || 'La modification n’a pas été confirmée. Rouvre la fiche pour vérifier son état.';
            }
        });
    }

    function mountRecipients() {
        const panel = document.getElementById('studentAnnouncementRecipients');
        if (!panel) return;
        panel.hidden = !isAdmin();
        if (panel.hidden || panel.dataset.ready) return;
        panel.dataset.ready = 'true';
        const button = panel.querySelector('button');
        const status = panel.querySelector('[role=status]');
        const fallback = panel.querySelector('label');
        const input = fallback.querySelector('textarea');
        let revision = 0;

        function clear() {
            revision++;
            fallback.hidden = true;
            input.value = '';
            status.textContent = '';
            button.disabled = false;
        }

        window.addEventListener('student-archive-changed', clear);
        window.addEventListener('auth-session-ready', clear);
        button.addEventListener('click', async () => {
            clear();
            const current = revision;
            button.disabled = true;
            status.textContent = 'Préparation des destinataires…';
            try {
                const { recipients } = await request('?view=recipients');
                if (current !== revision) return;
                if (!Array.isArray(recipients)) throw new Error('STUDENT_ARCHIVE_FAILED');
                if (!recipients.length) {
                    status.textContent = 'Aucune adresse disponible.';
                    return;
                }
                const list = recipients.join(', ');
                try {
                    await navigator.clipboard.writeText(list);
                    if (current === revision) {
                        status.textContent = recipients.length === 1
                            ? '1 adresse copiée. Colle-la dans le champ Cci du message.'
                            : recipients.length + ' adresses copiées. Colle-les dans le champ Cci du message.';
                    }
                } catch {
                    if (current !== revision) return;
                    fallback.hidden = false;
                    input.value = list;
                    input.focus();
                    input.select();
                    status.textContent = 'Copie la sélection et colle-la dans le champ Cci du message.';
                }
            } catch (error) {
                if (current === revision && error.message !== 'SESSION_CHANGED') {
                    status.textContent = messages[error.message] || 'Impossible de préparer les adresses. Réessaie.';
                }
            } finally {
                if (current === revision) button.disabled = false;
            }
        });
    }

    window.adminStudentArchive = { mountProfile };
    document.addEventListener('DOMContentLoaded', mountRecipients);
    window.addEventListener('auth-session-ready', mountRecipients);
})();

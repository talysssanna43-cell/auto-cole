(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.BreteuilLessonAttendance = api;
})(typeof window === 'object' ? window : {}, function (root) {
    const owners = new WeakMap();
    const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
    const messages = {
        LESSON_NOT_STARTED: 'Le signalement sera disponible au début du cours.',
        LESSON_ALREADY_ATTESTED: 'La réalisation de ce cours financé est déjà attestée. Demande à l’administration de vérifier la preuve.',
        ATTENDANCE_MIGRATION_REQUIRED: 'Le signalement d’absence sera disponible après activation de la mise à jour.',
        AUTH_REQUIRED: 'Reconnecte-toi pour signaler cette absence.',
        INVALID_SESSION: 'Reconnecte-toi pour signaler cette absence.',
        FORBIDDEN: 'Tu ne peux pas modifier la présence pour ce cours.',
        RESERVATION_NOT_FOUND: 'La réservation de ce cours est introuvable.',
        RESERVATION_AMBIGUOUS: 'Plusieurs réservations correspondent à ce cours. Actualise le planning.'
    };
    function styles() {
        if (root.document.getElementById('lessonAttendanceStyles')) return;
        const style = root.document.createElement('style');
        style.id = 'lessonAttendanceStyles';
        style.textContent = '.la-control{margin:16px 0;padding:16px;border:1px solid #e1e1e1;border-radius:14px;background:#fff;color:#191919;font:15px/1.5 Lato,Arial,sans-serif}.la-actions{display:flex;align-items:center;flex-wrap:wrap;gap:12px}.la-status{font-weight:700;color:#f00078}.la-button{min-height:48px;padding:11px 18px;border:1px solid #f00078;border-radius:999px;background:#f00078;color:#fff;font-family:inherit;font-size:14px;line-height:1.4;font-weight:700;cursor:pointer}.la-button.secondary{background:#fff;color:#f00078;border-color:#d7d7d7}.la-button:disabled{background:#eee;color:#666;border-color:#ddd;cursor:default}.la-button:focus-visible{outline:3px solid #191919;outline-offset:3px}.la-detail,.la-balance,.la-feedback{margin:8px 0 0;font-size:14px;line-height:1.6}.la-detail{color:#666;overflow-wrap:anywhere}.la-feedback[role=alert]{color:#f00078}.la-feedback:empty{display:none}';
        root.document.head.appendChild(style);
    }
    function mount(container, context = {}, options = {}) {
        if (!container || (!context.slotId && !context.reservationId)) return null;
        owners.get(container)?.destroy();
        styles();
        const node = root.document.createElement('section');
        node.className = 'la-control';
        node.setAttribute('aria-label', 'Présence au cours');
        container.appendChild(node);
        let payload = null, busy = false, destroyed = false, generation = 0;
        const getHeaders = () => options.getHeaders?.() || { Authorization: `Bearer ${root.authSession?.getToken?.() || ''}` };
        const authority = () => String(getHeaders().Authorization || getHeaders().authorization || '');
        const ownerAuthority = authority();
        const current = () => !destroyed && node.isConnected && owners.get(container) === controller && container.contains(node)
            && authority() === ownerAuthority && options.isCurrent?.() !== false;
        const feedback = (text, error = false) => {
            const field = node.querySelector('.la-feedback');
            if (field) { field.textContent = text; field.setAttribute('role', error ? 'alert' : 'status'); }
        };
        function render() {
            if (!current()) return;
            const absent = payload?.attendance?.status === 'absent';
            const canMark = payload?.can_mark_absent === true;
            const date = new Date(payload?.attendance?.marked_at || '');
            const marked = absent && Number.isFinite(date.getTime())
                ? `Signalé le ${date.toLocaleString('fr-FR', {timeZone:'Europe/Paris'})}${payload.attendance.marked_by ? ` par ${payload.attendance.marked_by}` : ''}` : '';
            node.innerHTML = `<div class="la-actions"><strong class="la-status">${absent ? 'Élève absent' : 'Présence au cours'}</strong><button type="button" class="la-button${absent ? ' secondary' : ''}"${busy || !payload || (!absent && !canMark) ? ' disabled' : ''}>${busy ? 'Enregistrement…' : absent ? 'Annuler le signalement' : 'Absent'}</button></div>${marked ? `<p class="la-detail">${escape(marked)}</p>` : ''}<p class="la-balance">Ce cours reste décompté du forfait.</p><p class="la-feedback" role="status" aria-live="polite"></p>`;
            node.querySelector('button').addEventListener('click', save);
            if (payload && !absent && !canMark) feedback(messages[payload.reason] || 'Le signalement n’est pas disponible pour ce cours.');
        }
        async function refresh() {
            const version = ++generation;
            render(); feedback('Vérification de la présence…');
            const params = new URLSearchParams();
            if (context.slotId) params.set('slotId', context.slotId);
            if (context.reservationId) params.set('reservationId', context.reservationId);
            try {
                const response = await root.fetch(`/.netlify/functions/lesson-attendance?${params}`, { headers:getHeaders(), cache:'no-store' });
                const result = await response.json();
                if (!current() || version !== generation) return;
                if (!response.ok || !result.ok) throw new Error(result.error || 'ATTENDANCE_READ_FAILED');
                payload = result; render();
                try { options.onState?.(result); } catch { /* Readback remains usable if a secondary view cannot refresh. */ }
            } catch (error) {
                if (!current() || version !== generation) return;
                payload = null; render();
                feedback(messages[error.message] || 'Impossible de vérifier la présence pour ce cours. Réessaie.', true);
                const retry = root.document.createElement('button');
                retry.type = 'button'; retry.className = 'la-button secondary'; retry.textContent = 'Réessayer';
                retry.addEventListener('click', refresh); node.querySelector('.la-actions').appendChild(retry);
            }
        }
        async function save() {
            if (!current() || busy || !payload) return;
            const absent = payload.attendance?.status === 'absent';
            if (!absent && payload.can_mark_absent !== true) return;
            const version = ++generation;
            busy = true; render();
            try {
                const response = await root.fetch('/.netlify/functions/lesson-attendance', {
                    method:'POST', headers:{...getHeaders(),'Content-Type':'application/json'},
                    body:JSON.stringify({slotId:context.slotId,reservationId:payload.reservation_id || context.reservationId,action:absent ? 'undo' : 'absent'})
                });
                const result = await response.json();
                if (!current() || version !== generation) return;
                if (!response.ok || !result.ok || !['absent','present'].includes(result.attendance?.status)) throw new Error(result.error || 'ATTENDANCE_SAVE_FAILED');
                payload = {...payload,...result}; busy = false; render();
                try { options.onState?.(result); } catch { /* The server write is already confirmed. */ }
                feedback(result.attendance.status === 'absent' ? 'Absence enregistrée dans l’historique de l’élève.' : 'Le signalement d’absence a été annulé.');
                try { await options.onChange?.(result); }
                catch { if (current()) feedback('Le signalement est enregistré. Actualise le planning pour revoir son affichage.'); }
            } catch (error) {
                if (!current() || version !== generation) return;
                busy = false; render(); feedback(messages[error.message] || 'Impossible d’enregistrer le signalement. Réessaie.', true);
            }
        }
        const controller = { refresh, destroy() { destroyed = true; generation++; node.remove(); if (owners.get(container) === controller) owners.delete(container); } };
        owners.set(container, controller);
        controller.ready = refresh();
        return controller;
    }
    return { mount };
});

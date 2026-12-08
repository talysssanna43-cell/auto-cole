(function () {
    'use strict';
    const container = document.getElementById('candidaturesList');
    if (!container) return;
    let candidates = [], total = 0, initializedToken = '', loading = null, loadingToken = '', filterRevision = 0;
    const filters = [['candidatePoste','poste'],['candidateWorkload','workload'],['candidatePeriod','period'],['candidateSaturday','saturday']];
    function filterQuery() {
        return filters.map(([id,key]) => {
            const value = document.getElementById(id)?.value;
            return value ? '&' + key + '=' + encodeURIComponent(value) : '';
        }).join('');
    }
    const escapeHtml = value => String(value || '').replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
    function profileValue(label, value) {
        if (label === 'Portfolio' || /^Vidéo montée \d+$/.test(label)) {
            try {
                const url = window.BreteuilRecruitmentDetails?.safePortfolioUrl?.(value);
                if (url) return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} · Ouvrir</a>`;
            } catch (_) { /* Invalid stored links remain inert text. */ }
        }
        return `<span>${escapeHtml(value)}</span>`;
    }
    const safeDocument = value => /^data:(application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document|rtf)|text\/rtf|image\/(png|jpe?g|webp));base64,/i.test(String(value || ''))
        && String(value).length <= 2100000;

    async function request(query = '', options = {}) {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('Connectez-vous à votre compte administrateur.');
        const response = await fetch(`/.netlify/functions/admin-candidatures${query}`, {
            ...options, cache: 'no-store',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
        });
        const result = await response.json().catch(() => ({}));
        if (window.authSession?.getToken?.() !== token) throw new Error('SESSION_CHANGED');
        if (result.error === 'LOCAL_SCHEDULE_PREVIEW_READ_ONLY') throw new Error('Cet aperçu est en lecture seule. Aucun dossier n’a été modifié.');
        if (!response.ok || !result.ok) throw new Error(response.status === 401
            ? 'Reconnectez-vous à votre compte administrateur.' : options.method === 'POST'
                ? 'Impossible d’enregistrer cette action. Réessayez.' : 'Impossible de charger les candidatures. Réessayez.');
        return result;
    }

    function download(data, name) {
        if (!safeDocument(data)) return;
        const link = document.createElement('a');
        const mime = data.slice(5, data.indexOf(';')).toLowerCase();
        const extension = { 'application/pdf': 'pdf', 'application/msword': 'doc',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
            'application/rtf': 'rtf', 'text/rtf': 'rtf', 'image/png': 'png',
            'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp' }[mime];
        link.href = data; link.download = `${name}.${extension}`;
        document.body.appendChild(link); link.click(); link.remove();
    }

    async function showDocuments(candidate, area, button) {
        if (button.disabled) return;
        button.disabled = true;
        const original = button.innerHTML;
        button.textContent = 'Chargement…';
        try {
            const { item } = await request(`?documents=1&id=${encodeURIComponent(candidate.id)}`);
            area.replaceChildren();
            for (const [key, label, name] of [['cv_url', 'Télécharger CV', 'CV-candidature'],
                ['lettre_url', 'Télécharger Lettre', 'Lettre-de-motivation']]) {
                if (!safeDocument(item[key])) continue;
                const action = document.createElement('button');
                action.type = 'button'; action.className = 'btn btn-download'; action.textContent = label;
                action.addEventListener('click', () => download(item[key], name));
                area.appendChild(action);
            }
            if (!area.children.length) area.textContent = 'Aucun document joint.';
        } catch (error) {
            if (error.message !== 'SESSION_CHANGED') alert(error.message);
            button.disabled = false; button.innerHTML = original;
        }
    }

    async function removeCandidate(candidate, button) {
        if (button.disabled) return;
        if (!confirm(`Êtes-vous sûr de vouloir supprimer la candidature de ${candidate.prenom} ${candidate.nom} ?`)) return;
        button.disabled = true;
        try {
            const result = await request('', { method: 'POST', body: JSON.stringify({ action: 'delete', id: candidate.id }) });
            candidates = candidates.filter(item => String(item.id) !== String(candidate.id));
            total = Math.max(0, total - 1); render();
            window.dispatchEvent(new CustomEvent('candidatures-updated', { detail: { count: result.unseen_count } }));
        } catch (error) {
            if (error.message !== 'SESSION_CHANGED') alert(error.message);
            button.disabled = false;
        }
    }

    async function markSeen(candidate, card, button) {
        if (button.disabled || candidate.status === 'vu') return;
        button.disabled = true;
        button.textContent = 'Enregistrement…';
        try {
            const result = await request('', { method: 'POST', body: JSON.stringify({ action: 'mark_seen', id: candidate.id }) });
            candidate.status = 'vu';
            card.dataset.seen = 'true';
            const state = card.querySelector('.candidature-state');
            state.textContent = 'Vue'; state.classList.add('is-seen');
            button.classList.add('is-seen'); button.textContent = '✓ Vue';
            button.setAttribute('aria-pressed', 'true');
            window.dispatchEvent(new CustomEvent('candidatures-updated', { detail: { count: result.unseen_count } }));
        } catch (error) {
            button.disabled = false; button.textContent = 'Vue';
            if (error.message !== 'SESSION_CHANGED') alert(error.message);
        }
    }

    function render() {
        document.getElementById('totalCandidatures').textContent = total;
        if (!candidates.length) {
            container.innerHTML = `<div class="empty-state"><i class="fas fa-inbox"></i><p>${filterQuery() ? 'Aucune candidature ne correspond aux filtres.' : 'Aucune candidature pour le moment'}</p></div>`;
            return;
        }
        container.innerHTML = candidates.map((candidate, index) => {
            const date = new Date(candidate.created_at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris',
                day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
            const seen = candidate.status === 'vu';
            const details = candidate.recruitment_details && window.BreteuilRecruitmentDetails
                ? window.BreteuilRecruitmentDetails.fields(candidate.recruitment_details, candidate.poste) : [];
            const receipt = Array.isArray(candidate.receipt) ? candidate.receipt[0] : candidate.receipt;
            const receiptLabel = { sent: 'Accusé de réception envoyé', pending: 'Accusé de réception en attente', sending: 'Accusé de réception en cours', review: 'Accusé de réception : envoi à vérifier' }[receipt?.status];
            return `<div class="candidature-card" data-index="${index}" data-seen="${seen}">
                <div class="candidature-header">
                    <button type="button" class="btn-delete" title="Supprimer cette candidature"><i class="fas fa-times"></i></button>
                    <div class="candidature-info"><h3>${escapeHtml(candidate.prenom)} ${escapeHtml(candidate.nom)}</h3>
                        <p>${escapeHtml(candidate.poste)} · ${escapeHtml(date)}</p>
                        <span class="candidature-state${seen ? ' is-seen' : ''}">${seen ? 'Vue' : 'Non vue'}</span></div>
                </div>
                <div class="candidature-details">
                    <div class="detail-item"><i class="fas fa-envelope"></i><span>${escapeHtml(candidate.email)}</span></div>
                    <div class="detail-item"><i class="fas fa-phone"></i><span>${escapeHtml(candidate.telephone)}</span></div>
                    ${details.length ? '' : `<div class="detail-item"><i class="fas fa-calendar"></i><span>${escapeHtml(candidate.disponibilites || 'Non renseignées')}</span></div>`}
                </div>
                ${details.length ? `<div class="candidate-profile">${details.map(([label,value]) => `<p><strong>${escapeHtml(label)}</strong>${profileValue(label, value)}</p>`).join('')}</div>` : ''}
                ${receiptLabel ? `<p class="candidate-receipt">${receiptLabel}</p>` : ''}
                ${candidate.message ? `<div class="candidature-message"><strong>MESSAGE</strong><p>${escapeHtml(candidate.message)}</p></div>` : ''}
                <div class="candidature-actions">
                    <button type="button" class="btn btn-seen${seen ? ' is-seen' : ''}" aria-pressed="${seen}" ${seen ? 'disabled' : ''}>${seen ? '✓ Vue' : 'Vue'}</button>
                    <div class="candidate-documents"><button type="button" class="btn btn-download btn-documents"><i class="fas fa-file"></i> Voir les documents</button></div>
                </div>
            </div>`;
        }).join('');
        container.querySelectorAll('.candidature-card').forEach(card => {
            const candidate = candidates[Number(card.dataset.index)];
            const remove = card.querySelector('.btn-delete'), documents = card.querySelector('.btn-documents');
            remove.addEventListener('click', () => removeCandidate(candidate, remove));
            const seen = card.querySelector('.btn-seen');
            seen.addEventListener('click', () => markSeen(candidate, card, seen));
            documents.addEventListener('click', () => showDocuments(candidate, card.querySelector('.candidate-documents'), documents));
        });
        if (candidates.length < total) {
            const more = document.createElement('button');
            more.type = 'button'; more.className = 'btn btn-download'; more.textContent = 'Afficher plus';
            more.addEventListener('click', () => { more.disabled = true; load(true); });
            container.appendChild(more);
        }
    }

    async function load(append = false) {
        const token = window.authSession?.getToken?.();
        const query = filterQuery(), revision = filterRevision, key = token + '|' + query;
        if (loading && loadingToken === key) return loading;
        loadingToken = key;
        const pending = (async () => {
            try {
                const result = await request(`?offset=${append ? candidates.length : 0}${query}`);
                if (revision !== filterRevision) return;
                candidates = append ? [...candidates, ...result.items] : result.items;
                const countLabel = document.getElementById('candidaturesCountLabel');
                if (countLabel) countLabel.textContent = query ? 'Résultats' : 'Total';
                total = result.count; render();
            } catch (error) {
                if (error.message === 'SESSION_CHANGED' || revision !== filterRevision) return;
                if (append) { render(); alert(error.message); return; }
                container.innerHTML = `<div class="empty-state"><p>${escapeHtml(error.message)}</p><button type="button" class="btn btn-download">Réessayer</button></div>`;
                container.querySelector('button').addEventListener('click', () => load());
            }
        })();
        loading = pending;
        try { await pending; } finally { if (loading === pending) loading = null; }
    }

    async function initialize() {
        const user = await window.authSession?.requirePageRole?.('admin');
        const token = window.authSession?.getToken?.();
        if (!user || !token || initializedToken === token) return;
        initializedToken = token;
        await load();
    }
    window.addEventListener('auth-session-ready', initialize);
    for (const [id] of filters) document.getElementById(id)?.addEventListener('change', () => {
        filterRevision++; candidates = []; total = 0;
        container.innerHTML = '<div class="loading"><p>Chargement des candidatures…</p></div>';
        load();
    });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
    else initialize();
})();

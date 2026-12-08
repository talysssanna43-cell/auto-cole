(function () {
    'use strict';

    const state = {
        tickets: [],
        status: 'all',
        category: 'all',
        search: '',
        selectedId: '',
        initialized: false,
        initializedToken: ''
    };
    let loadRevision = 0, loading = null, loadingKey = '';
    const seenInFlight = new Set();

    function staffRole() {
        const user = window.authSession?.getCachedUser?.() || window.authenticatedUser || {};
        return user.app_role || user.role || '';
    }

    function requiresAdministrator(ticket) {
        return staffRole() !== 'admin'
            && ['contract_refund_review', 'express_request'].includes(ticket?.metadata?.kind);
    }

    function isEvaluationNotice(ticket) {
        return ticket.metadata?.kind === 'evaluation_depart_intake'
            || String(ticket.source_reference || '').startsWith('evaluation-depart:');
    }

    function isSeen(ticket) {
        const metadata = ticket.metadata || {};
        return Boolean(metadata.admin_seen_at && Number.isFinite(Date.parse(metadata.admin_seen_at))
            && String(metadata.admin_seen_by || '').trim()
            && metadata.admin_seen_updated_at === (ticket.updated_at || ticket.created_at || null));
    }

    function supportChanged(count) {
        const value = Number.isInteger(count) && count >= 0 ? count
            : state.tickets.filter(ticket => ticket.status === 'pending' && !isSeen(ticket)).length;
        window.dispatchEvent(new CustomEvent('support-updated', { detail: { count: value } }));
    }

    function hasDraft() {
        const ticket = state.tickets.find(item => String(item.id) === String(state.selectedId));
        const reply = document.getElementById('adminResponse');
        if (reply && !document.getElementById('replyForm')?.hidden
            && reply.value !== String(ticket?.admin_response || '')) return true;
        return [...document.querySelectorAll('#expressDecision input, #expressDecision textarea')]
            .some(input => String(input.value || '').trim());
    }

    const categoryLabels = {
        planning: 'Planning et cours',
        availability: 'Disponibilités',
        pack_change: 'Changement de forfait',
        payment: 'Paiement et facture',
        documents: 'Dossier et documents',
        contract: 'Contrat',
        exam: 'Examen',
        code: 'Code et accès numériques',
        other: 'Autre demande'
    };

    const categoryIcons = {
        planning: 'fa-calendar-check',
        availability: 'fa-clock',
        pack_change: 'fa-rotate',
        payment: 'fa-credit-card',
        documents: 'fa-folder-open',
        contract: 'fa-file-signature',
        exam: 'fa-flag-checkered',
        code: 'fa-traffic-light',
        other: 'fa-message'
    };

    const contextLabels = {
        from_pack: 'Forfait actuel',
        to_pack: 'Forfait demandé',
        amount_due: 'Complément calculé',
        amount_paid: 'Montant réglé',
        payment_status: 'Paiement de la demande',
        contract_reference: 'Contrat refusé',
        registration_id: 'Inscription à rapprocher',
        payment_reference: 'Référence Stripe à vérifier',
        format_review_required: 'Format du forfait à vérifier',
        transmission: 'Transmission',
        wants_cancellation_notifications: 'Alertes désistement',
        availability_weeks: 'Semaines',
        availability_slots: 'Créneaux',
        simulated: 'Mode test'
    };

    function escapeHtml(value) {
        return String(value || '').replace(/[&<>"']/g, (character) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    function normalize(value) {
        return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    }

    function dateTime(value) {
        if (!value) return '-';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '-';
        return date.toLocaleString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    }

    function shortDate(value) {
        if (!value) return '';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '';
        return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
    }

    function safeAttachmentUrl(value) {
        const url = String(value || '');
        return /^(https:\/\/|data:(image\/(png|jpe?g|webp)|application\/pdf);base64,)/i.test(url) ? url : '';
    }

    function contentOf(ticket) {
        const category = categoryLabels[ticket.category] || 'Assistance';
        if (ticket.category === 'pack_change' && ticket.status === 'resolved'
            && String(ticket.source_reference || '').startsWith('pack-purchase:')
            && ticket.metadata?.payment_status === 'paid' && ticket.metadata?.activation_status === 'active') {
            return { category, subject: 'Nouveau forfait activé',
                message: 'Paiement confirmé. Le forfait a été activé automatiquement.', automaticActivation: true };
        }
        const raw = String(ticket.message || '');
        const prefix = raw.match(/^\[[^\]]+\]\s*[^\n]*\n?/);
        return {
            category,
            subject: ticket.subject || 'Demande d’assistance',
            message: prefix ? raw.slice(prefix[0].length) : raw
        };
    }

    function formatContextValue(key, value) {
        if (key === 'availability_slots' && value && typeof value === 'object') {
            return Object.entries(value).map(([day, slots]) => `${day}: ${(slots || []).join(', ')}`).join(' · ') || 'Non précisés';
        }
        if (Array.isArray(value)) return value.join(', ') || 'Non précisé';
        if (typeof value === 'boolean') return value ? 'Oui' : 'Non';
        if (key === 'payment_status' && value === 'not_paid') return 'Non payé';
        if (key === 'payment_status' && value === 'refund_to_review') return 'Remboursement à examiner';
        if (key === 'payment_status' && value === 'refunded') return 'Remboursement effectué';
        if (key === 'payment_status' && value === 'refund_not_due') return 'Aucun remboursement dû';
        if (key.startsWith('amount_')) return value == null ? 'À chiffrer par l’agence' : `${Number(value || 0).toFixed(2)} €`;
        if (value && typeof value === 'object') return JSON.stringify(value);
        return String(value ?? '-');
    }

    function contextMarkup(ticket) {
        const metadata = ticket.metadata && typeof ticket.metadata === 'object' ? ticket.metadata : {};
        const entries = Object.entries(metadata).filter(([key]) => contextLabels[key]);
        if (ticket.category === 'pack_change' && !metadata.payment_reference && metadata.amount_paid == null && !metadata.payment_status) {
            entries.unshift(['payment_status', 'not_paid']);
        }
        if (!entries.length) return '';
        return `<dl class="rc-context">${entries.map(([key, value]) => `<div><dt>${escapeHtml(contextLabels[key])}</dt><dd>${escapeHtml(formatContextValue(key, value))}</dd></div>`).join('')}</dl>`;
    }

    async function adminRequest(options = {}) {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('AUTH_REQUIRED');
        const response = await fetch('/.netlify/functions/admin-page-data?resource=support', {
            cache: 'no-store',
            ...options,
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                ...(options.headers || {})
            }
        });
        const result = await response.json().catch(() => ({}));
        if (window.authSession?.getToken?.() !== token) throw new Error('SESSION_CHANGED');
        if (!response.ok || !result.ok) {
            const error = new Error(result.error || 'ADMIN_REQUEST_FAILED');
            error.status = response.status;
            throw error;
        }
        return result;
    }

    function filteredTickets() {
        const query = normalize(state.search);
        return state.tickets.filter((ticket) => {
            if (state.status === 'pending' && (ticket.status !== 'pending' || isSeen(ticket))) return false;
            if (state.status === 'seen' && (ticket.status !== 'pending' || !isSeen(ticket))) return false;
            if (state.status === 'resolved' && ticket.status !== 'resolved') return false;
            if (state.category !== 'all' && (ticket.category || 'other') !== state.category) return false;
            if (!query) return true;
            const content = contentOf(ticket);
            return normalize(`${ticket.user_name} ${ticket.user_email} ${content.subject} ${content.message}`).includes(query);
        });
    }

    function renderMetrics() {
        document.getElementById('metricAll').textContent = state.tickets.length;
        document.getElementById('metricPending').textContent = state.tickets.filter((ticket) => ticket.status === 'pending' && !isSeen(ticket)).length;
        document.getElementById('metricSeen').textContent = state.tickets.filter((ticket) => ticket.status === 'pending' && isSeen(ticket)).length;
        document.getElementById('metricResolved').textContent = state.tickets.filter((ticket) => ticket.status === 'resolved').length;
    }

    function renderList({ keepDetail = false } = {}) {
        const detailId = state.selectedId;
        const visible = filteredTickets();
        const count = document.getElementById('visibleTicketCount');
        count.textContent = `${visible.length} résultat${visible.length > 1 ? 's' : ''}`;

        const list = document.getElementById('ticketsList');
        if (!visible.length) {
            list.innerHTML = '<div class="rc-empty"><i class="far fa-folder-open"></i><p>Aucune demande ne correspond aux filtres.</p></div>';
            state.selectedId = '';
            renderDetail();
            return;
        }

        if (!visible.some((ticket) => String(ticket.id) === String(state.selectedId))) {
            state.selectedId = String(visible[0].id);
        }

        list.innerHTML = visible.map((ticket) => {
            const content = contentOf(ticket);
            const selected = String(ticket.id) === String(state.selectedId);
            const seen = isSeen(ticket);
            const dotClass = ticket.status === 'resolved' || seen ? '' : ticket.admin_response ? 'replied' : ticket.status === 'pending' ? 'pending' : '';
            return `<button class="rc-ticket-row${selected ? ' active' : ''}" type="button" data-ticket-id="${escapeHtml(ticket.id)}" aria-pressed="${selected}">
                <span class="rc-category-icon"><i class="fas ${categoryIcons[ticket.category] || categoryIcons.other}"></i></span>
                <span class="rc-ticket-copy"><strong>${escapeHtml(content.subject)}</strong><span>${escapeHtml(ticket.user_name || ticket.user_email || 'Élève')} · ${escapeHtml(content.category)}</span></span>
                <span class="rc-ticket-state"><span class="rc-dot ${dotClass}"></span>${seen ? '<span class="rc-seen-label">Vue</span>' : ''}<time>${escapeHtml(shortDate(ticket.created_at))}</time></span>
            </button>`;
        }).join('');

        list.querySelectorAll('[data-ticket-id]').forEach((button) => button.addEventListener('click', () => {
            state.selectedId = button.dataset.ticketId;
            renderList();
            renderDetail();
            if (window.innerWidth <= 760) document.getElementById('ticketDetail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }));
        if (!keepDetail || detailId !== state.selectedId) renderDetail();
    }

    function renderDetail(feedback = null) {
        const panel = document.getElementById('ticketDetail');
        const ticket = state.tickets.find((item) => String(item.id) === String(state.selectedId));
        if (!ticket) {
            panel.innerHTML = '<div class="rc-empty"><i class="far fa-message"></i><p>Sélectionnez une demande pour la traiter.</p></div>';
            return;
        }

        const content = contentOf(ticket);
        const attachment = safeAttachmentUrl(ticket.attachment_url);
        const resolved = ticket.status === 'resolved';
        const seen = isSeen(ticket);
        panel.innerHTML = `
            <header class="rc-detail-top">
                <div><span class="rc-category-label"><i class="fas ${categoryIcons[ticket.category] || categoryIcons.other}"></i>${escapeHtml(content.category)}</span><h2>${escapeHtml(content.subject)}</h2></div>
                <div class="rc-detail-actions"><button class="rc-seen${seen ? ' is-seen' : ''}" id="markSupportSeen" type="button" aria-pressed="${seen}" ${seen || seenInFlight.has(String(ticket.id)) ? 'disabled' : ''}>${seen ? '✓ Vue' : 'Vue'}</button><span class="rc-status${resolved ? ' resolved' : ''}"><i class="fas ${resolved ? 'fa-check' : 'fa-clock'}"></i>${content.automaticActivation ? 'Activé' : resolved ? 'Clôturée' : 'En attente'}</span></div>
            </header>
            <p class="rc-seen-feedback" id="supportSeenFeedback" role="status"></p>
            <div class="rc-contact-line"><span><strong>${escapeHtml(ticket.user_name || 'Élève')}</strong></span><span>${escapeHtml(ticket.user_email || '')}</span><span>Reçue le ${escapeHtml(dateTime(ticket.created_at))}</span></div>
            <section class="rc-message"><h3>${content.automaticActivation ? 'Activation du forfait' : 'Message de l’élève'}</h3><p>${escapeHtml(content.message || 'Aucun message détaillé.')}</p></section>
            ${contextMarkup(ticket)}
            ${ticket.metadata?.kind === 'express_request' ? `<form id="expressDecision" class="rc-reply-form"><h3>Demande Permis Express</h3><p>Décision : ${escapeHtml(ticket.metadata.express_status)}. Recontactez le candidat avant de confirmer son calendrier.</p>${ticket.metadata.express_status === 'pending' ? `<label>Début confirmé <input name="startDate" type="date"></label><label>Examen confirmé <input name="examDate" type="date"></label><label>Centre d’examen <input name="center" maxlength="200"></label><label>Réponse au candidat <textarea name="message" required maxlength="4000"></textarea></label><button class="rc-save" name="decision" value="approved">Accepter et envoyer le lien de paiement</button><button name="decision" value="rejected">Refuser la demande</button>` : '<button class="rc-save" name="decision" value="resend">Renvoyer la décision par e-mail</button>'}<p role="status"></p></form>` : ''}
            ${attachment ? `<a class="rc-attachment" href="${escapeHtml(attachment)}" target="_blank" rel="noopener"><i class="fas fa-paperclip"></i>Ouvrir la pièce jointe</a>` : ''}
            ${ticket.admin_response ? `<section class="rc-reply-history"><h3>Dernière réponse envoyée</h3><p>${escapeHtml(ticket.admin_response)}</p><small>${escapeHtml(dateTime(ticket.responded_at))}${ticket.response_email_sent_at ? ' · E-mail envoyé' : ' · Visible dans l’espace élève'}</small></section>` : ''}
            <form class="rc-reply-form" id="replyForm" ${content.automaticActivation || ticket.metadata?.kind === 'express_request' ? 'hidden' : ''}>
                <h3>Répondre à l’élève</h3>
                <p>La réponse est enregistrée dans son espace élève et envoyée par e-mail lorsqu’elle est nouvelle.</p>
                ${ticket.metadata?.kind === 'contract_refund_review' ? `<p>Vérifiez les prestations réalisées et le paiement initial avant de clôturer. Le remboursement se fait hors de cette page ; sa référence sera contrôlée dans Stripe lorsqu’un paiement Stripe est lié.</p><label>Issue du contrôle<select name="refund_outcome" required><option value="">Choisir</option><option value="refunded" ${ticket.metadata.refund_outcome === 'refunded' ? 'selected' : ''}>Remboursement effectué</option><option value="not_due" ${ticket.metadata.refund_outcome === 'not_due' ? 'selected' : ''}>Aucun remboursement dû</option></select></label><label>Référence du remboursement<input name="refund_reference" value="${escapeHtml(ticket.metadata.refund_reference || '')}" placeholder="re_... ou référence bancaire"></label><label>Montant remboursé (€)<input name="refund_amount" type="number" min="0.01" step="0.01" value="${escapeHtml(ticket.metadata.refund_amount || '')}"></label><label>Motif si aucun remboursement n’est dû<textarea name="refund_reason" maxlength="1000">${escapeHtml(ticket.metadata.refund_reason || '')}</textarea></label>` : ''}
                <textarea id="adminResponse" maxlength="4000" placeholder="Écrivez une réponse factuelle et précise...">${escapeHtml(ticket.admin_response || '')}</textarea>
                <div class="rc-reply-actions">
                    <input type="hidden" name="ticketStatus" value="resolved">
                    <button class="rc-save" type="submit"><i class="fas fa-paper-plane"></i>Enregistrer la réponse</button>
                </div>
                <p class="rc-form-feedback${feedback?.type ? ` ${feedback.type}` : ''}" role="status">${escapeHtml(feedback?.message || '')}</p>
            </form>`;

        if (requiresAdministrator(ticket)) {
            document.getElementById('expressDecision')?.remove();
            document.getElementById('replyForm')?.remove();
            panel.insertAdjacentHTML('beforeend', '<section class="rc-reply-history" role="note"><h3>Décision réservée à l’administration</h3><p>Cette demande nécessite une validation de l’administration. Tu peux consulter son historique et la marquer comme vue ; la décision et sa réponse seront traitées par l’admin.</p></section>');
        }
        document.getElementById('replyForm')?.addEventListener('submit', submitReply);
        document.getElementById('markSupportSeen').addEventListener('click', () => markSeen(ticket));
        document.getElementById('expressDecision')?.addEventListener('submit', async (event) => {
            event.preventDefault();
            if (staffRole() !== 'admin') { renderDetail(); return; }
            const form = event.currentTarget;
            const decision = event.submitter.value;
            const values = Object.fromEntries(new FormData(form));
            form.querySelectorAll('button').forEach(button => { button.disabled = true; });
            const status = form.querySelector('[role="status"]');
            try {
                const res = await fetch('/.netlify/functions/admin-express-decision', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${window.authSession.getToken()}` }, body: JSON.stringify({ ...values, id: ticket.id, decision }) });
                const data = await res.json();
                if (!res.ok) throw new Error(data.message || 'Action impossible.');
                await loadTickets();
                const current = document.querySelector('#expressDecision [role="status"]');
                if (current) current.textContent = data.emailSent ? 'Décision enregistrée et e-mail envoyé.' : 'Décision enregistrée mais e-mail non envoyé. Utilisez « Renvoyer la décision ».';
            } catch (error) { status.textContent = error.message; form.querySelectorAll('button').forEach(button => { button.disabled = false; }); }
        });
    }

    async function markSeen(ticket) {
        const id = String(ticket.id);
        if (isSeen(ticket) || seenInFlight.has(id)) return;
        seenInFlight.add(id);
        const button = document.getElementById('markSupportSeen');
        button.disabled = true; button.textContent = 'Enregistrement…';
        try {
            const result = await adminRequest({ method: 'POST', body: JSON.stringify({
                action: 'mark_seen', id: ticket.id, updated_at: ticket.updated_at || ticket.created_at || null
            }) });
            if (!result.item || !isSeen(result.item)) throw new Error('SEEN_NOT_CONFIRMED');
            ++loadRevision;
            document.querySelector('#refreshTickets i')?.classList.remove('fa-spin');
            const index = state.tickets.findIndex(item => String(item.id) === id);
            if (index >= 0) state.tickets[index] = result.item;
            supportChanged(result.unseen_count);
            renderMetrics(); renderList({ keepDetail: true });
            if (String(state.selectedId) === id) {
                const current = document.getElementById('markSupportSeen');
                current.disabled = true; current.textContent = '✓ Vue'; current.classList.add('is-seen');
                current.setAttribute('aria-pressed', 'true');
                document.getElementById('supportSeenFeedback').textContent = 'Demande marquée comme vue.';
            }
        } catch (error) {
            if (error.message !== 'SESSION_CHANGED' && String(state.selectedId) === id) {
                const current = document.getElementById('markSupportSeen');
                current.disabled = false; current.textContent = 'Vue';
                document.getElementById('supportSeenFeedback').textContent = error.status === 409
                    ? 'Cette demande a été actualisée. Cliquez sur Actualiser avant de la marquer comme vue.'
                    : 'La demande n’a pas pu être marquée comme vue. Réessayez.';
            }
        } finally { seenInFlight.delete(id); }
    }

    async function submitReply(event) {
        event.preventDefault();
        const ticket = state.tickets.find((item) => String(item.id) === String(state.selectedId));
        if (!ticket) return;
        if (requiresAdministrator(ticket)) { renderDetail(); return; }
        const responseText = document.getElementById('adminResponse').value.trim();
        const status = 'resolved';
        const changed = responseText !== String(ticket.admin_response || '').trim();
        const refundValues = ticket.metadata?.kind === 'contract_refund_review'
            ? Object.fromEntries(new FormData(event.currentTarget)) : {};
        if (status === 'resolved' && !responseText) {
            renderDetail({ type: 'error', message: 'Ajoutez une réponse avant de clôturer la demande.' });
            document.getElementById('adminResponse')?.focus();
            return;
        }

        const button = event.submitter;
        button.disabled = true;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i>Enregistrement...';
        try {
            const result = await adminRequest({
                method: 'POST',
                body: JSON.stringify({ action: 'update', id: ticket.id, status, admin_response: responseText, ...refundValues })
            });
            ++loadRevision;
            document.querySelector('#refreshTickets i')?.classList.remove('fa-spin');
            const index = state.tickets.findIndex((item) => String(item.id) === String(ticket.id));
            if (index >= 0 && result.item) state.tickets[index] = result.item;
            supportChanged();
            renderMetrics();
            renderList();
            const message = changed
                ? result.email_sent ? 'Réponse enregistrée et envoyée par e-mail.' : 'Réponse enregistrée. Elle est visible dans l’espace élève; l’e-mail n’a pas pu être envoyé.'
                : 'Statut mis à jour.';
            renderDetail({ type: result.email_sent || !changed ? 'success' : 'error', message });
        } catch (error) {
            console.error('Réponse support:', error);
            renderDetail({ type: 'error', message: error.message === 'ADMIN_PAGE_DATA_FAILED'
                ? 'Vérifiez l’issue du remboursement, sa référence et son montant avant de clôturer.'
                : 'La réponse n’a pas pu être enregistrée.' });
        }
    }

    function loadTickets({ preserveSelection = true } = {}) {
        const key = `${window.authSession?.getToken?.()}|${loadRevision}`;
        if (loading && loadingKey === key) return loading;
        const revision = ++loadRevision;
        loadingKey = `${window.authSession?.getToken?.()}|${revision}`;
        const refreshIcon = document.querySelector('#refreshTickets i');
        refreshIcon?.classList.add('fa-spin');
        const pending = (async () => {
        try {
            const result = await adminRequest();
            if (revision !== loadRevision) return;
            state.tickets = (result.items || []).filter(ticket => !isEvaluationNotice(ticket));
            if (!preserveSelection) state.selectedId = '';
            renderMetrics();
            renderList();
            supportChanged(result.unseen_count);
        } catch (error) {
            if (error.message === 'SESSION_CHANGED' || revision !== loadRevision) return;
            console.error('Chargement des demandes:', error);
            document.getElementById('ticketsList').innerHTML = '<div class="rc-error"><i class="fas fa-triangle-exclamation"></i><p>Impossible de charger les demandes.</p></div>';
            document.getElementById('ticketDetail').innerHTML = '<div class="rc-error"><i class="fas fa-lock"></i><p>Vérifiez votre session administrateur puis actualisez.</p></div>';
        } finally {
            if (revision === loadRevision) refreshIcon?.classList.remove('fa-spin');
        }
        })();
        loading = pending;
        pending.finally(() => { if (loading === pending) loading = null; });
        return pending;
    }

    function bindControls() {
        document.querySelectorAll('.filter-btn').forEach((button) => button.addEventListener('click', () => {
            state.status = button.dataset.status;
            document.querySelectorAll('.filter-btn').forEach((item) => {
                const active = item === button;
                item.classList.toggle('active', active);
                item.setAttribute('aria-selected', String(active));
            });
            renderList();
        }));
        document.getElementById('ticketSearch').addEventListener('input', (event) => { state.search = event.target.value; renderList(); });
        document.getElementById('categoryFilter').addEventListener('change', (event) => { state.category = event.target.value; renderList(); });
        document.getElementById('refreshTickets').addEventListener('click', () => loadTickets());
        document.getElementById('logoutBtn').addEventListener('click', () => {
            window.authSession?.logout?.();
            localStorage.removeItem('ae_user');
            localStorage.removeItem('ae_access_token');
            sessionStorage.removeItem('ae_user');
            sessionStorage.removeItem('ae_access_token');
            window.location.href = 'index.html';
        });
    }

    async function init() {
        const reportLink = document.querySelector('[data-issue-admin-link]');
        if (reportLink) {
            reportLink.hidden = window.authenticatedUser?.role !== 'admin';
            if (window.BreteuilUnifiedSitePreview) reportLink.href = '/__preview/signalements/admin';
        }
        const token = window.authSession?.getToken?.();
        if (!token || state.initializedToken === token) return;
        state.initializedToken = token;
        if (!state.initialized) {
            state.initialized = true;
            bindControls();
            setInterval(() => {
                if (document.visibilityState === 'visible' && document.activeElement?.id !== 'adminResponse'
                    && !document.activeElement?.closest('#expressDecision') && !seenInFlight.size && !hasDraft()) loadTickets();
            }, 30000);
        }
        state.tickets = []; state.selectedId = '';
        renderMetrics(); renderList();
        await loadTickets({ preserveSelection: false });
    }

    window.addEventListener('auth-session-ready', init);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(init, 150), { once: true });
    else setTimeout(init, 150);
})();

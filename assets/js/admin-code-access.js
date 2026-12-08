(function () {
    'use strict';

    let accesses = [];
    let currentFilter = 'pending';

    function escapeHtml(value) {
        return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function formatDate(value) {
        const parsed = new Date(value || '');
        return Number.isNaN(parsed.getTime()) ? '-' : parsed.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    async function adminRequest(options = {}) {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('AUTH_REQUIRED');
        const response = await fetch('/.netlify/functions/admin-page-data?resource=code', {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                ...(options.headers || {})
            },
            cache: 'no-store'
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) {
            const error = new Error(result.error || 'CODE_ACCESS_REQUEST_FAILED');
            error.status = response.status;
            throw error;
        }
        return result;
    }

    function statusLabel(status) {
        return {
            pending: 'À activer',
            active: 'Accès actif',
            suspended: 'Suspendu sur le site',
            expired: 'Échu'
        }[status] || 'À vérifier';
    }

    function updateStats() {
        document.getElementById('statPending').textContent = accesses.filter((item) => item.status === 'pending').length;
        document.getElementById('statActive').textContent = accesses.filter((item) => item.status === 'active').length;
        document.getElementById('statAttention').textContent = accesses.filter((item) => item.status === 'suspended' || item.status === 'expired').length;
    }

    function accessActions(item) {
        if (item.status === 'pending') {
            return `<div class="activation-box"><label class="confirmation-check"><input type="checkbox" data-account-confirmed="${escapeHtml(item.id)}"><span>Le compte PassRousseau est créé dans Easy Système</span></label><span class="access-date"><i class="far fa-calendar"></i>Accès jusqu’au ${formatDate(item.expires_at)}</span><button class="access-btn primary" type="button" data-access-action="activate" data-id="${escapeHtml(item.id)}" disabled><i class="fas fa-check"></i>Confirmer l’activation</button></div>`;
        }
        if (item.status === 'active') {
            return `<div class="access-actions"><span class="access-date"><i class="far fa-calendar-check"></i>Activé le ${formatDate(item.activated_at)}${item.expires_at ? ` · fin ${formatDate(item.expires_at)}` : ''}</span><button class="access-btn secondary" type="button" data-access-action="suspend" data-id="${escapeHtml(item.id)}"><i class="fas fa-pause"></i>Désactiver sur ce site</button></div>`;
        }
        return `<div class="access-actions"><button class="access-btn secondary" type="button" data-access-action="reopen" data-id="${escapeHtml(item.id)}"><i class="fas fa-rotate"></i>Remettre à vérifier</button></div>`;
    }

    function renderAccesses() {
        const container = document.getElementById('paymentsList');
        const filtered = currentFilter === 'all' ? accesses : accesses.filter((item) => item.status === currentFilter);
        if (!filtered.length) {
            container.innerHTML = `<div class="empty-state"><i class="fas fa-circle-check"></i><p>${currentFilter === 'pending' ? 'Aucun accès en attente' : 'Aucun accès dans cette catégorie'}</p></div>`;
            return;
        }
        container.innerHTML = filtered.map((item) => {
            const online = item.source === 'online_payment';
            const freeCode = item.payment_method === 'free' || (item.source_pack === 'code' && Number(item.amount_paid || 0) === 0);
            const name = item.user_name || item.student_name || item.user_email;
            const amount = Number(item.amount_paid || 0);
            return `<article class="payment-card access-card ${item.status}">
                <div class="payment-header">
                    <div><div class="payment-user">${escapeHtml(name)}</div><div class="payment-date">${escapeHtml(item.user_email)}</div></div>
                    <span class="access-status ${escapeHtml(item.status)}">${statusLabel(item.status)}</span>
                </div>
                <div class="payment-info">
                    <div class="payment-info-item"><span class="payment-info-label">Origine</span><strong class="payment-info-value">${freeCode ? 'Inscription Code offerte' : online ? 'Paiement en ligne vérifié' : 'Activation au bureau'}</strong></div>
                    <div class="payment-info-item"><span class="payment-info-label">Offre</span><strong class="payment-info-value">${escapeHtml(item.pack_label || item.pack || 'Accès Code')}</strong></div>
                    <div class="payment-info-item"><span class="payment-info-label">Paiement enregistré</span><strong class="payment-info-value">${freeCode ? 'Offert' : amount > 0 ? `${amount.toLocaleString('fr-FR')} €` : online ? 'Montant vérifié' : 'Confirmé au bureau'}</strong></div>
                    <div class="payment-info-item"><span class="payment-info-label">Demande créée</span><strong class="payment-info-value">${formatDate(item.created_at)}</strong></div>
                </div>
                ${accessActions(item)}
            </article>`;
        }).join('');

        container.querySelectorAll('[data-account-confirmed]').forEach((checkbox) => {
            checkbox.addEventListener('change', () => {
                const button = container.querySelector(`[data-access-action="activate"][data-id="${checkbox.dataset.accountConfirmed}"]`);
                if (button) button.disabled = !checkbox.checked;
            });
        });
        container.querySelectorAll('[data-access-action]').forEach((button) => button.addEventListener('click', () => changeAccess(button)));
    }

    async function changeAccess(button) {
        const action = button.dataset.accessAction;
        const id = button.dataset.id;
        const status = action === 'activate' ? 'active' : action === 'suspend' ? 'suspended' : 'pending';
        if (status === 'suspended' && !window.confirm('Masquer cet accès dans l’espace élève ? Cette action ne résilie pas l’abonnement dans Easy Système.')) return;
        button.disabled = true;
        const original = button.innerHTML;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i>Mise à jour...';
        try {
            await adminRequest({ method: 'POST', body: JSON.stringify({ action: 'update', id, status, external_account_confirmed: status === 'active' }) });
            await loadAccesses();
        } catch (error) {
            button.disabled = false;
            button.innerHTML = original;
            window.alert('La mise à jour de cet accès a échoué.');
        }
    }

    async function loadAccesses() {
        try {
            const result = await adminRequest();
            accesses = result.items || [];
            updateStats();
            renderAccesses();
        } catch (error) {
            document.getElementById('paymentsList').innerHTML = '<div class="empty-state"><i class="fas fa-triangle-exclamation"></i><p>Les accès Code ne peuvent pas être chargés.</p></div>';
        }
    }

    document.querySelectorAll('.filter-btn').forEach((button) => button.addEventListener('click', () => {
        document.querySelectorAll('.filter-btn').forEach((item) => item.classList.toggle('active', item === button));
        currentFilter = button.dataset.filter;
        renderAccesses();
    }));

    document.getElementById('manualAccessForm')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const button = event.submitter;
        const feedback = document.getElementById('manualAccessFeedback');
        button.disabled = true;
        feedback.textContent = 'Enregistrement...';
        feedback.className = 'manual-feedback';
        const data = new FormData(event.currentTarget);
        try {
            await adminRequest({
                method: 'POST',
                body: JSON.stringify({
                    action: 'activate_manual',
                    email: data.get('email'),
                    student_name: data.get('student_name'),
                    amount_paid: data.get('amount_paid'),
                    payment_confirmed: data.get('payment_confirmed') === 'yes',
                    external_account_confirmed: data.get('external_account_confirmed') === 'yes'
                })
            });
            event.currentTarget.reset();
            feedback.textContent = 'Accès enregistré. Le bouton PassRousseau est maintenant disponible pour cet élève.';
            feedback.className = 'manual-feedback success';
            await loadAccesses();
        } catch (error) {
            feedback.textContent = 'Vérifie l’e-mail et les deux confirmations obligatoires.';
            feedback.className = 'manual-feedback error';
        } finally {
            button.disabled = false;
        }
    });

    document.getElementById('logoutBtn')?.addEventListener('click', () => {
        window.authSession?.logout?.();
        window.location.href = 'index.html';
    });

    if (window.authSession?.getToken?.()) loadAccesses();
    else window.addEventListener('auth-session-ready', loadAccesses, { once: true });
    window.setInterval(() => { if (window.authSession?.getToken?.()) loadAccesses(); }, 30000);
})();

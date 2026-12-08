(function (root) {
    const endpoint = '/.netlify/functions/admin-cash-installments';
    const money = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
    const calendar = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' });
    const isoCalendar = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
    });
    const pending = new Map();
    const collecting = new Set();
    const errors = {
        AUTH_REQUIRED: 'Ta session a expiré. Reconnecte-toi.',
        INVALID_CASH_INSTALLMENT: 'Vérifie le montant et la date de l’encaissement.',
        CASH_INSTALLMENTS_NOT_INSTALLED: 'Le suivi des échéances en espèces est momentanément indisponible.',
        CASH_INSTALLMENT_NOT_FOUND: 'Échéancier introuvable. Rouvre la fiche de l’élève.',
        CASH_INSTALLMENT_ALREADY_PAID: 'Cette échéance a déjà été enregistrée. Rouvre la fiche de l’élève.',
        CASH_INSTALLMENT_AMOUNT_MISMATCH: 'Le montant doit correspondre exactement au solde de l’échéance.',
        INVALID_CASH_PAYMENT_DATE: 'Vérifie la date réelle d’encaissement. Elle doit être comprise entre le premier paiement et aujourd’hui.',
        CASH_INSTALLMENT_CONFIRMATION_UNAVAILABLE: 'Impossible de vérifier l’enregistrement. Rouvre la fiche ou réessaie avec les mêmes valeurs.',
        CASH_INSTALLMENT_REQUEST_REUSED: 'Cette demande correspond déjà à un autre encaissement. Vérifie la fiche de l’élève.'
    };

    function formatDate(value) {
        const date = new Date(`${value}T12:00:00Z`);
        return Number.isFinite(date.getTime()) ? calendar.format(date) : 'date indisponible';
    }

    async function request(query, body) {
        const token = root.authSession?.getToken?.();
        if (!token) throw new Error('AUTH_REQUIRED');
        const response = await fetch(endpoint + query, {
            method: body ? 'POST' : 'GET', cache: 'no-store',
            headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        const data = await response.json().catch(() => null);
        if (token !== root.authSession?.getToken?.()) throw new Error('AUTH_REQUIRED');
        if (!response.ok || !data?.ok) throw new Error(data?.error || 'CASH_INSTALLMENT_FAILED');
        return data;
    }

    function appendPlan(host, plan, onCollected) {
        const amount = Number(plan.second_amount_cents);
        const first = Number(plan.first_amount_cents);
        if (!plan.id || !Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(first) || first <= 0) return;
        const article = document.createElement('article');
        article.className = 'admin-cash-installment';
        article.innerHTML = '<h4></h4><p data-cash-first></p><p data-cash-second role="status"></p>';
        article.querySelector('h4').textContent = plan.pack_label || 'Forfait';
        article.querySelector('[data-cash-first]').textContent = `Premier règlement · ${money.format(first / 100)} reçu le ${formatDate(plan.first_paid_on)}`;
        const second = article.querySelector('[data-cash-second]');
        const showPaid = paidOn => {
            second.textContent = `Deuxième règlement · ${money.format(amount / 100)} reçu le ${formatDate(paidOn)}`;
            second.className = 'admin-cash-paid';
        };
        if (plan.status === 'paid') showPaid(plan.second_paid_on);
        else if (plan.status === 'open') {
            const today = isoCalendar.format(new Date());
            const overdue = String(plan.second_due_on) < today;
            second.textContent = `Deuxième règlement · ${money.format(amount / 100)} à encaisser le ${formatDate(plan.second_due_on)}${overdue ? ' · En retard' : ''}`;
            if (overdue) second.className = 'admin-cash-overdue';
            const details = document.createElement('details');
            details.className = 'ap-course-details';
            details.innerHTML = '<summary>Enregistrer le deuxième encaissement</summary><form class="admin-cash-collection"><label>Montant encaissé (€)<input name="amount" type="number" min="0.01" step="0.01" required inputmode="decimal"></label><label>Date réelle d’encaissement<input name="date" type="date" required></label><label class="admin-cash-confirmation"><input name="confirmed" type="checkbox" required> Je confirme avoir encaissé ce règlement en espèces.</label><button class="ap-action-button ap-action-primary" type="submit">Confirmer l’encaissement</button><p role="status" aria-live="polite"></p></form>';
            const form = details.querySelector('form');
            const amountInput = form.querySelector('[name="amount"]');
            const dateInput = form.querySelector('[name="date"]');
            const confirmation = form.querySelector('[name="confirmed"]');
            const button = form.querySelector('button');
            const feedback = form.querySelector('[role="status"]');
            amountInput.value = (amount / 100).toFixed(2);
            dateInput.min = plan.first_paid_on || '';
            dateInput.max = today;
            dateInput.value = today;
            if (root.BreteuilLocalLessonSchedulePreview?.readOnly === true) {
                button.disabled = true;
                feedback.textContent = 'Aperçu local en lecture seule.';
            }
            amountInput.addEventListener('input', () => { confirmation.checked = false; });
            dateInput.addEventListener('input', () => { confirmation.checked = false; });
            form.addEventListener('submit', async event => {
                event.preventDefault();
                if (collecting.has(plan.id) || root.BreteuilLocalLessonSchedulePreview?.readOnly === true) return;
                dateInput.max = isoCalendar.format(new Date());
                if (!form.reportValidity()) return;
                const paid = Math.round(Number(amountInput.value) * 100);
                if (paid !== amount) {
                    feedback.textContent = errors.CASH_INSTALLMENT_AMOUNT_MISMATCH;
                    amountInput.focus();
                    return;
                }
                const paidOn = dateInput.value;
                const fingerprint = `${paid}|${paidOn}`;
                if (pending.get(plan.id)?.fingerprint !== fingerprint) {
                    pending.set(plan.id, { fingerprint, requestId: root.crypto.randomUUID() });
                }
                collecting.add(plan.id);
                button.disabled = true;
                feedback.textContent = 'Enregistrement en cours…';
                try {
                    const data = await request('', { plan_id: plan.id, request_id: pending.get(plan.id).requestId,
                        amount_cents: paid, paid_on: paidOn, confirmed: confirmation.checked });
                    if (data.plan?.id !== plan.id || data.plan?.status !== 'paid') throw new Error('CASH_INSTALLMENT_FAILED');
                    pending.delete(plan.id);
                    showPaid(data.plan.second_paid_on);
                    details.remove();
                    try { onCollected?.(); } catch (error) { console.warn('Échéance enregistrée, actualisation du planning:', error); }
                } catch (error) {
                    feedback.textContent = errors[error.message] || 'Encaissement non confirmé. Vérifie les informations et réessaie avec les mêmes valeurs.';
                } finally {
                    collecting.delete(plan.id);
                    button.disabled = false;
                }
            });
            article.appendChild(details);
        }
        host.appendChild(article);
    }

    async function mount(host, email, onCollected) {
        if (!host || !email || (root.authSession?.getCachedUser?.()?.role || root.authenticatedUser?.role) !== 'admin') return;
        const content = host.querySelector('[data-cash-installment-content]');
        try {
            const { plans } = await request(`?${new URLSearchParams({ email })}`);
            if (!host.isConnected || !Array.isArray(plans)) return;
            content.replaceChildren();
            plans.filter(plan => (plan.payment_method || 'cash') === 'cash')
                .forEach(plan => appendPlan(content, plan, onCollected));
            host.hidden = !content.childElementCount;
        } catch (error) {
            if (!host.isConnected) return;
            content.textContent = errors[error.message] || 'Impossible de vérifier les échéances en espèces.';
            host.hidden = false;
        }
    }

    root.adminCashInstallments = { mount };
})(window);

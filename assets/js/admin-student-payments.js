(function (root) {
    const profileEndpoint = 'admin-student-payments';
    const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
    const calendar = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'Europe/Paris' });
    const isoDate = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Paris' });
    const labels = { stripe: 'Carte bancaire (Stripe)', paypal: 'PayPal', cash: 'Espèces', cheque: 'Chèque', virement: 'Virement' };
    const money = cents => euros.format(cents / 100);
    const date = value => calendar.format(new Date(value.length === 10 ? value + 'T12:00:00Z' : value));
    const preview = () => root.BreteuilLocalLessonSchedulePreview?.readOnly === true;
    const errors = {
        AUTH_REQUIRED: 'Ta session a expiré. Reconnecte-toi.',
        PAYMENT_CHECK_NOT_OPEN: 'Ce règlement a déjà changé de statut. Rouvre la fiche pour le vérifier.',
        PACK_PAYMENT_RECEIPT_ALREADY_CONFIRMED: 'Ce règlement a déjà été encaissé.',
        CASH_INSTALLMENT_ALREADY_PAID: 'Cette échéance a déjà été encaissée.',
        CONTRACT_RECEIPT_ALREADY_CONFIRMED: 'Cette échéance a déjà été encaissée.',
        CONTRACT_RECEIPT_STRIPE_PENDING: 'Un paiement par carte est en cours pour cette échéance.',
        CONTRACT_RECEIPT_AMOUNT_EXCEEDED: 'Ce montant dépasse le reste dû pour cette échéance.'
    };

    async function request(endpoint, { studentId, body } = {}) {
        const token = root.authSession?.getToken?.();
        if (!token) throw new Error('AUTH_REQUIRED');
        const query = studentId ? '?' + new URLSearchParams({ student_id: studentId }) : '';
        const result = await fetch('/.netlify/functions/' + endpoint + query, {
            method: body ? 'POST' : 'GET', cache: 'no-store',
            headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        const data = await result.json().catch(() => null);
        if (token !== root.authSession?.getToken?.()) throw new Error('AUTH_REQUIRED');
        if (!result.ok || !data?.ok) throw new Error(data?.error || 'PAYMENT_PROFILE_UNAVAILABLE');
        return data;
    }

    function appendText(parent, tag, message) {
        const node = parent.appendChild(document.createElement(tag));
        node.textContent = message;
        return node;
    }

    function confirmReceipt(row, paidOn, reference) {
        if (row.kind === 'professional') {
            return request('admin-contracts', { body: { action: 'record_review_receipt', contract_id: row.contract_id,
                receipt: { entry_id: row.id, paid_on: paidOn, reference } } });
        }
        return request('admin-pack-payment-receipts', { body: { id: row.id, confirmed: true, paid_on: paidOn, reference,
            ...(row.kind === 'installment' ? { kind: 'installment', action: 'received', amount_cents: row.cents } : {}) } });
    }

    function renderManual(content, row, studentId, collectionEnabled, refresh, onCollected) {
        const card = content.appendChild(document.createElement('article'));
        card.className = 'admin-cash-installment';
        const schedule = [row.kind === 'installment' ? 'Deuxième règlement' : row.stage ? `Échéance ${row.stage}` : null, row.label];
        appendText(card, 'h4', schedule.filter(Boolean).join(' · ') || 'Forfait');
        appendText(card, 'p', `${labels[row.method]} · ${money(row.cents)}${row.due_on ? ' · échéance le ' + date(row.due_on) : ''}`);
        if (row.first_paid_on) appendText(card, 'p', `Premier règlement encaissé · ${money(row.first_cents)} le ${date(row.first_paid_on)}`);
        const status = appendText(card, 'p', row.paid_on ? `Encaissé le ${date(row.paid_on)}`
            : row.checked_at ? `Non encaissé · vérifié le ${date(row.checked_at)}` : 'À encaisser');
        status.className = row.paid_on ? 'admin-cash-paid' : 'admin-cash-overdue';
        if (row.paid_on || row.can_collect === false || preview()) return;

        const actions = card.appendChild(document.createElement('div'));
        actions.className = 'admin-payment-actions';
        const details = actions.appendChild(document.createElement('details'));
        details.className = 'ap-course-details';
        appendText(details, 'summary', 'Encaissé');
        const form = details.appendChild(document.createElement('form'));
        form.className = 'admin-cash-collection';
        form.innerHTML = '<label>Date réelle d’encaissement<input name="paid_on" type="date" required></label>'
            + '<label>Référence du règlement<input name="reference" type="text" minlength="3" maxlength="180" required></label>'
            + '<label class="admin-cash-confirmation"><input type="checkbox" name="confirm" required> Je confirme avoir reçu ce règlement.</label>'
            + '<button type="submit" class="ap-action-button ap-action-primary">Confirmer l’encaissement</button>';
        const input = form.querySelector('[name="paid_on"]');
        input.value = input.max = isoDate.format(new Date());
        if (row.first_paid_on) input.min = row.first_paid_on;
        const submit = form.querySelector('button');
        const mark = appendText(actions, 'button', 'Non encaissé');
        mark.className = 'ap-action-button';
        mark.type = 'button';
        mark.hidden = !collectionEnabled || Boolean(row.checked_at);
        const feedback = appendText(card, 'p', '');
        feedback.setAttribute('role', 'status');
        const run = async (operation, collected) => {
            if (submit.disabled || !card.isConnected) return;
            mark.disabled = submit.disabled = true;
            feedback.textContent = 'Enregistrement en cours…';
            try {
                await operation();
            } catch (error) {
                feedback.textContent = errors[error.message] || 'Enregistrement non confirmé. Vérifie les informations et réessaie.';
                return;
            } finally {
                mark.disabled = submit.disabled = false;
            }
            feedback.textContent = collected ? 'Encaissement enregistré.' : 'Statut enregistré.';
            if (collected) {
                try { onCollected?.(); }
                catch (error) { console.warn('Encaissement enregistré, actualisation du planning :', error); }
            }
            await refresh();
        };
        mark.addEventListener('click', () => run(() => request(profileEndpoint, { body: {
            student_id: studentId, id: row.id, kind: row.kind, action: 'not_received'
        } }), false));
        form.addEventListener('submit', event => {
            event.preventDefault();
            const reference = form.querySelector('[name="reference"]').value.trim();
            if (reference.length < 3) {
                feedback.textContent = 'Saisis une référence de règlement d’au moins trois caractères.';
                return;
            }
            if (!form.querySelector('[name="confirm"]').checked) return;
            run(() => confirmReceipt(row, input.value, reference), true);
        });
    }

    async function mount(host, student, onCollected) {
        if (!host || !student?.id || (root.authSession?.getCachedUser?.()?.role || root.authenticatedUser?.role) !== 'admin') return;
        const content = host.querySelector('[data-student-payment-content]');
        host.hidden = false;
        let revision = 0;
        const refresh = async () => {
            const requested = ++revision;
            try {
                const profile = await request(profileEndpoint, { studentId: student.id });
                if (!host.isConnected || requested !== revision) return;
                content.replaceChildren();
                if (profile.selected_method) {
                    appendText(content, 'p', `Mode indiqué à l’inscription · ${labels[profile.selected_method]}`);
                }
                for (const plan of profile.stripe_plans) {
                    const card = content.appendChild(document.createElement('article'));
                    card.className = 'admin-cash-installment';
                    appendText(card, 'h4', plan.label || 'Forfait');
                    appendText(card, 'p', `Carte bancaire (Stripe) · ${money(plan.total_cents)} · ${plan.paid_count} échéance(s) enregistrée(s) sur ${plan.count}`);
                    if (plan.status === 'past_due') appendText(card, 'p', 'Échéance en retard');
                    else if (plan.next && plan.paid_count < plan.count) appendText(card, 'p', `Prochaine échéance prévue le ${date(plan.next)}`);
                }
                if (profile.manual.length) {
                    appendText(content, 'h4', 'Suivi des règlements à l’agence');
                    profile.manual.sort((a, b) => Number(Boolean(a.paid_on)) - Number(Boolean(b.paid_on)));
                    for (const row of profile.manual) renderManual(content, row, student.id, profile.collection_enabled, refresh, onCollected);
                }
                if (profile.history.length) {
                    const history = content.appendChild(document.createElement('details'));
                    history.className = 'ap-course-details';
                    history.open = !profile.manual.length && !profile.stripe_plans.length;
                    appendText(history, 'summary', 'Règlements enregistrés');
                    const list = history.appendChild(document.createElement('ul'));
                    for (const row of profile.history) {
                        appendText(list, 'li', [labels[row.method], money(row.cents), date(row.date), row.label, row.proof].filter(Boolean).join(' · '));
                    }
                }
                if (!profile.manual.length && !profile.stripe_plans.length && !profile.history.length) {
                    appendText(content, 'p', profile.selected_method
                        ? 'Aucun encaissement confirmé dans le dossier.' : 'Mode de paiement et encaissement à vérifier.');
                }
            } catch (error) {
                if (!host.isConnected || requested !== revision) return;
                content.replaceChildren();
                appendText(content, 'p', errors[error.message] || 'Impossible de charger les règlements.');
                const retry = appendText(content, 'button', 'Réessayer');
                retry.type = 'button';
                retry.className = 'ap-action-button';
                retry.addEventListener('click', refresh);
            }
        };
        await refresh();
    }

    root.adminStudentPayments = { mount };
})(window);

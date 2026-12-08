(function () {
    const statusLabels = { pending: 'En attente', in_progress: 'En cours', resolved: 'Traitée', closed: 'Clôturée' };
    function escapeHtml(value) { return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
    function safeImageUrl(value) { const url = String(value || ''); return /^(https:\/\/|assets\/[a-z0-9._/-]+$)/i.test(url) ? url : 'assets/moniteur.png'; }
    function ratingStars(value) { const rounded = Math.round(Number(value || 0)); return `${'<i class="fas fa-star"></i>'.repeat(rounded)}${'<i class="far fa-star"></i>'.repeat(Math.max(0, 5 - rounded))}`; }
    function token() { return window.authSession?.getToken?.() || ''; }
    function date(value) {
        const parsed = new Date(value || '');
        return Number.isNaN(parsed.getTime()) ? '-' : parsed.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    }
    function money(value) { return Number(value || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }); }
    const pendingReads = new Map();
    const readVersions = new Map();
    async function request(path, options = {}) {
        const { refresh = false, ...fetchOptions } = options;
        const sessionToken = token();
        const reading = !options.method || options.method === 'GET';
        if (!reading || refresh) readVersions.set(path, (readVersions.get(path) || 0) + 1);
        const key = JSON.stringify([sessionToken, path, readVersions.get(path) || 0]);
        if (reading && pendingReads.has(key)) return pendingReads.get(key);
        const pending = (async () => {
            const response = await fetch(path, { ...fetchOptions, headers: { Authorization: `Bearer ${sessionToken}`, ...(fetchOptions.headers || {}) }, cache: 'no-store' });
            const payload = await response.json().catch(() => ({}));
            if (sessionToken !== token()) throw new Error('STALE_SESSION');
            if (!response.ok || !payload.ok) {
                const error = new Error(payload.error || 'REQUEST_FAILED');
                error.status = response.status;
                if (typeof payload.message === 'string') error.feedback = payload.message;
                throw error;
            }
            if (!reading) readVersions.set(path, (readVersions.get(path) || 0) + 1);
            return payload;
        })();
        if (reading) pendingReads.set(key, pending);
        try { return await pending; }
        finally { if (pendingReads.get(key) === pending) pendingReads.delete(key); }
    }
    function heading(eyebrow, title, text) {
        return `<div class="sj-heading"><div><p class="sj-eyebrow">${escapeHtml(eyebrow)}</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></div></div>`;
    }
    let contractsReadRevision = 0;
    function awaitsRepresentative(contract) {
        return contract.representative_signature_separate === true
            && (contract.representative_pending === true || contract.status === 'awaiting_representative');
    }
    function representativeWaitingMessage(invited) {
        return invited === true
            ? 'Ta signature est enregistrée. Un lien a été envoyé par e-mail à ton représentant légal pour qu’il signe le même contrat.'
            : 'Ta signature est enregistrée. L’invitation à signer de ton représentant légal est en cours d’envoi.';
    }
    function contractStatus(contract) {
        if (awaitsRepresentative(contract)) return 'En attente du représentant légal';
        if (contract.school_signature_method === 'automatic_school_stamp') return 'Signature élève enregistrée · auto-école en attente';
        if (contract.status === 'fully_signed' || (contract.status === 'accepted_online' && contract.school_signed_at && contract.school_signature_method !== 'automatic_school_stamp')) {
            return contract.representative_signature_separate === true ? 'Contrat signé' : 'Contrat signé par l’élève et l’auto-école';
        }
        if (contract.status === 'accepted_online') return 'Signature enregistrée · en attente de l’auto-école';
        if (contract.status === 'declined') return contract.refund_status === 'refunded' ? 'Contrat refusé · remboursement enregistré'
            : contract.refund_status === 'not_due' ? 'Contrat refusé · réponse de l’agence disponible' : 'Contrat refusé · restitution à examiner';
        return contract.status === 'signed_copy' ? 'Copie signée disponible'
            : contract.signature_channel === 'verified_copy' ? 'À signer avec l’agence' : 'À lire et signer';
    }
    function contractNoticeLink(type, reference = '') {
        const withdrawal = type === 'withdrawal';
        const page = withdrawal ? 'retractation.html' : 'resiliation.html';
        const fragment = reference ? `#contrat=${encodeURIComponent(String(reference).slice(0, 100))}` : '';
        const label = withdrawal ? 'Renoncer au contrat ici' : 'Résilier mon contrat';
        return `<a class="sp-button secondary" href="${escapeHtml(page + fragment)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    }

    function hasContractWithdrawal(contract) {
        return contract.status !== 'declined' && contract.framework?.rules?.withdrawal_days > 0;
    }
    const professionalPaymentEndpoint = '/.netlify/functions/student-professional-payment';
    const professionalPaymentPending = new Set();
    const classicSwitchEndpoint = '/.netlify/functions/student-classic-contract-switch';
    const classicSwitchCheckouts = new Set();
    const classicSwitchActivations = new Set();
    let classicSwitchReturnChecks = 0;
    const classicPersonalChoices = ['selection_error', 'purpose_changed'];

    function classicSwitchRequest(action, data = {}) {
        return request(classicSwitchEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, ...data }) });
    }

    function classicSwitchForm(previousReason) {
        return `<form class="sp-form" data-classic-switch-request>
            <label class="sp-field">Pourquoi passes-tu en formation classique ?
                <select name="personal_choice" required>
                    <option value="">Sélectionne ta situation</option>
                    <option value="selection_error">J’ai choisi le parcours pro par erreur</option>
                    <option value="purpose_changed">Mon projet a changé</option>
                </select>
            </label>
            <label class="sp-field">Précise ta situation en quelques mots<textarea name="reason" minlength="5" maxlength="1000" required>${escapeHtml(previousReason || '')}</textarea></label>
            <label class="sp-contract-confirm"><input type="checkbox" name="confirmed" required><span>Je poursuis ma formation à titre personnel et je la finance moi-même, sans employeur ni organisme financeur.</span></label>
            <div class="sp-actions"><button type="submit" class="sp-button primary">Vérifier mon passage en classique</button></div>
            <p class="sp-feedback" role="status"></p>
        </form>`;
    }

    function classicSwitchMarkup(result, replacement) {
        const change = result.switch;
        const title = '<h2>Passer en formation classique</h2>';
        const status = (message) => `<p role="status">${message}</p>`;
        if (!change || change.state === 'declined') {
            const previous = change ? status(change.decline_reason
                ? escapeHtml(change.decline_reason) : 'La précédente demande de changement est fermée.') : '';
            const retry = result.eligible === true ? classicSwitchForm() : '';
            return previous || retry ? title + previous + retry : '';
        }
        const verificationMessage = result.verification_message || change.verification_message;
        const verificationFeedback = '<p class="sp-feedback" role="status" data-classic-switch-payment-status></p>';
        const verifyAction = '<button type="button" class="sp-button secondary" data-classic-switch-verify>Relancer la vérification</button>';
        const cancelAction = '<button type="button" class="sp-button secondary" data-classic-switch-cancel>Annuler le changement</button>';
        if (change.state === 'pending') {
            if (!classicPersonalChoices.includes(change.personal_choice)) {
                return title + status('Confirme ta situation pour lancer la vérification automatique.') + classicSwitchForm(change.reason);
            }
            return title + status(verificationMessage ? escapeHtml(verificationMessage) : 'Vérification automatique de ton dossier et des versements déjà encaissés.')
                + `<div class="sp-actions">${verifyAction}${cancelAction}</div>${verificationFeedback}`;
        }
        if (change.state === 'payment_review') return title + status('Paiement reçu. Ton dossier est en cours de vérification.')
            + '<div class="sp-actions"><button type="button" class="sp-button secondary" data-classic-switch-refresh>Actualiser le statut</button></div>';
        if (change.state === 'activated') return title + status('Ta formation classique est active. Tes cours restants sont disponibles à la réservation selon ton forfait.')
            + '<div class="sp-actions"><a class="sp-button primary" href="#conduite-planifier">Réserver mes cours</a></div>';
        if (change.state !== 'approved') return title + status('Ton changement est en cours de vérification.');
        if (replacement?.status === 'declined') return title + status('Tu as refusé le nouveau contrat.')
            + `<div class="sp-actions">${cancelAction}</div>${verificationFeedback}`;
        const haveAmounts = [change.total_cents, change.paid_cents, change.remaining_cents].every(cents => Number.isSafeInteger(cents) && cents >= 0);
        const totals = haveAmounts ? `<dl class="sp-classic-switch-totals">
            <div><dt>Prix du forfait</dt><dd>${escapeHtml(money(change.total_cents / 100))}</dd></div>
            <div><dt>Déjà encaissé</dt><dd>${escapeHtml(money(change.paid_cents / 100))}</dd></div>
            <div><dt>Solde à régler</dt><dd>${escapeHtml(money(change.remaining_cents / 100))}</dd></div>
        </dl>` : '';
        const pay = haveAmounts && change.signed === true && change.can_pay === true && change.remaining_cents > 0;
        const showSignature = !change.signed && change.new_contract_id;
        const representativePending = replacement && awaitsRepresentative(replacement);
        const notice = pay ? 'Règle ton solde en une fois pour activer ta formation classique.'
            : representativePending ? 'Ton représentant légal doit maintenant signer le nouveau contrat.'
            : showSignature ? 'Lis et signe ton nouveau contrat de formation classique.'
            : change.signed && /^\d{4}-\d{2}-\d{2}$/.test(change.payment_available_on || '')
                ? `Le règlement du solde sera disponible le ${date(change.payment_available_on)}.`
            : change.signed ? 'Nous vérifions l’activation ou le règlement de ta formation classique.'
            : verificationMessage ? escapeHtml(verificationMessage) : 'Tes versements ont été vérifiés. Ton nouveau contrat est en préparation.';
        const action = pay ? `<button type="button" class="sp-button primary" data-classic-switch-pay>Payer ${escapeHtml(money(change.remaining_cents / 100))} en une fois</button>`
            : showSignature ? '<button type="button" class="sp-button primary" data-classic-switch-sign>Voir mon nouveau contrat</button>'
            : !change.new_contract_id && classicPersonalChoices.includes(change.personal_choice) ? verifyAction
            : '<button type="button" class="sp-button secondary" data-classic-switch-refresh>Actualiser le statut</button>';
        const canCancel = !change.signed && !replacement?.signed_at && !representativePending && classicPersonalChoices.includes(change.personal_choice);
        return title + status(notice) + totals + `<div class="sp-actions">${action}${canCancel ? cancelAction : ''}</div>${verificationFeedback}`;
    }

    async function bindClassicSwitch(section, { current, contracts, setSwitch, latestSwitch }) {
        try {
            const result = latestSwitch || await request(classicSwitchEndpoint);
            if (!current()) return;
            const change = result.switch;
            setSwitch(change);
            const replacement = change?.new_contract_id && contracts.find(contract => contract.id === change.new_contract_id);
            const markup = classicSwitchMarkup(result, replacement);
            if (!markup) return;
            section.innerHTML = markup;
            section.hidden = false;
            const contractPanel = section.closest('[data-sj-panel="contract"]');
            if (['approved', 'payment_review', 'activated'].includes(change?.state)) {
                for (const payment of contractPanel.querySelectorAll('[data-professional-payment]')) {
                    if (payment.dataset.professionalPayment === change.original_contract_id) payment.remove();
                }
            }
            if (change?.state === 'activated') {
                const original = Array.from(contractPanel.querySelectorAll('[data-contract-document]')).find(document =>
                    document.dataset.contractDocument === change.original_contract_id);
                const status = original?.querySelector('[data-contract-status]');
                if (status) status.textContent = 'Contrat professionnel clôturé';
            }
            const returnUrl = window.location.href ? new URL(window.location.href) : null;
            if (change?.state === 'activated' && change.id && !classicSwitchActivations.has(change.id)) {
                classicSwitchActivations.add(change.id);
                void window.refreshStudentBookingEarlyStart?.();
                void window.refreshStudentSessions?.();
                void window.studentJourney?.loadJourney?.();
                if (returnUrl?.searchParams.has('classic_switch')) {
                    returnUrl.searchParams.delete('classic_switch');
                    history.replaceState(null, '', returnUrl.href);
                }
            }
            const refresh = (result = null) => renderContracts({ preserve: true, latestSwitch: result });
            const switchControls = section.querySelectorAll('[data-classic-switch-verify], [data-classic-switch-cancel]');
            const lockSwitchControls = disabled => switchControls.forEach(control => { control.disabled = disabled; });
            section.querySelector('[data-classic-switch-refresh]')?.addEventListener('click', () => void refresh());
            section.querySelector('[data-classic-switch-verify]')?.addEventListener('click', async event => {
                const button = event.currentTarget;
                if (!current() || button.disabled) return;
                const feedback = section.querySelector('[data-classic-switch-payment-status]');
                lockSwitchControls(true);
                feedback.textContent = 'Vérification automatique en cours…';
                try {
                    const checked = await classicSwitchRequest('verify');
                    if (current()) await refresh(checked.switch ? checked : null);
                } catch {
                    if (current()) feedback.textContent = 'La vérification est momentanément indisponible. Réessaie dans un instant.';
                } finally {
                    lockSwitchControls(false);
                }
            });
            section.querySelector('[data-classic-switch-cancel]')?.addEventListener('click', async event => {
                const button = event.currentTarget;
                if (!current() || button.disabled) return;
                const feedback = section.querySelector('[data-classic-switch-payment-status]');
                lockSwitchControls(true);
                try {
                    const cancelled = await classicSwitchRequest('cancel');
                    if (current()) await refresh(cancelled.switch ? cancelled : null);
                } catch {
                    if (current()) feedback.textContent = 'L’annulation n’a pas pu être confirmée. Actualise ton dossier avant de réessayer.';
                } finally {
                    lockSwitchControls(false);
                }
            });
            section.querySelector('[data-classic-switch-sign]')?.addEventListener('click', () => {
                const card = Array.from(contractPanel.querySelectorAll('[data-contract-document]')).find(document =>
                    document.dataset.contractDocument === change.new_contract_id);
                if (card) {
                    card.focus({ preventScroll: true });
                    card.scrollIntoView({ block: 'start' });
                } else refresh();
            });
            section.querySelector('[data-classic-switch-request]')?.addEventListener('submit', async event => {
                event.preventDefault();
                const form = event.currentTarget;
                const button = form.querySelector('button');
                const feedback = form.querySelector('[role="status"]');
                const reason = form.querySelector('[name="reason"]').value.trim();
                const personalChoice = form.querySelector('[name="personal_choice"]').value;
                const confirmed = form.querySelector('[name="confirmed"]').checked;
                if (button.disabled || !current()) return;
                if (!classicPersonalChoices.includes(personalChoice) || !confirmed) { feedback.textContent = 'Choisis ta situation et confirme que tu poursuis à titre personnel.'; return; }
                if (reason.length < 5) { feedback.textContent = 'Décris ton changement de formation en quelques mots.'; return; }
                button.disabled = true;
                feedback.textContent = 'Vérification automatique en cours…';
                try {
                    const checked = await classicSwitchRequest('request', { reason, personal_choice: personalChoice, confirmed });
                    if (current()) await refresh(checked.switch ? checked : null);
                } catch {
                    if (current()) feedback.textContent = 'La demande n’a pas pu être envoyée. Réessaie dans un instant.';
                } finally {
                    button.disabled = false;
                }
            });
            section.querySelector('[data-classic-switch-pay]')?.addEventListener('click', async event => {
                const button = event.currentTarget;
                if (!current() || !contractPanel.classList.contains('active') || classicSwitchCheckouts.has(change.id)) return;
                const feedback = section.querySelector('[data-classic-switch-payment-status]');
                classicSwitchCheckouts.add(change.id);
                button.disabled = true;
                feedback.textContent = 'Ouverture du paiement sécurisé…';
                let navigating = false;
                try {
                    const checkout = await classicSwitchRequest('checkout');
                    if (!current() || !contractPanel.classList.contains('active')) return;
                    if (!checkout.url && (checkout.processing === true || checkout.confirmed === true)) {
                        await refresh();
                        return;
                    }
                    const url = new URL(checkout.url);
                    if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password) throw new Error('INVALID_CHECKOUT_URL');
                    window.location.assign(url.href);
                    navigating = true;
                } catch (error) {
                    if (current()) {
                        if (error.feedback) feedback.textContent = error.feedback;
                        else if (error.status === 409) await refresh();
                        else feedback.textContent = 'Le paiement n’a pas pu être ouvert. Réessaie dans un instant.';
                    }
                } finally {
                    classicSwitchCheckouts.delete(change.id);
                    if (!navigating) button.disabled = false;
                }
            });
            if (returnUrl?.searchParams.get('classic_switch') === 'return' && change?.state === 'approved') {
                const feedback = section.querySelector('[data-classic-switch-payment-status]');
                if (classicSwitchReturnChecks < 4) {
                    if (feedback) feedback.textContent = 'Vérification de ton paiement…';
                    const pay = section.querySelector('[data-classic-switch-pay]');
                    if (pay) pay.disabled = true;
                    classicSwitchReturnChecks++;
                    setTimeout(() => { if (current()) void refresh(); }, 3000);
                } else {
                    returnUrl.searchParams.delete('classic_switch');
                    history.replaceState(null, '', returnUrl.href);
                }
            }
        } catch {
            if (!current()) return;
            section.hidden = false;
            section.innerHTML = '<h2>Passer en formation classique</h2><p role="status">Le statut du changement ne peut pas être vérifié pour le moment.</p><div class="sp-actions"><button type="button" class="sp-button secondary">Réessayer</button></div>';
            section.querySelector('button').addEventListener('click', () => void renderContracts({ preserve: true }));
        }
    }

    function professionalPaymentPlaceholder(contract) {
        if (contract.framework?.kind !== 'self_funded_professional' || contract.status === 'declined' || contract.professional_payment_suspended === true
            || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(contract.id || '')) return '';
        return `<section class="sp-contract-payment" data-professional-payment="${escapeHtml(contract.id)}" aria-label="Échéancier de formation"><h3>Échéancier de formation</h3><p role="status">Vérification des versements…</p></section>`;
    }

    function professionalPaymentMarkup(payment) {
        const firstPaymentDate = payment.payment_from || '';
        const messages = {
            awaiting_signatures: 'Le délai de rétractation débute après signature des deux parties. Aucun paiement avant la fin de ce délai.',
            awaiting_activation: 'L’agence prépare l’activation de ta formation.',
            withdrawal: payment.withdrawal_ends_on
                ? `Aucun paiement pendant ton délai de rétractation, jusqu’au ${date(payment.withdrawal_ends_on)} inclus.${firstPaymentDate ? ` Premier versement possible à partir du ${date(firstPaymentDate)}.` : ''}`
                : 'Aucun paiement pendant ton délai de rétractation. Le premier versement sera possible après son expiration.',
            awaiting_progress: Number.isInteger(payment.next_completed_courses) && payment.next_completed_courses > 0
                ? `Le prochain versement sera possible après ${payment.next_completed_courses} cours effectivement réalisés.`
                : 'Le prochain versement sera proposé selon l’avancement de ta formation.',
            due: 'Ton prochain versement est disponible.',
            processing: 'Le règlement est en cours de vérification par Stripe. Actualise pour consulter son état.',
            attendance_review_required: 'L’agence doit vérifier un cours de ton bloc actuel avant le prochain versement. Contacte-la pour reprendre ta formation.',
            schedule_unavailable: 'L’agence doit vérifier la répartition des cours et des versements de ton contrat.',
            declined: 'Ce contrat a été refusé. Aucun versement n’est demandé.',
            paid: 'Tous les versements du contrat sont réglés.'
        };
        const canPay = payment.state === 'due' && Number.isSafeInteger(payment.due_cents) && payment.due_cents > 0;
        const waiting = ['awaiting_signatures', 'awaiting_activation', 'withdrawal'].includes(payment.state);
        const declined = payment.state === 'declined';
        const totals = Number.isSafeInteger(payment.paid_cents) && Number.isSafeInteger(payment.total_cents)
            ? `<p><strong>${escapeHtml(money(payment.paid_cents / 100))}</strong> réglés sur ${escapeHtml(money(payment.total_cents / 100))}</p>` : '';
        const bookingBalance = Number.isSafeInteger(payment.available_courses)
            ? `<p><strong>${payment.available_courses}</strong> ${payment.available_courses === 1 ? 'cours réservable' : 'cours réservables'}</p>` : '';
        const statuses = { paid: 'Réglé', due: 'À régler', pending: 'À venir', processing: 'En vérification' };
        const stages = (Array.isArray(payment.stages) ? payment.stages : [])
            .filter(stage => Number.isSafeInteger(stage?.amount_cents) && stage.amount_cents >= 0)
            .map((stage, index, schedule) => {
                const status = (waiting || declined) && stage.status === 'due' ? 'pending' : stage.status;
                const blockCourses = stage.unlocked_courses - (schedule[index - 1]?.unlocked_courses ?? 0);
                const courseLabel = Number.isSafeInteger(blockCourses) && blockCourses > 0 ? ` · ${blockCourses} cours` : '';
                const partial = Number.isSafeInteger(stage.received_cents) && stage.received_cents > 0
                    && stage.received_cents < stage.amount_cents;
                const stageLabel = partial ? `${money(stage.received_cents / 100)} encaissés` : statuses[status] || 'À venir';
                return `<li><span>${escapeHtml(stage.label || 'Versement')}${courseLabel}</span><strong>${escapeHtml(money(stage.amount_cents / 100))}</strong><span class="sp-status ${status === 'paid' ? 'good' : status === 'due' || partial ? 'pending' : ''}">${escapeHtml(stageLabel)}</span></li>`;
            }).join('');
        const invoices = payment.paid_cents > 0 ? '<a class="sp-button secondary" href="#mon-parcours-purchases" data-professional-invoices>Voir mes factures</a>' : '';
        const schedule = waiting ? '<p>Après la fin du délai, le premier versement est limité à 30 % du prix convenu.</p>'
            : canPay && payment.agency_payment_available === true ? '<p>Tu peux aussi régler en agence par chèque ou en espèces.</p>' : '';
        return `<h3>Échéancier de formation</h3><p role="status">${escapeHtml(messages[payment.state] || 'L’état des versements est indisponible.')}</p>${schedule}${totals}${bookingBalance}${stages ? `<ul class="sp-contract-payment-list">${stages}</ul>` : ''}<div class="sp-actions">${canPay ? `<button type="button" class="sp-button primary" data-professional-pay>Payer ${escapeHtml(money(payment.due_cents / 100))}</button>` : ''}${invoices}<button type="button" class="sp-button secondary" data-professional-payment-refresh>Actualiser</button></div><p class="sp-feedback" data-professional-payment-feedback role="status" aria-live="polite"></p>`;
    }

    function bindProfessionalPayment(section, current) {
        const contractId = section.dataset.professionalPayment;
        const readPath = `${professionalPaymentEndpoint}?contract_id=${encodeURIComponent(contractId)}`;
        let busy = false;

        async function load() {
            if (!current() || busy) return;
            busy = true;
            section.querySelectorAll('button').forEach(button => { button.disabled = true; });
            try {
                const result = await request(readPath, { refresh: true });
                if (!current()) return;
                if (!result.payment?.state) throw new Error('PAYMENT_STATUS_UNAVAILABLE');
                section.innerHTML = professionalPaymentMarkup(result.payment);
                section.querySelector('[data-professional-pay]')?.addEventListener('click', startCheckout);
                section.querySelector('[data-professional-invoices]')?.addEventListener('click', event => {
                    if (!current() || !window.studentJourney?.showJourney) return;
                    event.preventDefault();
                    window.studentJourney.showJourney('purchases');
                });
            } catch {
                if (!current()) return;
                section.innerHTML = '<h3>Échéancier de formation</h3><p role="status">Les versements ne peuvent pas être vérifiés pour le moment.</p><div class="sp-actions"><button type="button" class="sp-button secondary" data-professional-payment-refresh>Réessayer</button></div>';
            } finally {
                busy = false;
            }
            section.querySelector('[data-professional-payment-refresh]')?.addEventListener('click', load);
        }

        async function startCheckout(event) {
            const key = `${token()}:${contractId}`;
            if (!current() || !section.closest('[data-sj-panel="contract"]')?.classList.contains('active') || busy || professionalPaymentPending.has(key)) return;
            const button = event.currentTarget;
            const refreshButton = section.querySelector('[data-professional-payment-refresh]');
            const feedback = section.querySelector('[data-professional-payment-feedback]');
            busy = true;
            professionalPaymentPending.add(key);
            button.disabled = true;
            if (refreshButton) refreshButton.disabled = true;
            feedback.textContent = 'Ouverture du paiement sécurisé…';
            let navigating = false;
            try {
                const result = await request(professionalPaymentEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ contract_id: contractId }) });
                if (!current() || !section.closest('[data-sj-panel="contract"]')?.classList.contains('active')) return;
                if (result.processing === true || result.confirmed === true) {
                    feedback.textContent = 'Actualisation de l’échéancier…';
                    busy = false;
                    await load();
                    return;
                }
                const url = new URL(result.checkout_url);
                if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password) throw new Error('INVALID_CHECKOUT_URL');
                window.location.assign(url.href);
                navigating = true;
            } catch (error) {
                if (!current()) return;
                if (error.status === 409) {
                    busy = false;
                    await load();
                } else {
                    feedback.textContent = 'Le paiement ne s’est pas ouvert. Actualise l’échéancier avant de réessayer.';
                }
            } finally {
                professionalPaymentPending.delete(key);
                busy = false;
                if (current() && !navigating) {
                    button.disabled = false;
                    if (refreshButton) refreshButton.disabled = false;
                }
            }
        }

        load();
    }
    function contractEarlyStartFields(options) {
        if (!options?.version || !options.request || !options.acknowledgement) return '';
        return `<fieldset class="sp-contract-signatory sp-contract-early-start" data-contract-early-start="${escapeHtml(options.version)}">
            <legend>Début des cours</legend>
            <label class="sp-contract-confirm"><input type="checkbox" data-early-start-request><span><strong>${escapeHtml(options.request)}</strong><br>${escapeHtml(options.acknowledgement)}</span></label>
            <p>Tu peux signer en laissant cette case vide et commencer tes cours après le délai de rétractation.</p>
        </fieldset>`;
    }
    function contractDecisionHtml(contract, enabled, expectedPhrase) {
        if (!enabled || !contract.can_decide_online || awaitsRepresentative(contract) || !contract.file_url || !expectedPhrase || !/^[a-f0-9]{64}$/i.test(contract.document_sha256 || '')) return '';
        const separateRepresentative = contract.requires_representative || contract.representative_signature_separate === true;
        const schoolStep = separateRepresentative
            ? 'Après ta signature, ton représentant légal recevra un lien par e-mail pour signer le même contrat.'
            : contract.automatic_school_countersignature
            ? 'Après ta signature et celle de ton représentant légal si nécessaire, l’auto-école contresignera automatiquement le contrat. Le PDF signé sera disponible ici.'
            : 'Après ta signature et celle de ton représentant légal si nécessaire, une personne habilitée de l’auto-école doit également signer le contrat. Tu retrouveras le document complet dans cet espace.';
        const earlyStart = separateRepresentative ? '' : contractEarlyStartFields(contract.early_start_options);
        const terms = contract.terms?.requires_acceptance === true
            ? `<label class="sp-contract-confirm"><input type="checkbox" data-contract-terms-version="${escapeHtml(contract.terms.version)}" data-contract-terms-sha256="${escapeHtml(contract.terms.sha256)}"><span>J’ai lu et j’accepte les conditions générales de vente liées à ce contrat.</span></label>` : '';
        return `<div class="sp-form sp-contract-decision" data-contract-id="${escapeHtml(contract.id)}" data-contract-hash="${escapeHtml(contract.document_sha256)}" data-contract-phrase="${escapeHtml(expectedPhrase)}"><p class="sp-contract-intro">Ouvre et lis le PDF avant de signer. Ta signature porte sur ce document consultable, qui reste conservé dans ton espace.</p><fieldset class="sp-contract-signatory"><legend>Signature de l’élève</legend><label class="sp-field">Nom et prénom de l’élève<input data-contract-full-name autocomplete="name" maxlength="160" placeholder="${escapeHtml(contract.full_name || 'Nom et prénom sur le contrat')}"></label><label class="sp-field">Recopie la mention datée : <strong>${escapeHtml(expectedPhrase)}</strong><input data-contract-approval autocomplete="off" maxlength="100" spellcheck="false"></label><label class="sp-contract-confirm"><input type="checkbox" data-contract-confirm><span>J’ai lu ce contrat individuel de formation et je confirme mon accord pour le signer.</span></label>${terms}</fieldset>${earlyStart}${schoolStep ? `<p class="sp-contract-intro">${schoolStep}</p>` : ''}<div class="sp-actions"><button class="sp-button primary" type="button" data-contract-accept><i class="fas fa-signature"></i>Signer mon contrat</button><button class="sp-button secondary" type="button" data-contract-decline>Je ne souhaite pas poursuivre</button></div><p class="sp-feedback" data-contract-decision-feedback role="status" aria-live="polite"></p></div>`;
    }
    function professionalOnboardingCard(onboarding) {
        const steps = {
            evaluation_required: {
                message: 'Renseigne ton questionnaire de départ.',
                action: '<a class="sp-button primary" href="evaluation-depart.html">Faire mon évaluation de départ</a>'
            },
            evaluation_pending_review: {
                message: 'Ton questionnaire est enregistré.',
                action: '<a class="sp-button secondary" href="evaluation-depart.html">Consulter ma fiche</a>'
            },
            contract_preparing: {
                message: 'Ton évaluation est enregistrée. La préparation de ton contrat est en cours.',
                action: onboarding.can_resume === true
                    ? '<button class="sp-button secondary" type="button" data-resume-professional-contract>Actualiser mon contrat</button>'
                    : '<a class="sp-button secondary" href="#mon-parcours-support">Ouvrir l’assistance</a>'
            },
            open_contract: {
                message: 'Ton contrat est disponible. Actualise la page si le PDF tarde à s’afficher.',
                action: ''
            },
            needs_review: {
                message: 'Certaines informations de ton inscription doivent être vérifiées avant la préparation du contrat.',
                action: '<a class="sp-button secondary" href="#mon-parcours-support">Ouvrir l’assistance</a>'
            }
        };
        const step = steps[onboarding.stage] || steps.needs_review;
        return `<article class="sp-contract-empty" data-professional-onboarding><div class="sp-contract-illustration"><i class="fas fa-file-signature"></i></div><div><h2>${escapeHtml(onboarding.pack_label || 'Ton contrat de formation')}</h2><p>${step.message}</p><div class="sp-actions">${step.action}</div><p class="sp-feedback" role="status"></p></div></article>`;
    }

    async function renderContracts({ preserve = false, resumeOnboarding = true, latestSwitch = null } = {}) {
        const revision = ++contractsReadRevision;
        const sessionToken = token();
        const panel = document.querySelector('[data-sj-panel="contract"]');
        if (!panel) return;
        if (!preserve) panel.innerHTML = `${heading('Documents contractuels', 'Mon contrat', 'Retrouve ici uniquement les documents déposés par l’auto-école.')}<div class="sp-card"><div class="sp-empty"><i class="fas fa-spinner fa-spin"></i>Chargement des documents...</div></div>`;
        try {
            const data = await request('/.netlify/functions/student-contracts', { refresh: preserve });
            if (revision !== contractsReadRevision || sessionToken !== token()) return;
            const contracts = data.contracts || [];
            const gate = data.contractGate;
            if (gate) {
                const waitsForSigner = gate.blocked && gate.reason === 'contract_signature_required'
                    && contracts.some(contract => awaitsRepresentative(contract) && gate.contract_id === contract.id);
                window.setStudentContractBookingGate?.(waitsForSigner ? { ...gate, reason: 'representative_signature_required' } : gate);
            }
            const onboarding = data.professional_onboarding || data.initial_contract_preparation;
            const cards = contracts.length ? contracts.map((contract) => {
                const contractLink = contract.file_url ? `<a class="sp-button primary" href="${escapeHtml(contract.file_url)}" target="_blank" rel="noopener"><i class="fas fa-file-pdf"></i>Lire et télécharger le contrat PDF</a>` : '';
                const termsLink = /^\/assets\/legal\/cgv-breteuil-\d{4}-\d{2}-\d{2}\.pdf$/.test(contract.terms?.url || '')
                    ? `<a class="sp-button secondary" href="${escapeHtml(contract.terms.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(contract.terms.title)} (PDF)</a>` : '';
                const termination = contract.status !== 'declined' ? contractNoticeLink('termination', contract.reference) : '';
                const withdrawal = hasContractWithdrawal(contract) ? contractNoticeLink('withdrawal', contract.reference) : '';
                const link = contractLink + termsLink + termination + withdrawal;
                const status = contractStatus(contract);
                const completed = contract.status === 'fully_signed' || (contract.status === 'accepted_online' && contract.school_signed_at) || contract.status === 'signed_copy';
                const decision = contractDecisionHtml(contract, data.acceptance_enabled, contract.expected_phrase || data.expected_phrase);
                const awaiting = awaitsRepresentative(contract)
                    ? `<p class="sp-notice">${representativeWaitingMessage(contract.representative_invited)}</p><div class="sp-actions"><button class="sp-button secondary" type="button" data-refresh-representative-status>Actualiser le statut</button></div>`
                    : ['accepted_online', 'school_stamped'].includes(contract.status) && (!contract.school_signed_at || contract.school_signature_method === 'automatic_school_stamp')
                        ? '<p class="sp-notice">Ta signature est enregistrée. L’auto-école doit encore signer le contrat avant que tu puisses réserver tes cours.</p>' : '';
                return `<article class="sp-contract-card" data-contract-document="${escapeHtml(contract.id)}" tabindex="-1"><div class="sp-contract-icon"><i class="fas fa-file-pdf"></i></div><div class="sp-contract-main"><div class="sp-card-header"><div><h2>${escapeHtml(contract.label)}</h2><p>${escapeHtml(contract.file_name)}</p></div><span data-contract-status class="sp-status ${completed ? 'good' : 'pending'}">${escapeHtml(status)}</span></div><div class="sp-contract-meta">${contract.reference ? `<span><i class="fas fa-hashtag"></i>Référence ${escapeHtml(contract.reference)}</span>` : ''}${contract.issued_at ? `<span><i class="far fa-calendar"></i>Émis le ${date(contract.issued_at)}</span>` : ''}${contract.signed_at ? `<span><i class="fas fa-signature"></i>Signature élève le ${date(contract.signed_at)}</span>` : ''}${contract.representative_signed_at && contract.representative_signature_separate === true ? `<span><i class="fas fa-signature"></i>Signature du représentant légal le ${date(contract.representative_signed_at)}</span>` : ''}${contract.school_signed_at ? `<span><i class="fas fa-signature"></i>${contract.school_signature_method === 'automatic_school_stamp' ? 'Tampon auto-école le' : 'Signature auto-école le'} ${date(contract.school_signed_at)}</span>` : ''}</div><div class="sp-actions">${link}</div>${contract.framework?.kind && contract.framework.kind !== 'unclassified' ? `<p class="sp-contract-intro"><strong>${escapeHtml(contract.framework.label)}</strong><br>${escapeHtml(contract.framework.payer)} · ${escapeHtml(contract.framework.conclusion)}<br>${escapeHtml(contract.framework.instruction)}</p>` : ''}${contract.early_start_requested_at ? `<p class="sp-contract-intro">Demande de début anticipé enregistrée le ${escapeHtml(date(contract.early_start_requested_at))}.</p>` : ''}${awaiting}${decision}${professionalPaymentPlaceholder(contract)}</div></article>`;
            }) : onboarding ? [] : [`<article class="sp-contract-empty"><div class="sp-contract-illustration"><i class="fas fa-file-signature"></i></div><div><h2>Contrat individuel de formation</h2><p>Après ton évaluation de départ en ligne, ton contrat apparaîtra ici pour lecture et signature.</p><div class="sp-actions"><a class="sp-button primary" href="evaluation-depart.html">Accéder à mon évaluation</a><button class="sp-button secondary" type="button" data-contract-request>Demander mon contrat à l’agence</button></div><p class="sp-feedback" data-contract-feedback role="status"></p></div></article>`];
            const packGate = data.contractGate?.pack_change && data.contractGate.blocked ? data.contractGate : null;
            const packMessages = {
                pack_contract_details_required: 'Vérifie les informations liées à ton nouveau forfait.',
                pack_contract_review_required: 'L’agence doit vérifier ton nouveau contrat.',
                evaluation_required: 'Ton forfait est actif. Consulte ton évaluation de départ pour la préparation de ton contrat.'
            };
            const packNotice = packMessages[packGate?.reason] || 'Tu pourras réserver avec ton nouveau forfait après signature des deux parties.';
            const packAction = packGate?.reason === 'evaluation_required'
                ? '<a class="sp-button primary" href="evaluation-depart.html">Voir mon évaluation de départ</a>'
                : '<a href="tel:+33491533698">Contacter l’agence</a>';
            const packIntake = packGate?.can_confirm_personal_pack ? `<form class="sp-form" data-personal-pack-contract><label class="sp-field">Ville de naissance<input name="birth_place" maxlength="180" minlength="2" required></label><label class="sp-contract-confirm"><input name="confirmed" type="checkbox" required><span>Je prépare ce forfait pour un usage personnel et je souhaite signer le contrat en ligne.</span></label><div class="sp-actions"><button class="sp-button primary" type="submit">Confirmer pour préparer mon contrat</button></div><p class="sp-feedback" role="status"></p></form>` : '';
            const packPreparation = packGate ? `<section class="sp-card"><h2>Contrat du nouveau forfait</h2><p>${packNotice}</p>${packIntake}${packAction}</section>` : '';
            const renewalIndex = contracts.findIndex(contract => contract.professional_pack_renewal === true && contract.status !== 'declined');
            const content = renewalIndex >= 0
                ? [cards[renewalIndex], packPreparation, ...cards.filter((_, index) => index !== renewalIndex)].join('')
                : packPreparation + cards.join('');
            const onboardingCard = onboarding && (onboarding.stage !== 'open_contract' || !contracts.length)
                ? professionalOnboardingCard(onboarding) : '';
            const noticeLinks = (contracts.some(contract => contract.status !== 'declined') ? '' : contractNoticeLink('termination'))
                + (contracts.some(hasContractWithdrawal) ? '' : contractNoticeLink('withdrawal'));
            const noticeCard = noticeLinks ? `<section class="sp-card"><h2>Démarches contractuelles</h2><div class="sp-actions">${noticeLinks}</div></section>` : '';
            const earlyStart = data.earlyStart ? '<section data-post-signature-early-start aria-label="Début des cours" hidden></section>' : '';
            const showClassicSwitch = data.classic_switch_available === true;
            panel.innerHTML = `${heading('Documents contractuels', 'Mon contrat', 'Retrouve ici les documents préparés pour ta formation.')}<div class="sp-stack">${showClassicSwitch ? '<section class="sp-card" data-classic-switch aria-label="Passer en formation classique" hidden></section>' : ''}${onboardingCard}${earlyStart}${content}${noticeCard}<div class="sp-notice"><strong>À retenir :</strong> seul le contrat individuel consultable ci-dessus décrit ta formation et tes droits. Les <a href="cgv.html" target="_blank" rel="noopener">CGV publiées</a> restent consultables séparément et ne remplacent pas ce contrat.</div></div>`;
            const classicSwitchSection = panel.querySelector('[data-classic-switch]');
            let classicSwitch = null;
            if (classicSwitchSection) void bindClassicSwitch(classicSwitchSection, {
                current: () => revision === contractsReadRevision && sessionToken === token() && classicSwitchSection.isConnected,
                contracts,
                latestSwitch,
                setSwitch: change => { classicSwitch = change; }
            });
            window.contractEarlyStartRequest?.mount(panel.querySelector('[data-post-signature-early-start]'), data.earlyStart, {
                onSaved: window.refreshStudentBookingEarlyStart,
                successPath: '#conduite-planifier'
            });
            panel.querySelectorAll('[data-refresh-representative-status]').forEach(button => {
                button.addEventListener('click', async () => {
                    button.disabled = true;
                    try { await renderContracts({ preserve: true }); } finally { button.disabled = false; }
                });
            });
            const resumeButton = panel.querySelector('[data-resume-professional-contract]');
            if (resumeButton) {
                const card = resumeButton.closest('[data-professional-onboarding]');
                const feedback = card.querySelector('[role="status"]');
                const isCurrent = () => revision === contractsReadRevision && sessionToken === token() && card.isConnected;
                async function prepareContract() {
                    if (!isCurrent() || resumeButton.disabled) return;
                    resumeButton.disabled = true;
                    feedback.textContent = 'Préparation du contrat…';
                    try {
                        const prepared = await request('/.netlify/functions/student-evaluation-intake', {
                            method: 'POST', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ action: 'prepare_contract' })
                        });
                        if (!isCurrent()) return;
                        const result = prepared.contractPreparation;
                        if (result?.ready) await renderContracts({ preserve: true, resumeOnboarding: false });
                        else if (result?.needs_review || result?.reason === 'not_eligible') {
                            card.outerHTML = professionalOnboardingCard({ ...onboarding, stage: 'needs_review' });
                        } else feedback.textContent = 'Ton contrat est en préparation. Réessaie dans un instant.';
                    } catch {
                        if (isCurrent()) feedback.textContent = 'La préparation est momentanément indisponible. Réessaie dans un instant.';
                    } finally {
                        if (isCurrent()) resumeButton.disabled = false;
                    }
                }
                resumeButton.addEventListener('click', prepareContract);
                if (resumeOnboarding) void prepareContract();
            }
            panel.querySelector('[data-personal-pack-contract]')?.addEventListener('submit', async event => {
                event.preventDefault();
                const form = event.currentTarget;
                const button = form.querySelector('button');
                const feedback = form.querySelector('[role="status"]');
                button.disabled = true;
                try {
                    await request('/.netlify/functions/student-contract-request', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ action: 'confirm-personal-pack', birth_place: form.querySelector('[name="birth_place"]').value,
                            confirmed: form.querySelector('[name="confirmed"]').checked })
                    });
                    if (form.isConnected) await renderContracts({ preserve: true });
                } catch (error) {
                    if (form.isConnected) feedback.textContent = error.message || 'Vérifie tes informations et réessaie.';
                } finally { button.disabled = false; }
            });
            panel.querySelectorAll('[data-professional-payment]').forEach(section => bindProfessionalPayment(section,
                () => revision === contractsReadRevision && sessionToken === token() && section.isConnected));
            panel.querySelectorAll('[data-contract-decision-feedback]').forEach((feedback) => {
                const form = feedback.closest('[data-contract-id]');
                const earlyStart = form.querySelector('[data-contract-early-start]');
                const startRequest = earlyStart?.querySelector('[data-early-start-request]');
                let busy = false;
                const current = () => revision === contractsReadRevision && sessionToken === token() && form.isConnected;
                for (const [selector, decision] of [['[data-contract-accept]', 'accepted'], ['[data-contract-decline]', 'declined']]) {
                    form.querySelector(selector)?.addEventListener('click', async () => {
                        if (busy || !current()) return;
                        const classicReplacement = classicSwitch?.new_contract_id === form.dataset.contractId
                            || contracts.some(contract => contract.id === form.dataset.contractId && contract.classic_contract_switch === true);
                        feedback.className = 'sp-feedback error';
                        const fullName = form.querySelector('[data-contract-full-name]').value.trim();
                        const approvalText = form.querySelector('[data-contract-approval]').value;
                        const termsConfirmation = form.querySelector('[data-contract-terms-version]');
                        const startRequested = startRequest?.checked === true;
                        if (decision === 'accepted' && !fullName) { feedback.textContent = 'Saisis tes nom et prénom tels qu’ils figurent sur le contrat.'; return; }
                        if (decision === 'accepted' && approvalText !== form.dataset.contractPhrase) { feedback.textContent = 'Recopie exactement la mention datée affichée, avec la date du jour.'; return; }
                        if (decision === 'accepted' && !form.querySelector('[data-contract-confirm]').checked) {
                            feedback.textContent = 'Lis le contrat et confirme ton accord avant de continuer.';
                            return;
                        }
                        if (decision === 'accepted' && termsConfirmation && !termsConfirmation.checked) {
                            feedback.textContent = 'Lis et accepte les CGV liées à ce contrat avant de signer.';
                            return;
                        }
                        if (decision === 'declined' && !window.confirm(classicReplacement
                            ? 'Refuser le nouveau contrat de formation classique ? Le passage ne sera pas activé.'
                            : 'Ne pas poursuivre ce contrat ? L’agence examinera le remboursement du forfait.')) return;
                        busy = true;
                        form.querySelectorAll('button').forEach((button) => { button.disabled = true; });
                        feedback.className = 'sp-feedback';
                        feedback.textContent = 'Enregistrement en cours...';
                        try {
                            const signed = await request('/.netlify/functions/student-contract-decision', {
                                method: 'POST', headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ contract_id: form.dataset.contractId, decision,
                                    confirmed: true, full_name: fullName, approval_text: approvalText, document_sha256: form.dataset.contractHash,
                                    ...(decision === 'accepted' && termsConfirmation ? {
                                        terms_confirmed: termsConfirmation.checked, terms_version: termsConfirmation.dataset.contractTermsVersion,
                                        terms_sha256: termsConfirmation.dataset.contractTermsSha256
                                    } : {}),
                                    ...(decision === 'accepted' && startRequested ? {
                                        early_start_requested: true, full_performance_acknowledged: true, early_start_wording_version: earlyStart.dataset.contractEarlyStart
                                    } : {}) })
                            });
                            if (!current()) return;
                            const notice = document.createElement('p');
                            notice.className = 'sp-notice'; notice.setAttribute('role', 'status');
                            const awaitingRepresentative = decision === 'accepted' && signed.awaiting_representative === true;
                            const completedNow = decision === 'accepted' && !awaitingRepresentative && signed.fully_signed === true && signed.school_signature_method !== 'automatic_school_stamp';
                            const professionalRenewal = contracts.some(contract => contract.id === form.dataset.contractId && contract.professional_pack_renewal === true);
                            notice.textContent = awaitingRepresentative ? representativeWaitingMessage(signed.representative_invited)
                                : decision === 'accepted' && classicReplacement ? 'Ta signature est enregistrée. Consulte le statut du règlement ci-dessus.'
                                : completedNow ? (professionalRenewal && signed.activation_pending === true
                                ? 'Le contrat est signé par les deux parties. L’agence vérifie son activation avant d’ouvrir les versements.'
                                : 'Le contrat est signé par les deux parties. Le document complet est disponible dans cet espace.')
                                : decision === 'accepted' ? 'Ta signature est enregistrée. L’auto-école doit encore signer le contrat avant la réservation de tes cours.' : 'Ton refus est enregistré. L’agence examinera la suite de ta demande.';
                            const status = form.closest('.sp-contract-card')?.querySelector('[data-contract-status]');
                            if (status) { status.textContent = awaitingRepresentative ? 'En attente du représentant légal' : completedNow ? 'Contrat signé par les deux parties' : decision === 'accepted' ? 'Signature enregistrée · en attente de l’auto-école' : 'Contrat refusé · restitution à examiner'; status.className = 'sp-status ' + (completedNow ? 'good' : 'pending'); }
                            if (!professionalRenewal && !classicReplacement) window.setStudentContractBookingGate?.({ ...(data.contractGate || {}), required: true, completed: completedNow,
                                blocked: !completedNow, contract_id: form.dataset.contractId,
                                reason: completedNow ? 'complete' : awaitingRepresentative ? 'representative_signature_required' : decision === 'accepted' ? 'school_signature_required' : 'contract_declined' });
                            form.replaceWith(notice);
                            renderContracts({ preserve: true });
                        } catch (error) {
                            if (!current()) return;
                            const errors = { NAME_MISMATCH: 'Saisis tes nom et prénom tels qu’ils figurent sur le contrat.',
                                APPROVAL_TEXT_MISMATCH: 'La mention ou la date ne correspond plus. Actualise le contrat pour vérifier la date du jour.',
                                INVALID_APPROVAL_TEXT: 'Recopie exactement la mention datée affichée.',
                                LEGAL_REPRESENTATIVE_REQUIRED: 'Demande à l’agence de vérifier le nom et l’adresse e-mail de ton représentant légal. Il doit recevoir le lien sur une adresse différente de la tienne.',
                                ACCOUNT_DISABLED: 'Vérifie que tu utilises le compte élève associé à ce contrat ou contacte l’agence.',
                                ALREADY_DECIDED: 'Une décision a déjà été enregistrée pour ce contrat. Actualise cette rubrique.',
                                EVALUATION_REQUIRED: 'Ton évaluation de départ doit être enregistrée avant la signature.',
                                INVALID_EARLY_START_CONSENT: 'Les mentions de début anticipé ont changé ou sont incomplètes. Actualise le contrat et relis-les avant de signer.',
                                CONTRACT_FRAMEWORK_REQUIRED: 'L’agence doit préciser le cadre de ton contrat avant la signature.',
                                CONTRACT_NOT_READY: 'L’agence doit vérifier le contrat avant la signature.',
                                CONTRACT_REISSUE_REQUIRED: 'L’agence doit préparer une nouvelle version du contrat avant la signature. Contacte-la depuis ton espace.',
                                SCHOOL_STAMP_POLICY_CHANGED: 'Le contrat doit être actualisé par l’agence avant de signer. Ta signature n’a pas été enregistrée.',
                                CONTRACT_ADVANCE_APPROVAL_NOT_INSTALLED: 'La signature est momentanément indisponible. Réessaie plus tard ou contacte l’agence.',
                                MINOR_SIGNATURE_NOT_INSTALLED: 'La signature est momentanément indisponible. Réessaie plus tard ou contacte l’agence.',
                                SCHOOL_ADVANCE_APPROVAL_NOT_AVAILABLE: 'Les modalités de contresignature ont changé. Actualise cette rubrique avant de signer.',
                                AUTHORIZED_SCHOOL_COUNTERSIGNATURE_REQUIRED: 'La contresignature automatique est maintenant disponible. Actualise cette rubrique avant de signer.',
                                AUTOMATIC_STAMP_NOT_INSTALLED: 'La signature est momentanément indisponible. Réessaie plus tard ou contacte l’agence ; aucune signature partielle n’a été enregistrée.',
                                CONTRACT_SIGNATURE_STATUS_UNKNOWN: 'La réponse a été interrompue. Actualise cette rubrique pour vérifier si le contrat est signé avant de réessayer.',
                                CONTRACT_DOCUMENT_CHANGED: 'Le PDF a changé. Actualise cette rubrique et relis le contrat avant de signer.',
                                CONTRACT_TERMS_ACCEPTANCE_REQUIRED: 'Actualise ce contrat, puis lis et accepte les CGV proposées avant de signer.',
                                CONTRACT_CHANGED: 'Le contrat a changé. Actualise cette rubrique et relis le PDF avant de signer.',
                                AUTH_REQUIRED: 'Reconnecte-toi pour signer ton contrat.' };
                            feedback.textContent = errors[error.message] || 'La signature n’a pas pu être enregistrée. Tes saisies sont conservées ; réessaie ou contacte l’agence.';
                            feedback.className = 'sp-feedback error';
                        } finally {
                            busy = false;
                            if (current()) form.querySelectorAll('button').forEach((button) => { button.disabled = false; });
                        }
                    });
                }
            });
            panel.querySelector('[data-contract-request]')?.addEventListener('click', async (event) => {
                const button = event.currentTarget;
                const feedback = panel.querySelector('[data-contract-feedback]');
                button.disabled = true;
                feedback.textContent = 'Transmission de la demande...';
                feedback.className = 'sp-feedback';
                try {
                    const result = await request('/.netlify/functions/student-contract-request', { method: 'POST' });
                    if (revision !== contractsReadRevision || sessionToken !== token() || !button.isConnected) return;
                    feedback.textContent = result.duplicate
                        ? 'Une demande est déjà en attente dans le support administrateur.'
                        : 'Demande transmise. Elle est maintenant visible dans le support administrateur.';
                    feedback.className = 'sp-feedback success';
                    button.innerHTML = '<i class="fas fa-check"></i>Demande enregistrée';
                    loadTickets({ force: true });
                } catch (error) {
                    if (revision !== contractsReadRevision || sessionToken !== token() || !button.isConnected) return;
                    feedback.textContent = error.status === 429 ? 'Une demande est déjà enregistrée. Contacte l’agence en cas d’urgence.' : 'La demande n’a pas pu être transmise.';
                    feedback.className = 'sp-feedback error';
                    button.disabled = false;
                }
            });
        } catch {
            if (revision !== contractsReadRevision || sessionToken !== token()) return;
            if (preserve) return;
            panel.innerHTML = `${heading('Documents contractuels', 'Mon contrat', 'Retrouve ici uniquement les documents déposés par l’auto-école.')}<div class="sp-empty"><i class="fas fa-triangle-exclamation"></i>Les documents contractuels ne sont pas accessibles pour le moment.</div>`;
        }
    }
    async function renderPurchases() {
        const panel = document.querySelector('[data-sj-panel="purchases"]');
        if (!panel) return;
        panel.innerHTML = `${heading('Mes paiements', 'Achats et factures', 'Tous tes achats et leurs factures au même endroit.')}<div class="sp-empty"><i class="fas fa-spinner fa-spin"></i>Chargement de l’historique...</div>`;
        try {
            const data = await request('/.netlify/functions/student-invoices');
            const invoices = data.invoices || [];
            window.studentInvoicesById = Object.fromEntries(invoices.map((invoice) => [String(invoice.id), invoice]));
            const list = invoices.length ? invoices.map((invoice) => {
                const description = [invoice.display_description || invoice.description || (invoice.forfait ? `Forfait ${invoice.forfait}` : invoice.hours_purchased ? `${invoice.hours_purchased} cours de conduite` : 'Achat enregistré'), invoice.lesson_duration_label].filter(Boolean).join(' · ');
                const download = invoice.pdfBase64 ? `<a class="sp-button secondary" href="data:application/pdf;base64,${invoice.pdfBase64}" download="${escapeHtml(invoice.pdfFileName || 'facture.pdf')}"><i class="fas fa-download"></i>Facture PDF</a>` : `<button class="sp-button secondary" type="button" data-invoice-id="${escapeHtml(invoice.id)}"><i class="fas fa-download"></i>Facture PDF</button>`;
                return `<article class="sp-list-item"><div><strong>${escapeHtml(description)}</strong><div class="sp-purchase-meta"><span>${date(invoice.payment_date)}</span><span>Facture ${escapeHtml(invoice.invoice_number || '-')}</span><span>${escapeHtml(invoice.payment_method || 'Paiement enregistré')}</span></div><div class="sp-actions">${download}</div></div><div class="sp-amount">${money(invoice.amount)}</div></article>`;
            }).join('') : '<div class="sp-empty"><i class="fas fa-receipt"></i>Aucun achat facturé n’est disponible pour le moment.</div>';
            panel.innerHTML = `${heading('Mes paiements', 'Achats et factures', 'Tous tes achats et leurs factures au même endroit.')}<div class="sp-list">${list}</div><div class="sp-notice" style="margin-top:14px">Une différence ou une facture manquante ? Écris-nous depuis « Contactez-nous » en précisant la facture concernée.</div>`;
            panel.querySelectorAll('[data-invoice-id]').forEach((button) => button.addEventListener('click', () => window.downloadInvoicePDF?.(button.dataset.invoiceId, button)));
        } catch {
            panel.innerHTML = `${heading('Mes paiements', 'Achats et factures', 'Tous tes achats et leurs factures au même endroit.')}<div class="sp-empty"><i class="fas fa-triangle-exclamation"></i>L’historique ne peut pas être chargé pour le moment.</div>`;
        }
    }
    function ticketHtml(ticket) {
        const closed = ticket.status === 'resolved' || ticket.status === 'closed';
        const replied = Boolean(ticket.admin_response);
        const automaticActivation = ticket.automatic_activation === true;
        const status = automaticActivation ? 'Activé' : closed ? (statusLabels[ticket.status] || 'Traitée') : replied ? 'Réponse reçue' : (statusLabels[ticket.status] || 'En cours de traitement');
        let response = '';
        if (replied) response = `<div class="sp-ticket-response"><span><i class="fas fa-reply"></i>Réponse de l’auto-école</span><p>${escapeHtml(ticket.admin_response)}</p><small>${ticket.responded_at ? date(ticket.responded_at) : ''}</small></div>`;
        else if (!automaticActivation) response = '<div class="sp-ticket-waiting"><i class="far fa-hourglass-half"></i>L’équipe n’a pas encore répondu.</div>';
        return `<article class="sp-ticket-item">
            <header class="sp-ticket-head"><div><span>${escapeHtml(ticket.category_label)}</span><h2>${escapeHtml(ticket.subject)}</h2><small>${automaticActivation ? 'Enregistré le' : 'Envoyée le'} ${date(ticket.created_at)}</small></div><span class="sp-status ${closed || replied ? 'good' : 'pending'}"><i class="fas ${closed ? 'fa-check' : replied ? 'fa-reply' : 'fa-clock'}"></i>${escapeHtml(status)}</span></header>
            <div class="sp-ticket-request"><strong>${automaticActivation ? 'Activation du forfait' : 'Ta demande'}</strong><p class="sp-ticket-message">${escapeHtml(ticket.message)}</p></div>
            ${response}
        </article>`;
    }
    function supportSeenKey() {
        const email = window.dashboardState?.user?.email || window.authSession?.getCachedUser?.()?.email || 'student';
        return `ae_support_seen:${String(email).toLowerCase()}`;
    }
    function updateSupportBadges(tickets, markSeen) {
        const seenAt = Number(localStorage.getItem(supportSeenKey()) || 0);
        const replyDates = (tickets || []).filter(ticket => !ticket.automatic_activation || ticket.admin_response)
            .map(ticket => new Date(ticket.responded_at || 0).getTime() || 0);
        const latestReply = Math.max(0, ...replyDates);
        if (markSeen && latestReply) localStorage.setItem(supportSeenKey(), String(latestReply));
        const reference = markSeen ? latestReply : seenAt;
        const unread = replyDates.filter(replyAt => replyAt > reference).length;
        document.querySelectorAll('[data-sj-target="support"]').forEach((button) => {
            let badge = button.querySelector('.sj-request-badge');
            if (!badge) {
                badge = document.createElement('span');
                badge.className = 'sj-request-badge';
                button.appendChild(badge);
            }
            badge.textContent = unread;
            badge.hidden = unread === 0;
        });
    }
    let ticketReadPending = null;
    let ticketReadRevision = 0;
    function loadTickets(options = {}) {
        const sessionToken = token();
        if (ticketReadPending && ticketReadPending.token === sessionToken && !options.force) {
            ticketReadPending.markSeen ||= Boolean(options.markSeen);
            return ticketReadPending.promise;
        }
        const revision = ++ticketReadRevision;
        const state = { markSeen: Boolean(options.markSeen), token: sessionToken };
        state.promise = (async () => { try {
            const data = await request('/.netlify/functions/student-support-tickets', { refresh: Boolean(options.force) });
            if (revision !== ticketReadRevision || sessionToken !== token()) return [];
            const list = document.getElementById('spTicketList');
            const tickets = data.tickets || [];
            if (list) list.innerHTML = tickets.length ? tickets.map(ticketHtml).join('') : '<div class="sp-empty"><i class="far fa-comments"></i>Aucune demande envoyée.</div>';
            updateSupportBadges(tickets, state.markSeen);
            return tickets;
        } catch {
            if (revision !== ticketReadRevision || sessionToken !== token()) return [];
            const list = document.getElementById('spTicketList');
            if (list?.querySelector('.sp-ticket-item')) {
                list.querySelector('.sp-ticket-refresh-error')?.remove();
                list.insertAdjacentHTML('afterbegin', '<p class="sp-feedback error sp-ticket-refresh-error" role="status">Les demandes n’ont pas pu être actualisées. Les informations déjà reçues restent affichées.</p>');
            } else if (list) list.innerHTML = '<div class="sp-empty"><i class="fas fa-triangle-exclamation"></i>Impossible de charger les demandes.</div>';
            return [];
        } finally { if (ticketReadPending === state) ticketReadPending = null; } })();
        ticketReadPending = state;
        return state.promise;
    }
    function renderSupport() {
        const panel = document.querySelector('[data-sj-panel="support"]');
        if (!panel) return;
        window.studentSupportSimple?.mount(panel, {
            request,
            onTicket: ticket => document.getElementById('spTicketList')?.insertAdjacentHTML('afterbegin', ticketHtml(ticket)),
            refreshTickets: () => loadTickets({ force: true, markSeen: true }),
            onClose: () => window.studentJourney?.handleTarget('overview')
        });
        loadTickets({ markSeen: panel.classList.contains('active') });
    }
    function codeAccessHtml(data) {
        const access = data?.access || { status: 'unavailable' };
        if (access.status === 'active' && access.platform_url) {
            return `<i class="fas fa-traffic-light"></i><span class="sp-status good"><i class="fas fa-check"></i>Accès activé</span><h2>Pass Rousseau</h2><p>Révise le Code sur la plateforme Codes Rousseau avec les identifiants qui t’ont été transmis. Aucun mot de passe n’est conservé ici.</p>${access.expires_at ? `<small class="sp-code-meta"><i class="far fa-calendar"></i>Accès indiqué jusqu’au ${date(access.expires_at)}</small>` : ''}<div class="sp-code-actions"><a class="sp-button primary" href="${escapeHtml(access.platform_url)}" target="_blank" rel="noopener"><i class="fas fa-arrow-up-right-from-square"></i>Ouvrir Pass Rousseau</a><a class="sp-button secondary" href="${escapeHtml(access.platform_url)}" target="_blank" rel="noopener"><i class="fas fa-play"></i>Commencer un entraînement</a></div>`;
        }
        if (access.status === 'pending') {
            return '<i class="fas fa-traffic-light"></i><span class="sp-status pending"><i class="fas fa-clock"></i>Activation en cours</span><h2>Pass Rousseau</h2><p>Ton paiement en ligne a été vérifié. L’agence doit maintenant créer ou confirmer ton compte dans Easy Système. Tu recevras tes identifiants séparément.</p><button class="sp-button secondary" type="button" data-resource-target="support-code"><i class="far fa-message"></i>Contacter l’agence</button>';
        }
        if (access.status === 'expired' || access.status === 'suspended') {
            return `<i class="fas fa-traffic-light"></i><span class="sp-status pending"><i class="fas fa-circle-exclamation"></i>${access.status === 'expired' ? 'Accès arrivé à échéance' : 'Accès suspendu'}</span><h2>Pass Rousseau</h2><p>L’accès ne peut pas être ouvert depuis cet espace. L’agence peut vérifier ton abonnement Codes Rousseau.</p><button class="sp-button secondary" type="button" data-resource-target="support-code"><i class="far fa-message"></i>Demander une vérification</button>`;
        }
        return '<i class="fas fa-traffic-light"></i><span class="sp-status">Accès non activé</span><h2>Pass Rousseau</h2><p>L’accès au Code est réservé aux élèves ayant réglé l’offre correspondante et dont le compte a été créé par l’agence dans Easy Système.</p><div class="sp-code-actions"><a class="sp-button primary" href="tarifs.html#code"><i class="fas fa-tag"></i>Voir les offres Code</a></div>';
    }
    function codeProgressPercent(summary, key) {
        return Math.max(0, Math.min(100, Math.round(Number(summary?.[key]?.percent || 0))));
    }
    function codeProgressCount(summary, key) {
        const item = summary?.[key] || {};
        return `${Number(item.completed || 0)} / ${Number(item.total || 0)}`;
    }
    function renderCodeProgress(data) {
        const content = document.getElementById('spCodeProgressContent');
        if (!content) return;
        const bank = window.BreteuilCodeData;
        const records = data?.records || [];
        const progress = window.BreteuilCode.progress(records, data?.courses || []);
        const testSeries = new Set(bank.sessions.filter(s => s.catalogs?.includes('tests')).map(s => s.id));
        const mockSeries = new Set(bank.sessions.filter(s => s.catalogs?.includes('exams')).map(s => s.id));
        const completed = (mode,series) => new Set(records.filter(r => window.BreteuilCode.validRecord(r) && r.protocol === window.BreteuilCode.PROTOCOL && r.mode === mode && series.has(r.sessionId)).map(r => r.sessionId)).size;
        const summary = {
            tests: { completed: completed('test',testSeries), total: testSeries.size },
            courses: { completed: progress.courses.length, total: bank.topics.length },
            mock_exams: { completed: completed('exam',mockSeries), total: mockSeries.size }
        };
        Object.values(summary).forEach(item => { item.percent = item.total ? item.completed / item.total * 100 : 0; });
        let recent = progress.recent.slice(0, 8);
        let encountered = `${progress.seen} / ${progress.total} questions rencontrées.`;
        const catalog = data?.rousseauEnabled === true && data.rousseauCatalog?.schemaVersion === 1
            && data.rousseauCatalog.ready === true && Array.isArray(data.rousseauCatalog.sessions) ? data.rousseauCatalog : null;
        if (catalog) {
            const available = new Map(catalog.sessions.filter(item => /^series-\d+$/.test(item?.id || '')
                && /^[a-f0-9]{64}$/.test(item.sourceHash || '') && item.questionCount === 40).map(item => [item.id, item]));
            const nativeRecords = [...new Map((Array.isArray(data.rousseauRecords) ? data.rousseauRecords : [])
                .filter(item => item?.kind === 'rousseau_series' && item.version === 1 && item.protocol === 1
                    && /^[a-z0-9-]{1,128}$/i.test(item.id || '') && /^series-\d+$/.test(item.sessionId || '')
                    && /^[a-f0-9]{64}$/.test(item.sourceHash || '') && ['pedagogique', 'examen'].includes(item.mode)
                    && Number.isFinite(item.finishedAt) && item.finishedAt >= 0 && item.total === 40
                    && Number.isInteger(item.score) && item.score >= 0 && item.score <= 40)
                .map(item => [item.id, { ...item, readySeries: true }])).values()];
            const finished = new Set(nativeRecords.filter(item => available.get(item.sessionId)?.sourceHash === item.sourceHash)
                .map(item => item.sessionId));
            summary.tests = { completed: finished.size, total: available.size,
                percent: available.size ? finished.size / available.size * 100 : 0 };
            // A classic series played in exam mode is not a distinct mock exam.
            summary.mock_exams = { completed: 0, total: 0, percent: 0 };
            recent = [...progress.recent, ...nativeRecords].sort((a, b) => b.finishedAt - a.finishedAt).slice(0, 8);
            encountered = `${finished.size * 40} / ${available.size * 40} questions des séries disponibles rencontrées. Les anciennes séances restent dans l’historique.`;
        }
        const metrics = [
            ['tests', 'Séries terminées', 'fa-list-check'],
            ['courses', 'Thèmes étudiés', 'fa-book-open'],
            ['mock_exams', 'Examens blancs', 'fa-flag-checkered']
        ].map(([key, label, icon]) => {
            const percent = codeProgressPercent(summary, key);
            return `<article><div><span><i class="fas ${icon}"></i></span><strong>${escapeHtml(label)}</strong></div><b>${percent}%</b><small>${codeProgressCount(summary, key)} terminé(s)</small><div class="sp-code-progressbar"><span style="width:${percent}%"></span></div></article>`;
        }).join('');
        const rows = recent.length ? recent.map((item) => item.readySeries
            ? `<tr><td>${escapeHtml(date(item.finishedAt))}</td><td>${escapeHtml(item.title || 'Série ' + item.sessionId.slice(7))}</td><td>Série${item.mode === 'examen' ? ' · mode examen' : ''}</td><td>${item.score} / ${item.total}</td></tr>`
            : `<tr><td>${escapeHtml(date(item.finishedAt))}</td><td><a href="code-b.html#result:${escapeHtml(item.id)}">${escapeHtml(item.title)}</a></td><td>${item.mode === 'exam' ? 'Examen blanc' : item.mode === 'review' ? 'Révision' : 'Série'}</td><td>${window.BreteuilCode.result(item).score} / ${item.questionIds.length}</td></tr>`).join('') : '<tr><td colspan="4">Ta première séance terminée apparaîtra ici.</td></tr>';
        content.innerHTML = `<div class="sp-code-metrics">${metrics}</div><div class="sp-code-history"><div class="sp-card-header"><div><h2>Mes derniers résultats</h2><p>${encountered}</p></div><a class="sp-button secondary" href="code-b.html#progress">Tous mes résultats</a></div><div class="sp-code-table-wrap"><table><thead><tr><th>Date</th><th>Série</th><th>Type</th><th>Résultat</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
    }
    async function loadCodeProgress() {
        const content = document.getElementById('spCodeProgressContent');
        if (!content) return;
        try {
            renderCodeProgress(await request('/.netlify/functions/code-b-learning'));
        } catch {
            content.innerHTML = '<div class="sp-empty"><i class="fas fa-triangle-exclamation"></i>La progression Code B ne peut pas être chargée pour le moment.</div>';
        }
    }
    function bindCodeSupport(panel) {
        panel.querySelectorAll('[data-resource-target="support-code"]').forEach((button) => button.addEventListener('click', () => {
            window.studentJourney?.showJourney('support');
            setTimeout(() => {
                const category = document.getElementById('spSupportCategory');
                const subject = document.getElementById('spSupportSubject');
                if (category) category.value = 'code';
                if (subject && !subject.value) subject.value = 'Vérification de mon accès Pass Rousseau';
            }, 0);
        }));
    }
    async function loadCodeAccess(panel) {
        const card = panel.querySelector('#spCodeAccess');
        if (!card) return;
        try {
            const data = await request('/.netlify/functions/student-code-access');
            card.innerHTML = data.storage_ready === false
                ? '<i class="fas fa-traffic-light"></i><span class="sp-status pending">Configuration en cours</span><h2>Pass Rousseau</h2><p>L’agence termine la configuration de cet accès.</p>'
                : codeAccessHtml(data);
            bindCodeSupport(card);
        } catch {
            card.innerHTML = '<i class="fas fa-traffic-light"></i><span class="sp-status pending">Indisponible</span><h2>Pass Rousseau</h2><p>Le statut de ton accès ne peut pas être vérifié pour le moment.</p><button class="sp-button secondary" type="button" data-resource-target="support-code"><i class="far fa-message"></i>Signaler le problème</button>';
            bindCodeSupport(card);
        }
    }
    async function renderResources() {
        const panel = document.querySelector('[data-sj-panel="resources"]');
        if (!panel) return;
        panel.innerHTML = `<div class="sp-code-simple">${heading('Code de la route', 'Code', 'Entraîne-toi et retrouve tes résultats.')}
            <div class="sp-code-layout">
                <section class="sp-code-start" aria-labelledby="spCodeStartTitle">
                    <span class="sp-code-start-icon" aria-hidden="true"><i class="fas fa-traffic-light"></i></span>
                    <div><h2 id="spCodeStartTitle">Réviser le code</h2><p>Choisis ton entraînement.</p></div>
                    <nav class="sp-code-choices" aria-label="Choisir mon entraînement au code">
                        <a href="code-b.html#themes"><i class="fas fa-book-open" aria-hidden="true"></i>Par thème</a>
                        <a href="code-b.html#tests"><i class="fas fa-list-check" aria-hidden="true"></i>Par série</a>
                    </nav>
                    <div class="sp-code-secondary"><a href="code-b.html#exams"><i class="fas fa-flag-checkered" aria-hidden="true"></i>Examens blancs<i class="fas fa-chevron-right" aria-hidden="true"></i></a></div>
                </section>
                <div class="sp-code-followup">
                    <details class="sp-code-details sp-code-progress-card" id="spCodeProgressDetails"><summary><i class="fas fa-chart-line" aria-hidden="true"></i>Mes résultats<i class="fas fa-chevron-down" aria-hidden="true"></i></summary><div class="sp-code-detail-content"><div class="sp-card-header"><h2>Ma progression</h2><button class="sp-button secondary" type="button" data-code-progress-refresh aria-label="Actualiser mes résultats"><i class="fas fa-rotate" aria-hidden="true"></i>Actualiser</button></div><div id="spCodeProgressContent"><div class="sp-empty" role="status">Chargement des résultats…</div></div></div></details>
                    <details class="sp-code-details sp-code-exam"><summary><i class="fas fa-location-dot" aria-hidden="true"></i>Passer l’examen du code<i class="fas fa-chevron-down" aria-hidden="true"></i></summary><div class="sp-code-detail-content"><p>Choisis un centre d’examen.</p><div class="sp-actions" id="spCodeExamPartners"><a class="sp-button secondary" href="https://scheduleassistant.pearsonvue.com/exam/ETG-CODE-FRA/test-centers/83811" target="_blank" rel="noopener noreferrer">Pearson VUE<i class="fas fa-arrow-up-right-from-square" aria-hidden="true"></i></a><a class="sp-button secondary" href="https://www.objectifcode.sgs.com/fr_FR/rechercher-centre/invitation?cpId=17274" target="_blank" rel="noopener noreferrer">ObjectifCode SGS<i class="fas fa-arrow-up-right-from-square" aria-hidden="true"></i></a></div></div></details>
                </div>
            </div>
        </div>`;
        const progress = panel.querySelector('#spCodeProgressDetails');
        progress.addEventListener('toggle', () => {
            if (progress.open && !progress.dataset.loaded) {
                progress.dataset.loaded = 'true';
                loadCodeProgress();
            }
        });
        panel.querySelector('[data-code-progress-refresh]').addEventListener('click', loadCodeProgress);
    }
    function parentAccessHtml(item) {
        const labels = { progress: 'Progression conduite', schedule: 'Prochaines séances', lesson_history: 'Séances passées', documents: 'État global du dossier', document_details: 'Pièces manquantes', skills: 'Compétences', code: 'Progression au code', purchase: 'Achat de cours' };
        return `<article class="sp-list-item"><div><strong>${escapeHtml(item.parent_name || item.parent_email)}</strong><p>${escapeHtml(item.parent_email)}</p><div class="sp-purchase-meta">${(item.scopes || []).map((scope) => `<span>${escapeHtml(labels[scope] || scope)}</span>`).join('')}</div></div><div><span class="sp-status ${item.status === 'active' ? 'good' : 'pending'}">${item.status === 'active' ? 'Accès actif' : item.status === 'email_failed' ? 'E-mail non envoyé' : 'Invitation envoyée'}</span>${item.status === 'active' ? `<button class="sp-button secondary" type="button" data-parent-edit="${escapeHtml(item.id)}">Modifier les accès</button>` : ''}<button class="sp-button secondary" type="button" data-parent-revoke="${escapeHtml(item.id)}">Retirer</button></div></article>`;
    }
    let parentReadRevision = 0;
    async function loadParentAccess() {
        const revision = ++parentReadRevision;
        const sessionToken = token();
        const list = document.getElementById('spParentAccessList');
        if (!list) return;
        try {
            const data = await request('/.netlify/functions/student-parent-access');
            if (revision !== parentReadRevision || sessionToken !== token()) return;
            if (!data.storage_ready) { list.innerHTML = '<div class="sp-empty"><i class="fas fa-screwdriver-wrench"></i>La fonction doit encore être activée par l’auto-école.</div>'; return; }
            list.innerHTML = data.access?.length ? data.access.map(parentAccessHtml).join('') : '<div class="sp-empty"><i class="fas fa-people-roof"></i>Aucun accès parent actif.</div>';
            list.querySelectorAll('[data-parent-edit]').forEach((button) => button.addEventListener('click', () => {
                const item = data.access.find((access) => access.id === button.dataset.parentEdit);
                if (!item) return;
                const form = document.getElementById('spParentForm');
                form.dataset.accessId = item.id;
                form.elements.spParentName.value = item.parent_name || '';
                form.elements.spParentEmail.value = item.parent_email;
                form.elements.spParentEmail.readOnly = true;
                form.querySelectorAll('.sp-scope-field input').forEach((input) => { input.checked = item.scopes.includes(input.value); });
                form.elements.spParentConsent.checked = false;
                form.querySelector('[data-parent-submit]').textContent = 'Enregistrer les accès';
                form.querySelector('[data-parent-cancel]').hidden = false;
                form.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }));
            list.querySelectorAll('[data-parent-revoke]').forEach((button) => button.addEventListener('click', async () => {
                if (button.disabled) return;
                button.disabled = true;
                const feedback = document.getElementById('spParentFeedback');
                feedback.textContent = 'Retrait de l’accès en cours…'; feedback.className = 'sp-feedback';
                try {
                    await request('/.netlify/functions/student-parent-access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'revoke', id: button.dataset.parentRevoke }) });
                    button.closest('.sp-list-item')?.remove();
                    feedback.textContent = 'Accès retiré.'; feedback.className = 'sp-feedback success';
                    loadParentAccess();
                } catch { button.disabled = false; feedback.textContent = 'Le retrait de l’accès n’a pas été confirmé. Réessaie.'; feedback.className = 'sp-feedback error'; }
            }));
        } catch { if (revision === parentReadRevision && sessionToken === token()) list.innerHTML = '<div class="sp-empty"><i class="fas fa-triangle-exclamation"></i>Les accès ne peuvent pas être chargés.</div>'; }
    }
    function renderParent() {
        const panel = document.querySelector('[data-sj-panel="parent"]');
        if (!panel) return;
        const scopeOptions = [
            ['progress', 'Progression globale en conduite'],
            ['schedule', 'Dates des prochaines séances'],
            ['lesson_history', 'Dates des séances passées'],
            ['documents', 'État global du dossier'],
            ['document_details', 'Nom et statut des pièces manquantes ou refusées'],
            ['skills', 'Compétences validées et à travailler'],
            ['code', 'Progression au code de la route'],
            ['purchase', 'Autoriser ce parent à acheter des cours pour mon dossier']
        ];
        panel.innerHTML = `${heading('Partage contrôlé', 'Espace parent', 'Choisis précisément ce que ce parent peut voir ou acheter pour toi. Tu peux modifier ou retirer son accès à tout moment.')}<div class="sp-stack"><article class="sp-card"><form class="sp-form" id="spParentForm"><div class="sp-form-grid"><div class="sp-field"><label for="spParentName">Nom du parent ou représentant</label><input id="spParentName" maxlength="120" autocomplete="name"></div><div class="sp-field"><label for="spParentEmail">Adresse e-mail *</label><input id="spParentEmail" type="email" maxlength="180" autocomplete="email" required></div></div><fieldset class="sp-scope-field"><legend>Ce que j’autorise</legend>${scopeOptions.map(([value, label]) => `<label><input type="checkbox" value="${value}"> ${label}</label>`).join('')}</fieldset><label class="sp-consent"><input id="spParentConsent" type="checkbox" required><span>Je confirme les autorisations cochées pour ce parent.</span></label><div class="sp-actions"><button class="sp-button primary" type="submit" data-parent-submit>Envoyer un code d’accès</button><button class="sp-button secondary" type="button" data-parent-cancel hidden>Annuler</button></div><p class="sp-feedback" id="spParentFeedback" role="status"></p></form><div class="sp-notice" style="margin-top:14px"><strong>Sécurité :</strong> le code initial expire après 15 minutes ; la session parent expire après 12 heures. L’achat de cours n’est possible qu’avec la case dédiée. Le parent ne peut jamais réserver, modifier ton dossier ou voir les fichiers des pièces.</div></article><section><div class="sp-card-header"><div><h2>Accès accordés</h2><p>Modifie ou retire un accès quand tu le souhaites.</p></div></div><div class="sp-list" id="spParentAccessList"><div class="sp-empty"><i class="fas fa-spinner fa-spin"></i>Chargement...</div></div></section></div>`;
        const form = panel.querySelector('#spParentForm');
        function resetParentForm() {
            form.reset(); delete form.dataset.accessId; form.elements.spParentEmail.readOnly = false;
            form.querySelector('[data-parent-submit]').textContent = 'Envoyer un code d’accès';
            form.querySelector('[data-parent-cancel]').hidden = true;
        }
        form.querySelector('[data-parent-cancel]').addEventListener('click', resetParentForm);
        panel.querySelector('#spParentForm').addEventListener('submit', async (event) => {
            event.preventDefault(); const feedback = document.getElementById('spParentFeedback'); const button = event.submitter || form.querySelector('[type="submit"]'); if (button.disabled) return; button.disabled = true; feedback.textContent = 'Enregistrement...'; feedback.className = 'sp-feedback';
            const scopes = [...panel.querySelectorAll('.sp-scope-field input:checked')].map((input) => input.value);
            try {
                if (!scopes.length) throw new Error('CHOOSE_SCOPE');
                const editing = Boolean(form.dataset.accessId);
                const body = editing ? { action: 'update_scopes', id: form.dataset.accessId, scopes, consent: form.elements.spParentConsent.checked }
                    : { parent_name: form.elements.spParentName.value, parent_email: form.elements.spParentEmail.value, scopes, consent: form.elements.spParentConsent.checked };
                await request('/.netlify/functions/student-parent-access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
                resetParentForm(); feedback.textContent = editing ? 'Autorisations mises à jour.' : 'Le code d’accès a été envoyé. Il est valable 15 minutes.'; feedback.className = 'sp-feedback success'; loadParentAccess();
            } catch (error) {
                feedback.textContent = error.message === 'CHOOSE_SCOPE' ? 'Coche au moins une autorisation.' : error.status === 429 ? 'La limite d’invitations pour aujourd’hui est atteinte.' : error.message === 'PARENT_ACCESS_NOT_CONFIGURED' ? 'Cette fonction doit encore être activée par l’auto-école.' : error.message === 'EMAIL_NOT_CONFIGURED' ? 'L’envoi d’e-mail n’est pas configuré.' : 'Les autorisations n’ont pas pu être enregistrées.'; feedback.className = 'sp-feedback error';
            } finally { button.disabled = false; }
        });
        loadParentAccess();
    }
    async function renderTeam() {
        const panel = document.querySelector('[data-sj-panel="team"]');
        if (!panel) return;
        panel.innerHTML = `${heading('Ta formation pratique', 'Équipe, véhicules et rendez-vous', 'Des informations concrètes pour savoir avec qui et où tu conduis.')}<div class="sp-empty"><i class="fas fa-spinner fa-spin"></i>Chargement de l’équipe...</div>`;
        try {
            const data = await request('/.netlify/functions/student-planning-data?type=instructors');
            const instructors = (data.instructors || []).filter((instructor) => !['daho', 'eric'].includes(String(instructor.prenom || instructor.planning_name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0]));
            const instructorCards = instructors.length ? instructors.map((instructor) => {
                const name = instructor.prenom || 'Moniteur';
                const average = Number(instructor.rating_average || 0);
                const reviewCount = Number(instructor.review_count || 0);
                const openSlots = Number(instructor.planning?.available_count || 0);
                const review = (instructor.reviews || []).find((item) => item.comment);
                return `<article class="sp-profile-card">
                    <figure class="sp-profile-avatar"><img src="${escapeHtml(safeImageUrl(instructor.photo_url))}" alt="${escapeHtml(`Portrait de ${name}`)}" loading="lazy" decoding="async"></figure>
                    <div class="sp-profile-copy"><h2>${escapeHtml(name)}</h2><p>Moniteur présent dans le planning de l’auto-école.</p></div>
                    <div class="sp-instructor-rating">${reviewCount ? `<span class="sp-stars" aria-label="${escapeHtml(`${average} sur 5`)}">${ratingStars(average)}</span><strong>${escapeHtml(average.toFixed(1))}/5</strong><small>${reviewCount} avis après examen</small>` : '<span class="sp-no-review">Aucun avis après examen pour le moment</span>'}</div>
                    ${review ? `<blockquote>“${escapeHtml(review.comment)}”</blockquote>` : ''}
                    <span class="sp-status good"><i class="fas fa-calendar-check"></i>${openSlots ? `${openSlots} créneau${openSlots > 1 ? 'x' : ''} ouvert${openSlots > 1 ? 's' : ''}` : 'Présent au planning'}</span>
                </article>`;
            }).join('') : '<div class="sp-empty"><i class="fas fa-user-group"></i>Les profils visibles apparaîtront lorsque les plannings seront publiés.</div>';
            const vehicles = [
                { name: 'Citroën C3', detail: 'Boîte manuelle', count: '2 véhicules de formation', fleet: 'C3 n°1 et C3 n°2', code: 'BM', image: 'assets/acceuil.png', alt: 'Citroën C3 de formation de l’Auto-Ecole Breteuil' },
                { name: 'Citroën C4', detail: 'Boîte automatique', count: '1 véhicule de formation', fleet: 'C4 boîte automatique', code: 'BA', image: 'assets/vehicule-boite-auto.png', alt: 'Citroën C4 automatique de formation de l’Auto-Ecole Breteuil' }
            ].map((vehicle) => `<article class="sp-vehicle-card">
                <div class="sp-vehicle-heading">
                    <span class="sp-vehicle-icon"><i class="fas fa-car-side"></i></span>
                    <div><p>${escapeHtml(vehicle.count)}</p><h2>${escapeHtml(vehicle.name)}</h2></div>
                    <span class="sp-status">${escapeHtml(vehicle.code)}</span>
                </div>
                <figure class="sp-vehicle-visual"><img src="${escapeHtml(vehicle.image)}" alt="${escapeHtml(vehicle.alt)}" loading="lazy" decoding="async"></figure>
                <div class="sp-vehicle-footer"><strong>${escapeHtml(vehicle.detail)}</strong><span>${escapeHtml(vehicle.fleet)}</span></div>
            </article>`).join('');
            panel.innerHTML = `${heading('Ta formation pratique', 'Équipe, véhicules et rendez-vous', 'Des informations concrètes pour savoir avec qui et où tu conduis.')}<div class="sp-card-header"><div><h2>Moniteurs au planning</h2><p>Seuls les moniteurs présents dans les créneaux publiés sont affichés. Les avis proviennent des retours laissés après l’examen.</p></div></div><div class="sp-profile-grid">${instructorCards}</div><div class="sp-card-header" style="margin-top:26px"><div><h2>Véhicules de formation</h2><p>Découvre les modèles utilisés pendant la formation. Le véhicule affecté reste celui confirmé pour ta séance.</p></div></div><div class="sp-vehicle-grid">${vehicles}</div><section class="sp-location"><div><h2>Agence Auto-Ecole Breteuil</h2><p>1A Rue Édouard Delanglade, 13006 Marseille, près de Castellane.</p><p><strong>Important :</strong> le lieu applicable à ton cours est celui confirmé par l’auto-école pour cette séance.</p></div><a class="sp-button secondary" href="https://www.google.com/maps/search/?api=1&query=Auto-Ecole+Breteuil+1A+Rue+Edouard+Delanglade+13006+Marseille" target="_blank" rel="noopener"><i class="fas fa-location-dot"></i>Voir l’agence</a></section>`;
        } catch {
            panel.innerHTML = `${heading('Ta formation pratique', 'Équipe, véhicules et rendez-vous', 'Des informations concrètes pour savoir avec qui et où tu conduis.')}<div class="sp-empty"><i class="fas fa-triangle-exclamation"></i>Les informations de l’équipe ne peuvent pas être chargées pour le moment.</div>`;
        }
    }
    function renderAvailability() {
        const panel = document.querySelector('[data-sj-panel="availability"]');
        const legacy = document.getElementById('availabilityPanel');
        if (!panel || !legacy) return;
        panel.innerHTML = `${heading('Organisation des cours', 'Mes disponibilités', 'Indique les périodes où l’équipe peut te contacter lorsqu’un créneau se libère.')}<div id="spAvailabilityHost"></div>`;
        legacy.classList.add('sp-availability-panel');
        legacy.style.display = 'block';
        panel.querySelector('#spAvailabilityHost').appendChild(legacy);
        window.weeklyAvailability.mount(legacy);
    }
    function referralStatus(item) {
        if (item.reward_credited) return '<span class="sp-status good">Récompense créditée</span>';
        if (item.status === 'completed' && item.payment_verified) return '<span class="sp-status good">Inscription et paiement validés</span>';
        if (item.status === 'completed') return '<span class="sp-status good">Inscription validée</span>';
        return '<span class="sp-status pending">En attente de validation</span>';
    }
    function referralRewardDescription(minutes) {
        if (Number(minutes) === 45) return '1 cours de 45 minutes offert';
        if (Number(minutes) === 60) return '1h de conduite offerte';
        return 'Une récompense pour continuer ta conduite';
    }
    async function loadReferralPanel() {
        const content = document.getElementById('spReferralContent');
        if (!content) return;
        try {
            const data = await request('/.netlify/functions/student-referrals');
            const rewardIntro = `<article class="sp-card"><h2><i class="fas fa-gift"></i> ${referralRewardDescription(data.reward_minutes)}</h2><p>Partage ton lien avec un ami : la récompense est accordée après validation de son inscription à un forfait de conduite et de son paiement.</p></article>`;
            if (!data.code) {
                content.innerHTML = rewardIntro + '<article class="sp-card"><h2>Créer mon lien personnel</h2><p>Un lien unique permet de rattacher correctement une inscription à ton compte. Le forfait code seul est exclu du parrainage.</p><div class="sp-actions"><button class="sp-button primary" type="button" data-create-referral><i class="fas fa-link"></i>Créer mon lien</button></div><p class="sp-feedback" role="status"></p></article>';
                content.querySelector('[data-create-referral]').addEventListener('click', async (event) => {
                    const button = event.currentTarget; const feedback = content.querySelector('.sp-feedback'); button.disabled = true; feedback.textContent = 'Création en cours...';
                    try { await request('/.netlify/functions/student-referrals', { method: 'POST' }); await loadReferralPanel(); }
                    catch { feedback.textContent = 'Le lien ne peut pas être créé pour le moment.'; feedback.className = 'sp-feedback error'; button.disabled = false; }
                });
                return;
            }
            const link = `${location.origin}/inscription.html?ref=${encodeURIComponent(data.code)}`;
            const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(link)}&color=e91e63&bgcolor=ffffff`;
            const totals = data.totals || {};
            const history = data.referrals?.length ? data.referrals.map((item) => `<article class="sp-list-item"><div><strong>${escapeHtml(item.referee_name || 'Inscription transmise')}</strong><p>${date(item.created_at)}</p></div>${referralStatus(item)}</article>`).join('') : '<div class="sp-empty"><i class="fas fa-user-plus"></i>Aucun filleul rattaché pour le moment.</div>';
            content.innerHTML = `${rewardIntro}<div class="sp-metrics"><article><strong>${Number(totals.referrals || 0)}</strong><span>Inscription(s) rattachée(s)</span></article><article><strong>${Number(totals.validated || 0)}</strong><span>Validée(s)</span></article><article><strong>${Number(totals.rewards || 0)}</strong><span>Récompense(s) créditée(s)</span></article></div><article class="sp-card"><div class="sp-card-header"><div><h2>Mon lien de parrainage</h2><p>Le code personnel doit rester présent dans le lien au moment de l’inscription.</p></div><span class="sp-code">${escapeHtml(data.code)}</span></div><div class="sp-referral-share"><img src="${escapeHtml(qrUrl)}" alt="QR code du lien de parrainage" width="220" height="220" loading="lazy"><div><div class="sp-copy-row"><input id="spReferralLink" value="${escapeHtml(link)}" readonly><button class="sp-button primary" type="button" data-copy-referral><i class="far fa-copy"></i>Copier</button></div><div class="sp-actions"><a class="sp-button secondary" href="https://wa.me/?text=${encodeURIComponent(`Je te partage mon lien d'inscription à l'Auto-Ecole Breteuil : ${link}`)}" target="_blank" rel="noopener"><i class="fab fa-whatsapp"></i>Partager par WhatsApp</a></div><p class="sp-feedback" id="spReferralFeedback" role="status"></p></div></div></article><section><div class="sp-card-header"><div><h2>Suivi des parrainages</h2><p>La validation et la récompense apparaissent uniquement lorsqu’elles sont enregistrées par l’auto-école.</p></div></div><div class="sp-list">${history}</div></section><div class="sp-notice"><strong>À retenir :</strong> le forfait code seul est exclu. La récompense apparaît dans ton solde uniquement après son enregistrement par l’auto-école ; une inscription rattachée ne signifie pas qu’elle est déjà créditée.</div>`;
            content.querySelector('[data-copy-referral]').addEventListener('click', async () => {
                const feedback = document.getElementById('spReferralFeedback');
                try { await navigator.clipboard.writeText(link); feedback.textContent = 'Lien copié.'; feedback.className = 'sp-feedback success'; }
                catch { const input = document.getElementById('spReferralLink'); input.select(); document.execCommand('copy'); feedback.textContent = 'Lien copié.'; feedback.className = 'sp-feedback success'; }
            });
        } catch { content.innerHTML = '<div class="sp-empty"><i class="fas fa-triangle-exclamation"></i>Le parrainage ne peut pas être chargé pour le moment.</div>'; }
    }
    function renderReferral() {
        const panel = document.querySelector('[data-sj-panel="referral"]');
        if (!panel) return;
        panel.innerHTML = `${heading('Inviter et suivre', 'Parrainage', 'Retrouve ton lien personnel et l’état réel des inscriptions rattachées.')}<div class="sp-stack" id="spReferralContent"><div class="sp-empty"><i class="fas fa-spinner fa-spin"></i>Chargement...</div></div>`;
        loadReferralPanel();
    }
    function renderBuyCourses() {
        const panel = document.querySelector('[data-sj-panel="buy"]');
        if (!panel) return;
        panel.innerHTML = `${heading('Compléter mon forfait', 'Ajouter des cours', 'Choisis le type de boîte et le nombre de cours avant le paiement sécurisé.')}<div class="sp-buy-layout"><article class="sp-card"><h2>Type de boîte</h2><div class="sp-segmented" role="radiogroup" aria-label="Type de boîte"><label><input type="radio" name="spBuyGearbox" value="manual" checked><span><i class="fas fa-gears"></i>Manuelle <strong>50 € / cours</strong></span></label><label><input type="radio" name="spBuyGearbox" value="automatic"><span><i class="fas fa-car-side"></i>Automatique <strong>60 € / cours</strong></span></label></div><h2 style="margin-top:20px">Nombre de cours</h2><div class="sp-quick-values"><button type="button" data-buy-value="1">1</button><button type="button" data-buy-value="5" class="active">5</button><button type="button" data-buy-value="10">10</button><button type="button" data-buy-value="20">20</button></div><div class="sp-stepper"><button type="button" data-buy-step="-1" aria-label="Retirer un cours"><i class="fas fa-minus"></i></button><input id="spBuyQuantity" type="number" min="1" max="40" value="5" aria-label="Nombre de cours"><button type="button" data-buy-step="1" aria-label="Ajouter un cours"><i class="fas fa-plus"></i></button></div></article><aside class="sp-buy-summary"><p>Récapitulatif</p><strong id="spBuyTotal">250 €</strong><span id="spBuyDetail">5 cours en boîte manuelle</span><button class="sp-button primary" type="button" id="spBuySubmit"><i class="fas fa-lock"></i>Continuer vers le paiement</button><small>Le tarif et le nombre de cours sont revérifiés par le serveur avant l’ouverture de Stripe.</small></aside></div>`;
        const quantity = panel.querySelector('#spBuyQuantity');
        const update = () => {
            const count = Math.max(1, Math.min(40, Number.parseInt(quantity.value, 10) || 1)); quantity.value = count;
            const automatic = panel.querySelector('[name="spBuyGearbox"]:checked').value === 'automatic'; const unit = automatic ? 60 : 50;
            panel.querySelector('#spBuyTotal').textContent = money(count * unit);
            panel.querySelector('#spBuyDetail').textContent = `${count} cours en boîte ${automatic ? 'automatique' : 'manuelle'}`;
            panel.querySelectorAll('[data-buy-value]').forEach((button) => button.classList.toggle('active', Number(button.dataset.buyValue) === count));
        };
        panel.querySelectorAll('[name="spBuyGearbox"]').forEach((radio) => radio.addEventListener('change', update));
        panel.querySelectorAll('[data-buy-value]').forEach((button) => button.addEventListener('click', () => { quantity.value = button.dataset.buyValue; update(); }));
        panel.querySelectorAll('[data-buy-step]').forEach((button) => button.addEventListener('click', () => { quantity.value = Math.max(1, Math.min(40, Number(quantity.value || 1) + Number(button.dataset.buyStep))); update(); }));
        quantity.addEventListener('input', update);
        panel.querySelector('#spBuySubmit').addEventListener('click', async (event) => {
            const count = Number(quantity.value); const automatic = panel.querySelector('[name="spBuyGearbox"]:checked').value === 'automatic'; const total = count * (automatic ? 60 : 50);
            if (!window.confirm(`Continuer vers Stripe pour ${count} cours, soit ${money(total)} ?`)) return;
            event.currentTarget.disabled = true;
            try { await window.buyAdditionalHours?.(count, total, automatic ? 'automatic' : 'manual'); }
            finally { event.currentTarget.disabled = false; }
        });
        update();
    }
    function availabilityWeekOptions() {
        const today = new Date();
        const day = today.getDay();
        const monday = new Date(today);
        monday.setHours(0, 0, 0, 0);
        monday.setDate(today.getDate() + (day === 0 ? -6 : 1 - day));
        const options = Array.from({ length: 4 }, (_, index) => {
            const start = new Date(monday);
            start.setDate(monday.getDate() + (index * 7));
            const end = new Date(start);
            end.setDate(start.getDate() + 6);
            const label = `Du ${start.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} au ${end.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`;
            return `<label class="sp-week-option"><input type="checkbox" class="week-checkbox-popup" value="semaine${index + 1}"><span>${escapeHtml(label)}</span></label>`;
        });
        options.push('<label class="sp-week-option all"><input type="checkbox" class="week-checkbox-popup" value="toutes"><span>Toutes les semaines</span></label>');
        return options.join('');
    }
    function upgradeCancellationAvailability() {
        if (window.weeklyAvailability) {
            window.handleCancellationInterest = (interested) => {
                document.getElementById('bookingNotification')?.removeAttribute('data-reservation-id');
                return interested ? window.weeklyAvailability.open() : window.closeBookingNotification();
            };
            return;
        }
        if (typeof window.handleCancellationInterest !== 'function') return;
        const days = [
            ['lundi', 'Lundi'], ['mardi', 'Mardi'], ['mercredi', 'Mercredi'],
            ['jeudi', 'Jeudi'], ['vendredi', 'Vendredi'], ['samedi', 'Samedi']
        ];
        window.handleCancellationInterest = function (interested) {
            const notification = document.getElementById('bookingNotification');
            if (!notification) return;
            notification.removeAttribute('data-reservation-id');
            if (!interested) {
                window.closeBookingNotification?.();
                return;
            }
            const content = notification.querySelector('.notification-content');
            if (!content) return;
            content.className = 'notification-content sp-availability-dialog';
            content.innerHTML = `
                <div class="sp-dialog-toolbar">
                    <div><span>Créneaux de remplacement</span><strong>Mes disponibilités</strong></div>
                    <button type="button" onclick="closeBookingNotification()" aria-label="Fermer"><i class="fas fa-times"></i></button>
                </div>
                <p class="sp-dialog-intro">Indique quand tu peux être contacté si une place se libère. Une disponibilité n’ajoute aucun cours automatiquement : l’agence te contactera d’abord.</p>
                <section class="sp-availability-step">
                    <div class="sp-step-heading"><span>1</span><div><strong>Choisis la période</strong><small>Sélectionne une ou plusieurs semaines.</small></div></div>
                    <div id="weeksContainer" class="sp-week-options">${availabilityWeekOptions()}</div>
                </section>
                <section class="sp-availability-step">
                    <div class="sp-step-heading"><span>2</span><div><strong>Ajoute tes créneaux</strong><small>Ouvre uniquement les jours où tu es disponible.</small></div></div>
                    <div id="availabilityDaysSelection" class="sp-popup-days">
                        ${days.map(([key, label]) => `<article class="sp-popup-day"><label><input type="checkbox" class="day-checkbox-popup" data-day="${key}"><span>${label}</span><i class="fas fa-chevron-down"></i></label><div class="time-slots-popup" data-day="${key}" hidden></div></article>`).join('')}
                    </div>
                </section>
                <p id="availabilityFeedbackPopup" class="sp-feedback sp-popup-feedback" role="status"></p>
                <div class="sp-dialog-actions">
                    <button class="sp-button primary" type="button" onclick="saveAvailabilityFromPopup()"><i class="fas fa-check"></i>Enregistrer mes disponibilités</button>
                    <button class="sp-button secondary" type="button" onclick="closeBookingNotification()">Annuler</button>
                </div>`;

            window.renderAvailabilityTimeChoices?.('.time-slots-popup');
            content.querySelectorAll('.day-checkbox-popup').forEach((checkbox) => {
                checkbox.addEventListener('change', () => {
                    const card = checkbox.closest('.sp-popup-day');
                    const slots = card?.querySelector('.time-slots-popup');
                    card?.classList.toggle('active', checkbox.checked);
                    if (slots) slots.hidden = !checkbox.checked;
                    if (!checkbox.checked) slots?.querySelectorAll('input[type="checkbox"]').forEach((input) => { input.checked = false; });
                });
            });
            content.querySelectorAll('.week-checkbox-popup').forEach((checkbox) => {
                checkbox.addEventListener('change', () => {
                    if (!checkbox.checked) return;
                    if (checkbox.value === 'toutes') {
                        content.querySelectorAll('.week-checkbox-popup:not([value="toutes"])').forEach((item) => { item.checked = false; });
                    } else {
                        const all = content.querySelector('.week-checkbox-popup[value="toutes"]');
                        if (all) all.checked = false;
                    }
                });
            });
        };
    }
    function updateSessionsSummary() {
        const tab = document.getElementById('sessionsTab');
        const summary = document.getElementById('spSessionsSummary');
        if (!summary || !window.dashboardState) return;
        const view = tab?.dataset.drivingView || 'plan';
        const sessions = window.dashboardState.sessions || [];
        const navigation = window.BreteuilDrivingNavigation;
        const group = (status, attendance) => navigation?.sessionGroup(status, attendance) || (attendance === 'absent' ? 'history' : ['upcoming', 'booked', 'pending'].includes(status) ? 'plan' : 'history');
        const upcoming = sessions.filter(item => group(item.status, item.attendance_status || item.attendance?.status) === 'plan');
        const reservationCount = tab?.querySelector('[data-reservations-count]');
        if (reservationCount) reservationCount.textContent = `(${upcoming.length})`;
        const balance = window.getStudentDrivingBalance?.();
        const available = balance ? Number(balance.remaining).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) : '—';
        const next = [...upcoming].sort((a, b) => {
            const startsAt = item => {
                const time = String(item.start_time || item.slot || '').match(/(\d{1,2})[:h](\d{2})/);
                return `${item.date || '9999-12-31'}T${time ? time[1].padStart(2, '0') + ':' + time[2] : '23:59'}`;
            };
            return startsAt(a).localeCompare(startsAt(b));
        })[0];
        const paymentSuspended = window.isStudentSessionPaymentSuspended?.(next)
            ? '<span class="status-chip status-payment-suspended">Suspendue</span>' : '';
        summary.innerHTML = `<div class="sp-driving-balance" data-session-balance><span>${balance?.unit === 'heures' ? 'Heures disponibles' : 'Cours disponibles'}</span><strong>${escapeHtml(available)}</strong></div><article class="sp-session-next"><span class="sp-session-calendar"><i class="far fa-calendar-check" aria-hidden="true"></i></span><div><p>Prochaine séance</p><strong>${next ? `${escapeHtml(date(next.date))} · ${escapeHtml(next.slot)}` : 'Aucune séance planifiée'}</strong><span>${next ? `Avec ${escapeHtml(next.instructor || 'ton moniteur')}` : 'Choisis un créneau dans le planning.'}</span>${paymentSuspended}</div><button class="sp-button primary" type="button" data-plan-session>Réserver un cours <i class="fas fa-arrow-down" aria-hidden="true"></i></button></article>`;
        summary.querySelector('[data-plan-session]')?.addEventListener('click', () => document.getElementById('bookingPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
        let visible = 0;
        document.querySelectorAll('#sessionsTable tbody tr[data-session-status]').forEach(row => {
            row.hidden = group(row.dataset.sessionStatus, row.dataset.sessionAttendance) !== view;
            if (!row.hidden) visible++;
        });
        const tbody = document.querySelector('#sessionsTable tbody');
        tbody?.querySelectorAll('.sp-filter-empty').forEach(row => row.remove());
        const empty = view === 'history' ? 'Aucune séance dans ton historique pour le moment.' : 'Aucune autre séance réservée.';
        if (sessions.length && !visible) tbody?.insertAdjacentHTML('beforeend', `<tr class="sp-filter-empty"><td colspan="7" class="sp-history-empty">${empty}</td></tr>`);
        const originalEmpty = tbody?.querySelector('.sp-session-empty td');
        if (originalEmpty) originalEmpty.textContent = empty;
    }
    function showDriving(view = 'plan', { updateHash = true } = {}) {
        const tab = document.getElementById('sessionsTab');
        if (!tab || !document.getElementById('spSessionsHeading')) return;
        view = view === 'history' ? 'history' : 'plan';
        tab.dataset.drivingView = view;
        const historyView = view === 'history';
        const upcoming = document.getElementById('spDrivingUpcoming');
        const upcomingTable = document.getElementById('spDrivingUpcomingTable') || upcoming;
        const past = document.getElementById('spDrivingHistory');
        const panel = tab.querySelector('.sessions-panel');
        if (panel && historyView) past?.insertBefore(panel, document.getElementById('spDrivingReports'));
        else if (panel) upcomingTable?.appendChild(panel);
        document.getElementById('spSessionsSummary').hidden = historyView;
        upcoming.hidden = historyView;
        past.hidden = !historyView;
        document.getElementById('bookingPanel').hidden = historyView;
        tab.querySelectorAll('[data-driving-view]').forEach(link => {
            const active = link.dataset.drivingView === view;
            link.classList.toggle('active', active);
            if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
        });
        if (updateHash) history.replaceState(null, '', historyView ? '#conduite-historique' : '#conduite-planifier');
        updateSessionsSummary();
    }
    function updateDrivingReports() {
        const destination = document.getElementById('spDrivingReports');
        const reports = document.querySelector('[data-sj-panel="skills"] .sj-report-list');
        if (destination && reports) destination.innerHTML = `<h2 class="sp-driving-view-title">Mes comptes rendus</h2>${reports.outerHTML}`;
    }
    function renderSessionsUpgrade() {
        const tab = document.getElementById('sessionsTab');
        const sessionsPanel = tab?.querySelector('.sessions-panel');
        const bookingPanel = document.getElementById('bookingPanel');
        if (!tab || !sessionsPanel || !bookingPanel) return;
        tab.classList.add('sp-sessions-view');
        if (!document.getElementById('spSessionsHeading')) {
            const top = document.createElement('div');
            top.id = 'spSessionsHeading';
            top.innerHTML = `${heading('Formation pratique', 'Conduite', 'Prépare tes cours, réserve et retrouve tes séances.')}<div id="spDrivingNavigation">${window.BreteuilDrivingNavigation?.markup('plan') || ''}</div><div id="spSessionsSummary"></div><section id="spDrivingUpcoming"><details class="sp-upcoming-details"><summary>Mes cours réservés <span data-reservations-count></span><i class="fas fa-chevron-down" aria-hidden="true"></i></summary><div id="spDrivingUpcomingTable"></div></details></section><section id="spDrivingHistory" hidden><h2 class="sp-driving-view-title">Mes séances passées</h2><div id="spDrivingReports" class="sp-driving-reports"><p class="sp-feedback">Chargement des comptes rendus…</p></div></section>`;
            tab.insertBefore(top, sessionsPanel);
            top.querySelector('.sj-heading')?.insertAdjacentHTML('beforeend', '<button class="sp-button secondary" type="button" data-sessions-refresh aria-label="Actualiser mes séances"><i class="fas fa-rotate" aria-hidden="true"></i><span>Actualiser</span></button>');
            top.querySelector('.sj-heading')?.insertAdjacentHTML('afterend', '<p class="sp-feedback" data-sessions-refresh-feedback role="status"></p>');
            top.querySelector('[data-sessions-refresh]')?.addEventListener('click', async event => {
                const button = event.currentTarget;
                if (button.disabled) return;
                const feedback = top.querySelector('[data-sessions-refresh-feedback]');
                button.disabled = true; button.querySelector('i')?.classList.add('fa-spin');
                feedback.textContent = 'Actualisation…'; feedback.className = 'sp-feedback';
                try {
                    const verified = await window.refreshStudentSessions?.();
                    feedback.textContent = verified ? 'Séances et solde actualisés.' : 'Le solde ne peut pas être vérifié. Réessaie.';
                    feedback.className = `sp-feedback ${verified ? 'success' : 'error'}`;
                    window.studentJourney?.loadJourney?.();
                } finally { button.disabled = false; button.querySelector('i')?.classList.remove('fa-spin'); }
            });
            top.querySelectorAll('[data-driving-view]').forEach(link => link.addEventListener('click', event => {
                event.preventDefault();
                showDriving(link.dataset.drivingView);
            }));
        }
        sessionsPanel.querySelector('.panel-header')?.classList.add('sp-legacy-session-head');
        const title = bookingPanel.querySelector(':scope > h2');
        if (title) title.textContent = 'Choisis ton prochain cours';
        const intro = bookingPanel.querySelector(':scope > p');
        if (intro) intro.textContent = 'Choisis le jour puis l’heure de ton cours.';
        showDriving(window.BreteuilDrivingNavigation?.viewFromHash(location.hash) || 'plan', { updateHash: false });
        updateDrivingReports();
    }
    window.studentPortalRefreshSessions = updateSessionsSummary;
    const initializedSections = new Set();
    const sectionRenderers = {
        contract: renderContracts, purchases: renderPurchases, support: renderSupport,
        resources: renderResources, team: renderTeam, parent: renderParent,
        availability: renderAvailability, referral: renderReferral, buy: renderBuyCourses
    };
    function activateSection(section) {
        const renderer = sectionRenderers[section];
        if (!renderer) return;
        if (!initializedSections.has(section)) {
            initializedSections.add(section);
            Promise.resolve(renderer()).catch(error => {
                initializedSections.delete(section);
                console.error('Student section:', error);
            });

        } else if (section === 'contract') {
            renderContracts({ preserve: true });
        } else if (section === 'purchases') {
            renderPurchases();
        } else if (section === 'support') {
            loadTickets({ markSeen: true });
        }
    }
    window.studentPortal = { loadTickets, activateSection, showDriving };
    function init() {
        if (!window.studentJourney || !document.querySelector('[data-sj-panel="contract"]')) return setTimeout(init, 80);
        upgradeCancellationAvailability();
        document.querySelectorAll('.tabs-navigation [onclick*="openAvailabilityModal"], .tabs-navigation [onclick*="openReferralModal"]').forEach((element) => element.remove());
        renderSessionsUpgrade();
        document.addEventListener('student-section-change', event => {
            if (event.detail?.section === 'sessions') showDriving(window.BreteuilDrivingNavigation?.viewFromHash(location.hash) || 'plan', { updateHash: false });
            activateSection(event.detail?.section);
        });
        document.addEventListener('student-journey-updated', updateDrivingReports);
        window.addEventListener('pageshow', event => {
            if (event.persisted && document.querySelector('[data-sj-panel="contract"]')?.classList.contains('active')) renderContracts({ preserve: true });
        });
        const currentPanel = document.querySelector('#journeyTab.active [data-sj-panel].active');
        if (currentPanel) activateSection(currentPanel.dataset.sjPanel);
        // One low-priority check preserves unread assistance badges without loading its form.
        setTimeout(() => {
            if (!document.hidden && !initializedSections.has('support')) loadTickets();
        }, 5000);
        setInterval(() => {
            if (document.visibilityState === 'visible') loadTickets({ markSeen: document.querySelector('[data-sj-panel="support"]')?.classList.contains('active') });
        }, 60000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})();

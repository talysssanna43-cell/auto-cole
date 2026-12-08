(function () {
    const storageKey = 'ae_parent_access_token';
    const escapeHtml = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const date = (value) => new Date(value).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    const money = (value) => Number(value).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
    const documentLabels = {
        pieceIdentite: "Pièce d'identité", assr: 'ASSR', jdc: 'Journée défense et citoyenneté',
        justifDomicile: 'Justificatif de domicile', ephoto: 'E-photo', certifHebergement: "Attestation d'hébergement",
        pieceHebergeur: "Pièce d'identité de l'hébergeur", pieceIdentiteParent: 'Pièce du représentant légal'
    };
    async function api(path, options = {}) {
        const token = sessionStorage.getItem(storageKey) || '';
        const result = await fetch(path, { ...options, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) }, cache: 'no-store' });
        const data = await result.json().catch(() => ({}));
        if (!result.ok || !data.ok) { const error = new Error(data.error || 'REQUEST_FAILED'); error.status = result.status; error.payload = data; throw error; }
        return data;
    }
    function section(title, content, subtitle = '') {
        return `<section class="pp-section"><div class="pp-section-heading"><h2>${title}</h2>${subtitle ? `<p>${subtitle}</p>` : ''}</div>${content}</section>`;
    }
    function lessonList(items, empty) {
        return items.length ? `<div class="pp-list">${items.map((item) => `<div class="pp-row"><strong>${escapeHtml(date(item.start_at))}</strong><span>${item.instructor ? `Moniteur : ${escapeHtml(item.instructor)}` : 'Moniteur à confirmer'}</span></div>`).join('')}</div>` : `<p class="pp-empty">${empty}</p>`;
    }
    function documentsView(documents) {
        let content = `<p class="pp-summary">${Number(documents.validated || 0)} pièce(s) validée(s) sur ${Number(documents.total || 0)} attendue(s).</p>`;
        if (Array.isArray(documents.items)) {
            const labels = { missing: 'Manquante', rejected: 'À remplacer', pending: 'En cours de vérification', accepted: 'Validée' };
            content += `<div class="pp-list">${documents.items.map((item) => `<div class="pp-row"><strong>${escapeHtml(documentLabels[item.key] || item.key)}</strong><span class="pp-status ${escapeHtml(item.status)}">${escapeHtml(labels[item.status] || item.status)}</span></div>`).join('')}</div>`;
        }
        return section('Dossier', content);
    }
    function skillsView(skills) {
        const content = `<p class="pp-summary">${Number(skills.mastered || 0)} compétence(s) validée(s) sur ${Number(skills.total || 0)}.</p><div class="pp-skills">${(skills.items || []).map((group) => `<details><summary><strong>${escapeHtml(group.title)}</strong><span>${group.validated ? 'Validée' : 'À travailler'}</span></summary><ul>${(group.objectives || []).map((objective) => `<li><span>${escapeHtml(objective.title)}</span><b class="${objective.validated ? 'is-done' : ''}">${objective.validated ? 'Validé' : objective.level > 0 ? 'En cours' : 'Non évalué'}</b></li>`).join('')}</ul></details>`).join('')}</div>`;
        return section('Compétences de conduite', content);
    }
    function codeView(code) {
        if (!code.available) return section('Code de la route', '<p class="pp-empty">Aucune progression synchronisée pour le moment.</p>');
        const content = `<div class="pp-metrics"><div><strong>${Number(code.questions_seen || 0)} / ${Number(code.questions_total || 0)}</strong><span>questions rencontrées</span></div><div><strong>${Number(code.courses_completed || 0)}</strong><span>cours terminés</span></div><div><strong>${Number(code.exams_passed || 0)} / ${Number(code.exams_completed || 0)}</strong><span>examens blancs réussis</span></div></div><div class="pp-list">${(code.themes || []).map((theme) => `<div class="pp-row"><strong>${escapeHtml(theme.title)}</strong><span>${Number(theme.attempted || 0)} / ${Number(theme.total || 0)} questions vues</span></div>`).join('')}</div>`;
        return section('Code de la route', content);
    }
    function purchaseView(purchase) {
        if (!purchase.available) return section('Ajouter des cours', '<p class="pp-empty">Le contrat doit être vérifié par l’agence avant un nouvel achat.</p>');
        return section('Ajouter des cours', `<div id="parentDrivingCredit" hidden></div><form id="parentPurchaseForm" class="pp-purchase"><p>Boîte ${purchase.transmission === 'auto' ? 'automatique' : 'manuelle'} · ${money(purchase.unit_price_eur)} par cours.</p><div class="pp-field"><label for="parentQuantity">Nombre de cours</label><input id="parentQuantity" type="number" min="1" max="${Number(purchase.max_courses || 40)}" step="1" value="1" required></div><strong id="parentPurchaseTotal">Prix des cours avant avoir : ${money(purchase.unit_price_eur)}</strong><label class="pp-consent"><input id="parentTerms" type="checkbox" required> J’ai lu et j’accepte les <a href="/assets/legal/cgv-breteuil-2026-11-21.pdf" target="_blank" rel="noopener">conditions générales de vente (PDF)</a>.</label><button class="pp-button" type="submit">Ajouter les cours</button><p class="pp-feedback" id="parentPurchaseFeedback" role="status"></p></form>`, 'L’achat ajoute des cours au dossier de l’élève, sans créer de réservation.');
    }
    function render(data) {
        document.getElementById('parentLogin').classList.add('hidden');
        document.getElementById('parentDashboard').classList.remove('hidden');
        document.getElementById('parentTitle').textContent = `Parcours de ${data.student.prenom || 'l’élève'} ${data.student.initial ? `${data.student.initial}.` : ''}`;
        const blocks = [];
        if (data.progress) blocks.push(section('Progression en conduite', `<p class="pp-summary">${Number(data.progress.completed_courses || 0)} cours effectués${data.progress.goal_courses ? ` sur ${Number(data.progress.goal_courses)} prévus` : ''}.</p>`));
        if (Array.isArray(data.upcoming)) blocks.push(section('Prochaines séances', lessonList(data.upcoming, 'Aucune séance programmée.')));
        if (Array.isArray(data.past)) blocks.push(section('Séances passées', lessonList(data.past, 'Aucune séance passée.')));
        if (data.documents) blocks.push(documentsView(data.documents));
        if (data.skills) blocks.push(skillsView(data.skills));
        if (data.code) blocks.push(codeView(data.code));
        if (data.purchase) blocks.push(purchaseView(data.purchase));
        document.getElementById('parentContent').innerHTML = blocks.join('') || '<p class="pp-empty">Aucune rubrique n’est actuellement partagée.</p>';
        if (data.purchase?.available) {
            window.aebDrivingCredit?.mountCard(document.getElementById('parentDrivingCredit'), { token: sessionStorage.getItem(storageKey) });
            const form = document.getElementById('parentPurchaseForm');
            const quantity = document.getElementById('parentQuantity');
            const total = document.getElementById('parentPurchaseTotal');
            quantity.addEventListener('input', () => { total.textContent = `Prix des cours avant avoir : ${money(Number(quantity.value || 0) * data.purchase.unit_price_eur)}`; });
            form.addEventListener('submit', async (event) => {
                event.preventDefault();
                const feedback = document.getElementById('parentPurchaseFeedback');
                feedback.classList.remove('is-success');
                const button = event.submitter || form.querySelector('button[type="submit"]');
                if (button.disabled) return;
                const courses = Number(quantity.value);
                if (!Number.isInteger(courses) || courses < 1 || courses > Number(data.purchase.max_courses || 40) || !document.getElementById('parentTerms').checked) {
                    feedback.textContent = 'Choisissez un nombre de cours valide et acceptez les conditions de vente.';
                    return;
                }
                button.disabled = true; feedback.textContent = 'Préparation du paiement...';
                let requestId;
                try {
                    requestId = window.aebDrivingCredit.requestId({ owner: window.aebDrivingCredit.parentOwner(sessionStorage.getItem(storageKey)), quantity: courses, transmission: data.purchase.transmission });
                    const result = await api('/.netlify/functions/parent-create-checkout-session', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ quantity: courses, request_id: requestId, cgvAccepted: document.getElementById('parentTerms').checked, cgvVersion: data.purchase.terms_version })
                    });
                    if (result.completed === true) {
                        window.aebDrivingCredit.finishRequest(requestId);
                        const message = window.aebDrivingCredit.completionMessage(result, true);
                        await refreshPurchaseView();
                        const currentFeedback = document.getElementById('parentPurchaseFeedback') || document.getElementById('parentPaymentFeedback');
                        currentFeedback.textContent = message;
                        currentFeedback.classList.add('is-success');
                        return;
                    }
                    if (!result.url) throw Error('CHECKOUT_URL_MISSING');
                    window.aebDrivingCredit.rememberCheckout(result.checkout_session_id, requestId);
                    location.assign(result.url);
                } catch (error) {
                    feedback.textContent = window.aebDrivingCredit.releaseClosedRequest(error.payload, requestId)
                        ? 'Le paiement précédent a expiré. Réessayez pour préparer un nouveau paiement.'
                        : error.message === 'PURCHASE_NOT_AUTHORIZED' ? "L’élève a retiré l’autorisation d’achat." : 'Le paiement ne peut pas être préparé. Réessayez ou contactez l’agence.';
                    button.disabled = false;
                } finally { button.disabled = false; }
            });
        }
    }
    async function refreshPurchaseView() {
        try { render(await api('/.netlify/functions/parent-portal-data')); }
        catch (error) { console.warn('Achat confirmé, actualisation du suivi à réessayer.', error); }
    }
    async function handlePaymentReturn() {
        const url = new URL(location.href);
        const state = url.searchParams.get('parent_payment');
        if (!state) return;
        const checkoutId = url.searchParams.get('session_id');
        const clearReturn = () => {
            url.searchParams.delete('parent_payment'); url.searchParams.delete('session_id');
            history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
        };
        const feedback = document.getElementById('parentPaymentFeedback');
        if (state === 'cancelled') { feedback.textContent = 'Paiement annulé. Aucun cours ajouté.'; clearReturn(); return; }
        if (!checkoutId) { feedback.textContent = 'Référence de paiement manquante. Contactez l’agence si vous avez été débité.'; return; }
        try {
            const data = await api('/.netlify/functions/parent-confirm-payment', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ checkoutSessionId: checkoutId })
            });
            feedback.textContent = data.result?.activation_status === 'pending_review'
                ? 'Paiement reçu. Le contrat a changé : l’agence vérifie l’affectation avant de créditer les cours.'
                : 'Paiement confirmé. Les cours ont été ajoutés au dossier de l’élève.';
            window.aebDrivingCredit?.finishCheckout(checkoutId);
            clearReturn();
            await refreshPurchaseView();
        } catch {
            feedback.textContent = 'La confirmation est encore en cours. Contactez l’agence avec votre reçu Stripe si nécessaire.';
        }
    }
    async function load() {
        try { render(await api('/.netlify/functions/parent-portal-data')); await handlePaymentReturn(); }
        catch (error) {
            if (error.status === 401) {
                sessionStorage.removeItem(storageKey);
                document.getElementById('parentLogin').classList.remove('hidden');
                document.getElementById('parentDashboard').classList.add('hidden');
                document.getElementById('parentFeedback').textContent = 'Votre session a expiré. Demandez un nouveau code.';
            } else {
                document.getElementById('parentLogin').classList.add('hidden');
                document.getElementById('parentDashboard').classList.remove('hidden');
                document.getElementById('parentTitle').textContent = 'Suivi temporairement indisponible';
                document.getElementById('parentContent').innerHTML = '<p class="pp-empty">Impossible de charger le suivi pour le moment.</p><button class="pp-button" id="parentRetry" type="button">Réessayer</button>';
                document.getElementById('parentRetry').addEventListener('click', load);
            }
        }
    }
    document.getElementById('parentEmail').value = new URLSearchParams(location.search).get('email') || '';
    document.getElementById('parentLoginForm').addEventListener('submit', async (event) => {
        event.preventDefault(); const feedback = document.getElementById('parentFeedback'); const button = event.submitter; button.disabled = true; feedback.textContent = 'Vérification...';
        try {
            const data = await api('/.netlify/functions/parent-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: document.getElementById('parentEmail').value, code: document.getElementById('parentCode').value }) });
            sessionStorage.setItem(storageKey, data.token); await load();
        } catch (error) { feedback.textContent = error.message === 'TOO_MANY_ATTEMPTS' ? 'Trop de tentatives. Réessayez plus tard.' : 'Code invalide ou expiré.'; }
        finally { button.disabled = false; }
    });
    document.getElementById('parentRequestCode').addEventListener('click', async (event) => {
        const email = document.getElementById('parentEmail');
        if (!email.reportValidity()) return;
        const button = event.currentTarget;
        const feedback = document.getElementById('parentFeedback');
        button.disabled = true;
        try {
            await api('/.netlify/functions/parent-request-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.value }) });
            feedback.textContent = 'Si un accès est actif pour cette adresse, un nouveau code vient d’être envoyé.';
        } catch (error) {
            feedback.textContent = error.status === 429 ? 'Trop de demandes aujourd’hui. Réessayez demain.' : 'Demande indisponible pour le moment.';
        } finally { button.disabled = false; }
    });
    if (sessionStorage.getItem(storageKey)) load();
})();

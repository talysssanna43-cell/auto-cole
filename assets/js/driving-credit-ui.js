(function (root) {
    'use strict';
    const storageKey = 'aeb-driving-purchase-requests-v1';
    const requests = new Map();
    const money = cents => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(Number(cents) / 100);
    function readRequests() {
        try { return JSON.parse(root.sessionStorage.getItem(storageKey) || '{}'); } catch { return {}; }
    }
    function writeRequests(value) {
        try { root.sessionStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* In-memory retry protection remains available. */ }
    }
    function requestId({ owner, quantity, transmission }) {
        const key = JSON.stringify([String(owner || ''), Number(quantity), transmission === 'auto' ? 'auto' : 'manual']);
        const saved = readRequests();
        let id = requests.get(key) || saved[key];
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id || ''))) id = root.crypto.randomUUID();
        requests.set(key, id);
        saved[key] = id;
        writeRequests(saved);
        return id;
    }
    function finishRequest(id) {
        if (!id) return;
        const saved = readRequests();
        for (const [key, value] of Object.entries(saved)) if (value === id) delete saved[key];
        for (const [key, value] of requests) if (value === id) requests.delete(key);
        writeRequests(saved);
    }
    function releaseClosedRequest(payload, id) {
        if (payload?.error !== 'DRIVING_CREDIT_ORDER_CLOSED') return false;
        finishRequest(id);
        return true;
    }
    function parentOwner(token) {
        // This local key contains no access token; authorization stays on the server.
        let hash = 2166136261;
        for (const character of String(token || '')) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
        return `parent-session:${(hash >>> 0).toString(16)}`;
    }
    function rememberCheckout(checkoutSessionId, id) {
        if (!checkoutSessionId || !id) return;
        try { root.sessionStorage.setItem(`aeb-driving-checkout:${checkoutSessionId}`, id); } catch { /* Purchase remains confirmed on the server. */ }
    }
    function finishCheckout(checkoutSessionId) {
        if (!checkoutSessionId) return;
        try {
            const key = `aeb-driving-checkout:${checkoutSessionId}`;
            finishRequest(root.sessionStorage.getItem(key));
            root.sessionStorage.removeItem(key);
        } catch { /* In-memory keys are harmless and server idempotency remains authoritative. */ }
    }
    function completionMessage(payload, parent = false) {
        const result = payload?.result || payload || {};
        if (result.activation_status === 'pending_review') return 'Achat enregistré. L’agence doit vérifier son affectation avant d’ajouter les cours. Le contrat précédent est conservé.';
        const added = Number(result.hours_credited);
        const credit = Number(payload?.credit_used_cents ?? result.credit_used_cents ?? 0);
        const unit = Number(result.lesson_unit_minutes) === 45 ? 'cours' : 'heures';
        return `${credit > 0 ? `Achat confirmé · ${money(credit)} d’avoir utilisé.` : 'Achat confirmé.'}${Number.isFinite(added) && added > 0 ? ` ${added} ${unit} ajouté${added > 1 ? 's' : ''}.` : ''} ${parent ? 'Facture disponible dans l’espace de l’élève.' : 'Ta facture est disponible dans Mes factures.'}`;
    }
    async function refreshStudent() {
        // A refresh failure must never turn an accepted purchase into a payment failure.
        try {
            if (typeof root.loadUserData === 'function') await root.loadUserData();
            if (typeof root.renderStats === 'function') root.renderStats();
            if (typeof root.renderStudentProfile === 'function') root.renderStudentProfile();
        } catch (error) { root.console?.warn('Achat confirmé, actualisation du compte à réessayer.', error); }
    }
    async function mountCard(target, { token, email } = {}) {
        if (!target) return;
        target.hidden = true;
        if (!token) return;
        try {
            const query = email ? `?email=${encodeURIComponent(email)}` : '';
            const response = await root.fetch('/.netlify/functions/student-driving-credit' + query, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
            const data = await response.json().catch(() => ({}));
            const balance = Number(data.balance_cents);
            const available = Number(data.available_cents);
            const reserved = Number(data.reserved_cents);
            if (!response.ok || !data.ok || data.available !== true || ![balance, available, reserved].every(value => Number.isSafeInteger(value) && value >= 0) || available + reserved !== balance || balance === 0) return;
            if (target.isConnected === false) return;
            if (!document.getElementById('drivingCreditStyles')) {
                const style = document.createElement('style');
                style.id = 'drivingCreditStyles';
                style.textContent = '.aeb-driving-credit{display:grid;gap:6px;padding:18px 20px;margin:16px 0;background:#10ad53;color:#fff;border-radius:16px}.aeb-driving-credit strong{font-size:1.5rem;color:#fff}.aeb-driving-credit p,.aeb-driving-credit small{margin:0;color:#fff}.aeb-driving-credit span{font-weight:700}';
                document.head.appendChild(style);
            }
            target.className = 'aeb-driving-credit';
            target.setAttribute('role', 'status');
            target.innerHTML = `<span>Avoir disponible pour la conduite</span><strong>${money(available)}</strong><p>Appliqué automatiquement aux prochains cours à l’unité.</p>${reserved > 0 ? `<small>${money(reserved)} réservé pour un paiement en cours.</small>` : ''}`;
            target.hidden = false;
        } catch { /* Optional balance information never blocks the account or a purchase. */ }
    }
    root.aebDrivingCredit = { requestId, finishRequest, releaseClosedRequest, rememberCheckout, finishCheckout, parentOwner, completionMessage, refreshStudent, mountCard };
})(window);

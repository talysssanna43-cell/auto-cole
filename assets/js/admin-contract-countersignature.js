(function () {
    'use strict';

    const panel = document.getElementById('schoolCountersignaturePolicy');
    if (!panel) return;

    const route = '/.netlify/functions/admin-student-contract';
    const status = document.getElementById('schoolCountersignatureStatus');
    const form = document.getElementById('schoolCountersignatureForm');
    const confirmation = document.getElementById('schoolCountersignatureConfirm');
    const consent = document.getElementById('schoolCountersignatureConsent');
    const save = document.getElementById('schoolCountersignatureSave');
    const feedback = document.getElementById('schoolCountersignatureFeedback');
    const messages = {
        SCHOOL_APPROVER_NOT_AUTHORIZED: 'Seul le représentant renseigné dans la fiche établissement peut gérer cette autorisation.',
        SCHOOL_APPROVAL_SETTINGS_NOT_VERIFIED: 'Vérifie la fiche établissement avant d’enregistrer cette autorisation.',
        CONTRACT_ADVANCE_APPROVAL_NOT_INSTALLED: 'La contresignature automatique est indisponible.'
    };
    let state, busy = false;

    async function request(options = {}, query = '') {
        const token = window.authSession?.getToken?.();
        if (!token) throw Error('AUTH_REQUIRED');
        const response = await fetch(route + query, {
            cache: 'no-store', ...options,
            headers: { Authorization: 'Bearer ' + token, ...options.headers }
        });
        const payload = await response.json();
        if (!response.ok || !payload.ok) throw Error(payload.error || 'POLICY_REQUEST_FAILED');
        return payload;
    }

    async function refresh() {
        state = await request({}, '?action=school_countersignature_policy');
        const enabled = state.policy?.enabled === true;
        form.hidden = state.can_manage_policy !== true || !state.authorization_text;
        status.textContent = enabled ? 'Autorisation générale active pour les nouveaux contrats individuels conclus en ligne.' : 'Autorisation générale désactivée.';
        consent.textContent = enabled ? 'Je confirme la désactivation de l’autorisation générale.' : state.authorization_text || '';
        save.textContent = enabled ? 'Désactiver l’autorisation générale' : 'Autoriser la contresignature automatique';
        confirmation.checked = false;
    }

    panel.addEventListener('toggle', () => {
        if (panel.open && !busy) {
            form.hidden = true;
            status.textContent = 'Chargement…';
            refresh().catch(() => { status.textContent = 'Autorisation indisponible. Actualise la page pour réessayer.'; });
        }
    });

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (busy || !state?.can_manage_policy || !confirmation.checked) return;
        const enabling = state.policy?.enabled !== true;
        busy = true;
        save.disabled = true;
        feedback.textContent = 'Enregistrement…';
        try {
            await request({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
                action: 'set_school_countersignature_policy', enabled: enabling, confirmed: true,
                approval_text: state.authorization_text
            }) });
            feedback.textContent = enabling ? 'Autorisation enregistrée.' : 'Autorisation désactivée.';
            try { await refresh(); } catch { form.hidden = true; status.textContent = 'Actualise la page pour consulter l’état de l’autorisation.'; }
        } catch (error) {
            form.hidden = true;
            feedback.textContent = messages[error.message] || 'Enregistrement non confirmé. Actualise l’autorisation avant de réessayer.';
        } finally {
            busy = false;
            save.disabled = false;
        }
    });
})();

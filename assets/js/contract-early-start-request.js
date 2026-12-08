(function (window, document) {
    'use strict';

    const mounted = new WeakMap();
    const studentEndpoint = '/.netlify/functions/student-contract-early-start';
    const errors = {
        AUTH_REQUIRED: 'Ta session a expiré. Reconnecte-toi puis réessaie.',
        INVITATION_INVALID: 'Le lien de signature est indisponible. Rouvrez le dernier lien reçu par e-mail.',
        INVALID_EARLY_START_CONSENT: 'Actualise la page pour relire les conditions de début des cours.',
        EARLY_START_WRONG_SIGNER: 'Le représentant légal doit confirmer ce choix depuis le lien de signature reçu par e-mail.',
        EARLY_START_CONTRACT_NOT_ELIGIBLE: 'Cette demande n’est plus disponible pour ce contrat.',
        EARLY_START_UNAVAILABLE: 'Cette demande n’est plus disponible pour ce contrat. Actualise la page pour vérifier son état.'
    };

    function element(tag, value) {
        const node = document.createElement(tag);
        if (value) node.textContent = value;
        return node;
    }

    async function saveStudentRequest(input, sessionToken) {
        const reply = await window.fetch(studentEndpoint, {
            method: 'POST', cache: 'no-store',
            headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        });
        const data = await reply.json().catch(() => null);
        if (!reply.ok || data?.ok !== true) throw new Error(data?.error || 'REQUEST_FAILED');
        return data;
    }

    function mount(host, options, { save, onSaved, successText, successPath } = {}) {
        if (!host) return;
        if (!options?.contract_id || !options?.version || !options?.request || !options?.acknowledgement) {
            mounted.delete(host);
            host.replaceChildren();
            host.hidden = true;
            return;
        }

        const sessionToken = save ? null : window.authSession?.getToken?.();
        const key = JSON.stringify([options, sessionToken]);
        if (mounted.get(host) === key) return;
        mounted.set(host, key);
        host.hidden = false;
        host.replaceChildren();

        const title = element('strong', 'Début des cours');
        title.className = 'ces-title';
        if (options.signer_role === 'legal_representative' && !save) {
            host.append(title, element('p', 'Si tu veux commencer avant la fin du délai de rétractation, ton représentant légal peut faire la demande depuis le lien de signature reçu par e-mail.'));
            return;
        }

        const label = element('label');
        const checkbox = element('input');
        checkbox.type = 'checkbox';
        checkbox.autocomplete = 'off';
        checkbox.checked = false;
        const wording = element('span');
        wording.append(element('strong', options.request), element('span', options.acknowledgement));
        label.append(checkbox, wording);

        const button = element('button', 'Enregistrer la demande');
        button.type = 'button';
        button.disabled = true;
        const feedback = element('p');
        feedback.setAttribute('role', 'status');
        feedback.className = 'ces-feedback';
        host.append(title, label, button, feedback);

        let busy = false;
        const current = () => host.isConnected && mounted.get(host) === key
            && (save || sessionToken === window.authSession?.getToken?.());
        checkbox.addEventListener('change', () => { button.disabled = busy || !checkbox.checked; });
        button.addEventListener('click', async () => {
            if (busy || !checkbox.checked || !current()) return;
            busy = true;
            button.disabled = checkbox.disabled = true;
            feedback.dataset.tone = '';
            feedback.textContent = 'Enregistrement en cours…';
            try {
                const input = {
                    contract_id: options.contract_id, early_start_requested: true,
                    full_performance_acknowledged: true, early_start_wording_version: options.version
                };
                const result = await (save ? save(input) : saveStudentRequest(input, sessionToken));
                if (!current()) return;
                if (!result?.early_start_requested_at) throw new Error('REQUEST_FAILED');
                label.remove();
                button.remove();
                feedback.dataset.tone = 'success';
                feedback.textContent = successText || 'Demande enregistrée. Tu peux reprendre la réservation de ton cours.';
                if (successPath) {
                    const link = element('a', 'Voir les créneaux');
                    link.href = successPath;
                    host.append(link);
                }
                onSaved?.(result);
            } catch (error) {
                if (!current()) return;
                feedback.dataset.tone = 'error';
                feedback.textContent = errors[error.message] || 'La demande n’a pas pu être confirmée. Réessaie dans un instant.';
                button.disabled = checkbox.disabled = false;
            } finally { busy = false; }
        });
    }

    window.contractEarlyStartRequest = { mount };
})(window, document);

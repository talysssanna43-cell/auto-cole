const resetCapability = (() => {
    const fragment = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
    const token = window.__breteuilResetToken || fragment.get('token') || new URLSearchParams(window.location.search).get('token');
    delete window.__breteuilResetToken;
    if (token && window.history?.replaceState) { try { window.history.replaceState(null, '', window.location.pathname || 'reset-password.html'); } catch {} }
    return token;
})();
document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('resetForm');
    const success = document.getElementById('successMessage');
    const error = document.getElementById('errorMessage');
    const token = resetCapability;
    const emailGroup = document.getElementById('emailGroup');
    const emailInput = document.getElementById('email');
    const newPasswordInput = document.getElementById('newPassword');
    const confirmationInput = document.getElementById('confirmPassword');
    const passwordFields = document.getElementById('passwordFields');
    const infoBox = document.getElementById('resetInfo');
    const submitButton = form?.querySelector('button[type="submit"]');

    if (!form || !submitButton) return;

    function showMessage(target, message) {
        success.style.display = target === success ? 'block' : 'none';
        error.style.display = target === error ? 'block' : 'none';
        target.textContent = message;
    }

    // Hidden controls are still checked by native form validation unless they
    // are disabled. Only the inputs belonging to the current step participate.
    emailGroup.hidden = Boolean(token);
    emailInput.disabled = Boolean(token);
    emailInput.required = !token;
    passwordFields.hidden = !token;
    for (const input of [newPasswordInput, confirmationInput]) {
        input.disabled = !token;
        input.required = Boolean(token);
    }

    if (token) {
        document.querySelector('.reset-header h1').textContent = 'Nouveau mot de passe';
        document.querySelector('.reset-header p').textContent = 'Choisis le nouveau mot de passe de ton compte.';
        infoBox.textContent = 'Choisis un nouveau mot de passe d’au moins 10 caractères, avec une majuscule, une minuscule et un chiffre.';
        submitButton.innerHTML = '<i class="fas fa-key"></i> Enregistrer le nouveau mot de passe';
    }

    if (window.location.protocol === 'file:') {
        showMessage(error, 'Ouvre cette page depuis le serveur local pour réinitialiser ton mot de passe.');
        const localLink = document.createElement('a');
        localLink.href = 'http://localhost:8899/reset-password.html' + (token ? '#token=' + encodeURIComponent(token) : '');
        localLink.textContent = 'Ouvrir sur le localhost';
        error.appendChild(document.createElement('br'));
        error.appendChild(localLink);
        submitButton.disabled = true;
        form.addEventListener('submit', event => event.preventDefault());
        return;
    }

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (submitButton.disabled) return;
        submitButton.disabled = true;
        const originalLabel = submitButton.innerHTML;
        submitButton.textContent = 'Traitement en cours...';

        try {
            if (token) {
                const password = newPasswordInput.value;
                const confirmation = confirmationInput.value;
                if (password !== confirmation) throw new Error('Les deux mots de passe ne correspondent pas.');

                const response = await fetch('/.netlify/functions/confirm-password-reset', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ token, password })
                });
                const result = await response.json().catch(() => ({}));
                if (!response.ok || result.ok !== true) {
                    const messages = {
                        RESET_LINK_INVALID: 'Ce lien est invalide ou a expiré. Demande un nouveau lien.',
                        INVALID_RESET_REQUEST: 'Le mot de passe doit contenir entre 10 et 128 caractères, une majuscule, une minuscule et un chiffre.',
                        RESET_UNAVAILABLE: 'Le service est momentanément indisponible. Réessaie dans quelques instants.'
                    };
                    throw new Error(messages[result.error] || 'Le serveur n’a pas confirmé le changement de mot de passe. Réessaie.');
                }
                showMessage(success, 'Ton mot de passe a été modifié. Tu peux maintenant te connecter.');
                form.reset();
                setTimeout(() => window.location.replace('connexion.html'), 1800);
            } else {
                const email = emailInput.value.trim().toLowerCase();
                const response = await fetch('/.netlify/functions/request-password-reset', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email })
                });
                if (!response.ok) throw new Error('Le service est momentanément indisponible. Réessaie plus tard.');
                showMessage(success, 'Si un compte correspond à cette adresse, un lien de réinitialisation vient d’être envoyé. Vérifie aussi tes spams.');
                form.reset();
            }
        } catch (submissionError) {
            showMessage(error, submissionError.message || 'Une erreur est survenue. Réessaie.');
        } finally {
            submitButton.disabled = false;
            submitButton.innerHTML = originalLabel;
        }
    });
});

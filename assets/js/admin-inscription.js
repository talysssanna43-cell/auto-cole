function requireAdmin() {
    const user = JSON.parse(localStorage.getItem('ae_user') || '{}');
    const token = window.authSession?.getToken?.()
        || localStorage.getItem('ae_access_token')
        || sessionStorage.getItem('ae_access_token')
        || '';
    return user?.email && token ? { ok: true, user, token } : { ok: false };
}

function setFeedback(message, type) {
    const feedback = document.getElementById('formFeedback');
    if (!feedback) return;
    feedback.textContent = message;
    feedback.className = `form-feedback ${type}`;
    feedback.style.display = message ? 'block' : 'none';
}

async function handleSubmit(event) {
    event.preventDefault();
    const auth = requireAdmin();
    const submitBtn = document.getElementById('submitBtn');
    if (submitBtn.disabled) return;
    const form = event.target;
    if (!auth.ok) {
        window.location.href = 'connexion.html?redirect=admin-inscription.html';
        return;
    }
    if (!form.reportValidity()) return;

    const data = Object.fromEntries(new FormData(form).entries());

    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Inscription en cours...';
    setFeedback('Création sécurisée du compte en cours...', 'info');

    try {
        const automatic = ['am', 'boite-auto'].includes(data.pack);
        const response = await fetch('/.netlify/functions/admin-create-registration', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${auth.token}`
            },
            body: JSON.stringify({
                ...data,
                pack_label: form.querySelector('input[name="pack"]:checked')?.closest('.pack-option')?.querySelector('h3')?.textContent?.trim() || data.pack,
                transmission_type: automatic ? 'auto' : 'manual',
                hours_purchased: 0,
                hours_completed_initial: 0,
                documents: {}
            })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) throw new Error(result.error || 'REGISTRATION_FAILED');

        setFeedback(`Inscription réussie. ${data.prenom} ${data.nom} peut maintenant accéder à son espace élève.`, 'success');
        form.reset();
    } catch (error) {
        const messages = {
            CODE_STATUS_REQUIRED: 'Indique si l’élève a déjà obtenu le code de la route.',
            INVALID_PASSWORD: 'Le mot de passe doit contenir au moins 8 caractères.',
            ACCOUNT_EXISTS: 'Un compte existe déjà avec cette adresse e-mail. Ouvre sa fiche élève : aucune donnée existante n’a été remplacée.',
            REGISTRATION_ALREADY_PENDING: 'Une inscription est déjà en attente. Consulte les inscriptions à valider sans recréer le compte.',
            REGISTRATION_INCOMPLETE: 'Le compte a été créé, mais sa finalisation a échoué. Ne recrée pas l’inscription : vérifie sa fiche et les notifications.',
            CONTRACT_RECONCILIATION_REQUIRED: 'Le forfait existant doit être traité depuis la fiche élève. Son historique est conservé.',
            AUTH_REQUIRED: 'Ta session administrateur a expiré. Reconnecte-toi.',
            INVALID_STUDENT_DATA: 'Renseigne le nom, le prénom, un e-mail valide et le téléphone.',
            INVALID_PACK: 'Le forfait choisi n’est pas valide.',
            INVALID_TRANSMISSION: 'Le type de boîte ne correspond pas au forfait choisi.',
            INVALID_COMPLETED_COURSES: 'Le nombre de cours déjà effectués n’est pas valide.',
            INVALID_BIRTH_DATE: 'Vérifie la date de naissance : elle doit être une date valide, non future.',
            REGISTRATION_FAILED: 'L’inscription n’a pas pu être enregistrée.'
        };
        console.error('Inscription administrateur:', error);
        setFeedback(messages[error.message] || 'L’inscription n’a pas pu être enregistrée.', 'error');
    } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fas fa-check"></i> Terminer l\'inscription';
    }
}

(function init() {
    if (!requireAdmin().ok) {
        window.location.href = 'connexion.html?redirect=admin-inscription.html';
        return;
    }
    window.location.replace('inscription.html?admin=true');
    return;
    document.querySelectorAll('.pack-option').forEach((option) => {
        option.addEventListener('click', function() {
            const radio = this.querySelector('input[type="radio"]');
            if (radio) radio.checked = true;
        });
    });
})();

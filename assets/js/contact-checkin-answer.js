(() => {
    const params = new URLSearchParams(location.hash.slice(1));
    const token = params.get('token') || '';
    const action = params.get('action') || '';
    history.replaceState(null, '', location.pathname);
    const form = document.getElementById('answerForm');
    const fields = document.getElementById('callbackFields');
    const date = document.getElementById('callbackDate');
    const slot = document.getElementById('callbackSlot');
    const button = document.getElementById('submitButton');
    const message = document.getElementById('message');
    if (!/^[a-f0-9]{32}$/.test(token) || !['yes', 'more'].includes(action)) {
        message.textContent = 'Ce lien est incomplet. Réponds au courriel reçu si tu souhaites nous contacter.';
        return;
    }
    const needsMore = action === 'more';
    document.getElementById('title').textContent = needsMore ? 'Quand souhaites-tu être contacté ?' : 'As-tu toutes les informations ?';
    document.getElementById('intro').textContent = needsMore
        ? 'Choisis le jour et le créneau qui te conviennent. Notre équipe verra ta demande dans son espace de suivi.'
        : 'Confirme que notre équipe a répondu à toutes tes questions.';
    if (needsMore) {
        fields.hidden = false;
        date.required = true;
        slot.required = true;
        const parts = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' })
            .formatToParts(new Date());
        const part = type => parts.find(item => item.type === type)?.value || '';
        const parisDay = `${part('year')}-${part('month')}-${part('day')}`;
        date.min = parisDay;
        const maxDate = new Date(`${parisDay}T12:00:00Z`);
        maxDate.setUTCDate(maxDate.getUTCDate() + 90);
        date.max = maxDate.toISOString().slice(0, 10);
    }
    form.hidden = false;
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (needsMore && !form.reportValidity()) return;
        button.disabled = true;
        message.textContent = 'Enregistrement en cours…';
        try {
            const response = await fetch('/.netlify/functions/contact-checkin-answer', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
                body: JSON.stringify({ token, action, callback_date: needsMore ? date.value : null,
                    callback_slot: needsMore ? slot.value : null })
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.ok) throw Error(result.error || 'SAVE_FAILED');
            form.hidden = true;
            message.textContent = result.result === 'already_answered' ? 'Ta réponse a déjà été enregistrée.'
                : needsMore ? 'Merci ! Nous avons transmis ton créneau à notre équipe. Elle reviendra vers toi.'
                    : 'Merci ! Nous avons bien enregistré ta réponse.';
        } catch (error) {
            message.textContent = error.message === 'INVALID_SLOT'
                ? 'Choisis un autre jour ou créneau, puis réessaie.'
                : 'L’enregistrement a échoué. Réessaie dans un moment ou réponds au courriel reçu.';
            button.disabled = false;
        }
    });
})();

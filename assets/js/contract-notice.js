(function () {
    'use strict';
    const form = document.getElementById('contractNoticeForm');
    if (!form) return;
    const type = document.body.dataset.contractNotice;
    const review = document.getElementById('noticeReview');
    const feedback = document.getElementById('noticeFeedback');
    const confirm = document.getElementById('noticeConfirm');
    const edit = document.getElementById('noticeEdit');
    const title = type === 'withdrawal' ? 'rétractation' : 'résiliation';
    // Fragments stay in the browser until the person confirms the declaration.
    const reference = new URLSearchParams(window.location.hash.slice(1)).get('contrat');
    if (reference && /^[a-z0-9][a-z0-9._\/-]{0,99}$/i.test(reference)) {
        form.querySelector('[name="contract"]').value = 'Référence : ' + reference;
    }
    let pending = null;
    let completed = false;
    form.addEventListener('submit', event => {
        event.preventDefault();
        if (!form.reportValidity() || completed) return;
        pending = { type, ...Object.fromEntries(new FormData(form)), confirmed: true };
        const summary = [
            'Je vous notifie ma ' + (type === 'withdrawal' ? 'rétractation' : 'demande de résiliation') + ' du contrat suivant :',
            pending.contract, '', pending.firstName + ' ' + pending.lastName,
            'Accusé à envoyer à : ' + pending.email,
            ...(type === 'termination' ? ['Date souhaitée : ' + (pending.effectiveDate || 'Selon les conditions du contrat')] : [])
        ].join('\n');
        document.getElementById('noticeSummary').textContent = summary;
        document.getElementById('noticeMail').href = 'mailto:breteuilautoecole@gmail.com?subject=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(summary);
        form.hidden = true;
        review.hidden = false;
        feedback.textContent = '';
        review.focus();
    });
    edit.addEventListener('click', () => {
        if (completed) return;
        review.hidden = true;
        form.hidden = false;
        form.querySelector('input').focus();
    });
    confirm.addEventListener('click', async () => {
        if (!pending || confirm.disabled || completed) return;
        confirm.disabled = edit.disabled = true;
        feedback.textContent = 'Envoi en cours…';
        try {
            const response = await fetch('/.netlify/functions/submit-contract-notice', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pending)
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.ok || !payload.receipt || !payload.reference) throw new Error('NOTICE_NOT_CONFIRMED');
            completed = true;
            review.hidden = true;
            form.reset();
            pending = null;
            document.getElementById('receiptText').textContent = payload.receipt;
            const download = document.getElementById('receiptDownload');
            download.href = URL.createObjectURL(new Blob([payload.receipt], { type: 'text/plain;charset=utf-8' }));
            download.download = payload.reference + '.txt';
            feedback.className = 'legal-feedback';
            feedback.textContent = payload.emailSent
                ? 'Notification enregistrée. Un accusé a été confié au service d’envoi de courriels ; il est également téléchargeable ci-dessous.'
                : 'Notification enregistrée. L’envoi du courriel n’a pas abouti : téléchargez votre accusé ci-dessous. Ne renvoyez pas la demande.';
            const receipt = document.getElementById('noticeReceipt');
            receipt.hidden = false;
            receipt.focus();
        } catch (_) {
            feedback.textContent = 'La réception n’a pas pu être confirmée. Vous pouvez adresser votre déclaration par le lien courriel ci-dessus ou par courrier. En cas de coupure après envoi, contactez l’école pour vérifier sa réception.';
            confirm.disabled = edit.disabled = false;
        }
    });
})();

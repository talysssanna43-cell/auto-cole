(function (win, doc) {
    'use strict';

    const ENDPOINT = '/.netlify/functions/representative-contract-signature';
    const TOKEN_PATTERN = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.(?:v2|[1-9]\d{0,11})\.[A-Za-z0-9_-]{43}$/;
    const HASH_PATTERN = /^[a-f\d]{64}$/i;
    const VALIDATION_MESSAGES = {
        NAME_MISMATCH: 'Saisissez votre nom et votre prénom tels qu’ils figurent sur le contrat.',
        REPRESENTATIVE_NAME_MISMATCH: 'Saisissez votre nom et votre prénom tels qu’ils figurent sur le contrat.',
        APPROVAL_TEXT_MISMATCH: 'Recopiez exactement la mention datée. Si la date a changé, actualisez le contrat.',
        REPRESENTATIVE_APPROVAL_TEXT_MISMATCH: 'Recopiez exactement la mention datée. Si la date a changé, actualisez le contrat.',
        LEGAL_REPRESENTATIVE_REQUIRED: 'Confirmez que vous avez lu le contrat et acceptez de le signer.',
        INVALID_EARLY_START_CONSENT: 'Les mentions de début anticipé ont changé. Actualisez le contrat et relisez-les.',
        CONTRACT_TERMS_ACCEPTANCE_REQUIRED: 'Actualisez le contrat, puis lisez et acceptez les CGV proposées.'
    };
    const fields = Object.fromEntries(['Status', 'Retry', 'Help', 'Document', 'Label', 'Reference', 'Pdf', 'Form', 'Name',
        'Approval', 'Phrase', 'Confirm', 'Sign', 'EarlyStart', 'EarlyRequest', 'EarlyRequestText',
        'EarlyAckText', 'Terms', 'TermsPdf', 'TermsConfirm', 'PostSignatureEarlyStart'].map(key => [key, doc.getElementById(`rcs${key}`)]));
    const fragment = win.location.hash.slice(1);
    const token = !win.location.search && TOKEN_PATTERN.test(fragment) ? fragment : '';
    // Keep the valid invitation in the fragment so a reload can reopen it.
    // The browser excludes fragments from HTTP requests and the page suppresses referrers.
    if (win.location.search || (win.location.hash && !token)) win.history.replaceState(null, '', win.location.pathname);
    win.addEventListener('hashchange', () => win.location.reload());
    let contract = null;
    let busy = false;
    let completed = false;

    function setStatus(message, tone = '') {
        fields.Status.textContent = message;
        fields.Status.hidden = !message;
        fields.Status.dataset.tone = tone;
    }

    function allowedPdfLink(value) {
        if (!value) return '';
        try {
            const url = new URL(value, win.location.origin);
            if (url.username || url.password) return '';
            if (url.protocol === 'https:' && url.hostname.endsWith('.supabase.co')
                && url.pathname.startsWith('/storage/v1/object/sign/student-contracts/')) return url.href;
            if (['localhost', '127.0.0.1', '[::1]'].includes(win.location.hostname) && url.origin === win.location.origin
                && url.pathname.endsWith('.pdf')) return url.href;
        } catch { /* Malformed or untrusted document URL. */ }
        return '';
    }

    function signatureDate(value) {
        const parsed = new Date(value || '');
        if (Number.isNaN(parsed.getTime())) return '';
        return parsed.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long' });
    }

    function showCompletion(record) {
        completed = true;
        fields.Form.hidden = true;
        const when = signatureDate(record.representative_signed_at);
        const confirmation = when ? `Votre signature a été enregistrée le ${when}.` : 'Votre signature a été enregistrée.';
        const school = record.fully_signed === true || record.school_signed_at ? ' L’auto-école a contresigné le contrat.' : ' Le contrat attend la contresignature de l’auto-école.';
        const earlyStartDate = signatureDate(record.early_start_requested_at);
        const earlyStart = earlyStartDate ? ` Votre demande de début des cours a été enregistrée le ${earlyStartDate}.` : '';
        setStatus(confirmation + school + earlyStart, 'success');
    }

    function showRetry(message) {
        setStatus(message, 'error');
        fields.Retry.hidden = false;
        fields.Help.hidden = false;
    }

    function showInvalidLink() {
        setStatus('Ce lien de signature est indisponible. Vérifiez le lien dans votre dernier e-mail ou contactez l’auto-école.', 'error');
        fields.Document.hidden = true;
        fields.Form.hidden = true;
        win.contractEarlyStartRequest?.mount(fields.PostSignatureEarlyStart, null);
        fields.Retry.hidden = true;
        fields.Help.hidden = false;
    }

    async function request(action, body = {}) {
        const response = await win.fetch(ENDPOINT, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
            body: JSON.stringify({ action, token, ...body })
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || result?.ok !== true) {
            throw Object.assign(new Error(result?.error || 'SIGNATURE_UNAVAILABLE'), { status: response.status });
        }
        return result;
    }

    function renderContract(record) {
        if (!record || !['pending', 'completed'].includes(record.status)) throw new Error('CONTRACT_UNAVAILABLE');
        if (completed && record.status !== 'completed') {
            fields.Retry.hidden = false;
            return;
        }
        if (contract && (contract.document_sha256 !== record.document_sha256 || contract.expected_phrase !== record.expected_phrase)) {
            fields.Confirm.checked = false;
            fields.Approval.value = '';
        }
        const earlyStart = record.early_start_options;
        const canRequestEarlyStart = Boolean(earlyStart?.version && earlyStart.request && earlyStart.acknowledgement);
        if (contract?.document_sha256 !== record.document_sha256
            || contract?.early_start_options?.version !== earlyStart?.version) {
            fields.EarlyRequest.checked = false;
        }
        contract = record;
        const href = allowedPdfLink(record.file_url);
        if (fields.TermsPdf) {
            const termsUrl = /^\/assets\/legal\/cgv-breteuil-\d{4}-\d{2}-\d{2}\.pdf$/.test(record.terms?.url || '')
                ? record.terms.url : '';
            fields.TermsPdf.hidden = !termsUrl;
            fields.TermsPdf.href = termsUrl;
            fields.Terms.hidden = !termsUrl || record.terms?.requires_acceptance !== true;
            fields.TermsConfirm.checked = false;
        }
        fields.Label.textContent = record.label || 'Contrat de formation';
        fields.Reference.textContent = record.reference ? `Référence ${record.reference}` : '';
        fields.Reference.hidden = !record.reference;
        fields.Document.hidden = false;
        fields.Pdf.hidden = !href;
        if (href) fields.Pdf.href = href;
        else fields.Pdf.removeAttribute('href');
        fields.Retry.hidden = true;
        fields.Help.hidden = true;
        if (record.status === 'completed') {
            fields.Pdf.textContent = record.school_signed_at ? 'Télécharger le contrat signé' : 'Lire le contrat PDF';
            showCompletion(record);
            win.contractEarlyStartRequest?.mount(fields.PostSignatureEarlyStart, record.post_signature_early_start, {
                save: (input) => request('request_early_start', input),
                successText: 'Votre demande est enregistrée. L’élève peut retourner à son planning.'
            });
            if (!href || !record.school_signed_at) fields.Retry.hidden = false;
            return;
        }
        const ready = href && HASH_PATTERN.test(record.document_sha256 || '') && record.expected_phrase && record.representative_name;
        fields.Form.hidden = !ready;
        if (!ready) {
            showRetry('Le contrat ne peut pas être ouvert pour le moment. Actualisez cette page depuis ce bouton.');
            return;
        }
        fields.Pdf.textContent = 'Lire le contrat PDF';
        fields.Name.placeholder = record.representative_name;
        fields.Phrase.textContent = record.expected_phrase;
        fields.EarlyStart.hidden = !canRequestEarlyStart;
        fields.EarlyRequestText.textContent = earlyStart?.request || '';
        fields.EarlyAckText.textContent = earlyStart?.acknowledgement || '';
        setStatus('L’élève a signé ce contrat. Lisez le PDF avant de le signer en tant que représentant légal.');
    }

    async function refreshContract() {
        if (!token || busy) return;
        busy = true;
        fields.Sign.disabled = true;
        fields.Retry.disabled = true;
        try {
            renderContract((await request('inspect')).contract);
        } catch (error) {
            if (completed) fields.Retry.hidden = false;
            else if ([401, 403, 404, 410].includes(error.status)) showInvalidLink();
            else {
                fields.Form.hidden = true;
                showRetry('Le contrat ne peut pas être chargé. Actualisez pour vérifier son état.');
            }
        } finally {
            busy = false;
            fields.Sign.disabled = false;
            fields.Retry.disabled = false;
        }
    }

    fields.Form.addEventListener('submit', async event => {
        event.preventDefault();
        if (busy || completed || fields.Form.hidden || !contract) return;
        const fullName = fields.Name.value.trim();
        const approval = fields.Approval.value;
        const start = !fields.EarlyStart.hidden && fields.EarlyRequest.checked === true;
        const requiresTerms = contract.terms?.requires_acceptance === true;
        if (!fullName || approval !== contract.expected_phrase || fields.Confirm.checked !== true) {
            setStatus(!fullName ? 'Saisissez votre nom et prénom.' : approval !== contract.expected_phrase
                ? 'Recopiez exactement la mention datée affichée.' : 'Confirmez votre accord avant de signer.', 'error');
            return;
        }
        if (requiresTerms && fields.TermsConfirm?.checked !== true) {
            setStatus('Lisez et acceptez les CGV liées à ce contrat avant de le signer.', 'error');
            return;
        }
        busy = true;
        fields.Sign.disabled = true;
        setStatus('Enregistrement de la signature…');
        try {
            const result = await request('sign', {
                full_name: fullName, approval_text: approval, document_sha256: contract.document_sha256, confirmed: true,
                ...(requiresTerms ? { terms_confirmed: true, terms_version: contract.terms.version, terms_sha256: contract.terms.sha256 } : {}),
                ...(start ? { early_start_requested: true, full_performance_acknowledged: true,
                    early_start_wording_version: contract.early_start_options.version } : {})
            });
            fields.Pdf.hidden = true;
            fields.Pdf.removeAttribute('href');
            fields.Document.hidden = true;
            showCompletion(result);
        } catch (error) {
            if ([401, 403, 404, 410].includes(error.status)) showInvalidLink();
            else if (Object.hasOwn(VALIDATION_MESSAGES, error.message)) {
                setStatus(VALIDATION_MESSAGES[error.message], 'error');
                if (/APPROVAL_TEXT|EARLY_START|CONTRACT_TERMS/.test(error.message)) fields.Retry.hidden = false;
            } else {
                fields.Form.hidden = true;
                showRetry('La signature n’a pas pu être confirmée. Actualisez le contrat pour vérifier son état avant de réessayer.');
            }
        } finally {
            busy = false;
            fields.Sign.disabled = false;
        }
        if (completed) void refreshContract();
    });

    fields.Retry.addEventListener('click', refreshContract);
    if (token) void refreshContract();
    else showInvalidLink();
})(window, document);

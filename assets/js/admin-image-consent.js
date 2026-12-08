(function (root, factory) {
    'use strict';
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && root.document) root.adminImageConsent = { mount: (container, student) => api.mount(root, container, student) };
})(typeof window === 'undefined' ? null : window, function () {
    'use strict';
    const endpoint = '/.netlify/functions/admin-image-consent';
    const instances = new WeakMap();
    const statuses = {
        pending: ['En attente de réponse', 'pending'],
        accepted: ['Autorisation acceptée', 'accepted'],
        declined: ['Autorisation refusée', 'declined'],
        revoked: ['Autorisation retirée', 'revoked'],
        expired: ['Autorisation expirée', 'expired']
    };
    const channelNames = ['Instagram', 'Facebook', 'TikTok', 'YouTube'];
    const errors = {
        AUTH_REQUIRED: 'Ta session a expiré. Reconnecte-toi à ton espace admin.',
        FORBIDDEN: 'Cette action est réservée à l’administration.',
        IMAGE_CONSENT_NOT_INSTALLED: 'Le suivi du droit à l’image n’est pas encore activé. Aucun mail n’a été envoyé.',
        IMAGE_CONSENT_STORAGE_NOT_READY: 'Le suivi du droit à l’image n’est pas encore activé. Aucun mail n’a été envoyé.',
        BIRTH_DATE_REQUIRED: 'Complète la date de naissance dans la fiche de l’élève avant de demander l’autorisation.',
        LEGAL_REPRESENTATIVE_REQUIRED: 'Pour un mineur, l’accord personnel des représentants légaux est nécessaire. Une acceptation de l’élève seul ne suffit pas.',
        MINOR_REQUIRES_REPRESENTATIVE: 'Pour un mineur, l’accord personnel des représentants légaux est nécessaire. Une acceptation de l’élève seul ne suffit pas.',
        EMAIL_SEND_FAILED: 'L’envoi du mail n’est pas confirmé. Actualise l’état de la demande avant de réessayer.',
        LOCAL_SCHEDULE_PREVIEW_READ_ONLY: 'Cet aperçu local est en lecture seule. Aucun mail n’a été envoyé.',
        STUDENT_IDENTITY_INCOMPLETE: 'Le prénom, le nom et une adresse mail valide doivent être renseignés sur la fiche de l’élève.',
        STUDENT_BIRTH_DATE_REQUIRED: 'Renseigne une date de naissance valide pour préparer le bon accord.',
        PARENTAL_AUTHORITY_VERIFICATION_REQUIRED: 'Vérifie l’autorité parentale et renseigne la référence de cette vérification avant l’envoi.',
        LEGAL_REPRESENTATIVES_REQUIRED: 'Renseigne les représentants légaux requis avec leurs adresses mail personnelles distinctes de celle de l’élève.',
        SOCIAL_ACCOUNTS_REQUIRED: 'Choisis au moins une plateforme de diffusion.',
        INVALID_SCOPE: 'Renseigne le projet et choisis au moins une plateforme de diffusion.',
        TOO_MANY_REQUESTS: 'Trop de demandes rapprochées. Attends avant de renouveler cette invitation.',
        IDEMPOTENCY_CONFLICT: 'Cette tentative correspond à un autre contenu. Actualise l’état avant de préparer une nouvelle demande.',
        DOCUMENT_CHANGED: 'Les informations ou la fiche ont changé depuis l’aperçu. Prévisualise à nouveau le document avant l’envoi.'
    };
    function friendly(error) { return errors[error?.message] || 'La demande n’a pas pu être confirmée. Réessaie après avoir actualisé son état.'; }
    function date(value) {
        if (!value) return 'Non renseignée';
        const parsed = new Date(value);
        return Number.isFinite(parsed.getTime()) ? parsed.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Non renseignée';
    }
    function currentStatus(consent, now = Date.now()) {
        if (!consent) return ['Aucune demande envoyée', 'none'];
        if (consent.status === 'accepted' && consent.valid_until && Date.parse(consent.valid_until) <= now) return statuses.expired;
        if (consent.status === 'pending' && consent.invite_expires_at && Date.parse(consent.invite_expires_at) <= now) return ['Invitation expirée', 'expired'];
        if (consent.status === 'pending' && consent.signers?.some(signer => signer.email_status === 'failed')) return ['Envoi incomplet — à vérifier', 'unknown'];
        return statuses[consent.status] || ['État à vérifier', 'unknown'];
    }
    function safeUrl(value) {
        try { const parsed = new URL(String(value || '')); return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : ''; } catch (_) { return ''; }
    }
    function mount(win, container, student) {
        if (!container || !student?.email) return null;
        const email = String(student.email).trim().toLowerCase();
        const profileRequest = container.dataset.profileRequest;
        const previous = instances.get(container);
        if (previous?.email === email && previous?.profileRequest === profileRequest && previous.section.isConnected) return previous;
        previous?.dispose();
        const doc = win.document;
        const section = doc.createElement('section');
        section.className = 'info-section aic-section'; section.dataset.adminImageConsent = '';
        section.innerHTML = '<div class="aic-heading"><h3>Droit à l’image</h3><span class="aic-status" data-image-status role="status">Vérification de l’état…</span></div><p class="aic-intro">Envoie à l’élève une autorisation préremplie pour les photos, vidéos et la voix. Son accord reste facultatif et séparé de son inscription.</p><div class="aic-actions"><button type="button" class="aic-button" data-image-open aria-expanded="false">Demande de droit à l’image</button><button type="button" class="aic-button aic-secondary" data-image-refresh>Actualiser l’état</button></div><p class="aic-feedback" data-image-feedback role="status" aria-live="polite"></p><div class="aic-panel" data-image-panel hidden></div><div class="aic-history" data-image-history></div>';
        const anchor = container.querySelector('[data-admin-student-contract]') || container.querySelector('.info-section');
        if (anchor) anchor.after(section); else container.appendChild(section);
        const status = section.querySelector('[data-image-status]');
        const panel = section.querySelector('[data-image-panel]');
        const feedback = section.querySelector('[data-image-feedback]');
        const history = section.querySelector('[data-image-history]');
        const openButton = section.querySelector('[data-image-open]');
        const refreshButton = section.querySelector('[data-image-refresh]');
        let revision = 0, disposed = false, loading = null, sending = false, previewing = false, fresh = false, payload = null, lastToken = '', controller = null;
        let draftVersion = 0, previewedData = null;
        const urls = new Set();
        const authToken = () => win.authSession?.getToken?.() || '';
        function current(expected = revision, token = lastToken) {
            const modal = container.closest('#studentDetailsModal');
            return !disposed && expected === revision && section.isConnected && authToken() === token
                && container.dataset.profileRequest === profileRequest
                && (!container.dataset.studentEmail || container.dataset.studentEmail.toLowerCase() === email)
                && (!modal || modal.classList.contains('active'));
        }
        function node(tag, text, className) { const element = doc.createElement(tag); if (text !== undefined) element.textContent = text; if (className) element.className = className; return element; }
        function notice(message, isError = false) { feedback.textContent = message; feedback.className = 'aic-feedback' + (isError ? ' is-error' : ''); }
        function setControls() {
            refreshButton.disabled = Boolean(loading) || sending || previewing;
            const send = panel.querySelector('[data-image-send]');
            if (send) send.disabled = !fresh || sending || previewing || Boolean(loading) || payload?.storage_ready !== true || !previewedData || hasPending();
            const preview = panel.querySelector('[data-image-preview]');
            if (preview) preview.disabled = !fresh || sending || previewing || Boolean(loading) || payload?.storage_ready !== true || hasPending();
        }
        async function jsonRequest(options, token, signal) {
            const response = await win.fetch(endpoint + (options.method ? '' : '?email=' + encodeURIComponent(email)), {
                ...options, cache: 'no-store', signal,
                headers: { Authorization: 'Bearer ' + token, ...(options.headers || {}) }
            });
            let result;
            try { result = await response.json(); } catch (_) { throw Error('IMAGE_CONSENT_REQUEST_FAILED'); }
            if (!response.ok || result?.ok !== true) throw Error(result?.error || 'IMAGE_CONSENT_REQUEST_FAILED');
            return result;
        }
        function addField(target, label, value) {
            const row = node('div', undefined, 'aic-field'); row.append(node('dt', label), node('dd', value || 'Non renseigné')); target.appendChild(row);
        }
        function hasPending() { return (payload?.consents || []).some(consent => consent.status === 'pending' && (!consent.invite_expires_at || Date.parse(consent.invite_expires_at) > Date.now())); }
        function input(label, name, value = '', type = 'text', required = true, target) {
            const wrapper = node('label', label, 'aic-input');
            const field = node('input'); field.name = name; field.type = type; field.value = value || ''; field.required = required;
            wrapper.appendChild(field); target.appendChild(wrapper); return field;
        }
        function minorAt(birthDate) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate || '')) return false;
            const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
            const value = kind => Number(parts.find(part => part.type === kind).value);
            const year = value('year'), month = value('month'), day = value('day');
            const [birthYear, birthMonth, birthDay] = birthDate.split('-').map(Number);
            return year - birthYear - (month < birthMonth || (month === birthMonth && day < birthDay) ? 1 : 0) < 18;
        }
        function restoreFieldAvailability() {
            const form = panel.querySelector('[data-image-form]'); if (!form) return;
            form.querySelectorAll('input,select,textarea').forEach(field => { field.disabled = false; });
            form.querySelectorAll('[data-image-channel-row]').forEach(row => {
                row.querySelector('[name="channel"]').disabled = false;
            });
            const guardianFields = form.querySelector('[data-image-guardians]');
            const isMinor = minorAt(payload?.prepared?.student?.birth_date || form.querySelector('[name="student_birth_date_if_missing"]')?.value);
            guardianFields.hidden = !isMinor;
            guardianFields.querySelectorAll('input,select').forEach(field => { field.disabled = !isMinor; });
            const second = guardianFields.querySelector('[data-guardian-index="1"]');
            second.hidden = guardianFields.querySelector('[name="authority_mode"]').value === 'sole';
            second.querySelectorAll('input').forEach(field => { field.disabled = !isMinor || second.hidden; });
        }
        function renderComposer() {
            panel.replaceChildren(); previewedData = null; draftVersion++;
            const prepared = payload?.prepared;
            if (!prepared?.student || !prepared?.scope) {
                panel.appendChild(node('p', 'La fiche préremplie n’est pas disponible. Actualise son état avant l’envoi.', 'aic-feedback is-error')); return;
            }
            const person = prepared.student, scope = prepared.scope;
            panel.append(node('h4', 'Préparer la demande'), node('p', 'L’identité de l’élève est reprise de sa fiche. Précise le projet et les plateformes concernées : l’élève n’aura pas ces champs à remplir.'));
            const identity = node('dl', undefined, 'aic-fields');
            addField(identity, 'Élève', [person.first_name, person.last_name].filter(Boolean).join(' ')); addField(identity, 'Adresse mail', person.email); addField(identity, 'Date de naissance', date(person.birth_date)); panel.appendChild(identity);
            if (payload.storage_ready !== true) panel.appendChild(node('p', errors.IMAGE_CONSENT_NOT_INSTALLED, 'aic-feedback is-error'));
            if (hasPending()) { panel.appendChild(node('p', 'Une invitation est déjà en attente. Aucun second mail ne sera envoyé. Le PDF est disponible dans l’historique. Pour corriger les destinataires ou un envoi non confirmé, annule cette demande avant d’en préparer une nouvelle.')); return; }
            const form = node('form', undefined, 'aic-form'); form.dataset.imageForm = '';
            if (!person.birth_date) input('Date de naissance de l’élève (nécessaire pour préparer le bon accord)', 'student_birth_date_if_missing', '', 'date', true, form);
            const title = input('Projet ou séance filmée', 'scope_title', scope.title, 'text', true, form); title.maxLength = 160;
            form.appendChild(node('p', 'L’autorisation de diffusion dure 24 mois à compter de l’accord. Les publicités payantes sont exclues.'));
            const supports = node('fieldset', undefined, 'aic-channel-fields'); supports.appendChild(node('legend', 'Plateformes de diffusion'));
            for (const name of channelNames) {
                const row = node('div', undefined, 'aic-channel-row'); row.dataset.imageChannelRow = name;
                const choice = node('label', undefined, 'aic-choice'); const checkbox = node('input'); checkbox.type = 'checkbox'; checkbox.name = 'channel'; checkbox.value = name;
                checkbox.checked = (scope.channels?.length ? scope.channels : channelNames).some(channel => String(channel).toLowerCase() === name.toLowerCase()); choice.append(checkbox, node('span', name)); row.appendChild(choice); supports.appendChild(row);
            }
            form.appendChild(supports);
            const guardians = node('fieldset', undefined, 'aic-guardian-fields'); guardians.dataset.imageGuardians = '';
            guardians.append(node('legend', 'Accord des représentants légaux'), node('p', 'Un mineur donne son assentiment et chaque représentant légal requis reçoit son propre lien. L’élève seul ne peut pas autoriser la diffusion.', 'aic-minor'));
            const modeLabel = node('label', 'Autorité parentale vérifiée', 'aic-input'); const authority = node('select'); authority.name = 'authority_mode';
            const joint = node('option', 'Autorité conjointe — deux représentants'); joint.value = 'joint'; const sole = node('option', 'Autorité exclusive — un représentant'); sole.value = 'sole'; authority.append(joint, sole); authority.value = 'joint'; modeLabel.appendChild(authority); guardians.appendChild(modeLabel);
            const suggestions = Array.isArray(prepared.representative_suggestions) ? prepared.representative_suggestions : [];
            for (let index = 0; index < 2; index++) {
                const personFields = node('div', undefined, 'aic-guardian'); personFields.dataset.guardianIndex = String(index); personFields.appendChild(node('h5', 'Représentant légal ' + (index + 1)));
                input('Prénom', 'guardian_first_' + index, suggestions[index]?.first_name, 'text', true, personFields); input('Nom', 'guardian_last_' + index, suggestions[index]?.last_name, 'text', true, personFields); input('Adresse mail personnelle', 'guardian_email_' + index, suggestions[index]?.email, 'email', true, personFields); guardians.appendChild(personFields);
            }
            const verifiedLabel = node('label', undefined, 'aic-choice'); const verified = node('input'); verified.type = 'checkbox'; verified.name = 'authority_verified'; verified.required = true; verifiedLabel.append(verified, node('span', 'J’ai vérifié l’identité et l’autorité parentale des représentants indiqués.')); guardians.appendChild(verifiedLabel);
            input('Référence de la vérification (sans joindre de pièce sensible)', 'authority_reference', '', 'text', true, guardians); form.appendChild(guardians);
            authority.addEventListener('change', restoreFieldAvailability); form.querySelector('[name="student_birth_date_if_missing"]')?.addEventListener('input', restoreFieldAvailability);
            const preview = node('button', 'Prévisualiser la fiche préremplie', 'aic-button'); preview.type = 'submit'; preview.dataset.imagePreview = ''; form.appendChild(preview);
            function invalidatePreview() { draftVersion++; previewedData = null; panel.querySelector('[data-image-preview-document]')?.remove(); setControls(); }
            form.addEventListener('input', invalidatePreview); form.addEventListener('change', invalidatePreview); form.addEventListener('submit', event => { event.preventDefault(); createPreview(form); }); panel.appendChild(form); restoreFieldAvailability(); setControls();
        }
        function composerData(form) {
            const value = name => String(form.querySelector('[name="' + name + '"]')?.value || '').trim();
            const selected = Array.from(form.querySelectorAll('[name="channel"]')).filter(input => input.checked).map(input => input.value);
            if (!selected.length) throw Error('Choisis au moins une plateforme de diffusion.');
            const birthDate = payload.prepared.student.birth_date || value('student_birth_date_if_missing'), isMinor = minorAt(birthDate), mode = isMinor ? value('authority_mode') : 'none';
            const guardians = isMinor ? Array.from({ length: mode === 'sole' ? 1 : 2 }, (_, index) => ({ first_name: value('guardian_first_' + index), last_name: value('guardian_last_' + index), email: value('guardian_email_' + index) })) : [];
            return { email, scope: { title: value('scope_title'), channels: selected, account_urls: [], duration_months: 24, paid_ads: false }, ...(payload.prepared.student.birth_date ? {} : { student_birth_date_if_missing: birthDate }), authority_mode: mode, authority_verified: isMinor && form.querySelector('[name="authority_verified"]').checked, authority_reference: isMinor ? value('authority_reference') : '', guardians };
        }
        async function createPreview(form) {
            if (loading || previewing || sending || !fresh || !current() || payload.storage_ready !== true || hasPending()) return;
            if (form.reportValidity && !form.reportValidity()) return;
            let draft; try { draft = composerData(form); } catch (error) { notice(error.message, true); return; }
            const expected = revision, version = draftVersion, token = lastToken; previewing = true; setControls(); notice('Préparation de la fiche…');
            try {
                const result = await jsonRequest({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'preview', ...draft }) }, token);
                if (!current(expected, token) || version !== draftVersion) return;
                if (!result.document || !(result.prepared?.student || result.snapshot?.student)
                    || !/^[a-f0-9]{64}$/i.test(result.prepared?.document_sha256 || '')
                    || typeof result.prepared?.document_version !== 'string' || !result.prepared.document_version) throw Error('IMAGE_CONSENT_REQUEST_FAILED');
                previewedData = { ...draft, idempotency_key: win.crypto.randomUUID(), document_sha256: result.prepared?.document_sha256, document_version: result.prepared?.document_version }; renderDocument(result); notice('Fiche préremplie prête. Vérifie son contenu avant l’envoi.');
            } catch (error) { if (current(expected, token)) notice(friendly(error), true); }
            finally { previewing = false; if (current(expected, token)) setControls(); }
        }
        function renderDocument(result) {
            panel.querySelector('[data-image-preview-document]')?.remove();
            const prepared = result.prepared || result.snapshot, person = prepared.student, scope = prepared.scope;
            const preview = node('section', undefined, 'aic-preview-document'); preview.dataset.imagePreviewDocument = '';
            preview.append(node('h4', result.document.title || 'Autorisation d’utilisation de l’image et de la voix'), node('p', 'Document prérempli à transmettre à ' + (person.email || email)));
            const fields = node('dl', undefined, 'aic-fields'); addField(fields, 'Candidat', [person.first_name, person.last_name].filter(Boolean).join(' ')); addField(fields, 'Date de naissance', date(person.birth_date)); addField(fields, 'Projet', scope.title); addField(fields, 'Durée de diffusion', '24 mois à compter de l’accord'); preview.appendChild(fields);
            const supports = node('ul', undefined, 'aic-supports');
            for (const channel of Array.isArray(scope.channels) ? scope.channels : []) supports.appendChild(node('li', channel)); preview.appendChild(supports);
            const documentPanel = node('details', undefined, 'aic-document'); documentPanel.open = true; documentPanel.appendChild(node('summary', 'Texte de l’autorisation'));
            for (const part of Array.isArray(result.document.sections) ? result.document.sections : []) { if (typeof part === 'string') documentPanel.appendChild(node('p', part)); else { if (part.title) documentPanel.appendChild(node('h5', part.title)); for (const paragraph of Array.isArray(part.paragraphs) ? part.paragraphs : [part.text || '']) documentPanel.appendChild(node('p', paragraph)); } }
            if (result.document.acceptance_text) documentPanel.appendChild(node('p', result.document.acceptance_text)); preview.appendChild(documentPanel);
            if (prepared.requires_representative) preview.appendChild(node('p', 'L’assentiment du mineur et les accords des représentants légaux requis seront demandés séparément. Le profil n’indiquera « acceptée » qu’une fois ces accords reçus.', 'aic-minor'));
            const send = node('button', 'Envoyer la demande par mail', 'aic-button'); send.type = 'button'; send.dataset.imageSend = ''; send.addEventListener('click', sendRequest); preview.appendChild(send); panel.appendChild(preview);
        }
        function renderHistory() {
            history.replaceChildren();
            const consents = Array.isArray(payload?.consents) ? payload.consents : [];
            const latest = consents[0];
            const [label, key] = currentStatus(latest);
            status.textContent = label; status.className = 'aic-status is-' + key;
            if (!consents.length) return;
            history.appendChild(node('h4', 'Demandes enregistrées'));
            for (const consent of consents) {
                const article = node('article', undefined, 'aic-record');
                const [itemLabel, itemKey] = currentStatus(consent);
                const badge = node('strong', itemLabel, 'aic-status is-' + itemKey);
                article.appendChild(badge);
                const dates = [consent.created_at ? 'Créée le ' + date(consent.created_at) : '', consent.sent_at ? 'Envoyée le ' + date(consent.sent_at) : '', consent.accepted_at ? 'Acceptée le ' + date(consent.accepted_at) : '', consent.declined_at ? 'Refusée le ' + date(consent.declined_at) : '', consent.revoked_at ? 'Retirée le ' + date(consent.revoked_at) : '', consent.valid_until ? 'Valable jusqu’au ' + date(consent.valid_until) : ''].filter(Boolean);
                article.appendChild(node('p', dates.join(' · '), 'aic-meta'));
                if (Array.isArray(consent.signers) && consent.signers.length) {
                    const signers = node('ul', undefined, 'aic-signers');
                    for (const signer of consent.signers) {
                        const role = signer.role === 'representative' ? 'Représentant légal' : 'Élève';
                        const decisions = { pending: 'Réponse attendue', accepted: 'Accord reçu', declined: 'Refus reçu', revoked: 'Accord retiré' };
                        const emailState = { sent: 'Mail envoyé', failed: 'Envoi non confirmé', queued: 'Envoi en attente', sending: 'Envoi en cours' };
                        signers.appendChild(node('li', [role + ' : ' + (signer.name || ''), signer.email, decisions[signer.status] || 'État à vérifier', emailState[signer.email_status]].filter(Boolean).join(' · ')));
                    }
                    article.appendChild(signers);
                }
                if (consent.requires_representative) article.appendChild(node('p', 'Autorisation concernant un mineur : vérifier les accords des représentants légaux.', 'aic-minor'));
                if (consent.id && consent.pdf_url) {
                    const pdf = node('button', 'Télécharger la fiche PDF', 'aic-button aic-secondary'); pdf.type = 'button';
                    pdf.addEventListener('click', () => downloadPdf(consent, pdf)); article.appendChild(pdf);
                }
                if (['pending', 'accepted'].includes(consent.status)) {
                    const revoke = node('button', consent.status === 'pending' ? 'Annuler la demande' : 'Enregistrer le retrait de l’autorisation', 'aic-button aic-secondary'); revoke.type = 'button'; revoke.dataset.imageRevoke = '';
                    revoke.addEventListener('click', () => revokeRequest(consent, revoke)); article.appendChild(revoke);
                }
                history.appendChild(article);
            }
        }
        async function load() {
            if (loading || sending || previewing) return loading;
            const expected = ++revision; lastToken = authToken(); const token = lastToken;
            fresh = false; controller = new AbortController();
            if (!token) { status.textContent = 'État à vérifier'; notice(errors.AUTH_REQUIRED, true); return; }
            section.setAttribute('aria-busy', 'true');
            loading = (async () => {
                try {
                    const result = await jsonRequest({}, token, controller.signal);
                    if (!current(expected, token)) return;
                    payload = result; fresh = true; notice(''); renderHistory();
                    if (!panel.hidden && (!panel.querySelector('[data-image-form]') || hasPending())) renderComposer();
                } catch (error) {
                    if (!current(expected, token)) return;
                    status.textContent = payload ? 'État non actualisé' : 'État à vérifier'; status.className = 'aic-status is-unknown';
                    notice(payload ? 'L’état n’a pas pu être actualisé. L’historique ci-dessous est la dernière information reçue ; aucun nouvel accord n’est confirmé.' : friendly(error), true);
                    if (!panel.hidden && !payload) renderComposer();
                } finally {
                    loading = null;
                    if (current(expected, token)) { section.removeAttribute('aria-busy'); setControls(); }
                }
            })();
            setControls(); return loading;
        }
        async function sendRequest() {
            if (sending || loading || previewing || !fresh || !current() || payload?.storage_ready !== true || !previewedData || hasPending()) return;
            const expected = revision, token = lastToken;
            sending = true; setControls(); notice('Envoi de la demande…');
            const draft = previewedData;
            panel.querySelectorAll('input,select,textarea').forEach(input => { input.disabled = true; });
            try {
                const result = await jsonRequest({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'request', ...draft }) }, token);
                if (!current(expected, token)) return;
                if (!result.consent) throw Error('IMAGE_CONSENT_REQUEST_FAILED');
                payload = { ...payload, consents: [result.consent, ...(payload.consents || []).filter(item => item.id !== result.consent.id)] };
                renderHistory(); renderComposer();
                notice(result.sent === true ? 'Demande envoyée. L’accord sera visible ici après les réponses requises.' : result.email_failures ? 'La demande est enregistrée, mais au moins un envoi n’est pas confirmé. Vérifie les destinataires dans l’historique. Aucun renvoi automatique n’est effectué.' : 'Cette demande existe déjà. Aucun nouveau mail n’a été envoyé.');
            } catch (error) {
                if (!current(expected, token)) return;
                fresh = false; status.textContent = 'Envoi à vérifier'; status.className = 'aic-status is-unknown'; notice(friendly(error), true);
            } finally {
                sending = false;
                if (current(expected, token)) { restoreFieldAvailability(); setControls(); }
            }
        }
        async function revokeRequest(consent, button) {
            if (sending || loading || previewing || !fresh || !current() || button.disabled) return;
            const question = consent.status === 'pending'
                ? 'Annuler cette demande de droit à l’image ? Les anciens liens ne permettront plus d’accepter cette autorisation.'
                : 'Enregistrer le retrait de cette autorisation ? Les nouvelles utilisations doivent cesser et les publications concernées doivent être retirées par l’équipe.';
            if (!win.confirm(question)) return;
            const expected = revision, token = lastToken; sending = true; button.disabled = true; setControls(); notice('Mise à jour de la demande…');
            try {
                const result = await jsonRequest({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'revoke', email, id: consent.id }) }, token);
                if (!current(expected, token)) return;
                if (!result.consent) throw Error('IMAGE_CONSENT_REQUEST_FAILED');
                payload = { ...payload, consents: (payload.consents || []).map(item => item.id === consent.id ? result.consent : item) };
                renderHistory(); if (!panel.hidden) renderComposer(); notice('Retrait enregistré. Le document et l’historique restent consultables.');
            } catch (error) {
                if (current(expected, token)) { fresh = false; status.textContent = 'État à vérifier'; status.className = 'aic-status is-unknown'; notice(friendly(error), true); }
            } finally { sending = false; if (button.isConnected) button.disabled = false; if (current(expected, token)) setControls(); }
        }
        async function downloadPdf(consent, button) {
            if (button.disabled || !current()) return;
            const expected = revision, token = lastToken; button.disabled = true;
            try {
                const response = await win.fetch('/.netlify/functions/image-consent-pdf?id=' + encodeURIComponent(consent.id), { cache: 'no-store', headers: { Authorization: 'Bearer ' + token } });
                if (!response.ok || !String(response.headers?.get('Content-Type') || '').toLowerCase().startsWith('application/pdf')) throw Error('IMAGE_CONSENT_PDF_FAILED');
                const blob = await response.blob();
                if (!current(expected, token)) return;
                const url = win.URL.createObjectURL(blob); urls.add(url);
                const link = node('a'); link.href = url; link.download = 'autorisation-image-breteuil.pdf'; doc.body.appendChild(link); link.click(); link.remove();
                win.setTimeout(() => { win.URL.revokeObjectURL(url); urls.delete(url); }, 30000);
            } catch (_) { if (current(expected, token)) notice('Le PDF n’a pas pu être téléchargé. Réessaie après avoir actualisé l’état.', true); }
            finally { if (button.isConnected) button.disabled = false; }
        }
        openButton.addEventListener('click', () => {
            panel.hidden = !panel.hidden; openButton.setAttribute('aria-expanded', String(!panel.hidden));
            if (!panel.hidden) { if (payload && !panel.querySelector('[data-image-form]')) renderComposer(); else if (!payload) { panel.replaceChildren(node('p', 'Chargement de la fiche préremplie…')); load(); } }
        });
        refreshButton.addEventListener('click', load);
        const api = { email, profileRequest, section, load, dispose() { disposed = true; revision++; controller?.abort(); for (const url of urls) win.URL.revokeObjectURL(url); urls.clear(); section.remove(); } };
        instances.set(container, api); load(); return api;
    }
    return { mount, currentStatus, safeUrl, friendly };
});

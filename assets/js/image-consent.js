(function (root, factory) {
    'use strict';
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else api.mount(root, root.document);
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    const ENDPOINT = '/.netlify/functions/image-consent';
    const PDF_ENDPOINT = '/.netlify/functions/image-consent-pdf';
    const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
    const STATE_LABELS = { pending: 'En attente de ta réponse', sent: 'En attente de ta réponse',
        accepted: 'Accord enregistré', declined: 'Refus enregistré', revoked: 'Accord retiré',
        expired: 'Demande expirée', cancelled: 'Demande annulée', superseded: 'Demande remplacée' };

    function readLink(location) {
        const fragment = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
        const query = new URLSearchParams(location.search || '');
        const local = location.protocol === 'file:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
        return { token: query.has('token') ? '' : fragment.get('token') || '',
            preview: local && fragment.get('preview') === '1' && !query.has('token') };
    }

    function dateLabel(value) {
        if (!value) return 'Non renseignée';
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? 'Non renseignée' : new Intl.DateTimeFormat('fr-FR', {
            timeZone: 'Europe/Paris', day: 'numeric', month: 'long', year: 'numeric'
        }).format(date);
    }

    function previewFixture() {
        return { ok: true, consent: { id: 'EXEMPLE-LOCAL', status: 'sent', created_at: '2026-10-28T12:00:00Z',
            invite_expires_at: '2026-11-27T12:00:00Z', document_version: 'apercu-fictif', document_sha256: '0'.repeat(64),
            student: { first_name: 'Alex', last_name: 'Martin', email: 'alex@example.invalid', birth_date: '2000-01-01' },
            requires_representative: false, can_accept: true, can_revoke: false,
            recipient: { name: 'Alex Martin', role: 'student', status: 'pending' }, scope: { title: 'Cours de conduite et vie de l’Auto-École Breteuil',
                description: 'Photos et vidéos présentant les cours de conduite et la vie de l’auto-école, sur lesquelles Alex Martin apparaît.',
                channels: ['Instagram', 'Facebook', 'TikTok', 'YouTube'], account_urls: {}, duration_months: 24, paid_ads: false } },
            document: { version: 'apercu-fictif', title: 'Autorisation d’utilisation de l’image et de la voix',
                acceptance_text: 'J’ai lu cette fiche et j’accepte l’utilisation de mon image et de ma voix dans les conditions indiquées ci-dessus.',
                sections: [
                    { title: 'Un accord libre', paragraphs: ['L’autorisation est facultative et gratuite. Un refus ou un retrait n’a aucune conséquence sur la formation ni sur l’accès aux cours.'] },
                    { title: 'Respect de la personne', paragraphs: ['Les images et la voix sont utilisées uniquement pour le projet et les supports indiqués, dans le respect de la dignité de la personne. Aucune publicité payante n’est autorisée.'] },
                    { title: 'Retrait et données personnelles', paragraphs: ['L’accord peut être retiré à tout moment depuis cette fiche ou auprès de breteuilautoecole@gmail.com. Le retrait met fin aux nouvelles utilisations et entraîne le retrait des contenus contrôlés par l’auto-école. Il ne rend pas illicites les utilisations antérieures.'] }
                ] } };
    }

    function mount(win, doc, options = {}) {
        const elements = {};
        ['pageMessage', 'retryButton', 'consentContent', 'previewBanner', 'personName', 'personBirthDate', 'recipientRow',
            'recipientName', 'requestReference', 'consentState', 'downloadButton', 'projectDescription',
            'documentPurpose', 'documentContent', 'capturePeriodRow', 'capturePeriod', 'publicationPeriod', 'supportList',
            'distributionNotice', 'documentSections', 'documentVersion', 'decisionSection', 'minorNotice',
            'consentForm', 'consentRead', 'agreementText', 'acceptButton', 'declineButton',
            'withdrawSection', 'withdrawButton'].forEach(id => { elements[id] = doc.getElementById(id); });
        if (!elements.consentForm) return null;
        const link = readLink(win.location);
        const fetcher = options.fetch || win.fetch.bind(win);
        let record = null;
        let busy = false;
        let downloadBusy = false;

        // The credential stays only in this closure, never in a request URL or browser storage.
        if (win.history && win.history.replaceState) {
            win.history.replaceState(null, '', win.location.pathname);
        }

        function message(text, error = false) {
            elements.pageMessage.textContent = text;
            elements.pageMessage.className = error ? 'notice error' : 'notice';
            elements.pageMessage.hidden = !text;
        }

        function hasEvidence() {
            return record && /^[a-f0-9]{64}$/i.test(record.consent.document_sha256 || '')
                && typeof record.consent.document_version === 'string' && record.consent.document_version.length > 0;
        }

        function canAccept() {
            if (!record || !hasEvidence()) return false;
            const consent = record.consent;
            if (!['pending', 'sent'].includes(consent.status)) return false;
            if (consent.recipient && consent.recipient.status && consent.recipient.status !== 'pending') return false;
            if (consent.can_accept === false) return false;
            if (consent.requires_representative && consent.can_accept !== true) return false;
            return true;
        }

        function controls() {
            elements.acceptButton.disabled = busy || !canAccept() || !elements.consentRead.checked;
            elements.declineButton.disabled = busy;
            elements.withdrawButton.disabled = busy;
            elements.consentRead.disabled = busy || !canAccept();
            elements.downloadButton.disabled = busy || downloadBusy;
        }

        function appendSection(title, paragraphs) {
            const section = doc.createElement('section');
            if (title) { const heading = doc.createElement('h3'); heading.textContent = title; section.appendChild(heading); }
            paragraphs.forEach(text => { const p = doc.createElement('p'); p.textContent = String(text); section.appendChild(p); });
            elements.documentSections.appendChild(section);
        }

        function render(data) {
            if (!data || !data.consent || !data.document || !Array.isArray(data.document.sections)) {
                throw new Error('INVALID_RESPONSE');
            }
            record = data;
            const consent = data.consent;
            const student = consent.student || {};
            const scope = consent.scope || {};
            const name = [student.first_name, student.last_name].filter(Boolean).join(' ');
            if (!name) throw new Error('INVALID_RESPONSE');
            elements.personName.textContent = name;
            elements.personBirthDate.textContent = dateLabel(student.birth_date);
            const recipient = consent.recipient || {};
            elements.recipientRow.hidden = !recipient.name;
            elements.recipientName.textContent = recipient.name || '';
            elements.requestReference.textContent = String(consent.id || '');
            const stamp = consent.status === 'accepted' ? consent.accepted_at : consent.status === 'declined'
                ? consent.declined_at : consent.status === 'revoked' ? consent.revoked_at : null;
            elements.consentState.textContent = (STATE_LABELS[consent.status] || 'Demande en cours') + (stamp ? ' · ' + dateLabel(stamp) : '');
            if (consent.status === 'pending' && recipient.status === 'accepted') {
                elements.consentState.textContent = 'Ta réponse est enregistrée · En attente des autres accords nécessaires';
            }
            elements.projectDescription.textContent = scope.description || scope.title || '';
            elements.documentPurpose.textContent = scope.purpose || 'Présenter les cours de conduite et la vie de l’Auto-École Breteuil.';
            elements.documentContent.textContent = scope.content || 'Photos, vidéos et voix dans le cadre du projet indiqué.';
            const recordedPeriod = scope.capture_start && scope.capture_end;
            elements.capturePeriodRow.hidden = !recordedPeriod && !scope.capture_period;
            elements.capturePeriod.textContent = recordedPeriod
                ? 'Du ' + dateLabel(scope.capture_start) + ' au ' + dateLabel(scope.capture_end)
                : scope.capture_period || '';
            elements.publicationPeriod.textContent = String(scope.duration_months || 24) + ' mois à compter du dernier accord nécessaire'
                + (consent.valid_until ? ', jusqu’au ' + dateLabel(consent.valid_until) : '') + '.';
            elements.supportList.replaceChildren();
            const channels = Array.isArray(scope.channels) ? scope.channels : [];
            channels.forEach(channel => {
                const label = typeof channel === 'string' ? channel : channel.label || channel.name;
                if (!label) return;
                const li = doc.createElement('li'); const content = doc.createElement('span');
                content.textContent = label;
                li.appendChild(content); elements.supportList.appendChild(li);
            });
            elements.distributionNotice.textContent = scope.distribution_notice
                || 'Diffusion sur les comptes officiels de l’Auto-École Breteuil sur les plateformes indiquées ci-dessus. Les contenus publiés sur Internet peuvent être consultés et partagés dans le monde entier. Aucune publicité payante n’est autorisée.';
            elements.documentSections.replaceChildren();
            data.document.sections.forEach(section => appendSection(section.title, Array.isArray(section.paragraphs) ? section.paragraphs : []));
            elements.documentVersion.textContent = 'Version ' + (consent.document_version || data.document.version || '')
                + ' · Fiche établie le ' + dateLabel(consent.created_at) + (consent.document_sha256 ? ' · Référence du document : ' + consent.document_sha256 : '');
            const identityText = recipient.name
                ? 'Je confirme être ' + recipient.name + (recipient.role === 'representative' ? ', représentant légal de ' + name : '') + '. '
                : 'Je confirme être la personne concernée par cette fiche. ';
            elements.agreementText.textContent = identityText + (data.document.acceptance_text
                || 'J’ai lu et j’accepte cette autorisation dans les conditions indiquées ci-dessus.');
            const pending = ['pending', 'sent'].includes(consent.status) && (!recipient.status || recipient.status === 'pending');
            elements.decisionSection.hidden = !pending;
            elements.withdrawSection.hidden = !(consent.can_revoke === true || consent.status === 'accepted'
                || (consent.status === 'pending' && recipient.status === 'accepted'));
            elements.minorNotice.hidden = !consent.requires_representative;
            elements.minorNotice.textContent = consent.requires_representative
                ? (consent.can_accept === true ? (recipient.role === 'representative'
                    ? 'Cette fiche concerne un mineur. Tu réponds en tant que représentant légal identifié par l’auto-école. L’autorisation sera complète après réception de tous les accords nécessaires.'
                    : 'Comme tu es mineur, ton accord sera aussi accompagné de celui de tes représentants légaux. Ton accord seul n’autorise aucune publication.')
                    : 'Cette fiche concerne un mineur. L’accord du seul élève ne suffit pas : l’auto-école doit recueillir les autorisations des représentants légaux. Contacte l’équipe pour poursuivre.') : '';
            elements.consentRead.checked = false;
            elements.consentContent.hidden = false;
            elements.retryButton.hidden = true;
            controls();
        }

        async function request(payload, endpoint = ENDPOINT) {
            return fetcher(endpoint, { method: 'POST', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        }

        async function load() {
            elements.retryButton.hidden = true;
            if (!link.preview && !TOKEN_PATTERN.test(link.token)) {
                message('Ce lien personnel est incomplet. Ouvre le lien reçu par e-mail ou demande un nouvel envoi à l’auto-école.', true);
                return false;
            }
            message('Chargement de ta fiche…');
            try {
                if (link.preview) {
                    elements.previewBanner.hidden = false;
                    render(previewFixture());
                    elements.downloadButton.textContent = 'Imprimer la fiche d’exemple';
                } else {
                    const response = await request({ action: 'view', token: link.token });
                    const data = await response.json().catch(() => ({}));
                    if (!response.ok || !data.ok) throw new Error('LOAD_FAILED');
                    render(data);
                }
                message('');
                return true;
            } catch (_) {
                message('Ta fiche n’a pas pu être chargée. Réessaie dans un moment ou contacte l’auto-école si ton lien a expiré.', true);
                elements.retryButton.hidden = false;
                return false;
            }
        }

        async function decide(action) {
            if (busy || !record) return false;
            if (action === 'accept' && (!canAccept() || !elements.consentRead.checked)) {
                message('Lis la fiche puis coche la case d’accord avant de confirmer.', true);
                return false;
            }
            if (!['accept', 'decline', 'revoke'].includes(action)) return false;
            if (action === 'revoke' && !win.confirm('Retirer ton accord et demander l’arrêt des nouvelles utilisations de ton image et de ta voix ?')) return false;
            busy = true; controls(); message('Enregistrement de ta réponse…');
            try {
                let data;
                if (link.preview) {
                    const status = { accept: 'accepted', decline: 'declined', revoke: 'revoked' }[action];
                    const stamp = { accept: 'accepted_at', decline: 'declined_at', revoke: 'revoked_at' }[action];
                    data = { ...record, consent: { ...record.consent, status, [stamp]: new Date().toISOString(),
                        recipient: { ...record.consent.recipient, status }, can_revoke: action === 'accept' } };
                } else {
                    const response = await request({ action, token: link.token, document_sha256: record.consent.document_sha256,
                        document_version: record.consent.document_version, consent: action === 'accept', identity_confirmed: action === 'accept' });
                    const result = await response.json().catch(() => ({}));
                    if (!response.ok || !result.ok || !result.consent) throw new Error('SAVE_FAILED');
                    data = { ...record, ...result, document: result.document || record.document };
                }
                render(data);
                const confirmed = action === 'accept' ? (data.consent.status === 'accepted'
                    ? 'Merci, ton accord a été enregistré. L’auto-école peut voir ta réponse sur ton profil.'
                    : 'Merci, ta réponse a été enregistrée. L’autorisation sera complète lorsque tous les accords nécessaires auront été reçus.')
                    : action === 'decline' ? 'Ton refus est enregistré. L’auto-école a été informée de ton choix.'
                        : 'Ton retrait est enregistré. L’auto-école a été informée de ta demande.';
                message(link.preview ? 'Simulation terminée : aucune réponse réelle n’a été enregistrée.' : confirmed);
                return true;
            } catch (_) {
                message('Ta réponse n’a pas pu être confirmée. Tes choix sont conservés : réessaie ou contacte l’auto-école.', true);
                return false;
            } finally { busy = false; controls(); }
        }

        async function download() {
            if (busy || downloadBusy || !record) return false;
            if (link.preview) { win.print(); return true; }
            downloadBusy = true; controls();
            try {
                const response = await request({ token: link.token }, PDF_ENDPOINT);
                if (!response.ok || !(response.headers.get('content-type') || '').includes('application/pdf')) throw new Error('PDF_FAILED');
                const blob = await response.blob();
                const url = win.URL.createObjectURL(blob);
                const anchor = doc.createElement('a'); anchor.href = url; anchor.download = 'Autorisation_image_et_voix_Breteuil.pdf';
                doc.body.appendChild(anchor); anchor.click(); anchor.remove();
                win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);
                return true;
            } catch (_) { message('Le PDF n’a pas pu être téléchargé. Réessaie dans un moment.', true); return false; }
            finally { downloadBusy = false; controls(); }
        }

        elements.consentRead.addEventListener('change', controls);
        elements.consentForm.addEventListener('submit', event => { event.preventDefault(); void decide('accept'); });
        elements.declineButton.addEventListener('click', () => { void decide('decline'); });
        elements.withdrawButton.addEventListener('click', () => { void decide('revoke'); });
        elements.retryButton.addEventListener('click', () => { void load(); });
        elements.downloadButton.addEventListener('click', () => { void download(); });
        const ready = load();
        return { ready, load, decide, download };
    }
    return { mount, readLink, dateLabel, previewFixture };
});

(function () {
    'use strict';
    const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
    const token = () => window.authSession?.getToken?.() || '';
    const date = value => value ? new Date(value).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
    const fileUrl = value => /^(?:https:\/\/|\/(?!\/))/i.test(String(value || '')) ? String(value) : '';
    const errors = {
        AUTH_REQUIRED: 'Reconnecte-toi à ton espace admin.',
        SCHOOL_SIGNATURE_NOT_AUTHORIZED: 'Ce compte ne peut pas signer au nom de l’auto-école.',
        STUDENT_SIGNATURE_REQUIRED: 'L’élève et, si nécessaire, son représentant légal doivent signer dans l’espace élève.',
        LEGAL_REPRESENTATIVE_REQUIRED: 'La signature personnelle du représentant légal est nécessaire dans l’espace élève.',
        ALREADY_COUNTERSIGNED: 'Le contrat est déjà signé par l’auto-école. Actualise pour consulter son état.',
        APPROVAL_TEXT_MISMATCH: 'La mention ou la date ne correspond plus. Actualise le contrat avant de signer.',
        INVALID_APPROVAL_TEXT: 'Recopie exactement la mention datée affichée.',
        CONTRACT_DOCUMENT_CHANGED: 'Le PDF a changé. Actualise puis relis le contrat avant de signer.',
        CONTRACT_CHANGED: 'Le contrat a changé. Actualise puis relis le PDF avant de signer.',
        SCHOOL_APPROVER_NOT_AUTHORIZED: 'Ce compte ne peut pas donner son accord au nom de l’auto-école.',
        SCHOOL_ADVANCE_APPROVAL_NOT_AVAILABLE: 'Ce contrat ne permet plus de donner un accord à l’avance.',
        CONTRACT_ADVANCE_APPROVAL_UNAVAILABLE: 'Ce contrat ne permet pas de donner un accord à l’avance.',
        CONTRACT_ADVANCE_APPROVAL_NOT_INSTALLED: 'La contresignature automatique est indisponible.',
        EVALUATION_REQUIRED: 'Le dossier doit contenir une fiche d’évaluation de départ utilisable pour le contrat.',
        CONTRACT_WORKFLOW_NOT_INSTALLED: 'Le circuit de signature n’est pas encore installé.',
        CONTRACT_NOT_FOUND: 'Ce contrat n’est plus disponible. Actualise la fiche.',
        EVALUATION_NOT_SUBMITTED: 'L’élève doit transmettre son évaluation avant la préparation du PDF.',
        EVALUATION_PDF_UNAVAILABLE: 'La fiche PDF n’a pas pu être préparée. Réessaie après vérification des réponses.'
    };
    function status(contract) {
        if (contract.status === 'awaiting_representative') return 'Signature du représentant légal attendue';
        if (contract.school_signature_method === 'automatic_school_stamp') return 'Élève signé · signature de l’auto-école en attente';
        if (contract.status === 'fully_signed' || (contract.status === 'accepted_online' && contract.school_signed_at)) return 'Contrat signé par les parties';
        if (contract.status === 'accepted_online') return 'Élève signé · signature auto-école attendue';
        if (contract.status === 'declined') return 'Contrat refusé par l’élève';
        if (contract.status === 'signed_copy') return 'Copie signée disponible';
        return 'Signature de l’élève attendue';
    }
    function advanceApprovalMarkup(contract, pdf) {
        if (contract.preapproval?.approved_at) {
            return `<p class="asc-contract-help">Contresignature automatique autorisée le ${escape(date(contract.preapproval.approved_at))}.</p>`;
        }
        if (!contract.can_preapprove || !contract.advance_approval_text || !pdf || !/^[a-f0-9]{64}$/i.test(contract.document_sha256 || '')) return '';
        return `<form class="asc-contract-sign" data-advance-contract="${escape(contract.id)}" data-advance-phrase="${escape(contract.advance_approval_text)}" data-advance-hash="${escape(contract.document_sha256)}"><label class="asc-contract-confirm"><input type="checkbox" data-advance-confirm required><span>${escape(contract.advance_approval_text)}</span></label><button class="asc-contract-button" type="submit" data-advance-save>Approuver ce contrat à l’avance</button><p class="asc-contract-feedback" data-advance-feedback role="status"></p></form>`;
    }
    function deliveryMarkup(contract) {
        if (contract.delivery_unavailable) return '<p class="asc-contract-help">Suivi de la remise indisponible.</p>';
        if (!Array.isArray(contract.deliveries)) return '';
        if (!contract.deliveries.length) return '<p class="asc-contract-help">Aucune remise enregistrée.</p>';
        return contract.deliveries.map(delivery => {
            const recipient = delivery.recipient_role === 'representative' ? 'Représentant légal' : 'Élève';
            let description = 'Remise à vérifier';
            if (delivery.status === 'pending') description = 'Envoi prévu';
            if (['CGV_ACCEPTANCE_UNVERIFIED', 'CGV_ARCHIVE_UNAVAILABLE'].includes(delivery.last_error)) description = 'Version des CGV à vérifier';
            if (['STUDENT_EMAIL_UNVERIFIED', 'REPRESENTATIVE_EMAIL_UNVERIFIED'].includes(delivery.last_error)) description = 'Adresse e-mail à vérifier';
            if (delivery.status === 'sent' && delivery.sent_at) {
                const checked = delivery.provider_event === 'delivered' && delivery.provider_checked_at;
                const timestamp = new Date(checked || delivery.sent_at).toLocaleString('fr-FR', {
                    timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short'
                });
                description = checked ? `Remise confirmée le ${timestamp}` : `Courriel pris en charge le ${timestamp}`;
                if (delivery.provider_event && delivery.provider_event !== 'delivered') description = 'Remise à vérifier · Incident de livraison';
                if (delivery.terms_version) description += ` · CGV ${delivery.terms_version}`;
            }
            return `<p class="asc-contract-help"><strong>${recipient}</strong> · ${escape(description)}</p>`;
        }).join('');
    }
    function workflowMarkup(workflow, email, hasContracts) {
        if (!workflow) return '';
        const evaluation = workflow.evaluation || {};
        const confirmed = evaluation.confirmed === true;
        const reviewUrl = `admin-evaluation.html?student=${encodeURIComponent(email)}`;
        const contractUrl = `admin-contracts.html?student=${encodeURIComponent(email)}&tab=prepare`;
        let title = hasContracts ? 'Évaluation de départ' : 'Évaluation à compléter';
        let detail = hasContracts ? 'Consulte le dossier pour retrouver la fiche d’évaluation.' : 'L’élève peut compléter son évaluation de départ depuis son espace.';
        if (confirmed) {
            title = evaluation.pdf_ready ? 'Fiche d’évaluation PDF prête' : 'Évaluation enregistrée';
            detail = workflow.enabled === false
                ? 'La préparation automatique est désactivée. Prépare le contrat et son aperçu depuis la page Contrats.'
                : workflow.state === 'contract_preparing'
                    ? 'Le contrat est en cours de préparation.' : 'L’évaluation est enregistrée pour la préparation du contrat.';
        } else if (evaluation.provisional) {
            title = evaluation.pdf_ready ? 'Questionnaire enregistré · PDF disponible' : 'Réponses reçues · fiche PDF à préparer';
            detail = evaluation.pdf_ready ? 'Les réponses de l’élève et la fiche PDF sont disponibles.' : 'Les réponses sont enregistrées dans le dossier.';
        } else if (workflow.needs_review) {
            title = 'Évaluation à vérifier';
            detail = 'Vérifie la fiche et son PDF avant de préparer le contrat.';
        }
        const preparation = !confirmed && !hasContracts && workflow.state !== 'contract_preparing'
            ? `<a class="asc-contract-button" href="${escape(`${contractUrl}#previewContract`)}">Voir le brouillon</a>`
            : workflow.can_prepare_contract === true ? `<a class="asc-contract-button" href="${escape(`${contractUrl}#viewPrepare`)}">Préparer l’aperçu du contrat</a>` : '';
        return `<section class="asc-contract-document" data-contract-workflow><strong>${escape(title)}</strong><p class="asc-contract-help">${escape(workflow.message || detail)}</p><div class="asc-contract-actions"><a class="asc-contract-link" href="${escape(reviewUrl)}">Consulter l’évaluation</a>${evaluation.can_prepare === true ? '<button class="asc-contract-button" type="button" data-prepare-evaluation>Préparer la fiche PDF</button>' : ''}${preparation}</div><p class="asc-contract-feedback" data-evaluation-prepare-feedback role="status" aria-live="polite"></p></section>`;
    }
    function mount(container, student) {
        if (!container || !student?.email || container.querySelector('[data-admin-student-contract]')) return;
        const email = String(student.email).trim().toLowerCase();
        const profileRequest = container.dataset.profileRequest;
        const section = document.createElement('section');
        section.className = 'info-section asc-contract'; section.dataset.adminStudentContract = '';
        section.innerHTML = '<div class="asc-contract-header"><h3>Contrat de formation</h3><button class="asc-contract-button" type="button" data-contract-open aria-expanded="false">Contrat</button></div><div data-contract-panel hidden></div>';
        const firstSection = container.querySelector('.info-section');
        if (firstSection) firstSection.after(section); else container.appendChild(section);
        const button = section.querySelector('[data-contract-open]');
        const panel = section.querySelector('[data-contract-panel]');
        let sequence = 0, readToken = '', busy = false;
        function current(revision = sequence) {
            const modal = container.closest('#studentDetailsModal');
            return revision === sequence && section.isConnected && !panel.hidden && token() === readToken
                && (!container.dataset.studentEmail || container.dataset.studentEmail.toLowerCase() === email)
                && container.dataset.profileRequest === profileRequest && (!modal || modal.classList.contains('active'));
        }
        async function request(options = {}, route) {
            const response = await fetch(route || '/.netlify/functions/admin-student-contract' + (options.method ? '' : '?email=' + encodeURIComponent(email)), {
                ...options, cache: 'no-store', headers: { Authorization: 'Bearer ' + readToken, ...(options.headers || {}) }
            });
            const payload = await response.json();
            if (!response.ok || !payload.ok) throw Error(payload.error || 'CONTRACT_REQUEST_FAILED');
            return payload;
        }
        function render(payload) {
            const contracts = Array.isArray(payload.contracts) ? payload.contracts : payload.contract ? [payload.contract] : [];
            panel.innerHTML = workflowMarkup(payload.workflow, email, contracts.length > 0) + (contracts.length ? contracts.map(contract => {
                const completed = contract.status === 'fully_signed' || Boolean(contract.school_signed_at && contract.school_signature_method !== 'automatic_school_stamp');
                const awaitsRepresentative = contract.status === 'awaiting_representative';
                const pdfLabel = awaitsRepresentative ? 'Consulter le PDF à signer' : 'Consulter le contrat PDF';
                const phrase = contract.expected_phrase || payload.expected_phrase || '';
                const pdf = fileUrl(contract.file_url), evidence = fileUrl(contract.evidence_file_url);
                const form = contract.can_countersign === true && phrase && pdf && /^[a-f0-9]{64}$/i.test(contract.document_sha256 || '') ? `<form class="asc-contract-sign" data-counter-contract="${escape(contract.id)}" data-counter-phrase="${escape(phrase)}" data-counter-hash="${escape(contract.document_sha256)}"><p>Lis le PDF avant de signer au nom de l’auto-école.</p><label>Recopie la mention : <strong>${escape(phrase)}</strong><input data-counter-approval autocomplete="off" maxlength="100" spellcheck="false" required></label><label class="asc-contract-confirm"><input type="checkbox" data-counter-confirm><span>Je suis habilité à représenter l’auto-école et je confirme personnellement mon accord pour signer ce contrat.</span></label><button class="asc-contract-button" type="submit" data-counter-save>Signer pour l’auto-école</button><p class="asc-contract-feedback" data-counter-feedback role="status" aria-live="polite"></p></form>` : '';
                return `<article class="asc-contract-document"><div class="asc-contract-document-heading"><strong>${escape(contract.label || 'Contrat individuel de formation')}</strong><span class="asc-contract-status ${completed ? 'is-complete' : ''}" data-counter-status>${escape(status(contract))}</span></div><div class="asc-contract-meta">${contract.reference ? `<span>Référence ${escape(contract.reference)}</span>` : ''}${contract.issued_at ? `<span>Émis le ${escape(date(contract.issued_at))}</span>` : ''}${contract.signed_at ? `<span>Élève : ${escape(date(contract.signed_at))}</span>` : ''}${contract.representative_signed_at ? `<span>Représentant légal : ${escape(date(contract.representative_signed_at))}</span>` : ''}${(contract.school_signed_at || contract.school_stamped_at) ? `<span>${contract.school_signature_method === 'automatic_school_stamp' ? 'Tampon auto-école' : 'Auto-école'} : ${escape(date(contract.school_signed_at || contract.school_stamped_at))}</span>` : ''}</div><div class="asc-contract-actions">${pdf ? `<a class="asc-contract-button" href="${escape(pdf)}" target="_blank" rel="noopener">${pdfLabel}</a>` : '<span>PDF indisponible pour le moment.</span>'}${evidence ? `<a class="asc-contract-link" href="${escape(evidence)}" target="_blank" rel="noopener">Preuves de signature</a>` : ''}</div>${contract.framework?.kind && contract.framework.kind !== 'unclassified' ? `<p class="asc-contract-help"><strong>${escape(contract.framework.label)}</strong><br>${escape(contract.framework.payer)} · ${escape(contract.framework.conclusion)}</p>` : ''}${awaitsRepresentative ? '<p class="asc-contract-help">Signature de l’élève enregistrée. Le représentant légal signe depuis son propre lien. Les signatures figureront sur le PDF final.</p>' : ''}${deliveryMarkup(contract)}${advanceApprovalMarkup(contract, pdf)}${form || (!completed && contract.status !== 'declined' && !contract.signature_channel ? '<p class="asc-contract-help">L’élève et, pour un mineur, son représentant légal signent personnellement dans l’espace élève.</p>' : '')}</article>`;
            }).join('') : payload.workflow ? '' : '<p class="asc-contract-help">Le contrat sera disponible après l’évaluation de départ officielle. Le questionnaire provisoire reste consultable dans la fiche.</p>');
            const refresh = document.createElement('button'); refresh.type = 'button'; refresh.className = 'asc-contract-link'; refresh.dataset.contractRefresh = ''; refresh.textContent = 'Actualiser';
            refresh.addEventListener('click', () => { if (!busy) load(true); }); panel.appendChild(refresh);
            panel.querySelector('[data-prepare-evaluation]')?.addEventListener('click', async event => {
                if (busy || !current()) return;
                const prepare = event.currentTarget;
                const feedback = panel.querySelector('[data-evaluation-prepare-feedback]');
                const revision = sequence;
                busy = true; prepare.disabled = true; refresh.disabled = true;
                feedback.textContent = 'Préparation de la fiche PDF…';
                try {
                    await request({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'prepare_existing' }) },
                        '/.netlify/functions/student-evaluation-intake?student=' + encodeURIComponent(email));
                    if (!current(revision)) return;
                    window.invalidateAdminPlanningData?.();
                    await load(true);
                } catch (error) {
                    if (!current(revision)) return;
                    feedback.className = 'asc-contract-feedback is-error';
                    feedback.textContent = errors[error.message] || 'La fiche PDF n’a pas pu être confirmée. Réessaie après vérification des réponses.';
                } finally {
                    busy = false;
                    if (prepare.isConnected) prepare.disabled = false;
                    if (refresh.isConnected) refresh.disabled = false;
                }
            });
            panel.querySelectorAll('[data-advance-contract]').forEach(form => form.addEventListener('submit', async event => {
                event.preventDefault();
                if (busy || !current() || !form.querySelector('[data-advance-confirm]').checked) return;
                const revision = sequence;
                const save = form.querySelector('[data-advance-save]');
                const feedback = form.querySelector('[data-advance-feedback]');
                busy = true; save.disabled = true;
                feedback.textContent = 'Enregistrement…';
                try {
                    await request({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
                        action: 'approve_in_advance', contract_id: form.dataset.advanceContract, document_sha256: form.dataset.advanceHash,
                        approval_text: form.dataset.advancePhrase, confirmed: true
                    }) });
                    if (current(revision)) await load(true);
                } catch (error) {
                    if (current(revision)) feedback.textContent = errors[error.message] || 'Accord non confirmé. Actualise le contrat avant de réessayer.';
                } finally {
                    busy = false;
                    if (save.isConnected) save.disabled = false;
                }
            }));
            panel.querySelectorAll('[data-counter-contract]').forEach(form => form.addEventListener('submit', async event => {
                event.preventDefault(); if (busy || !current() || !form.isConnected) return;
                const feedback = form.querySelector('[data-counter-feedback]');
                const approval = form.querySelector('[data-counter-approval]').value;
                feedback.className = 'asc-contract-feedback is-error';
                if (approval !== form.dataset.counterPhrase) { feedback.textContent = 'Recopie exactement la mention datée affichée.'; return; }
                if (!form.querySelector('[data-counter-confirm]').checked) { feedback.textContent = 'Confirme ton habilitation et ton accord avant de signer.'; return; }
                const revision = sequence;
                busy = true; form.querySelector('[data-counter-save]').disabled = true; refresh.disabled = true;
                feedback.className = 'asc-contract-feedback'; feedback.textContent = 'Signature en cours…';
                try {
                    const result = await request({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contract_id: form.dataset.counterContract, approval_text: approval, document_sha256: form.dataset.counterHash, confirmed: true }) });
                    if (!current(revision) || !form.isConnected) return;
                    const notice = document.createElement('p'); notice.className = 'asc-contract-feedback is-success'; notice.setAttribute('role', 'status'); notice.textContent = 'Signature auto-école enregistrée.';
                    if (result.activation_pending === true) {
                        notice.append(' Vérifie ensuite l’activation du forfait dans ');
                        const followup = document.createElement('a');
                        followup.href = 'admin-contracts.html?tab=history#viewHistory';
                        followup.textContent = 'Contrats → Historique';
                        notice.append(followup, '.');
                    }
                    const badge = form.closest('.asc-contract-document').querySelector('[data-counter-status]'); badge.textContent = 'Contrat signé par les parties'; badge.className = 'asc-contract-status is-complete';
                    form.replaceWith(notice);
                    window.invalidateAdminPlanningData?.();
                    if (result.activation_pending !== true) load(true);
                } catch (error) {
                    if (!current(revision) || !form.isConnected) return;
                    feedback.className = 'asc-contract-feedback is-error'; feedback.textContent = errors[error.message] || 'Signature non confirmée. Ta saisie est conservée ; réessaie après vérification du contrat.';
                } finally {
                    busy = false; if (form.isConnected && current()) form.querySelector('[data-counter-save]').disabled = false;
                    if (refresh.isConnected) refresh.disabled = false;
                }
            }));
        }
        async function load(preserve = false) {
            const revision = ++sequence; readToken = token();
            if (!readToken) { panel.textContent = errors.AUTH_REQUIRED; return; }
            panel.setAttribute('aria-busy', 'true');
            if (!preserve) panel.innerHTML = '<p role="status">Chargement du contrat…</p>';
            try {
                const payload = await request();
                if (!current(revision)) return;
                render(payload);
            } catch (error) {
                if (!current(revision)) return;
                const message = document.createElement('p'); message.className = 'asc-contract-feedback is-error'; message.setAttribute('role', 'status');
                message.textContent = preserve ? 'Le contrat n’a pas pu être actualisé. L’état affiché reste conservé.' : errors[error.message] || 'Le contrat ne peut pas être chargé. Réessaie.';
                if (!preserve) panel.replaceChildren();
                panel.querySelector('[data-contract-load-error]')?.remove(); message.dataset.contractLoadError = ''; panel.appendChild(message);
                if (!preserve) { const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'asc-contract-button'; retry.textContent = 'Réessayer'; retry.addEventListener('click', () => load()); panel.appendChild(retry); }
            } finally { if (current(revision)) panel.removeAttribute('aria-busy'); }
        }
        button.addEventListener('click', () => {
            panel.hidden = !panel.hidden; button.setAttribute('aria-expanded', String(!panel.hidden));
            if (panel.hidden) { sequence++; panel.removeAttribute('aria-busy'); }
            else load();
        });
    }
    window.adminStudentContract = { mount };
})();

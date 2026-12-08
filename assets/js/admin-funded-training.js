(() => {
    'use strict';

    const endpoint = '/.netlify/functions/admin-funded-training';
    const evidenceEndpoint = '/.netlify/functions/funded-training-evidence';
    const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
    const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'Europe/Paris' });
    const channels = {
        employer: 'Employeur', opco: 'Portail OPCO', aif: 'France Travail · AIF',
        cpf: 'EDOF · CPF', student: 'Élève', other: 'Autre canal convenu'
    };
    const portalStatuses = {
        submitted: 'Déposée', received: 'Mise à disposition', suspended: 'Suspendue',
        rejected: 'Rejetée', payment_ordered: 'Mise en paiement'
    };
    const documents = { invoice: 'Brouillon de facture', presence: 'Relevé de présence', certificate: 'Certificat de réalisation' };
    const field = id => document.getElementById(id);
    const caseSelect = field('fundingCaseSelect');
    const quoteSelect = field('fundingQuoteSelect');
    const registration = field('fundingCaseForm');
    const payerFields = field('fundingPayers');
    const remoteForm = field('fundingRemoteForm');
    const reload = field('fundingReload');
    let token = '';
    let selectedQuote;
    let selectedCase;
    let requestId;
    let reading = false;
    let saving = false;

    function element(tag, value, className) {
        const node = document.createElement(tag);
        if (value != null) node.textContent = value;
        if (className) node.className = className;
        return node;
    }

    function formatDate(value) {
        if (!value) return '—';
        const parsed = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
        return Number.isNaN(+parsed) ? '—' : dateFormat.format(parsed);
    }

    function today() {
        return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
    }

    function money(cents) {
        return cents != null && Number.isSafeInteger(Number(cents)) ? euro.format(Number(cents) / 100) : '—';
    }

    function cents(value) {
        const normalized = value.trim().replace(',', '.');
        if (!/^\d{1,7}(\.\d{1,2})?$/.test(normalized)) return null;
        const [units, decimals = ''] = normalized.split('.');
        return Number(units) * 100 + Number(decimals.padEnd(2, '0'));
    }

    function minutesLabel(minutes) {
        const numeric = Number(minutes) || 0;
        if (numeric < 60) return `${numeric} min`;
        const hours = Math.floor(numeric / 60);
        return numeric % 60 ? `${hours} h ${String(numeric % 60).padStart(2, '0')}` : `${hours} h`;
    }

    function showFeedback(message, error = false) {
        const status = field('fundingFeedback');
        status.classList.toggle('pp-error', error);
        status.textContent = message;
        status.hidden = !message;
        if (error) {
            status.tabIndex = -1;
            status.focus();
        }
    }

    function errorMessage(error) {
        const code = error.message || '';
        if (/AUTH|FORBIDDEN|SESSION/.test(code)) return 'Connecte-toi avec un compte administrateur pour accéder au suivi.';
        if (/MIGRATION_REQUIRED|NOT_INSTALLED/.test(code)) return 'Le suivi sera disponible après la mise à jour de la base.';
        if (/INVALID_AGREEMENT_DATE/.test(code)) return 'La signature de l’accord doit être datée pendant la validité du devis et au plus tard au début de la formation.';
        if (/AGREEMENT|PDF|INVALID_DOCUMENT/.test(code)) return 'Vérifie la référence et joins l’accord signé en PDF de 1,5 Mo maximum.';
        if (/STUDENT_NOT_LINKED|UNLINKED|STUDENT_REQUIRED|STUDENT_NOT_FOUND/.test(code)) return 'Rattache d’abord le candidat à sa fiche élève depuis l’espace partenaires.';
        if (/QUOTE_NOT_APPROVED|QUOTE_PROGRAM_REQUIRED/.test(code)) return 'Choisis un devis validé qui comporte le programme de formation.';
        if (/ALREADY_INVOICED|LEGACY_INVOICE/.test(code)) return 'Une facture existe déjà pour ce devis. Consulte les factures organismes.';
        if (/ALREADY_EXISTS|ALREADY_TRACKED/.test(code)) return 'Ce devis a déjà un dossier de financement. Actualise les dossiers.';
        if (/MILESTONE_NOT_DUE/.test(code)) return 'La date convenue de cette échéance n’est pas encore atteinte.';
        if (/PREVIOUS_MILESTONE_PENDING/.test(code)) return 'Vérifie d’abord les justificatifs de l’échéance précédente de ce payeur.';
        if (/EVIDENCE_LOCKED/.test(code)) return 'Cette activité est déjà rattachée aux justificatifs préparés pour une échéance.';
        if (/EVIDENCE|MILESTONE_NOT_READY/.test(code)) return 'Vérifie les séances justifiées, les dates et les minutes prévues dans l’accord.';
        if (/OVERPAY|OVER_ALLOCAT|BANK_TOTAL|BANK_TRANSFER_EXHAUSTED/.test(code)) return 'Vérifie le montant restant de la facture et le total du virement.';
        if (/CONFLICT|IDEMPOTENCY|ALREADY_RECORDED/.test(code)) return 'Un enregistrement utilise déjà cette référence. Actualise le dossier et vérifie les informations.';
        if (/QUOTE_CAP_EXCEEDED|MILESTONE_CAP_EXCEEDED/.test(code)) return 'Vérifie le total des prises en charge et des échéances par rapport au devis et à l’accord.';
        if (/UNISSUED_BILL/.test(code)) return 'Enregistre d’abord la référence de la facture émise.';
        if (/ISSUE|INVOICE_NUMBER/.test(code)) return 'Vérifie le numéro et la date de la facture émise.';
        if (/INVALID|REQUIRED|MISSING|AMOUNT|PAYERS|MILESTONE/.test(code)) return 'Vérifie les montants, les dates et les références saisis.';
        if (/NOT_FOUND/.test(code)) return 'Ce dossier ou ce devis n’est plus disponible. Actualise la liste.';
        return 'L’opération n’a pas été confirmée. Tu peux conserver ta saisie et réessayer.';
    }

    async function request(query = {}, body, path = endpoint) {
        if (!token || window.authSession?.getToken?.() !== token) throw Error('AUTH_REQUIRED');
        const params = new URLSearchParams(query);
        const response = await fetch(`${path}${params.size ? `?${params}` : ''}`, {
            cache: 'no-store',
            method: body ? 'POST' : 'GET',
            headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        const result = await response.json().catch(() => ({}));
        if (window.authSession?.getToken?.() !== token || [401, 403].includes(response.status)) throw Error('AUTH_REQUIRED');
        if (!response.ok || !result.ok) throw Error(result.error || 'FUNDING_UNAVAILABLE');
        return result;
    }

    function readForm(form) {
        return Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]));
    }

    function clone(id) {
        return field(id).content.firstElementChild.cloneNode(true);
    }

    function control(text, action) {
        const button = element('button', text, 'pp-secondary');
        button.type = 'button';
        button.addEventListener('click', () => void runAction(button, action));
        return button;
    }

    async function runAction(button, action, success) {
        if (saving || reading) return;
        saving = true;
        caseSelect.disabled = true;
        quoteSelect.disabled = true;
        reload.disabled = true;
        if (button) button.disabled = true;
        try {
            await action();
            if (success) showFeedback(success);
        } catch (error) {
            showFeedback(errorMessage(error), true);
        } finally {
            if (button) button.disabled = false;
            caseSelect.disabled = false;
            quoteSelect.disabled = false;
            reload.disabled = false;
            saving = false;
        }
    }

    function caseLabel(item) {
        const quote = item.quote_snapshot || {};
        const name = item.candidate_name || [quote.prenom, quote.nom].filter(Boolean).join(' ');
        return [item.quote_reference || quote.reference, name, item.organization_name || quote.organisme].filter(Boolean).join(' · ');
    }

    function quoteLabel(item) {
        return [item.reference, item.candidate_name, item.organization_name].filter(Boolean).join(' · ');
    }

    function fillOptions(select, items, placeholder, label) {
        const first = element('option', placeholder);
        first.value = '';
        select.replaceChildren(first, ...items.map(item => {
            const option = element('option', label(item) || 'Dossier');
            option.value = item.id;
            return option;
        }));
    }

    function setLocation(key, id) {
        const url = new URL(window.location.href);
        url.searchParams.delete('quote_id');
        url.searchParams.delete('case_id');
        if (key) url.searchParams.set(key, id);
        window.history.replaceState(null, '', url.href);
    }

    async function loadPicker() {
        const result = await request();
        const { cases = [], quotes = [] } = result;
        fillOptions(caseSelect, cases, cases.length ? 'Choisir un dossier existant' : 'Aucun dossier ouvert', caseLabel);
        fillOptions(quoteSelect, quotes, quotes.length ? 'Choisir un devis pour un nouveau dossier' : 'Aucun devis disponible', quoteLabel);
        field('fundingPicker').hidden = false;
        reload.hidden = false;
    }

    function addMilestone(payer) {
        const node = clone('fundingMilestoneTemplate');
        const area = payer.querySelector('.funding-payer-milestones');
        node.dataset.id = crypto.randomUUID();
        const end = registration.elements.namedItem('ends_on').value;
        node.querySelector('[name="due_on"]').value = end;
        area.append(node);
        renumberPayers();
        return node;
    }

    function addPayer() {
        const payer = clone('fundingPayerTemplate');
        payer.dataset.id = crypto.randomUUID();
        payerFields.append(payer);
        addMilestone(payer);
        updateCoverage();
        return payer;
    }

    function renumberPayers() {
        const all = [...payerFields.children];
        all.forEach((payer, payerIndex) => {
            payer.querySelector('legend').textContent = `Payeur ${payerIndex + 1}`;
            payer.querySelector('[data-remove-payer]').hidden = all.length < 2;
            const milestones = payer.querySelectorAll('.funding-milestone');
            milestones.forEach((milestone, index) => {
                milestone.querySelector('legend').textContent = `Échéance ${index + 1}`;
                milestone.querySelector('[data-remove-milestone]').hidden = milestones.length < 2;
            });
        });
    }

    function updateCoverage() {
        const total = [...payerFields.querySelectorAll('[name="commitment_cents"]')]
            .reduce((sum, input) => sum + (cents(input.value) || 0), 0);
        const quoted = Number(selectedQuote?.amount_cents);
        const remaining = quoted - total;
        const note = field('fundingCoverage');
        note.classList.toggle('pp-error', remaining < 0);
        if (!Number.isSafeInteger(quoted)) note.textContent = `Montant enregistré auprès des payeurs · ${money(total)}`;
        else if (remaining < 0) note.textContent = `Le total des engagements dépasse le devis de ${money(-remaining)}.`;
        else note.textContent = `Couverture renseignée · ${money(total)} sur ${money(quoted)}.${remaining ? ` Reste à attribuer · ${money(remaining)}.` : ''}`;
    }

    function programDetails(program) {
        const detail = element('details', null, 'funding-detail-control');
        detail.append(element('summary', 'Programme du devis'));
        const contents = [
            ['Durée prévue', `${minutesLabel(program.onsite_minutes)} en voiture et ${minutesLabel(program.remote_minutes)} à distance`],
            ['Objectifs', program.objectives],
            ['Contenu', program.content],
            ['Moyens', program.means],
            ['Organisation', program.delivery],
            ['Suivi', program.tracking],
            ['Évaluation', program.assessment],
            ['Conditions de règlement', program.payment_terms]
        ];
        for (const [label, value] of contents) {
            if (!value) continue;
            const paragraph = element('p');
            paragraph.append(element('strong', label), element('span', value, 'funding-program-text'));
            detail.append(paragraph);
        }
        return detail;
    }

    function showQuote(quote) {
        selectedQuote = quote;
        requestId = crypto.randomUUID();
        const snapshot = quote.approved_quote || {};
        const program = quote.program || quote.training_program || snapshot.trainingProgram || snapshot.training_program || quote;
        const startsOn = quote.starts_on || program.starts_on;
        const endsOn = quote.ends_on || program.ends_on;
        field('fundingQuoteSummary').replaceChildren(
            element('strong', quoteLabel(quote) || 'Devis validé'),
            element('p', [quote.pack_label || snapshot.offerName, money(quote.amount_cents)].filter(Boolean).join(' · ')),
            ...(program.onsite_minutes || program.remote_minutes ? [programDetails(program)] : [])
        );
        registration.reset();
        if (startsOn) registration.elements.namedItem('starts_on').value = startsOn;
        if (endsOn) registration.elements.namedItem('ends_on').value = endsOn;
        payerFields.replaceChildren();
        addPayer();
        registration.hidden = !quote.student_id;
        field('fundingUnlinked').hidden = Boolean(quote.student_id);
        field('fundingNew').hidden = false;
        field('fundingDetail').hidden = true;
    }

    function clearPanels() {
        selectedCase = null;
        selectedQuote = null;
        field('fundingNew').hidden = true;
        field('fundingDetail').hidden = true;
    }

    async function openQuote(id) {
        clearPanels();
        if (!id) return;
        const result = await request({ quote_id: id });
        if (result.case_id) await openCase(result.case_id);
        else {
            setLocation('quote_id', id);
            showQuote(result.quote);
        }
    }

    function metricList(entries) {
        const list = element('dl', null, 'funding-totals');
        for (const [label, value] of entries) {
            const row = element('div');
            row.append(element('dt', label), element('dd', value));
            list.append(row);
        }
        return list;
    }

    function showEvidence(rows) {
        const totals = { driving: 0, distance: 0 };
        const page = field('fundingEvidence');
        const nodes = rows.map(row => {
            if (row.attendance === 'present' && row.validated_at && Object.hasOwn(totals, row.delivery_mode)) {
                totals[row.delivery_mode] += Number(row.duration_minutes) || 0;
            }
            const card = element('article', null, 'funding-card');
            const mode = row.delivery_mode === 'distance' ? 'À distance' : 'En voiture';
            const status = row.attendance === 'absent' ? 'Absence' : minutesLabel(row.duration_minutes);
            card.append(element('strong', `${formatDate(row.occurred_on)} · ${mode} · ${status}`));
            if (row.activity_label) card.append(element('p', row.activity_label));
            if (row.activity_reference) card.append(element('p', `Preuve · ${row.activity_reference}`));
            if (row.validated_at) card.append(element('p', `Validée le ${formatDate(row.validated_at)}${row.validated_by ? ` par ${row.validated_by}` : ''}`));
            return card;
        });
        page.replaceChildren(...(nodes.length ? nodes : [element('p', 'Aucune séance justifiée pour ce dossier.')]));
        field('fundingEvidenceTotals').replaceWith(Object.assign(metricList([
            ['Conduite réalisée', minutesLabel(totals.driving)],
            ['Activités à distance réalisées', minutesLabel(totals.distance)]
        ]), { id: 'fundingEvidenceTotals' }));
    }

    function renderHistory(title, rows, describe) {
        const disclosure = element('details', null, 'funding-detail-control');
        const list = element('ul', null, 'funding-list');
        list.append(...rows.map(row => element('li', describe(row))));
        disclosure.append(element('summary', title), list);
        return disclosure;
    }

    function renderMutation(label, template, action, bill, transform, success) {
        const disclosure = element('details', null, 'funding-detail-control');
        const form = clone(template);
        let revision = crypto.randomUUID();
        form.addEventListener('input', () => { revision = crypto.randomUUID(); });
        form.addEventListener('submit', event => {
            event.preventDefault();
            const button = event.submitter || form.querySelector('button[type="submit"]');
            void runAction(button, async () => {
                const values = transform(readForm(form));
                await request({}, { action, bill_id: bill.id, request_id: revision, ...values });
                await openCase(bill.case_id || selectedCase.id);
            }, success);
        });
        disclosure.append(element('summary', label), form);
        return disclosure;
    }

    async function download(query) {
        const result = await request(query);
        if (typeof result.pdf !== 'string' || !result.pdf) throw Error('PDF_UNAVAILABLE');
        const bytes = Uint8Array.from(atob(result.pdf), value => value.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        const anchor = element('a');
        anchor.href = url;
        anchor.download = (result.filename || 'document.pdf').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    }

    function showBills({ payers, milestones, bills, status_history: history, payments }) {
        const cards = field('fundingBills');
        const payerById = new Map(payers.map(item => [item.id, item]));
        const billById = new Map(bills.map(item => [item.id, item]));
        const entries = milestones.map(milestone => {
            const bill = billById.get(milestone.id);
            const payer = payerById.get(milestone.payer_id);
            const row = element('article', null, 'funding-card');
            const heading = element('div', null, 'funding-section-head');
            heading.append(element('h3', milestone.label || 'Échéance'),
                element('span', bill?.issue_number ? 'Facture émise' : bill ? 'Brouillon prêt' : milestone.due_on > today() ? 'À venir' : 'Justificatifs à contrôler', `pp-status${bill?.issue_number ? '' : ' pending'}`));
            row.append(heading, element('p', [payer?.name, formatDate(milestone.due_on), money(milestone.amount_cents)].filter(Boolean).join(' · ')),
                element('p', `À justifier · ${minutesLabel(milestone.driving_minutes)} en voiture et ${minutesLabel(milestone.remote_minutes)} à distance`));
            if (!bill) return row;
            const buttons = element('div', null, 'funding-actions');
            for (const [key, label] of Object.entries(documents)) {
                buttons.append(control(label, () => download({ bill_id: bill.id, document: key })));
            }
            row.append(buttons);
            if (!bill.issue_number) {
                row.append(renderMutation('Enregistrer la référence émise dans la comptabilité', 'fundingIssueTemplate', 'record_issue', bill, values => values, 'Référence de facture enregistrée.'));
                return row;
            }
            row.append(element('p', `Facture n° ${bill.issue_number} · Émise le ${formatDate(bill.issued_on)}`));
            row.append(metricList([
                ['Facturé', money(bill.amount_cents)], ['Encaissé', money(bill.collected_cents)],
                ['Reste à recevoir', money(bill.remaining_due_cents)]
            ]));
            row.append(element('p', bill.portal_status ? `Portail · ${portalStatuses[bill.portal_status] || bill.portal_status}` : 'Aucun retour du portail enregistré.'));
            const events = history.filter(item => item.bill_id === bill.id);
            if (events.length) row.append(renderHistory('Historique du portail', events, event =>
                [formatDate(event.reported_on), portalStatuses[event.status] || event.status, event.reference, event.notes].filter(Boolean).join(' · ')));
            row.append(renderMutation('Enregistrer un retour du portail', 'fundingStatusTemplate', 'record_portal_status', bill, values => values, 'Retour du portail enregistré.'));
            const bank = payments.filter(item => item.bill_id === bill.id);
            if (bank.length) row.append(renderHistory('Virements rapprochés', bank, payment =>
                [formatDate(payment.received_on), money(payment.amount_cents), payment.reference].filter(Boolean).join(' · ')));
            if (Number(bill.remaining_due_cents) > 0) {
                row.append(renderMutation('Rapprocher un virement reçu', 'fundingPaymentTemplate', 'record_bank_payment', bill, values => {
                    const amount = cents(values.amount_cents);
                    const bankTotal = values.bank_total_cents ? cents(values.bank_total_cents) : amount;
                    if (!amount || !bankTotal) throw Error('INVALID_AMOUNT');
                    return { ...values, amount_cents: amount, bank_total_cents: bankTotal };
                }, 'Virement rapproché et solde actualisé.'));
            }
            return row;
        });
        cards.replaceChildren(...(entries.length ? entries : [element('p', 'Aucune échéance enregistrée.')]));
    }

    async function openCase(id) {
        const result = await request({ case_id: id });
        selectedCase = result.case;
        if (!selectedCase?.id) throw Error('CASE_NOT_FOUND');
        const { payers = [], milestones = [], bills = [], status_history = [], payments = [], evidence = [] } = result;
        const snapshot = selectedCase.quote_snapshot || {};
        const program = snapshot.trainingProgram || snapshot.training_program;
        selectedQuote = null;
        setLocation('case_id', selectedCase.id);
        caseSelect.value = selectedCase.id;
        quoteSelect.value = '';
        field('fundingNew').hidden = true;
        field('fundingCaseSummary').replaceChildren(element('strong', caseLabel(selectedCase)),
            element('p', [snapshot.offerName, `Période ${formatDate(selectedCase.starts_on)} – ${formatDate(selectedCase.ends_on)}`].filter(Boolean).join(' · ')),
            element('p', `Accord ${selectedCase.agreement_reference} · Signé le ${formatDate(selectedCase.accepted_on)}`),
            ...(program ? [programDetails(program)] : []));
        field('fundingPayerSummary').replaceChildren(...payers.map(payer => {
            const node = element('article', null, 'funding-card');
            node.append(element('strong', `${payer.name} · ${money(payer.commitment_cents)}`),
                element('p', [channels[payer.channel] || payer.channel, payer.identifier, payer.address].filter(Boolean).join(' · ')));
            return node;
        }));
        remoteForm.elements.namedItem('occurred_on').min = selectedCase.starts_on;
        remoteForm.elements.namedItem('occurred_on').max = selectedCase.ends_on < today() ? selectedCase.ends_on : today();
        showEvidence(evidence);
        showBills({ payers, milestones, bills, status_history, payments });
        field('fundingDetail').hidden = false;
    }

    function fileData(file) {
        if (!file?.name || !/\.pdf$/i.test(file.name) || !file.size || file.size > 1_500_000) throw Error('INVALID_AGREEMENT_PDF');
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.addEventListener('load', () => resolve({ name: file.name, base64: String(reader.result).split(',')[1] }));
            reader.addEventListener('error', () => reject(Error('INVALID_AGREEMENT_PDF')));
            reader.readAsDataURL(file);
        });
    }

    function readPayers() {
        const value = (scope, key) => scope.querySelector(`[name="${key}"]`).value.trim();
        return [...payerFields.children].map(payer => ({
            id: payer.dataset.id,
            name: value(payer, 'name'),
            address: value(payer, 'address'),
            identifier: value(payer, 'identifier'),
            channel: value(payer, 'channel'),
            commitment_cents: cents(value(payer, 'commitment_cents')),
            milestones: [...payer.querySelectorAll('.funding-milestone')].map(milestone => ({
                id: milestone.dataset.id,
                label: value(milestone, 'label'),
                due_on: value(milestone, 'due_on'),
                amount_cents: cents(value(milestone, 'amount_cents')),
                driving_minutes: Number(value(milestone, 'driving_minutes')),
                remote_minutes: Number(value(milestone, 'remote_minutes'))
            }))
        }));
    }

    async function select(action) {
        if (saving || reading) return;
        reading = true;
        caseSelect.disabled = true;
        quoteSelect.disabled = true;
        try {
            showFeedback('Chargement…');
            await action();
            showFeedback('');
        } catch (error) {
            showFeedback(errorMessage(error), true);
        } finally {
            caseSelect.disabled = false;
            quoteSelect.disabled = false;
            reading = false;
        }
    }

    caseSelect.addEventListener('change', () => void select(async () => {
        clearPanels();
        quoteSelect.value = '';
        if (caseSelect.value) await openCase(caseSelect.value);
        else setLocation();
    }));
    quoteSelect.addEventListener('change', () => void select(async () => {
        caseSelect.value = '';
        if (!quoteSelect.value) setLocation();
        await openQuote(quoteSelect.value);
    }));
    reload.addEventListener('click', () => void select(async () => {
        const currentCase = selectedCase?.id;
        const currentQuote = selectedQuote?.id;
        await loadPicker();
        if (currentCase) await openCase(currentCase);
        else if (currentQuote) quoteSelect.value = currentQuote;
    }));
    field('fundingAddPayer').addEventListener('click', () => addPayer().querySelector('[name="name"]').focus());
    payerFields.addEventListener('input', updateCoverage);
    payerFields.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button) return;
        const payer = button.closest('.funding-payer');
        if (button.hasAttribute('data-add-milestone')) addMilestone(payer).querySelector('[name="label"]').focus();
        if (button.hasAttribute('data-remove-milestone')) button.closest('.funding-milestone').remove();
        if (button.hasAttribute('data-remove-payer')) payer.remove();
        renumberPayers();
        updateCoverage();
    });

    registration.addEventListener('submit', event => {
        event.preventDefault();
        if (!selectedQuote?.student_id) return;
        const quoteId = selectedQuote.id;
        void runAction(event.submitter, async () => {
            const { agreement, ...values } = readForm(registration);
            const payers = readPayers();
            if (payers.some(payer => !payer.commitment_cents || payer.milestones.some(item => !item.amount_cents))) {
                throw Error('INVALID_AMOUNT');
            }
            const result = await request({}, {
                action: 'create_case', id: requestId, quote_request_id: quoteId,
                ...values, agreement_document: await fileData(agreement), payers
            });
            if (!result.case?.id) throw Error('CASE_NOT_CONFIRMED');
            await loadPicker();
            await openCase(result.case.id);
        }, 'Le dossier de financement est ouvert.');
    });
    remoteForm.addEventListener('submit', event => {
        event.preventDefault();
        if (!selectedCase) return;
        const id = selectedCase.id;
        void runAction(event.submitter, async () => {
            const values = readForm(remoteForm);
            await request({}, { ...values, case_id: id, delivery_mode: 'distance', duration_minutes: Number(values.duration_minutes) }, evidenceEndpoint);
            remoteForm.reset();
            await openCase(id);
        }, 'Activité à distance validée.');
    });
    field('fundingAgreementPdf').addEventListener('click', event => {
        if (selectedCase) void runAction(event.currentTarget, () => download({ case_id: selectedCase.id, document: 'agreement' }));
    });
    void select(async () => {
        const user = await window.pageAuthGuard?.requireInitialRole?.('admin');
        if (user?.role !== 'admin') throw Error('AUTH_REQUIRED');
        token = window.authSession?.getToken?.();
        await loadPicker();
        const requested = new URLSearchParams(window.location.search);
        if (requested.has('case_id')) await openCase(requested.get('case_id'));
        else if (requested.has('quote_id')) {
            quoteSelect.value = requested.get('quote_id');
            await openQuote(requested.get('quote_id'));
        }
    });
})();

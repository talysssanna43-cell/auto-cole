(() => {
    'use strict';

    const endpoint = '/.netlify/functions/admin-organization-invoices';
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const currency = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
    const dates = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'medium' });
    let panel, list, status, refresh, dialog, dialogBody, dialogFeedback, close;
    let sessionToken = '';
    let mounted;
    let opening = false;
    let submitting = false;

    const node = (tag, text, className) => {
        const element = document.createElement(tag);
        if (text != null) element.textContent = text;
        if (className) element.className = className;
        return element;
    };
    const euros = cents => Number.isSafeInteger(cents) ? currency.format(cents / 100) : 'À vérifier';
    function date(value) {
        if (!value) return '';
        const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
        return Number.isFinite(+parsed) ? dates.format(parsed) : '';
    }
    function feedback(target, message, error = false) {
        target.textContent = message;
        target.hidden = !message;
        target.classList.toggle('org-invoice-feedback-error', error);
    }
    function button(label, action, primary = false) {
        const item = node('button', label, `org-invoice-button${primary ? ' org-invoice-button-primary' : ''}`);
        item.type = 'button';
        item.addEventListener('click', action);
        return item;
    }
    function errorMessage(error) {
        if (error.message === 'AUTH_REQUIRED') return 'Reconnecte-toi avec un compte administrateur pour consulter les factures.';
        if (/MIGRATION_REQUIRED|NOT_INSTALLED/.test(error.message)) return 'La facturation des organismes sera disponible après la mise à jour de la base.';
        if (/QUOTE_NOT_APPROVED|QUOTE_NOT_FIRM|QUOTE_NOT_ACCEPTED|QUOTE_EXPIRED/.test(error.message)) return 'Ce devis doit être ferme, validé et accepté avant l’émission de sa facture.';
        if (/INVALID_|REQUIRED|MISSING_/.test(error.message)) return 'Vérifie les informations de facturation, les dates et la référence de commande.';
        if (/ALREADY_INVOICED/.test(error.message)) return 'Une facture existe déjà pour ce devis. Actualise la liste pour la télécharger.';
        if (/IDEMPOTENCY|REQUEST_CONFLICT/.test(error.message)) return 'Cette demande a déjà été présentée avec d’autres informations. Actualise les factures avant de poursuivre.';
        return 'L’opération n’a pas été confirmée. Tes saisies sont conservées ; tu peux réessayer avec la même demande.';
    }
    async function authorize() {
        const user = await window.authSession?.requirePageRole?.('admin');
        if (!user || user.role !== 'admin') throw Error('AUTH_REQUIRED');
        const token = window.authSession?.getToken?.();
        if (!token) throw Error('AUTH_REQUIRED');
        sessionToken = token;
    }
    async function request(query = {}, body) {
        if (!sessionToken || window.authSession?.getToken?.() !== sessionToken) throw Error('AUTH_REQUIRED');
        const params = new URLSearchParams(query);
        const response = await fetch(`${endpoint}${params.size ? `?${params}` : ''}`, {
            method: body ? 'POST' : 'GET', cache: 'no-store',
            headers: { Authorization: `Bearer ${sessionToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        const payload = await response.json().catch(() => ({}));
        if (window.authSession?.getToken?.() !== sessionToken || [401, 403].includes(response.status)) throw Error('AUTH_REQUIRED');
        if (!response.ok || !payload.ok) throw Error(payload.error || 'INVOICES_UNAVAILABLE');
        return payload;
    }
    function invoiceEntry(invoice) {
        const item = node('article', null, 'org-invoice-entry');
        const content = node('div', null, 'org-invoice-entry-content');
        const source = invoice.issuance_snapshot || invoice;
        content.append(node('strong', invoice.invoice_number || source.invoice_number || 'Facture'),
            node('span', source.billing_client?.name || invoice.organization_name || 'Organisme'),
            node('small', [date(invoice.issued_at || source.issued_at), source.due_date ? `Échéance : ${date(source.due_date)}` : ''].filter(Boolean).join(' · ')));
        content.append(node('span', euros(invoice.total_ttc_cents ?? source.total_ttc_cents ?? source.amount_cents), 'org-invoice-entry-total'));
        const paymentStatus = invoice.payment_status || source.payment_status;
        const label = paymentStatus === 'paid' ? 'Réglée' : paymentStatus === 'partially_paid' ? 'Paiement partiel' : 'À payer';
        content.append(node('span', label, `org-invoice-badge org-invoice-badge-${paymentStatus === 'paid' ? 'paid' : 'unpaid'}`));
        const download = button('Télécharger le PDF', () => void downloadInvoice(invoice.id, invoice.invoice_number, download));
        item.append(content, download);
        return item;
    }
    async function refreshList() {
        if (!list) return;
        refresh.disabled = true;
        feedback(status, 'Chargement des factures…');
        try {
            const result = await request();
            list.replaceChildren(...(result.invoices || []).map(invoiceEntry));
            feedback(status, result.invoices?.length ? '' : 'Aucune facture d’organisme émise. Prépare une facture depuis un devis ferme validé.');
        } catch (error) {
            feedback(status, errorMessage(error), true);
        } finally {
            refresh.disabled = false;
        }
    }
    async function downloadInvoice(id, reference, trigger) {
        if (!uuid.test(id || '')) return;
        if (trigger) trigger.disabled = true;
        try {
            const result = await request({ invoice_id: id });
            const encoded = result.pdf || result.pdfBase64;
            if (typeof encoded !== 'string' || !encoded) throw Error('PDF_UNAVAILABLE');
            const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
            const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
            const link = node('a');
            link.href = url;
            link.download = `${String(reference || result.invoice_number || 'facture').replace(/[^a-z0-9_-]/gi, '_')}.pdf`;
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            feedback(dialog?.open ? dialogFeedback : status, errorMessage(error), true);
        } finally {
            if (trigger) trigger.disabled = false;
        }
    }
    function createDialog() {
        if (dialog) return;
        dialog = node('dialog', null, 'org-invoice-dialog');
        dialog.setAttribute('aria-labelledby', 'organizationInvoiceDialogTitle');
        const heading = node('div', null, 'org-invoice-heading');
        const title = node('h2', 'Préparer la facture');
        title.id = 'organizationInvoiceDialogTitle';
        close = button('Fermer', () => { if (!submitting) dialog.close(); });
        heading.append(title, close);
        dialogBody = node('div');
        dialogFeedback = node('p', '', 'org-invoice-feedback');
        dialogFeedback.setAttribute('role', 'status');
        dialog.append(heading, dialogBody, dialogFeedback);
        dialog.addEventListener('cancel', event => { if (submitting) event.preventDefault(); });
        document.body.append(dialog);
    }
    function field(container, name, label, value, { required = false, type = 'text', wide = false, max = 250, multiline = false } = {}) {
        const wrapper = node('label', label, wide ? 'org-invoice-wide' : '');
        const input = node(multiline ? 'textarea' : 'input');
        input.name = name;
        if (!multiline) input.type = type;
        input.required = required;
        input.maxLength = max;
        input.value = value || '';
        wrapper.append(input);
        container.append(wrapper);
        return input;
    }
    function existingInvoice(invoice) {
        dialogBody.replaceChildren(node('p', 'Une facture a déjà été émise pour ce devis.', 'org-invoice-help'));
        const download = button('Télécharger la facture', () => void downloadInvoice(invoice.id, invoice.invoice_number, download), true);
        dialogBody.append(download);
    }
    function renderForm(data, quoteId) {
        if (data.invoice) { existingInvoice(data.invoice); return; }
        const quote = data.quote || {};
        const billing = data.billing_client || quote.billing_client || {};
        const terms = data.terms || {};
        const form = node('form');
        form.autocomplete = 'off';
        const summary = node('div', null, 'org-invoice-summary');
        summary.append(node('p', `Devis ${quote.reference || ''}`), node('p', quote.pack_label || quote.description || ''),
            node('p', `Total du devis : ${euros(quote.amount_cents ?? quote.total_ttc_cents)}`, 'org-invoice-summary-total'));
        form.append(summary, node('h3', 'Organisme facturé'));
        const identity = node('div', null, 'org-invoice-fields');
        const fields = {};
        const add = (group, name, label, value, options) => { fields[name] = field(group, name, label, value, options); };
        add(identity, 'billing_name', 'Raison sociale du devis', billing.name, { required: true, wide: true });
        fields.billing_name.readOnly = true;
        add(identity, 'contact_name', 'Contact (facultatif)', billing.contact_name);
        add(identity, 'billing_email', 'E-mail de facturation (facultatif)', billing.email, { type: 'email' });
        add(identity, 'billing_address', 'Adresse de facturation du devis', billing.address, { required: true, wide: true, max: 500 });
        fields.billing_address.readOnly = true;
        add(identity, 'billing_postal_code', 'Code postal (si absent de l’adresse)', billing.postal_code, { max: 12 });
        add(identity, 'billing_city', 'Ville (si absente de l’adresse)', billing.city);
        add(identity, 'billing_siren', 'SIREN, si applicable', billing.siren, { max: 11 });
        fields.billing_siren.inputMode = 'numeric';
        add(identity, 'billing_vat_number', 'Numéro de TVA (si applicable)', billing.vat_number, { max: 50 });
        form.append(identity, node('h3', 'Commande et prestation'));
        const order = node('div', null, 'org-invoice-fields');
        add(order, 'purchase_order_number', 'Bon de commande (facultatif)', quote.purchase_order_number, { max: 100 });
        add(order, 'accepted_on', 'Date d’acceptation ou de commande', '', { required: true, type: 'date' });
        add(order, 'acceptance_reference', 'Preuve d’acceptation ou de commande', '', { required: true, wide: true, max: 500 });
        add(order, 'service_date', 'Date de fin de la prestation', '', { required: true, type: 'date' });
        add(order, 'due_date', 'Date d’échéance du règlement', '', { required: true, type: 'date' });
        form.append(order, node('h3', 'Conditions de règlement'));
        const conditions = node('div', null, 'org-invoice-fields');
        add(conditions, 'payment_terms', 'Conditions de paiement', terms.payment_terms, { required: true, wide: true, multiline: true, max: 1000 });
        add(conditions, 'discount_terms', 'Escompte', terms.discount_terms, { required: true, wide: true, multiline: true, max: 500 });
        add(conditions, 'late_payment_terms', 'Pénalités de retard et frais de recouvrement', terms.late_payment_terms, { required: true, wide: true, multiline: true, max: 1000 });
        form.append(conditions, node('p', 'Vérifie les informations avant d’émettre la facture définitive.', 'org-invoice-help'));
        const actions = node('div', null, 'org-invoice-actions');
        const submit = button('Émettre la facture', () => {}, true);
        submit.type = 'submit';
        actions.append(submit);
        form.append(actions);
        const requestId = window.crypto?.randomUUID?.();
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (submitting || !form.reportValidity() || !uuid.test(requestId || '')) return;
            const values = Object.fromEntries(Object.entries(fields).map(([name, input]) => [name, input.value.trim()]));
            const payload = {
                action: 'issue', quote_id: quoteId, request_id: requestId,
                billing_client: { type: 'business', name: values.billing_name, contact_name: values.contact_name,
                    email: values.billing_email, address: values.billing_address, postal_code: values.billing_postal_code,
                    city: values.billing_city, siren: values.billing_siren, vat_number: values.billing_vat_number },
                purchase_order_number: values.purchase_order_number, accepted_on: values.accepted_on,
                acceptance_reference: values.acceptance_reference, service_date: values.service_date,
                due_date: values.due_date, payment_terms: values.payment_terms,
                discount_terms: values.discount_terms, late_payment_terms: values.late_payment_terms
            };
            submitting = true;
            submit.disabled = close.disabled = true;
            for (const input of Object.values(fields)) input.disabled = true;
            feedback(dialogFeedback, 'Émission de la facture…');
            try {
                const result = await request({}, payload);
                if (!result.invoice?.id) throw Error('INVOICE_NOT_CONFIRMED');
                existingInvoice(result.invoice);
                feedback(dialogFeedback, `Facture ${result.invoice.invoice_number || ''} émise. Le règlement reste à recevoir.`);
                void refreshList();
            } catch (error) {
                feedback(dialogFeedback, errorMessage(error), true);
            } finally {
                submitting = false;
                submit.disabled = close.disabled = false;
                for (const input of Object.values(fields)) input.disabled = false;
            }
        });
        dialogBody.replaceChildren(form);
    }
    async function open(quoteOrId) {
        const id = typeof quoteOrId === 'string' ? quoteOrId : quoteOrId?.id;
        if (!uuid.test(id || '') || opening || submitting) return;
        opening = true;
        try {
            await authorize();
            createDialog();
            dialogBody.replaceChildren();
            feedback(dialogFeedback, 'Chargement du devis validé…');
            if (!dialog.open) dialog.showModal();
            const result = await request({ quote_id: id });
            renderForm(result, id);
            feedback(dialogFeedback, '');
        } catch (error) {
            if (dialog) feedback(dialogFeedback, errorMessage(error), true);
            else if (status) feedback(status, errorMessage(error), true);
        } finally {
            opening = false;
        }
    }
    async function mount(element) {
        if (!element || mounted) return mounted;
        mounted = (async () => {
            element.hidden = true;
            try { await authorize(); } catch { return; }
            panel = node('section', null, 'org-invoices-panel');
            panel.setAttribute('aria-label', 'Factures des organismes');
            const heading = node('div', null, 'org-invoice-heading');
            const title = node('div');
            title.append(node('h2', 'Factures des organismes'), node('p', 'Les factures sont préparées depuis les devis fermes validés.'));
            refresh = button('Actualiser', () => void refreshList());
            const actions = node('div', null, 'funding-actions');
            const fundingLink = node('a', 'Suivi des financeurs', 'funding-quote-link');
            fundingLink.href = '/admin-suivi-financeurs.html';
            actions.append(fundingLink, refresh);
            heading.append(title, actions);
            list = node('div', null, 'org-invoice-list');
            status = node('p', '', 'org-invoice-feedback');
            status.setAttribute('role', 'status');
            panel.append(heading, list, status);
            element.replaceChildren(panel);
            element.hidden = false;
            await refreshList();
        })();
        return mounted;
    }
    document.addEventListener('click', event => {
        const trigger = event.target.closest?.('[data-organization-invoice-quote]');
        if (!trigger) return;
        event.preventDefault();
        void open(trigger.dataset.organizationInvoiceQuote);
    });
    window.BreteuilOrganizationInvoices = Object.freeze({ mount, open, refresh: refreshList });
    void mount(document.getElementById('organizationInvoicesMount'));
})();

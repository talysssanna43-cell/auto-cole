(function () {
    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const euro = cents => new Intl.NumberFormat('fr-FR', {style:'currency',currency:'EUR'}).format(Number(cents || 0)/100);
    async function api(path, email) {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('Reconnecte-toi pour consulter les factures.');
        const url = '/.netlify/functions/' + path + (email ? (path.includes('?') ? '&' : '?') + 'email=' + encodeURIComponent(email) : '');
        const response = await fetch(url, {headers:{Authorization:'Bearer '+token},cache:'no-store'})
            .catch(()=>{throw new Error('La connexion a été interrompue. Réessaie dans quelques instants.');});
        const data = await response.json().catch(()=>({ok:false}));
        if (!response.ok || !data.ok) throw new Error('Les factures sont indisponibles. Réessaie dans quelques instants.');
        return data;
    }
    async function download(id, button, email) {
        if (button?.disabled) return;
        const label = button?.textContent;
        if (button) {button.disabled=true;button.textContent='Téléchargement…';}
        try {
            const data = await api('student-invoice-pdf?id='+encodeURIComponent(id), email);
            if (!data.pdfBase64) throw new Error('PDF indisponible.');
            const bytes=Uint8Array.from(atob(data.pdfBase64),c=>c.charCodeAt(0));
            const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
            const link=document.createElement('a');link.href=url;link.download=data.fileName;document.body.appendChild(link);link.click();link.remove();
            setTimeout(()=>URL.revokeObjectURL(url),30000);
        } catch(error) { window.alert(error.message); }
        finally {if(button){button.disabled=false;button.textContent=label;}}
    }
    function card(invoice) {
        const amendment = invoice.invoice_kind === 'pack_amendment';
        const classicBalance = invoice.invoice_kind === 'classic_switch_balance';
        const classicReview = classicBalance && invoice.issuance_snapshot?.classic_switch?.review_required === true;
        const amountLabel = classicReview ? 'Versement encaissé' : classicBalance ? 'Solde réglé' : amendment ? 'Complément réglé' : 'Montant réglé';
        const date = new Date(invoice.payment_date || invoice.created_at).toLocaleDateString('fr-FR');
        return `<article class="pack-invoice-card"><span class="${invoice.payment_evidence_required?'pack-invoice-unverified':'pack-invoice-paid'}">${invoice.payment_evidence_required?'Règlement à confirmer':'Payé'}</span><h3>${esc(invoice.display_description || invoice.description || invoice.forfait || 'Facture')}</h3>
            ${invoice.lesson_duration_label ? `<p>${esc(invoice.lesson_duration_label)}</p>` : ''}
            <p>${esc(date)} · ${esc(invoice.invoice_number || '')}</p>
            ${amendment ? `<dl><div><dt>Prix du nouveau pack</dt><dd>${euro(invoice.pack_total_cents)}</dd></div><div><dt>Déjà réglé</dt><dd>${euro(invoice.prior_paid_cents)}</dd></div></dl>` : ''}
            ${classicReview ? '<p>Décompte du forfait en cours de vérification.</p>' : ''}
            <div class="pack-invoice-bottom"><div><small>${amountLabel}</small><strong>${euro(Math.round(Number(invoice.amount)*100))}</strong></div>
            <button type="button" data-invoice-download="${esc(invoice.id)}">Télécharger le PDF</button></div></article>`;
    }
    function classicSettlement(settlement) {
        const { total_cents, prior_paid_cents, balance_paid_cents, paid_cents, remaining_cents } = settlement;
        if (![total_cents, prior_paid_cents, balance_paid_cents, paid_cents, remaining_cents]
            .every(value => Number.isSafeInteger(value) && value >= 0)
            || prior_paid_cents + balance_paid_cents !== paid_cents || paid_cents + remaining_cents !== total_cents) return '';
        const invoices = Array.isArray(settlement.prior_invoices) ? settlement.prior_invoices : [];
        return `<article class="pack-invoice-card pack-invoice-settlement">
            <h3>Décompte de la formation classique</h3>
            <p>Contrat ${esc(settlement.new_contract_reference)} · contrat d’origine ${esc(settlement.original_contract_reference)}</p>
            <dl>
                <div><dt>Prix du forfait</dt><dd>${euro(total_cents)}</dd></div>
                <div><dt>Déjà réglé sur le contrat d’origine</dt><dd>${euro(prior_paid_cents)}</dd></div>
                <div><dt>Solde réglé sur le nouveau contrat</dt><dd>${euro(balance_paid_cents)}</dd></div>
                <div><dt>Total encaissé</dt><dd>${euro(paid_cents)}</dd></div>
                <div><dt>Reste à payer</dt><dd>${euro(remaining_cents)}</dd></div>
            </dl>
            ${invoices.length ? `<p>Factures d’origine · ${invoices.map(invoice => esc(invoice.invoice_number)).join(', ')}</p>` : ''}
            ${settlement.balance_invoice_number ? `<p>Facture de solde · ${esc(settlement.balance_invoice_number)}</p>` : ''}
        </article>`;
    }
    function render(container, data, email) {
        const invoices = data.invoices || []; const archive = data.archived_invoices || [];
        const settlements = (data.classic_contract_settlements || []).map(classicSettlement).join('');
        container.innerHTML=(settlements ? `<div class="pack-invoice-settlements">${settlements}</div>` : '')
            +(data.classic_reconciliation_unavailable ? '<p>Le décompte de formation classique est momentanément indisponible.</p>' : '')
            +(invoices.length ? `<div class="pack-invoice-grid">${invoices.map(card).join('')}</div>` : '<p>Aucune facture disponible pour le moment.</p>')
            +(archive.length ? `<details class="pack-invoice-history"><summary>Historique avant changement de pack (${archive.length})</summary><p>Les factures d’origine sont conservées et téléchargeables.</p><div class="pack-invoice-grid">${archive.map(card).join('')}</div></details>` : '');
        for(const button of container.querySelectorAll('[data-invoice-download]')) button.onclick=()=>download(button.dataset.invoiceDownload,button,email);
    }
    async function load(container, email) {
        container.textContent='Chargement des factures…';
        try {render(container,await api('student-invoices',email),email);return true;}
        catch(error){container.textContent=error.message;return false;}
    }
    window.packInvoices={render,load,download};
    window.openStudentPackInvoices=async function(email) {
        let modal=document.getElementById('studentPackInvoicesModal');
        if(!modal){modal=document.createElement('div');modal.id='studentPackInvoicesModal';modal.className='student-details-modal';document.body.appendChild(modal);}
        modal.innerHTML='<div class="student-details-content pack-invoice-dialog" role="dialog" aria-modal="true" aria-labelledby="packInvoicesTitle"><header><h2 id="packInvoicesTitle">Factures de l’élève</h2><button type="button" data-close>Fermer</button></header><div data-invoices></div></div>';
        modal.style.display='flex';modal.classList.add('active');modal.querySelector('[data-close]').onclick=()=>{modal.style.display='none';};
        await load(modal.querySelector('[data-invoices]'),email);
    };
    function wrapProfile() {
        const original=window.displayStudentDetails;
        if(typeof original!=='function'||original.__packInvoicesWrapped) return;
        const wrapped=async function(student) {
            await original.apply(this,arguments);
            const body=document.getElementById('studentDetailsBody');
            if(!body||!student?.email) return;
            body.querySelector('[data-pack-invoices]')?.remove();
            const button=document.createElement('button');button.type='button';button.dataset.packInvoices='';button.className='pack-invoices-profile-button';button.textContent='Factures et téléchargements';
            button.onclick=()=>window.openStudentPackInvoices(student.email);body.prepend(button);
        };
        wrapped.__packInvoicesWrapped=true;window.displayStudentDetails=wrapped;
    }
    if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',wrapProfile,{once:true}); else wrapProfile();
})();

const accountingState = {
    month: new Date(),
    data: null,
    loadSequence: 0,
    planning: null,
    planningLoadSequence: 0,
    planningMessage: 'Chargement du planning…',
    charts: {},
    selectedInvoiceIndexes: new Set(),
    manualPackReceipts: [],
    expenseVehicles: [],
    expenseReceipt: null,
    fixedExpense: null,
    expenseSaving: false
};

const detailConfig = {
    encaissements: { title: 'Détail des encaissements', subtitle: 'Les échéances Stripe figurent à la date du débit enregistré.', formula: 'Total des montants encaissés enregistrés sur le mois.', total: 'encaissements' },
    decaissements: { title: 'Détail des décaissements', subtitle: 'Charges fixes du mois, dont les salaires et charges des moniteurs renseignés dans Postes.', formula: 'Charges fixes + charges variables + bonus.', total: 'decaissements' },
    soldeTresorerieDisponible: { title: 'Détail du flux net du mois', subtitle: 'Encaissements moins décaissements du mois.', formula: 'Flux net = encaissements − décaissements.', total: 'soldeTresorerieDisponible' },
    variationTresorerie: { title: 'Variation de tresorerie', subtitle: 'Comparaison entre le solde du mois courant et celui du mois precedent.', formula: 'Variation = solde du mois courant - solde du mois precedent.', total: 'variationTresorerie' },
    creditTvaEstime: { title: 'Credit TVA estime', subtitle: 'TVA deductible moins TVA collectee sur le mois.', formula: 'Credit TVA = TVA deductible sur charges eligibles - TVA collectee sur les ventes.', total: 'creditTvaEstime' },
    valeurAjoutee: { title: 'Valeur ajoutee', subtitle: 'Encaissements moins charges externes estimees.', formula: 'Valeur ajoutee = encaissements - charges externes.', total: 'valeurAjoutee' },
    ebe: { title: "EBE (Excédent brut d’exploitation)", subtitle: 'La valeur ajoutée diminue des salaires chargés, des bonus et des taxes.', formula: 'EBE = valeur ajoutée − salaires chargés − bonus − taxes.', total: 'ebe' },
    dettePedagogique: { title: 'Dette pedagogique', subtitle: 'Heures et cours vendus mais pas encore realises. Les cours nouveaux valent 45 min et ne sont pas additionnes aux heures.', formula: 'Valeur = reste a realiser x prix moyen paye par unite.', total: 'debtValue' },
};

function monthStart(date) {
    const d = new Date(date);
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
}

function addMonths(date, count) {
    const d = new Date(date);
    d.setMonth(d.getMonth() + count);
    return d;
}

function formatEuro(value, maximumFractionDigits = 0) {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits }).format(Number(value || 0));
}

function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleDateString('fr-FR');
}

function accountingIndex(item) {
    const ratio = Number(item.ratio || 0);
    const value = Number(item.value || 0);
    if (item.label.includes('Valeur')) {
        if (ratio > 40) return { status: 'ok', label: 'Bon signe', rule: 'VA > 40%' };
        if (ratio < 30) return { status: 'danger', label: 'Mauvais signe', rule: 'VA < 30%' };
        return { status: 'warning', label: 'Zone moyenne', rule: '30% <= VA <= 40%' };
    }
    if (item.label.includes('EBE')) {
        return ratio > 8
            ? { status: 'ok', label: 'Bon signe', rule: 'EBE > 8%' }
            : { status: 'danger', label: 'Mauvais signe', rule: 'EBE <= 8%' };
    }
    if (item.label.includes('exploitation')) {
        return value > 0
            ? { status: 'ok', label: 'Bon signe', rule: 'RE > 0' }
            : { status: 'danger', label: 'Mauvais signe', rule: 'RE <= 0' };
    }
    if (item.label.includes('net')) {
        if (ratio > 2 && ratio < 5) return { status: 'ok', label: 'Bon signe', rule: '2% < RN < 5%' };
        if (ratio < 1) return { status: 'danger', label: 'Mauvais signe', rule: 'RN < 1%' };
        return { status: 'warning', label: 'Zone moyenne', rule: 'RN hors zone cible' };
    }
    return value >= 0
        ? { status: 'ok', label: 'Solde positif', rule: 'Solde >= 0' }
        : { status: 'danger', label: 'Solde negatif', rule: 'Solde < 0' };
}

function setText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
}

function setFeedback(text, type = '') {
    const element = document.getElementById('accountingFeedback');
    if (!element) return;
    element.textContent = text || '';
    element.className = `feedback ${type}`;
}

function setExpenseFeedback(text, type = '') {
    const element = document.getElementById('expenseFormFeedback');
    if (!element) return;
    element.textContent = text || '';
    element.className = `expense-feedback ${type}`;
}

async function fetchAccountingData(params) {
    const token = window.authSession?.getToken();
    if (!token) throw new Error('AUTH_REQUIRED');
    const response = await fetch(`/.netlify/functions/admin-accounting-data?${new URLSearchParams(params)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store'
    });
    const payload = await response.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
    if (!response.ok || !payload.ok) throw new Error(payload.error || 'ACCOUNTING_LOAD_FAILED');
    return payload;
}

async function postAccountingExpense(data) {
    const token = window.authSession?.getToken();
    if (!token) throw new Error('AUTH_REQUIRED');
    const response = await fetch('/.netlify/functions/admin-accounting-expense', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(data)
    });
    const payload = await response.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
    if (!response.ok || !payload.ok) throw new Error(payload.error || 'ACCOUNTING_EXPENSE_FAILED');
    return payload;
}

async function requestFixedExpenses(month, data) {
    const token = window.authSession?.getToken();
    if (!token) throw new Error('AUTH_REQUIRED');
    const path = '/.netlify/functions/admin-accounting-fixed-expenses';
    const headers = { Authorization: `Bearer ${token}` };
    if (data) headers['Content-Type'] = 'application/json';
    const response = await fetch(data ? path : `${path}?month=${encodeURIComponent(month)}`, {
        headers, cache: 'no-store', ...(data ? { method: 'POST', body: JSON.stringify(data) } : {})
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok !== true) {
        const error = new Error(result.error || 'FIXED_EXPENSES_UNAVAILABLE');
        error.status = response.status;
        throw error;
    }
    return result;
}

async function requestManualPackReceipts(data) {
    const token = window.authSession?.getToken();
    if (!token) throw new Error('AUTH_REQUIRED');
    const headers = { Authorization: `Bearer ${token}` };
    if (data) headers['Content-Type'] = 'application/json';
    const response = await fetch('/.netlify/functions/admin-pack-payment-receipts', {
        headers, cache: 'no-store', ...(data ? { method: 'POST', body: JSON.stringify(data) } : {})
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.ok !== true) throw new Error(payload.error || 'PACK_PAYMENT_RECEIPTS_UNAVAILABLE');
    return payload;
}

function updateManualPackReceiptTotals() {
    const reminders = accountingState.manualPackReceipts;
    document.getElementById('manualPackReceiptsDetails').hidden = !reminders.length;
    setText('manualPackReceiptsCount', reminders.length.toLocaleString('fr-FR'));
    setText('manualPackReceiptsAmount', formatEuro(reminders.reduce((sum, reminder) => sum + Number(reminder.amount_cents), 0) / 100, 2));
}

function manualPackReceiptRow(reminder) {
    const installment = reminder.kind === 'installment';
    const cash = installment && reminder.payment_method === 'cash';
    const amountLabel = formatEuro(reminder.amount_cents / 100, 2);
    const row = document.createElement('tr');
    const student = row.appendChild(document.createElement('td'));
    student.appendChild(document.createElement('strong')).textContent = reminder.student_name || reminder.user_email;
    student.appendChild(document.createElement('br'));
    student.appendChild(document.createElement('small')).textContent = reminder.pack_label;
    if (installment) student.appendChild(document.createElement('small')).textContent = 'Deuxième paiement';
    const date = installment ? `Échéance le ${formatDate(reminder.second_due_on + 'T12:00:00')}` : formatDate(reminder.created_at);
    const paymentMethod = cash ? 'Espèces' : reminder.payment_method === 'cheque' ? 'Chèque' : 'Virement';
    for (const value of [date, paymentMethod, amountLabel]) {
        row.appendChild(document.createElement('td')).textContent = value;
    }
    const action = row.appendChild(document.createElement('td'));
    if (cash) {
        const status = action.appendChild(document.createElement('span'));
        status.className = 'pack-receipt-status unreceived';
        status.textContent = 'En retard · Séances suspendues';
        const note = action.appendChild(document.createElement('small'));
        note.textContent = 'Recherche l’élève dans le planning pour enregistrer son règlement sur sa fiche.';
        const link = action.appendChild(document.createElement('a'));
        link.className = 'action-btn secondary';
        link.href = 'admin-planning.html#studentSearchInput';
        link.textContent = 'Rechercher l’élève';
        return row;
    }
    action.innerHTML = `${installment ? '<span class="pack-receipt-status" data-installment-status role="status"></span><button type="button" class="action-btn secondary pack-receipt-mark" data-mark-not-received title="Suspendre les séances en attendant le deuxième paiement">Non reçu</button>' : ''}
        <details class="pack-receipt-action"><summary>${installment ? 'Reçu' : 'Confirmer l’encaissement'}</summary>
        <form class="pack-receipt-form">
            <label>Date d’encaissement<input name="paid_on" type="date" required></label>
            <label>Référence du règlement<input name="reference" type="text" minlength="3" maxlength="200" required></label>
            <button type="submit" class="action-btn"></button>
            <span data-receipt-feedback role="status"></span>
        </form></details>`;
    const form = action.querySelector('form');
    const dateInput = form.querySelector('[name="paid_on"]');
    dateInput.value = dateInput.max = currentParisDate();
    if (installment) dateInput.min = reminder.first_paid_on;
    const submit = form.querySelector('button');
    submit.textContent = `Confirmer l’encaissement de ${amountLabel}`;
    const feedback = form.querySelector('[data-receipt-feedback]');
    const mark = action.querySelector('[data-mark-not-received]');
    if (mark) {
        const installmentStatus = action.querySelector('[data-installment-status]');
        const transfer = reminder.payment_method === 'virement';
        if (transfer) {
            const note = document.createElement('small');
            note.textContent = 'Si le virement est marqué « Non reçu » à 24 h ou moins d’une séance, celle-ci est annulée et le créneau libéré.';
            action.insertBefore(note, mark);
        }
        const updateInstallmentStatus = () => {
            const notReceived = Boolean(reminder.second_not_received_at);
            installmentStatus.textContent = notReceived ? 'Non reçu · Séances suspendues' : 'À vérifier';
            installmentStatus.classList.toggle('unreceived', notReceived);
            mark.hidden = notReceived;
        };
        updateInstallmentStatus();
        mark.addEventListener('click', async () => {
            if (mark.disabled || mark.hidden) return;
            mark.disabled = submit.disabled = true;
            installmentStatus.textContent = 'Enregistrement…';
            try {
                const result = await requestManualPackReceipts({
                    kind: 'installment', action: 'not_received', id: reminder.id, confirmed: true
                });
                reminder.second_not_received_at = result.second_not_received_at;
                updateInstallmentStatus();
            } catch (error) {
                installmentStatus.textContent = error.message === 'CASH_INSTALLMENT_ALREADY_PAID'
                    ? 'Ce paiement a déjà été confirmé. Actualise la page.'
                    : 'Le statut n’a pas pu être enregistré. Réessaie.';
            } finally {
                mark.disabled = submit.disabled = false;
                if (mark.hidden) action.querySelector('summary').focus();
            }
        });
    }
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled) return;
        const reference = form.querySelector('[name="reference"]').value.trim();
        if (reference.length < 3) {
            feedback.textContent = 'Saisis la référence figurant sur le règlement.';
            return;
        }
        submit.disabled = true;
        if (mark) mark.disabled = true;
        feedback.textContent = 'Enregistrement…';
        try {
            const receipt = { id: reminder.id, paid_on: dateInput.value, reference, confirmed: true };
            if (installment) Object.assign(receipt, { kind: 'installment', action: 'received', amount_cents: reminder.amount_cents });
            await requestManualPackReceipts(receipt);
        } catch (error) {
            feedback.textContent = ['PACK_PAYMENT_RECEIPT_ALREADY_CONFIRMED', 'CASH_INSTALLMENT_ALREADY_PAID', 'CASH_INSTALLMENT_REQUEST_REUSED'].includes(error.message)
                ? 'Cet encaissement a déjà été confirmé. Actualise la page.' : 'La confirmation a échoué. Tes saisies sont conservées.';
            submit.disabled = false;
            if (mark) mark.disabled = false;
            return;
        }
        accountingState.manualPackReceipts = accountingState.manualPackReceipts.filter(item => item !== reminder);
        row.remove();
        updateManualPackReceiptTotals();
        window.dispatchEvent?.(new Event('accounting-receipts-updated'));
        const status = document.getElementById('manualPackReceiptsStatus');
        status.textContent = installment ? 'Deuxième paiement confirmé.' : 'Encaissement confirmé.';
        status.focus();
        loadAccounting();
    });
    return row;
}

async function loadManualPackReceipts() {
    const rows = document.getElementById('manualPackReceiptsRows');
    if (!rows) return;
    try {
        const { reminders, installments = [] } = await requestManualPackReceipts();
        const pending = [...installments.map(item => ({ ...item, kind: 'installment' })), ...reminders];
        accountingState.manualPackReceipts = pending;
        rows.replaceChildren(...pending.map(manualPackReceiptRow));
        updateManualPackReceiptTotals();
        setText('manualPackReceiptsStatus', pending.length ? '' : 'Aucun encaissement à vérifier.');
        openManualPackReceiptsFromHash();
    } catch (error) {
        setText('manualPackReceiptsStatus', error.message === 'PACK_PAYMENT_RECEIPTS_NOT_INSTALLED'
            ? 'Le suivi des encaissements nécessite la mise à jour de la base.' : 'Impossible de charger les encaissements à vérifier.');
    }
}

function openManualPackReceiptsFromHash() {
    if (window.location.hash === '#encaissements-a-verifier' && accountingState.manualPackReceipts.length) {
        document.getElementById('manualPackReceiptsDetails').open = true;
    }
}

function currentParisDate(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
}

function updateExpenseVehicleChoice() {
    const selectedId = document.getElementById('expenseVehicle')?.value;
    const kind = document.getElementById('expenseVehicleCostKind');
    const field = document.getElementById('expenseVehicleCostField');
    if (field) field.hidden = !selectedId;
    if (kind) {
        kind.disabled = !selectedId;
        kind.required = Boolean(selectedId);
        if (!selectedId) kind.value = '';
    }
}

async function loadExpenseVehicles() {
    const select = document.getElementById('expenseVehicle');
    const status = document.getElementById('expenseVehicleStatus');
    const refresh = document.getElementById('refreshExpenseVehicles');
    if (!select) return;
    const selected = select.value;
    if (status) status.textContent = 'Chargement des véhicules…';
    if (refresh) refresh.disabled = true;
    try {
        const token = window.authSession?.getToken();
        if (!token) throw new Error('AUTH_REQUIRED');
        const response = await fetch('/.netlify/functions/admin-vehicles', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        const payload = await response.json();
        if (!response.ok || !payload.ok || !Array.isArray(payload.vehicles)) throw new Error(payload.error || 'VEHICLE_REGISTRY_UNAVAILABLE');
        accountingState.expenseVehicles = payload.vehicles;
        select.replaceChildren();
        const empty = document.createElement('option');
        empty.value = '';
        empty.textContent = 'Aucun véhicule rattaché';
        select.appendChild(empty);
        payload.vehicles.forEach(vehicle => {
            const option = document.createElement('option');
            option.value = vehicle.id;
            const archived = vehicle.is_active === false || Boolean(vehicle.retired_on);
            option.textContent = `${vehicle.name}${vehicle.registration ? ` · ${vehicle.registration}` : ''}${archived ? ` (retiré${vehicle.retired_on ? ` le ${formatDate(vehicle.retired_on)}` : ''})` : ''}`;
            select.appendChild(option);
        });
        select.value = payload.vehicles.some(vehicle => String(vehicle.id) === selected) ? selected : '';
        select.disabled = false;
        if (status) status.textContent = payload.vehicles.length ? '' : 'Aucun véhicule enregistré.';
        if (refresh) refresh.hidden = true;
        updateExpenseVehicleChoice();
    } catch (error) {
        // Keep a previously chosen vehicle: a failed refresh must not silently unlink its invoice.
        if (!select.value && !accountingState.expenseVehicles.length) select.disabled = true;
        if (status) status.textContent = 'Impossible de charger le registre. Tu peux saisir une charge sans rattachement, ou recharger les véhicules.';
        if (refresh) refresh.hidden = false;
    } finally {
        if (refresh) refresh.disabled = false;
    }
}

function expenseVehiclePayload() {
    const id = document.getElementById('expenseVehicle')?.value;
    if (!id) return {};
    const vehicle = accountingState.expenseVehicles.find(item => String(item.id) === id);
    if (!vehicle) throw new Error('VEHICLE_NOT_FOUND');
    const kind = document.getElementById('expenseVehicleCostKind')?.value;
    if (!['insurance', 'financing', 'energy', 'other', 'unplanned'].includes(kind)) throw new Error('INVALID_VEHICLE_COST_KIND');
    return { vehicle_id: id, vehicle_cost_kind: kind };
}

async function postTransferInvoices(to) {
    const token = window.authSession?.getToken();
    if (!token) throw new Error('AUTH_REQUIRED');
    const payload = accountingState.data || {};
    const invoices = selectedInvoices();
    const response = await fetch('/.netlify/functions/admin-transfer-accounting-invoices', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
            to,
            monthLabel: document.getElementById('monthLabel')?.textContent || '',
            invoices,
            summary: payload.summary || {}
        })
    });
    const result = await response.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
    if (!response.ok || !result.ok) throw new Error(result.error || 'TRANSFER_FAILED');
    return result;
}

function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
        if (!file) return resolve('');
        const allowed = ['image/jpeg', 'application/pdf'];
        if (!allowed.includes(file.type)) return reject(new Error('INVALID_FILE_TYPE'));
        if (file.size > 900000) return reject(new Error('FILE_TOO_LARGE'));
        const reader = new FileReader();
        reader.onload = () => {
            const dataUrl = String(reader.result || '');
            if (dataUrl.length > 1200000) reject(new Error('FILE_TOO_LARGE'));
            else resolve(dataUrl);
        };
        reader.onerror = () => reject(new Error('FILE_READ_FAILED'));
        reader.readAsDataURL(file);
    });
}

function showExpensePanel() {
    const panel = document.getElementById('accountingExpensePanel');
    const decaissementsCard = document.querySelector('.kpi[data-detail="decaissements"]');
    if (!panel) return;
    if (decaissementsCard && !decaissementsCard.closest('.finance-dashboard') && !decaissementsCard.contains(panel)) {
        decaissementsCard.appendChild(panel);
    }
    panel.classList.add('active');
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function setupAccountingViews() {
    const tablist = document.getElementById('accountingViewTabs');
    if (!tablist) return;
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    const panelFor = tab => document.getElementById(tab.getAttribute('aria-controls'));

    function select(tab) {
        if (tab.getAttribute('aria-selected') === 'true') return;
        for (const item of tabs) {
            const active = item === tab;
            item.setAttribute('aria-selected', String(active));
            item.tabIndex = active ? 0 : -1;
            panelFor(item).hidden = !active;
        }
        document.getElementById('accountingDetailPanel')?.classList.remove('active');
        for (const canvas of panelFor(tab).querySelectorAll('canvas')) {
            accountingState.charts[canvas.id]?.resize?.();
        }
    }

    function selectFromHash() {
        const fragment = window.location.hash.slice(1);
        const target = document.getElementById(fragment);
        const panel = target?.closest('.accounting-view');
        const tab = panel ? tabs.find(item => panelFor(item) === panel) : !fragment ? tabs[0] : null;
        if (!tab) return;
        const wasHidden = panel?.hidden;
        select(tab);
        if (wasHidden) {
            window.requestAnimationFrame(() => {
                if (!panel.hidden) (target === panel ? tablist : target).scrollIntoView({ block: 'start' });
            });
        }
    }

    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => {
            select(tab);
            window.history.replaceState(window.history.state, '', '#' + panelFor(tab).id);
        });
        tab.addEventListener('keydown', (event) => {
            const nextIndex = {
                ArrowLeft: (index + tabs.length - 1) % tabs.length,
                ArrowRight: (index + 1) % tabs.length,
                Home: 0,
                End: tabs.length - 1
            }[event.key];
            if (nextIndex === undefined) return;
            event.preventDefault();
            tabs[nextIndex].focus();
            tabs[nextIndex].click();
        });
    });
    window.addEventListener('hashchange', selectFromHash);
    selectFromHash();
}

function renderKpis(summary) {
    setText('kpiEncaissements', formatEuro(summary.encaissements));
    setText('kpiCaHt', Number.isFinite(summary.chiffreAffairesHtEstime) ? packRevenueMoney(summary.chiffreAffairesHtEstime * 100) : '—');
    setText('kpiDecaissements', formatEuro(summary.decaissements));
    setText('kpiSolde', formatEuro(summary.soldeTresorerieDisponible));
    setText('kpiVariation', formatEuro(summary.variationTresorerie));
    setText('kpiVat', formatEuro(summary.creditTvaEstime));
    setText('kpiVa', formatEuro(summary.valeurAjoutee));
    setText('kpiEbe', formatEuro(summary.ebe));
    const debt = document.getElementById('kpiDebt');
    if (debt) {
        debt.innerHTML = `${formatEuro(summary.debtValue)}<small>${Number(summary.debtOldHours || 0).toLocaleString('fr-FR')}h anciennes = ${formatEuro(summary.debtOldValue)} / ${Number(summary.debtNewCourses || 0).toLocaleString('fr-FR')} cours de 45 min = ${formatEuro(summary.debtNewValue)}</small>`;
    }
    document.querySelectorAll('[data-money-status]').forEach((element) => {
        const value = Number(summary[element.dataset.moneyStatus] || 0);
        element.classList.toggle('is-negative', value < 0);
        element.classList.toggle('is-positive', value >= 0);
    });
}

function packRevenueMoney(cents) {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 })
        .format(cents / 100);
}

function renderCashForecast(forecast, emptyMessage = 'Chargement de la prévision…') {
    const content = document.getElementById('cashForecastContent');
    if (!content) return;
    content.hidden = !forecast;
    if (!forecast) {
        setText('cashForecastStatus', emptyMessage);
        return;
    }
    const { rows } = forecast;
    const asOf = Date.parse(forecast.asOf);
    const forecastDate = currentParisDate(Number.isFinite(asOf) ? new Date(asOf) : undefined);
    const date = value => value ? new Date(value + 'T00:00:00Z').toLocaleDateString('fr-FR', { timeZone: 'UTC' }) : '—';
    const qty = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
    const units = (value, unit) => Number.isFinite(value) ? qty.format(value) + (unit === 'hours' ? ' h' : '') : '—';
    const euros = value => Number.isFinite(value) ? packRevenueMoney(value) : '—';
    const hasPrice = row => Number.isFinite(row.reserveHtCents) && Number.isFinite(row.reserveTtcCents);
    const priced = rows.filter(hasPrice);
    const toVerify = rows.filter(row => !hasPrice(row) || row.balanceIssue).length;
    const estimated = priced.filter(row => row.coursePriceSource === 'catalog').length;
    const total = key => priced.length || !rows.length
        ? euros(priced.reduce((sum, row) => sum + row[key], 0)) : 'À vérifier';
    setText('cashForecastReserve', total('reserveHtCents'));
    setText('cashForecastReserveTtc', total('reserveTtcCents'));
    setText('cashForecastDetailsNote', 'La réserve valorise les cours de 45 minutes restant à donner sur les nouveaux forfaits. Le montant TTC inclut la TVA. Les cours restant dus après l’échéance restent dans la réserve.');
    const status = [];
    if (!rows.length) status.push('Aucun montant à réserver sur cette période.');
    if (toVerify) status.push(priced.length
        ? `Réserve partielle. ${toVerify} ${toVerify === 1 ? 'dossier reste' : 'dossiers restent'} à vérifier.`
        : 'Les montants de ces forfaits restent à vérifier.');
    if (estimated) status.push(`${estimated} ${estimated === 1 ? 'dossier estimé' : 'dossiers estimés'} au tarif catalogue.`);
    setText('cashForecastStatus', status.join(' '));
    const known = rows.filter(row => Number.isFinite(row.remaining));
    const remainingHours = known.filter(row => row.unit === 'hours').reduce((sum, row) => sum + row.remaining, 0);
    const remainingCourses = known.filter(row => row.unit === 'courses').reduce((sum, row) => sum + row.remaining, 0);
    const remaining = [remainingCourses ? `${qty.format(remainingCourses)} cours` : '', remainingHours ? units(remainingHours, 'hours') : ''].filter(Boolean);
    setText('cashForecastRemaining', remaining.length ? remaining.join(' et ') : rows.length ? 'À vérifier' : '0 cours');
    const body = document.getElementById('cashForecastRows');
    body.replaceChildren();
    for (const row of rows) {
        const placed = row.dueOn ? row.bookedInTime : row.booked;
        const remainingToPlace = row.remaining - placed;
        let toPlace = row.issue;
        if (!toPlace) {
            toPlace = units(remainingToPlace, row.unit);
            if (row.pastUnconfirmed) toPlace += ' (' + units(row.pastUnconfirmed, row.unit) + ' à confirmer)';
            if (row.balanceIssue) toPlace += ' · ' + row.balanceIssue;
        }
        const tr = body.insertRow();
        const values = [row.student + ' · ' + row.pack, date(row.boughtOn), date(row.dueOn), units(row.sold, row.unit),
            units(row.done, row.unit), units(row.remaining, row.unit), toPlace];
        for (const value of values) tr.insertCell().textContent = value ?? '—';
        const needsReview = row.issue || row.balanceIssue || row.pastUnconfirmed > 0
            || (row.remaining !== 0 && (!hasPrice(row) || remainingToPlace > 0));
        if (row.dueOn && row.dueOn < forecastDate && needsReview) {
            tr.classList.add('cash-forecast-overdue');
            const label = document.createElement('small');
            label.className = 'cash-forecast-overdue-label';
            label.textContent = 'Échéance dépassée';
            tr.cells[2].append(label);
        }
        const coursePrice = tr.insertCell();
        coursePrice.textContent = Number.isFinite(row.unitPriceHtCents)
            ? euros(row.unitPriceHtCents) + (row.unit === 'hours' ? ' / h' : ' / cours') : '—';
        if (row.coursePriceSource === 'catalog') {
            const source = document.createElement('small');
            source.className = 'cash-forecast-price-source';
            source.textContent = 'Tarif catalogue';
            coursePrice.append(source);
        }
        tr.insertCell().textContent = euros(row.reserveHtCents);
        tr.insertCell().textContent = euros(row.reserveTtcCents);
    }
}

async function loadCashForecast(sequence) {
    try {
        const { drivingPackForecast } = await fetchAccountingData({ drivingForecast: '1' });
        if (sequence === accountingState.loadSequence) {
            renderCashForecast(drivingPackForecast, 'Les données de prévision sont indisponibles.');
        }
    } catch (error) {
        if (sequence !== accountingState.loadSequence) return;
        console.error('Prévision de trésorerie:', error);
        renderCashForecast(null, 'Les données de prévision sont indisponibles.');
    }
}

function packRevenuePeriodLabel(key, granularity) {
    const monthly = granularity === 'month';
    const date = new Date((monthly ? key + '-01' : key) + 'T00:00:00Z');
    const label = date.toLocaleDateString('fr-FR', {
        timeZone: 'UTC', month: 'long', ...(monthly ? { year: 'numeric' } : { day: 'numeric' })
    });
    return granularity === 'week' ? 'Semaine du ' + label : label;
}

function renderPackRevenue(keepPeriod = false, revenue = accountingState.data?.packRevenue,
    emptyMessage = 'Les données de vente sont indisponibles.') {
    const picker = document.getElementById('packRevenuePeriod');
    const body = document.getElementById('packRevenueRows');
    if (!picker || !body) return;
    if (!keepPeriod) {
        const groups = [];
        for (const [granularity, label] of [['month', 'Mois'], ['week', 'Semaines'], ['day', 'Jours']]) {
            const periods = revenue?.periods?.[granularity];
            if (!periods?.length) continue;
            const group = document.createElement('optgroup');
            group.label = label;
            for (const { key } of [...periods].reverse()) {
                group.append(new Option(packRevenuePeriodLabel(key, granularity), `${granularity}:${key}`));
            }
            groups.push(group);
        }
        picker.replaceChildren(...(groups.length ? groups : [new Option('Mois sélectionné', '')]));
    }
    picker.disabled = picker.options.length < 2;
    const [granularity, key] = picker.value.split(':');
    const selected = revenue?.periods?.[granularity]?.find(period => period.key === key);
    const knownAmount = selected && selected.sales > selected.missingPrice;
    const visual = document.getElementById('packRevenueVisual');
    visual.hidden = !knownAmount;
    setText('packRevenueGross', knownAmount ? packRevenueMoney(selected.grossCents) : '—');
    if (knownAmount) {
        const vatCents = selected.grossCents - selected.htCents;
        const vatShare = vatCents / selected.grossCents;
        document.getElementById('packRevenueVatArc').setAttribute('stroke-dasharray', `${vatShare * 100} 100`);
        setText('packRevenueVat', packRevenueMoney(vatCents));
        setText('packRevenueHt', packRevenueMoney(selected.htCents));
    } else {
        setText('packRevenueVat', '—');
        setText('packRevenueHt', '—');
    }
    setText('packRevenueHourly', selected?.hourlyGainCents != null ? packRevenueMoney(selected.hourlyGainCents) + ' / h' : '—');
    body.replaceChildren();
    if (!selected) {
        setText('packRevenueStatus', revenue ? 'Aucune vente de forfait confirmée pour ce mois.' : emptyMessage);
        setText('packRevenueDetailsStatus', '');
        return;
    }
    setText('packRevenueStatus', selected.missingPrice
        ? `${selected.missingPrice} ${selected.missingPrice === 1 ? 'vente' : 'ventes'} sans montant vérifié.` : '');
    const notes = [`${selected.sales} vente${selected.sales > 1 ? 's' : ''}.`];
    if (granularity === 'week') notes.push('Les semaines commencent le lundi. Seules les ventes du mois sélectionné sont affichées.');
    if (selected.missingPrice) notes.push(`Montant non vérifié pour ${selected.missingPrice} vente(s), exclue(s) des montants.`);
    if (selected.missingDuration) notes.push(`Durée inconnue pour ${selected.missingDuration} vente(s), exclue(s) du calcul horaire.`);
    setText('packRevenueDetailsStatus', notes.join(' '));
    for (const pack of selected.packs) {
        const hasAmount = pack.sales > pack.missingPrice;
        const row = document.createElement('tr');
        const values = [pack.label, pack.sales,
            hasAmount ? packRevenueMoney(pack.grossCents) : '—',
            hasAmount ? packRevenueMoney(pack.htCents) : '—',
            pack.hourlyGainCents != null ? packRevenueMoney(pack.hourlyGainCents) + ' / h' : '—'];
        for (const value of values) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        body.append(row);
    }
}

function renderStripeInstallmentTracking(tracking, emptyMessage = 'Le rapprochement Stripe est indisponible pour ce mois.') {
    const body = document.getElementById('stripeInstallmentRows');
    const details = document.getElementById('stripeInstallmentDetails');
    const unlinkedDetails = document.getElementById('stripeUnlinkedInstallments');
    const unlinkedRows = document.getElementById('stripeUnlinkedRows');
    if (!body || !details || !unlinkedDetails || !unlinkedRows) return;
    body.replaceChildren();
    unlinkedRows.replaceChildren();
    details.hidden = true;
    unlinkedDetails.hidden = true;
    const currency = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0 });
    const amount = value => Number.isFinite(value) ? currency.format(value / 100) : '—';
    setText('stripeInstallmentCollected', amount(tracking?.collectedInPeriodCents));
    const needsReview = tracking?.reviewCount || tracking?.unlinkedCharges.length;
    const outstanding = tracking?.outstandingCents;
    setText('stripeInstallmentOutstanding', needsReview && outstanding === 0 ? '—' : amount(outstanding));
    const reviewCount = tracking?.reviewCount;
    setText('stripeInstallmentReview', reviewCount == null ? '—' : `${reviewCount} plan${reviewCount > 1 ? 's' : ''}`);
    if (!tracking) {
        setText('stripeInstallmentStatus', emptyMessage);
        return;
    }
    const hasDetails = Boolean(tracking.rows.length || tracking.unlinkedCharges.length);
    const cutoff = new Date(Date.parse(tracking.asOf) - 1);
    let note = `Solde calculé au ${formatDate(cutoff)}. Le reste à recevoir comprend les échéances à venir et en retard des plans dont le solde est vérifié. Les montants encaissés sont affichés avant frais et remboursements.`;
    if (reviewCount) note += ' Un plan est à vérifier quand ses débits ne permettent pas de confirmer son solde.';
    if (tracking.unlinkedCharges.length) note += ' Les débits du mois sans échéancier identifié figurent séparément ci-dessous.';
    setText('stripeInstallmentDetailsNote', note);
    setText('stripeInstallmentStatus', hasDetails ? '' : 'Aucun échéancier à afficher pour ce bilan.');

    const labels = {
        paid: 'Soldé', open: 'En cours', overdue: 'En retard', review: 'À vérifier',
        unconfirmed: 'Premier débit non confirmé', cancelled: 'Échéancier annulé'
    };
    for (const plan of tracking.rows) {
        const row = body.insertRow();
        const customer = row.insertCell();
        const name = document.createElement('strong');
        name.textContent = plan.customer;
        const pack = document.createElement('div');
        pack.textContent = plan.pack;
        customer.append(name, pack);
        const next = plan.nextChargeAt
            ? ` · ${plan.status === 'overdue' ? 'échéance du' : 'prochain débit prévu le'} ${formatDate(plan.nextChargeAt)}`
            : '';
        for (const value of [amount(plan.receivedCents), amount(plan.balanceCents), amount(plan.totalCents),
            (labels[plan.status] || 'À vérifier') + next]) row.insertCell().textContent = value;
        const detail = row.insertCell();
        if (!plan.charges.length) {
            detail.textContent = 'Aucun débit confirmé';
            continue;
        }
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = `${plan.charges.length} débit(s)`;
        const list = document.createElement('ul');
        for (const charge of plan.charges) {
            const item = document.createElement('li');
            item.textContent = `Échéance ${charge.number}/${plan.installmentCount} · ${formatDate(charge.date)} · ${amount(charge.amountCents)} · ${charge.reference}`;
            list.append(item);
        }
        details.append(summary, list);
        detail.append(details);
    }
    for (const charge of tracking.unlinkedCharges) {
        const item = document.createElement('li');
        item.textContent = `${formatDate(charge.date)} · ${charge.owner} · ${amount(charge.amountCents)} · ${charge.reference}`;
        unlinkedRows.append(item);
    }
    unlinkedDetails.hidden = !tracking.unlinkedCharges.length;
    details.hidden = !hasDetails;
}

function renderPlannedLessonGain() {
    const granularity = document.getElementById('plannedLessonGranularity');
    const picker = document.getElementById('plannedLessonWeek');
    const body = document.getElementById('plannedLessonRows');
    const instructors = document.getElementById('plannedLessonInstructorRows');
    if (!granularity || !picker || !body || !instructors) return;
    const weekly = granularity.value === 'week';
    const planning = accountingState.planning;
    const period = weekly ? planning?.weeks.find(week => week.key === picker.value) : planning?.month;
    document.getElementById('plannedLessonWeekLabel').hidden = !weekly;
    setText('plannedLessonCountLabel', weekly ? 'Réservations de la semaine' : 'Réservations du mois');
    setText('plannedLessonTotalLabel', weekly ? 'Valeur HT estimée de la semaine' : 'Valeur HT estimée du mois');
    body.replaceChildren();
    instructors.replaceChildren();
    const showTotal = period && (!period.lessons || period.packs.length);
    setText('plannedLessonTotal', showTotal ? packRevenueMoney(period.gainCents) : '—');
    setText('plannedLessonCount', period?.lessons ?? '—');
    setText('plannedLessonUpcoming', period?.upcoming ?? '—');
    setText('plannedLessonConfirmed', period?.confirmed ?? '—');
    setText('plannedLessonStatus', period ? (period.missing ? 'Estimation partielle.' : '') : accountingState.planningMessage);
    setText('plannedLessonDetailsNote', '');
    if (!period) return;
    let note = weekly ? 'Semaine du lundi au dimanche.' : 'Mois du premier au dernier jour.';
    note += ' Les créneaux non passés sont ceux dont l’heure de fin n’est pas encore arrivée.';
    if (period.missing) {
        note += ` Valeur HT calculée sur ${period.lessons - period.missing} des ${period.lessons} réservations (tarif, contrat ou durée manquants pour les autres).`;
    }
    note += ' Un cours terminé est confirmé par une présence enregistrée, un statut terminé ou un bilan de cours complet.';
    if (period.elapsed > period.confirmed) {
        note += ` Créneaux terminés à confirmer : ${period.elapsed - period.confirmed}.`;
    }
    setText('plannedLessonDetailsNote', note);
    for (const instructor of period.instructors) {
        const row = instructors.insertRow();
        for (const value of [instructor.name, instructor.lessons, instructor.elapsed, instructor.confirmed, instructor.missing]) {
            row.insertCell().textContent = value;
        }
    }
    for (const pack of period.packs) {
        const row = body.insertRow();
        for (const value of [pack.label, pack.courses, packRevenueMoney(pack.gainPerCourseCents), packRevenueMoney(pack.gainCents)]) {
            row.insertCell().textContent = value;
        }
    }
}

async function loadPlannedLessonGain() {
    const month = document.getElementById('plannedLessonMonth')?.value;
    const picker = document.getElementById('plannedLessonWeek');
    if (!picker) return;
    const sequence = ++accountingState.planningLoadSequence;
    const previousWeek = picker.value;
    accountingState.planning = null;
    picker.replaceChildren();
    picker.disabled = true;
    accountingState.planningMessage = month ? 'Chargement du planning…' : 'Choisis un mois pour afficher le planning.';
    renderPlannedLessonGain();
    if (!month) return;
    try {
        const { planning } = await fetchAccountingData({ planningMonth: month });
        if (sequence !== accountingState.planningLoadSequence) return;
        const { weeks } = planning;
        picker.replaceChildren(...weeks.map(week => new Option(packRevenuePeriodLabel(week.key, 'week'), week.key)));
        const today = currentParisDate();
        const currentWeek = weeks.find(week => {
            const nextMonday = new Date(Date.parse(week.key) + 7 * 86400000).toISOString().slice(0, 10);
            return week.key <= today && today < nextMonday;
        });
        picker.value = (weeks.find(week => week.key === previousWeek) || currentWeek || weeks[0])?.key ?? '';
        picker.disabled = weeks.length < 2;
        accountingState.planning = planning;
        renderPlannedLessonGain();
    } catch (error) {
        if (sequence !== accountingState.planningLoadSequence) return;
        console.error('Planning comptabilité:', error);
        accountingState.planningMessage = 'L’estimation du planning est indisponible.';
        renderPlannedLessonGain();
    }
}

function chartColor(metric) {
    if (['decaissements'].includes(metric)) return '#ff3b30';
    if (['soldeTresorerieDisponible', 'ebe'].includes(metric)) return '#34c759';
    if (['variationTresorerie'].includes(metric)) return '#ff9500';
    if (['creditTvaEstime'].includes(metric)) return '#f00078';
    return '#0071e3';
}

function chartLabel(metric) {
    return {
        encaissements: 'Encaissements',
        decaissements: 'Decaissements',
        soldeTresorerieDisponible: 'Solde tresorerie',
        variationTresorerie: 'Variation tresorerie',
        creditTvaEstime: 'Credit TVA estime',
        valeurAjoutee: 'Valeur ajoutee',
        ebe: 'EBE',
        dettePedagogique: 'Dette pedagogique'
    }[metric] || metric;
}

function renderDebtChart(canvasId) {
    const canvas = document.getElementById(canvasId);
    const trend = accountingState.data?.trend || [];
    if (!canvas || typeof Chart === 'undefined' || !trend.length) return;
    accountingState.charts[canvasId]?.destroy();
    accountingState.charts[canvasId] = new Chart(canvas, {
        type: 'line',
        data: {
            labels: trend.map((item) => item.label),
            datasets: [
                {
                    label: 'Anciens packs - heures dues',
                    data: trend.map((item) => Number(item.debtOldHours || 0)),
                    borderColor: '#0071e3',
                    backgroundColor: 'rgba(0,113,227,0.10)',
                    fill: false,
                    tension: 0.28,
                    pointRadius: 3,
                    pointHoverRadius: 5,
                    pointBackgroundColor: '#fff',
                    pointBorderColor: '#0071e3',
                    pointBorderWidth: 2,
                    borderWidth: 2.5
                },
                {
                    label: 'Nouveaux packs - cours 45 min dus',
                    data: trend.map((item) => Number(item.debtNewCourses || 0)),
                    borderColor: '#f00078',
                    backgroundColor: 'rgba(28,28,36,0.1)',
                    fill: false,
                    tension: 0.28,
                    pointRadius: 3,
                    pointHoverRadius: 5,
                    pointBackgroundColor: '#fff',
                    pointBorderColor: '#f00078',
                    pointBorderWidth: 2,
                    borderWidth: 2.5
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { display: true, labels: { boxWidth: 12, color: '#1d1d1f', font: { weight: '700' } } },
                tooltip: {
                    callbacks: {
                        title: (items) => items[0]?.label || '',
                        label: (ctx) => {
                            const month = trend[ctx.dataIndex] || {};
                            const value = ctx.datasetIndex === 0 ? month.debtOldValue : month.debtNewValue;
                            return `${ctx.dataset.label} : ${Number(ctx.parsed.y || 0).toLocaleString('fr-FR')} (${formatEuro(value)})`;
                        }
                    }
                }
            },
            scales: {
                x: {
                    display: true,
                    title: { display: true, text: 'Mois', color: '#6e6e73', font: { weight: '700', size: 11 } },
                    ticks: { color: '#6e6e73', maxRotation: 0, autoSkip: true, maxTicksLimit: 6 },
                    grid: { color: 'rgba(0,0,0,0.06)' }
                },
                y: {
                    display: true,
                    beginAtZero: true,
                    title: { display: true, text: 'Volumes restants separes', color: '#6e6e73', font: { weight: '700', size: 11 } },
                    ticks: { color: '#6e6e73', precision: 0 },
                    grid: { color: 'rgba(0,0,0,0.08)' }
                }
            }
        }
    });
}

function renderSparkline(canvasId, metric) {
    const canvas = document.getElementById(canvasId);
    const trend = accountingState.data?.trend || [];
    if (!canvas || typeof Chart === 'undefined' || !trend.length) return;
    accountingState.charts[canvasId]?.destroy();
    const featured = Boolean(canvas.closest('.finance-hero'));
    const color = featured ? '#ffffff' : chartColor(metric);
    const axisColor = featured ? '#ffffff' : '#6e6e73';
    const gridColor = featured ? '#ffffff30' : '#00000012';
    const label = chartLabel(metric);
    accountingState.charts[canvasId] = new Chart(canvas, {
        type: 'line',
        data: {
            labels: trend.map((item) => item.label),
            datasets: [{
                label,
                data: trend.map((item) => Number(item[metric] || 0)),
                borderColor: color,
                backgroundColor: `${color}18`,
                fill: true,
                tension: 0.28,
                pointRadius: 3,
                pointHoverRadius: 5,
                pointBackgroundColor: '#fff',
                pointBorderColor: color,
                pointBorderWidth: 2,
                borderWidth: 2.5
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        title: (items) => items[0]?.label || '',
                        label: (ctx) => `${label} : ${formatEuro(ctx.parsed.y)}`
                    }
                }
            },
            scales: {
                x: {
                    display: true,
                    title: { display: !featured, text: 'Mois', color: axisColor, font: { weight: '700', size: 11 } },
                    ticks: { color: axisColor, maxRotation: 0, autoSkip: true, maxTicksLimit: 6 },
                    grid: { color: gridColor }
                },
                y: {
                    display: true,
                    title: { display: !featured, text: 'Montant', color: axisColor, font: { weight: '700', size: 11 } },
                    ticks: { color: axisColor, callback: (value) => formatEuro(value) },
                    grid: { color: gridColor }
                }
            }
        }
    });
}

function renderCharts() {
    [
        ['chartEncaissements', 'encaissements'],
        ['chartDecaissements', 'decaissements'],
        ['chartSolde', 'soldeTresorerieDisponible'],
        ['chartVariation', 'variationTresorerie'],
        ['chartVat', 'creditTvaEstime'],
        ['chartVa', 'valeurAjoutee'],
        ['chartEbe', 'ebe']
    ].forEach(([id, metric]) => renderSparkline(id, metric));
    renderDebtChart('chartDebt');
}

function renderMonthlyResult(monthlyReturn, feedback = '') {
    const value = document.getElementById('monthlyResultValue');
    if (!value) return;
    const { receipts, operatingCosts, result, breakdown, period, reasons = [], incomplete } = monthlyReturn || {};
    const available = !incomplete && Number.isFinite(result);
    const warningLabels = {
        fixed_expenses_unavailable: 'La base des charges fixes reste à vérifier.',
        staff_costs_missing: 'Des salaires et cotisations restent à renseigner dans Postes.',
        no_operating_costs: 'Aucune charge enregistrée pour ce calcul.',
        future_month: 'Le calcul sera disponible lorsque ce mois aura commencé.'
    };
    const warnings = reasons.map(reason => warningLabels[reason]).filter(Boolean);
    if (period === 'current') warnings.push('Mois en cours. Les charges fixes couvrent le mois entier.');
    setText('monthlyResultStatus', feedback || warnings.join(' ') || (available ? '' : 'Calcul indisponible pour ce mois.'));
    setText('monthlyResultReceipts', Number.isFinite(receipts) ? formatEuro(receipts) : '—');
    setText('monthlyResultCosts', Number.isFinite(operatingCosts) ? formatEuro(operatingCosts) : '—');
    value.textContent = available ? formatEuro(result) : '—';

    const rate = document.getElementById('monthlyResultRate');
    rate.hidden = !available || !Number.isFinite(receipts) || receipts <= 0;
    rate.textContent = rate.hidden ? '' : new Intl.NumberFormat('fr-FR', {
        style: 'percent', maximumFractionDigits: 1
    }).format(result / receipts) + ' des encaissements HT estimés.';

    const details = document.getElementById('monthlyResultDetails');
    details.hidden = !breakdown;
    const rows = document.getElementById('monthlyResultBreakdown');
    rows.replaceChildren();
    if (!breakdown) return;
    for (const [label, amount] of [
        ['Salaires et cotisations renseignés dans Postes', breakdown.staff],
        ['Charges fixes', breakdown.fixed],
        ['Dépenses saisies, dont consommation et entretien', breakdown.oneOff],
        ['Primes des moniteurs', breakdown.bonuses],
        ['TVA déductible estimée retirée des dépenses', -breakdown.estimatedDeductibleVat]
    ]) {
        const row = document.createElement('div');
        row.className = 'breakdown-row';
        const term = document.createElement('dt');
        const detail = document.createElement('dd');
        term.textContent = label;
        detail.textContent = Number.isFinite(amount) ? formatEuro(amount) : '—';
        row.append(term, detail);
        rows.append(row);
    }
}

function renderBreakdown(summary) {
    const missingSalaries = Number(summary.salaryMissingCount || 0);
    const salaryLabel = missingSalaries
        ? `Dont salaires et charges des moniteurs (${missingSalaries} à renseigner)`
        : 'Dont salaires et charges des moniteurs';
    const rows = [
        ['Encaissements en ligne', summary.onlineRevenue],
        ['Encaissements bureau / cash', summary.cashRevenue],
        ['Autres encaissements', summary.otherRevenue],
        ['Charges fixes mensuelles', summary.fixedCosts],
        [salaryLabel, summary.salaryCharges],
        ['Charges variables saisies', summary.variableExpenses],
        ['Decaissements', summary.decaissements],
        ['TVA collectee sur ventes', summary.vatCollected],
        ['TVA deductible', summary.vatDeductible],
        ['Bonus moniteurs', summary.bonusCharges]
    ];
    const container = document.getElementById('accountingBreakdown');
    if (!container) return;
    container.innerHTML = rows.map(([label, value]) => `
        <div class="breakdown-row">
            <span>${label}</span>
            <strong>${formatEuro(value)}</strong>
        </div>
    `).join('');
}

function renderIndicators(payload) {
    const container = document.getElementById('indicatorGrid');
    if (!container) return;
    container.innerHTML = (payload.indicators || []).map((item) => {
        const indice = accountingIndex(item);
        return `
        <article class="indicator-card ${indice.status}">
            <div>
                <h3>${item.label}</h3>
                <p>${item.label.includes('/') ? `${item.ratio}% du CA` : formatEuro(item.value)}</p>
                <small>${indice.rule}</small>
            </div>
            <span>${indice.label}</span>
        </article>
    `;
    }).join('');

    const sig = payload.sig2025 || {};
    setText('sigCa', formatEuro(sig.ca));
    setText('sigVa', formatEuro(sig.valeurAjoutee));
    setText('sigEbe', formatEuro(sig.ebe));
}

function selectedInvoices() {
    const invoices = accountingState.data?.invoices || [];
    return invoices.filter((_, index) => accountingState.selectedInvoiceIndexes.has(index));
}

function updateInvoiceSelectionCount(total) {
    const count = document.getElementById('invoiceCount');
    if (!count) return;
    const selected = accountingState.selectedInvoiceIndexes.size;
    count.textContent = `${selected}/${total} facture${total > 1 ? 's' : ''} selectionnee${selected > 1 ? 's' : ''}`;
}

function renderInvoices(invoices) {
    const tbody = document.getElementById('invoiceRows');
    accountingState.selectedInvoiceIndexes = new Set(invoices.map((_, index) => index));
    updateInvoiceSelectionCount(invoices.length);
    if (!tbody) return;
    if (!invoices.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">Aucune facture trouvee pour ce mois.</td></tr>';
        return;
    }
    tbody.innerHTML = invoices.map((invoice, index) => `
        <tr>
            <td class="invoice-select-cell"><input type="checkbox" class="invoice-select" data-index="${index}" checked aria-label="Inclure cette facture dans le PDF"></td>
            <td>${formatDate(invoice.payment_date)}</td>
            <td>${escapeAccountingHtml(invoice.invoice_number || '-')}</td>
            <td>
                <strong>${escapeAccountingHtml(invoice.customer || '-')}</strong>
                <small>${escapeAccountingHtml(invoice.email || '')}</small>
            </td>
            <td>${escapeAccountingHtml(invoice.pack || '-')}</td>
            <td>${escapeAccountingHtml(invoice.payment_channel || '-')}</td>
            <td class="num">${formatEuro(invoice.amount)}</td>
            <td>${escapeAccountingHtml(invoice.hours_purchased || '-')}</td>
        </tr>
    `).join('');
    tbody.querySelectorAll('.invoice-select').forEach((checkbox) => {
        checkbox.addEventListener('change', (event) => {
            const index = Number(event.currentTarget.dataset.index);
            if (event.currentTarget.checked) accountingState.selectedInvoiceIndexes.add(index);
            else accountingState.selectedInvoiceIndexes.delete(index);
            updateInvoiceSelectionCount(invoices.length);
        });
    });
}

function signedEuro(value) {
    return formatEuro(value);
}

function escapeAccountingHtml(value) {
    const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(value).replace(/[&<>"']/g, character => entities[character]);
}

function expenseAttachmentLink(value) {
    if (typeof value !== 'string') return '-';
    const embedded = /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,[a-z0-9+/]+={0,2}$/i.exec(value);
    if (embedded) {
        const extension = embedded[1].split('/')[1];
        return `<a href="${value}" download="justificatif.${extension}">Télécharger</a>`;
    }
    try {
        const url = new URL(value);
        if (['https:', 'http:'].includes(url.protocol)) {
            return `<a href="${escapeAccountingHtml(url.href)}" target="_blank" rel="noopener">Voir</a>`;
        }
    } catch (_) {}
    return '-';
}

function expenseDetailRowsHtml(rows) {
    if (!rows.length) return '<tr><td colspan="6" class="empty-cell">Aucun detail disponible.</td></tr>';
    return rows.map(row => `
        <tr>
            <td>${formatDate(row.date)}</td>
            <td>${escapeAccountingHtml(row.type || 'Calcul')}</td>
            <td><strong>${escapeAccountingHtml(row.label || '-')}</strong></td>
            <td>${escapeAccountingHtml(row.source || '-')}</td>
            <td>${expenseAttachmentLink(row.attachment)}</td>
            <td class="num ${Number(row.amount || 0) < 0 ? 'is-negative' : 'is-positive'}">${signedEuro(row.amount)}</td>
        </tr>
    `).join('');
}

function detailTableHtml(type, rows) {
    if (type === 'encaissements') {
        const body = rows.length ? rows.map((row) => `
            <tr>
                <td>${formatDate(row.payment_date)}</td>
                <td><strong>${escapeAccountingHtml(row.customer || '-')}</strong></td>
                <td>${escapeAccountingHtml(row.email || '-')}</td>
                <td>${escapeAccountingHtml(row.invoice_number || '-')}</td>
                <td>${escapeAccountingHtml(row.pack || '-')}</td>
                <td>${escapeAccountingHtml(row.payment_channel || '-')}</td>
                <td class="num">${formatEuro(row.amount)}</td>
            </tr>
        `).join('') : '<tr><td colspan="7" class="empty-cell">Aucun encaissement sur ce mois.</td></tr>';
        return `
            <table>
                <thead><tr><th>Date</th><th>Eleve</th><th>Email</th><th>Facture</th><th>Forfait</th><th>Paiement</th><th>Montant</th></tr></thead>
                <tbody>${body}</tbody>
            </table>
        `;
    }

    if (type === 'dettePedagogique') {
        const body = rows.length ? rows.map((row) => `
            <tr>
                <td><strong>${escapeAccountingHtml(row.customer || '-')}</strong><small>${escapeAccountingHtml(row.email || '')}</small></td>
                <td>${escapeAccountingHtml(row.pack || '-')}</td>
                <td>Vendu ${Number(row.oldSold || 0).toLocaleString('fr-FR')}h<br>Realise ${Number(row.oldCompleted || 0).toLocaleString('fr-FR')}h<br><strong>Reste ${Number(row.oldDebt || 0).toLocaleString('fr-FR')}h</strong></td>
                <td class="num">${formatEuro(row.oldDebtValue)}</td>
                <td>Vendu ${Number(row.newSold || 0).toLocaleString('fr-FR')} cours<br>Realise ${Number(row.newCompleted || 0).toLocaleString('fr-FR')} cours<br><strong>Reste ${Number(row.newDebt || 0).toLocaleString('fr-FR')} cours de 45 min</strong></td>
                <td class="num">${formatEuro(row.newDebtValue)}</td>
                <td class="num"><strong>${formatEuro(row.debtValue)}</strong></td>
            </tr>
        `).join('') : '<tr><td colspan="7" class="empty-cell">Aucune dette pedagogique a cette date.</td></tr>';
        return `
            <table>
                <thead><tr><th>Eleve</th><th>Forfait</th><th>Anciens packs</th><th>Valeur heures</th><th>Nouveaux packs</th><th>Valeur cours</th><th>Total du</th></tr></thead>
                <tbody>${body}</tbody>
            </table>
        `;
    }

    return `
        <table>
            <thead><tr><th>Date</th><th>Type</th><th>Libelle</th><th>Source</th><th>Piece</th><th>Montant</th></tr></thead>
            <tbody>${expenseDetailRowsHtml(rows)}</tbody>
        </table>
    `;
}

function renderDetail(type, trigger = null) {
    const payload = accountingState.data;
    if (!payload) return;
    const config = detailConfig[type];
    if (!config) return;

    const card = trigger?.closest?.('.kpi');
    if (card && !card.closest('.finance-dashboard')) {
        document.querySelectorAll('.kpi-detail-inline.active').forEach((panel) => {
            if (!card.contains(panel)) panel.classList.remove('active');
        });
        let inline = card.querySelector('.kpi-detail-inline');
        if (!inline) {
            inline = document.createElement('div');
            inline.className = 'kpi-detail-inline';
            card.appendChild(inline);
        }
        const rows = payload.details?.[type] || [];
        inline.innerHTML = `
            <div class="kpi-detail-head">
                <strong>${config.title} : ${type === 'dettePedagogique' ? `${formatEuro(payload.summary?.debtValue)} (${Number(payload.summary?.debtOldHours || 0).toLocaleString('fr-FR')}h anciennes / ${Number(payload.summary?.debtNewCourses || 0).toLocaleString('fr-FR')} cours de 45 min)` : formatEuro(payload.summary?.[config.total] || 0)}</strong>
                <span>${config.subtitle}</span>
                <div class="kpi-detail-formula">${config.formula}</div>
            </div>
            <div class="kpi-detail-table">${detailTableHtml(type, rows)}</div>
        `;
        inline.classList.toggle('active');
        return;
    }

    const panel = document.getElementById('accountingDetailPanel');
    const head = document.getElementById('detailHead');
    const body = document.getElementById('detailRows');
    if (!panel || !head || !body) return;

    const group = card?.closest('.kpi-grid');
    if (group && group.nextElementSibling !== panel) group.after(panel);
    const receiptsHt = document.getElementById('detailReceiptsHt');
    if (receiptsHt) receiptsHt.hidden = type !== 'encaissements';
    panel.dataset.detailType = type;
    setText('detailTitle', config.title);
    setText('detailSubtitle', `${config.subtitle} ${config.formula}`);
    setText('detailTotal', formatEuro(payload.summary?.[config.total] || 0));

    if (type === 'encaissements') {
        const rows = payload.details?.encaissements || [];
        head.innerHTML = '<tr><th>Date</th><th>Eleve</th><th>Email</th><th>Facture</th><th>Forfait</th><th>Paiement</th><th>Montant</th></tr>';
        body.innerHTML = rows.length ? rows.map((row) => `
            <tr>
                <td>${formatDate(row.payment_date)}</td>
                <td><strong>${escapeAccountingHtml(row.customer || '-')}</strong></td>
                <td>${escapeAccountingHtml(row.email || '-')}</td>
                <td>${escapeAccountingHtml(row.invoice_number || '-')}</td>
                <td>${escapeAccountingHtml(row.pack || '-')}</td>
                <td>${escapeAccountingHtml(row.payment_channel || '-')}</td>
                <td class="num">${formatEuro(row.amount)}</td>
            </tr>
        `).join('') : '<tr><td colspan="7" class="empty-cell">Aucun encaissement sur ce mois.</td></tr>';
    } else if (type === 'dettePedagogique') {
        const rows = payload.details?.dettePedagogique || [];
        head.innerHTML = '<tr><th>Eleve</th><th>Forfait</th><th>Anciens packs</th><th>Valeur heures</th><th>Nouveaux packs</th><th>Valeur cours</th><th>Total du</th></tr>';
        body.innerHTML = rows.length ? rows.map((row) => `
            <tr>
                <td><strong>${escapeAccountingHtml(row.customer || '-')}</strong><small>${escapeAccountingHtml(row.email || '')}</small></td>
                <td>${escapeAccountingHtml(row.pack || '-')}</td>
                <td>Vendu ${Number(row.oldSold || 0).toLocaleString('fr-FR')}h<br>Realise ${Number(row.oldCompleted || 0).toLocaleString('fr-FR')}h<br><strong>Reste ${Number(row.oldDebt || 0).toLocaleString('fr-FR')}h</strong></td>
                <td class="num">${formatEuro(row.oldDebtValue)}</td>
                <td>Vendu ${Number(row.newSold || 0).toLocaleString('fr-FR')} cours<br>Realise ${Number(row.newCompleted || 0).toLocaleString('fr-FR')} cours<br><strong>Reste ${Number(row.newDebt || 0).toLocaleString('fr-FR')} cours de 45 min</strong></td>
                <td class="num">${formatEuro(row.newDebtValue)}</td>
                <td class="num"><strong>${formatEuro(row.debtValue)}</strong></td>
            </tr>
        `).join('') : '<tr><td colspan="7" class="empty-cell">Aucune dette pedagogique a cette date.</td></tr>';
    } else {
        const rows = payload.details?.[type] || [];
        head.innerHTML = '<tr><th>Date</th><th>Type</th><th>Libelle</th><th>Source</th><th>Piece</th><th>Montant</th></tr>';
        body.innerHTML = expenseDetailRowsHtml(rows);
    }

    panel.classList.add('active');
    if (trigger) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function csvEscape(value) {
    const text = String(value ?? '');
    return `"${text.replace(/"/g, '""')}"`;
}

function pdfSafe(value) {
    return String(value ?? '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\x20-\x7E]/g, ' ')
        .replace(/[\\()]/g, '\\$&');
}

function pdfLine(text, x, y, size = 9, bold = false, color = '0 0 0') {
    return `BT ${color} rg /F${bold ? '2' : '1'} ${size} Tf ${x} ${y} Td (${pdfSafe(text)}) Tj ET\n`;
}

function pdfRect(x, y, width, height, color) {
    return `q ${color} rg ${x} ${y} ${width} ${height} re f Q\n`;
}

function downloadInvoicesCsv() {
    const invoices = selectedInvoices();
    if (!invoices.length) {
        setFeedback('Selectionne au moins une facture a integrer au PDF.', 'error');
        return;
    }
    const summary = accountingState.data?.summary || {};
    const monthLabel = document.getElementById('monthLabel')?.textContent || '';
    const pink = '0.96 0.17 0.53';
    const blue = '0.00 0.44 0.89';
    const green = '0.20 0.78 0.35';
    const navy = '0.07 0.08 0.16';
    const softPink = '1.00 0.93 0.97';
    const softBlue = '0.93 0.97 1.00';
    const light = '0.97 0.98 1.00';
    let y = 0;
    let content = '';

    content += pdfRect(0, 760, 595, 82, pink);
    content += pdfLine('Auto-Ecole Breteuil', 42, 804, 22, true, '1 1 1');
    content += pdfLine('Recapitulatif comptable des factures et forfaits vendus', 42, 782, 11, false, '1 1 1');
    content += pdfLine(monthLabel, 450, 804, 13, true, '1 1 1');

    y = 704;
    [
        ['Encaissements', summary.encaissements, blue, softBlue],
        ['Decaissements', summary.decaissements, pink, softPink],
        ['Solde tresorerie', summary.soldeTresorerieDisponible, green, '0.93 1.00 0.95']
    ].forEach(([label, value, color, bg], index) => {
        const x = 42 + index * 170;
        content += pdfRect(x, y, 150, 52, bg);
        content += pdfLine(label, x + 12, y + 32, 8, true, navy);
        content += pdfLine(formatEuro(value), x + 12, y + 12, 15, true, color);
    });

    y = 650;
    content += pdfLine('Factures du mois', 42, y, 15, true, navy);
    content += pdfLine(`${invoices.length} facture${invoices.length > 1 ? 's' : ''} trouvee${invoices.length > 1 ? 's' : ''}`, 430, y, 9, true, pink);
    y -= 26;
    content += pdfRect(42, y - 6, 512, 22, navy);
    content += pdfLine('Date', 52, y, 8, true, '1 1 1');
    content += pdfLine('Facture', 104, y, 8, true, '1 1 1');
    content += pdfLine('Client', 190, y, 8, true, '1 1 1');
    content += pdfLine('Forfait', 340, y, 8, true, '1 1 1');
    content += pdfLine('Montant', 500, y, 8, true, '1 1 1');
    y -= 20;

    invoices.slice(0, 26).forEach((invoice, index) => {
        if (index % 2 === 0) content += pdfRect(42, y - 5, 512, 18, light);
        content += pdfLine(formatDate(invoice.payment_date), 52, y, 7.5, false, navy);
        content += pdfLine(String(invoice.invoice_number || '-').slice(0, 18), 104, y, 7.5, false, navy);
        content += pdfLine(String(invoice.customer || invoice.email || '-').slice(0, 30), 190, y, 7.5, true, navy);
        content += pdfLine(String(invoice.pack || '-').slice(0, 28), 340, y, 7.5, false, navy);
        content += pdfLine(formatEuro(invoice.amount), 500, y, 7.5, true, pink);
        y -= 18;
    });
    if (!invoices.length) content += pdfLine('Aucune facture disponible sur ce mois.', 52, y, 10, false, navy);
    if (invoices.length > 26) content += pdfLine(`... ${invoices.length - 26} ligne(s) supplementaire(s) visibles dans le site`, 42, y, 8, true, navy);

    content += pdfRect(0, 0, 595, 34, navy);
    content += pdfLine('Auto-Ecole Breteuil - 04 91 53 36 98 - breteuilautoecole@gmail.com', 42, 14, 8, false, '1 1 1');

    const stream = `<< /Length ${new Blob([content]).size} >>\nstream\n${content}endstream`;
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
        stream
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [];
    objects.forEach((object, index) => {
        offsets.push(new Blob([pdf]).size);
        pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xrefOffset = new Blob([pdf]).size;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    offsets.forEach((offset) => { pdf += `${String(offset).padStart(10, '0')} 00000 n \n`; });
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    const blob = new Blob([pdf], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const month = accountingState.month.toISOString().slice(0, 7);
    a.href = url;
    a.download = `factures-auto-ecole-breteuil-${month}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

async function transferInvoicesByEmail() {
    if (!selectedInvoices().length) {
        setFeedback('Selectionne au moins une facture a transferer.', 'error');
        return;
    }
    const to = await requestInvoiceTransferEmail();
    if (!to) return;
    try {
        setFeedback('Transfert du PDF en cours...');
        await postTransferInvoices(to);
        setFeedback('PDF transfere avec succes.', '');
    } catch (error) {
        console.error('Transfert factures:', error);
        const messages = {
            INVALID_EMAIL: 'Adresse e-mail invalide.',
            EMAIL_NOT_CONFIGURED: "L'envoi d'e-mail n'est pas configure sur le serveur.",
            AUTH_REQUIRED: 'Connexion admin requise.'
        };
        setFeedback(messages[error.message] || 'Impossible de transferer le PDF pour le moment.', 'error');
    }
}

function requestInvoiceTransferEmail() {
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);padding:20px;';
        overlay.innerHTML = `
            <div role="dialog" aria-modal="true" aria-labelledby="invoiceTransferTitle" style="width:min(440px,100%);background:#fff;border-radius:8px;padding:22px;box-shadow:0 24px 70px rgba(0,0,0,.25);">
                <h3 id="invoiceTransferTitle" style="margin:0 0 8px;">Transferer les factures</h3>
                <p style="margin:0 0 16px;color:#60646c;">Indique l adresse e-mail du destinataire.</p>
                <input type="email" data-transfer-email autocomplete="email" placeholder="comptable@exemple.fr" style="width:100%;padding:12px;border:1px solid #d1d5db;border-radius:8px;font:inherit;">
                <p data-transfer-error style="display:none;margin:8px 0 0;color:#b42318;font-size:.88rem;">Saisis une adresse e-mail valide.</p>
                <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px;">
                    <button type="button" data-transfer-cancel style="padding:10px 16px;border:1px solid #d1d5db;border-radius:8px;background:#fff;cursor:pointer;">Annuler</button>
                    <button type="button" data-transfer-submit style="padding:10px 16px;border:0;border-radius:8px;background:#111827;color:#fff;font-weight:600;cursor:pointer;">Transferer</button>
                </div>
            </div>`;
        const input = overlay.querySelector('[data-transfer-email]');
        const finish = (value) => {
            document.removeEventListener('keydown', onKeydown);
            overlay.remove();
            resolve(value);
        };
        const submit = () => {
            const value = input.value.trim();
            if (!input.checkValidity() || !value) {
                overlay.querySelector('[data-transfer-error]').style.display = 'block';
                input.focus();
                return;
            }
            finish(value);
        };
        const onKeydown = (event) => {
            if (event.key === 'Escape') finish(null);
            if (event.key === 'Enter') submit();
        };
        overlay.querySelector('[data-transfer-cancel]').addEventListener('click', () => finish(null));
        overlay.querySelector('[data-transfer-submit]').addEventListener('click', submit);
        overlay.addEventListener('click', (event) => { if (event.target === overlay) finish(null); });
        document.addEventListener('keydown', onKeydown);
        document.body.appendChild(overlay);
        input.focus();
    });
}

function renderMonthLabel() {
    const start = monthStart(accountingState.month);
    setText('monthLabel', start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }));
    const input = document.getElementById('monthPicker');
    if (input) input.value = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`;
}

function connectFixedExpenses(form) {
    const get = id => form.querySelector('#' + id);
    const kind = get('expenseKind');
    if (!kind) return null;
    const punctual = get('punctualExpenseFields');
    const punctualSave = get('expensePunctualSave');
    const area = get('fixedExpenseArea');
    const fieldset = get('fixedExpenseFields');
    const month = get('expenseEffectiveMonth');
    const list = get('fixedExpenseList');
    const refresh = get('fixedExpenseRefresh');
    const saveButton = get('fixedExpenseSave');
    const cancel = get('fixedExpenseCancel');
    const amountHint = get('fixedExpenseZeroHint');
    const fields = {
        category: get('fixedExpenseCategory'), label: get('fixedExpenseLabel'), amount: get('fixedExpenseAmount'),
        vendor: get('fixedExpenseVendor'), reference: get('fixedExpenseReference'), notes: get('fixedExpenseNotes')
    };
    fields.category.append(...Array.from(get('expenseCategory').querySelectorAll('option'), option => option.cloneNode(true)));

    let loadSequence = 0;
    let writable = false;
    let editing = null;
    let conflict = false;
    let creationRequest = null;
    let accountingMonth = '';
    const isSelected = () => kind.value === 'fixed';
    const selectedAccountingMonth = () => document.getElementById('monthPicker')?.value || currentParisDate().slice(0, 7);
    const monthLabel = value => packRevenuePeriodLabel(value, 'month');

    function updateControls() {
        const active = isSelected();
        const saving = accountingState.expenseSaving;
        const ready = active && writable && !saving;
        area.hidden = !active;
        punctual.hidden = punctual.disabled = active;
        month.disabled = !active || saving;
        fieldset.disabled = !ready;
        punctualSave.hidden = active;
        punctualSave.setAttribute('type', active ? 'button' : 'submit');
        saveButton.hidden = !active;
        saveButton.setAttribute('type', active ? 'submit' : 'button');
        saveButton.disabled = !ready || conflict;
        cancel.hidden = !active || (!editing && !conflict);
        cancel.disabled = saving;
        cancel.textContent = editing ? 'Annuler la modification' : 'Annuler la saisie';
        fields.amount.min = editing ? '0' : '0.01';
        amountHint.hidden = !editing;
        setText('fixedExpenseFormTitle', editing ? 'Modifier la charge fixe' : 'Ajouter une charge fixe');
        setText('fixedExpenseEffectiveLabel', month.value ? `À partir de ${monthLabel(month.value)}` : '');
        saveButton.textContent = editing ? 'Enregistrer la modification' : 'Enregistrer la charge fixe';
    }

    function clearDraft() {
        editing = null;
        conflict = false;
        creationRequest = null;
        for (const field of Object.values(fields)) field.value = '';
    }

    function editCharge(charge) {
        if (!writable || accountingState.expenseSaving) return;
        editing = { id: charge.id, version: charge.version, month: month.value };
        conflict = false;
        if (!Array.from(fields.category.options).some(option => option.value === charge.category)) {
            const option = document.createElement('option');
            option.value = option.textContent = charge.category;
            fields.category.append(option);
        }
        for (const [key, field] of Object.entries(fields)) field.value = charge[key] ?? '';
        setExpenseFeedback('');
        updateControls();
        fields.label.focus();
    }

    function chargeItem(charge) {
        const item = document.createElement('li');
        const info = document.createElement('div');
        const label = document.createElement('strong');
        const meta = document.createElement('small');
        label.textContent = charge.label;
        const start = charge.effectiveMonth && charge.effectiveMonth !== '1000-01' ? monthLabel(charge.effectiveMonth) : '';
        meta.textContent = [charge.category, start ? `Depuis ${start}` : '']
            .filter(Boolean).join(' · ');
        info.append(label, meta);
        const amount = document.createElement('span');
        amount.textContent = `${packRevenueMoney(Number(charge.amount) * 100)} / mois`;
        item.append(info, amount);
        if (writable) {
            const modify = document.createElement('button');
            modify.className = 'action-btn secondary';
            modify.type = 'button';
            modify.textContent = 'Modifier';
            modify.setAttribute('aria-label', `Modifier ${charge.label}`);
            modify.addEventListener('click', () => editCharge(charge));
            item.append(modify);
        }
        return item;
    }

    async function load() {
        const sequence = ++loadSequence;
        const selected = month.value;
        writable = false;
        list.replaceChildren();
        refresh.hidden = true;
        updateControls();
        if (!selected) {
            setText('fixedExpenseStatus', 'Choisis le mois à consulter.');
            return;
        }
        setText('fixedExpenseStatus', 'Chargement des charges fixes…');
        try {
            const { charges, writable: canWrite } = await requestFixedExpenses(selected);
            if (sequence !== loadSequence) return;
            writable = canWrite === true && !window.BreteuilUnifiedSitePreview;
            list.replaceChildren(...charges.map(chargeItem));
            let message = '';
            if (canWrite !== true) message = 'Les charges actuelles sont affichées. Leur modification nécessite la migration de la base.';
            else if (!writable) message = 'Aperçu en lecture seule.';
            else if (!charges.length) message = 'Aucune charge fixe pour ce mois.';
            setText('fixedExpenseStatus', message);
        } catch (error) {
            if (sequence !== loadSequence) return;
            writable = false;
            refresh.hidden = false;
            setText('fixedExpenseStatus', 'Impossible de charger les charges fixes de ce mois.');
        }
        updateControls();
    }

    function selectMonth(value) {
        month.value = value;
        if (editing || conflict) clearDraft();
        setExpenseFeedback('');
        return load();
    }

    function syncAccountingMonth() {
        if (!isSelected() || accountingState.expenseSaving) return;
        const selected = selectedAccountingMonth();
        if (selected !== accountingMonth) {
            accountingMonth = selected;
            selectMonth(selected);
        }
    }

    async function save() {
        if (!isSelected() || !writable || conflict || accountingState.expenseSaving || !month.value) return;
        if (editing && editing.month !== month.value) {
            await selectMonth(month.value);
            return;
        }
        const data = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value.trim()]));
        if (!data.label || !data.category || !data.amount || !fields.amount.validity.valid) return;
        data.amount = Number(data.amount);
        data.effectiveMonth = month.value;
        if (editing) {
            Object.assign(data, { id: editing.id, version: editing.version });
        } else if (window.crypto?.randomUUID) {
            const draft = JSON.stringify(data);
            if (creationRequest?.draft !== draft) creationRequest = { draft, id: window.crypto.randomUUID() };
            data.requestId = creationRequest.id;
        }
        accountingState.expenseSaving = true;
        kind.disabled = true;
        updateControls();
        setExpenseFeedback('Enregistrement de la charge fixe…');
        try {
            await requestFixedExpenses(null, data);
            clearDraft();
            await load();
            setExpenseFeedback('Charge fixe enregistrée.', 'success');
            await loadAccounting();
        } catch (error) {
            if (error.status === 409 || ['FIXED_EXPENSE_CONFLICT', 'ACCOUNTING_FIXED_EXPENSE_CONFLICT'].includes(error.message)) {
                conflict = true;
                setExpenseFeedback('Cette charge a changé. Tes saisies sont conservées. Clique sur Modifier pour reprendre la version actuelle.', 'error');
                await load();
            } else if (error.message === 'ACCOUNTING_FIXED_EXPENSES_MIGRATION_REQUIRED') {
                setExpenseFeedback('La modification nécessite la migration de la base. Tes saisies sont conservées.', 'error');
                await load();
            } else {
                const messages = {
                    INVALID_AMOUNT: 'Indique un montant mensuel valide.',
                    INVALID_CATEGORY: 'Choisis une catégorie valide.',
                    INVALID_FIXED_EXPENSE_MONTH: 'Choisis un mois d’effet valide.',
                    INVALID_FIXED_EXPENSE_TEXT: 'Raccourcis les champs trop longs.',
                    AUTH_REQUIRED: 'Connexion admin requise.'
                };
                setExpenseFeedback(messages[error.message] || 'Impossible d’enregistrer la charge fixe. Tes saisies sont conservées.', 'error');
            }
        } finally {
            accountingState.expenseSaving = false;
            kind.disabled = false;
            updateControls();
        }
    }

    kind.addEventListener('change', () => {
        setExpenseFeedback('');
        if (isSelected()) {
            const selected = selectedAccountingMonth();
            if (!month.value || selected !== accountingMonth) {
                accountingMonth = selected;
                selectMonth(selected);
            } else load();
        } else {
            loadSequence++;
            updateControls();
        }
    });
    month.addEventListener('change', () => selectMonth(month.value));
    refresh.addEventListener('click', load);
    cancel.addEventListener('click', () => {
        clearDraft();
        setExpenseFeedback('');
        updateControls();
        fields.label.focus();
    });
    form.addEventListener('reset', clearDraft);
    return { isSelected, save, syncAccountingMonth };
}

async function submitAccountingExpense(event) {
    event.preventDefault();
    if (accountingState.fixedExpense?.isSelected()) return accountingState.fixedExpense.save();
    const receipt = accountingState.expenseReceipt;
    if (accountingState.expenseSaving || receipt?.isBusy() || receipt?.isBlocked()) return;
    const form = event.currentTarget;
    const file = receipt ? receipt.getFile() : document.getElementById('expenseAttachment')?.files?.[0] || null;
    const submit = form.querySelector('button[type="submit"]');
    const controls = ['expenseKind', ...(receipt ? ['expenseCamera', 'expenseAttachment', 'expenseReceiptRemove'] : [])]
        .map(id => document.getElementById(id)).filter(Boolean);
    try {
        const vehicleData = expenseVehiclePayload();
        accountingState.expenseSaving = true;
        if (submit) submit.disabled = true;
        controls.forEach(control => { control.disabled = true; });
        setExpenseFeedback('Enregistrement en cours...');
        const expense = {
            category: document.getElementById('expenseCategory')?.value,
            date: document.getElementById('expenseDate')?.value,
            label: document.getElementById('expenseLabel')?.value,
            amount: document.getElementById('expenseAmount')?.value,
            vendor: document.getElementById('expenseVendor')?.value,
            reference: document.getElementById('expenseReference')?.value,
            notes: document.getElementById('expenseNotes')?.value,
            ...vehicleData
        };
        await postAccountingExpense({ ...expense, attachmentDataUrl: await fileToDataUrl(file) });
        form.reset();
        updateExpenseVehicleChoice();
        const dateInput = document.getElementById('expenseDate');
        if (dateInput) dateInput.value = currentParisDate();
        setExpenseFeedback('Charge enregistree et ajoutee aux decaissements.', 'success');
        await loadAccounting();
    } catch (error) {
        console.error('Charge comptable:', error);
        const messages = {
            INVALID_FILE_TYPE: 'Piece jointe refusee. Utilise seulement un fichier JPG ou PDF.',
            FILE_TOO_LARGE: 'Piece jointe trop lourde. Utilise une image ou un PDF plus leger.',
            FILE_READ_FAILED: 'Impossible de lire la piece jointe.',
            INVALID_CATEGORY: 'Categorie invalide.',
            MISSING_LABEL: 'Indique le libelle de la charge.',
            INVALID_AMOUNT: 'Indique un montant valide.',
            INVALID_DATE: 'Indique une date valide.',
            AUTH_REQUIRED: 'Connexion admin requise.',
            VEHICLE_NOT_FOUND: 'Ce véhicule est introuvable. Recharge le registre des véhicules.',
            VEHICLE_INACTIVE_ON_EXPENSE_DATE: 'Ce véhicule n’était pas en service à la date de cette facture. Vérifie la date ou le véhicule choisi.',
            INVALID_VEHICLE_COST_KIND: 'Choisis le type de coût du véhicule.',
            VEHICLE_REGISTRY_NOT_INSTALLED: 'Le registre des véhicules doit être activé dans la base. Tes saisies sont conservées.',
            VEHICLE_REGISTRY_MIGRATION_REQUIRED: 'Le registre des véhicules doit être activé dans la base. Tes saisies sont conservées.',
            VEHICLE_REGISTRY_UNAVAILABLE: 'Le registre des véhicules est indisponible. Tes saisies sont conservées.'
        };
        setExpenseFeedback(messages[error.message] || "Impossible d'enregistrer cette charge.", 'error');
    } finally {
        accountingState.expenseSaving = false;
        controls.forEach(control => { control.disabled = false; });
        if (submit) submit.disabled = false;
    }
}

async function loadAccounting() {
    if (document.body.dataset.accountingMode === 'expenses') return;
    const sequence = ++accountingState.loadSequence;
    try {
        setFeedback('Chargement de la comptabilite...');
        renderMonthLabel();
        accountingState.fixedExpense?.syncAccountingMonth();
        const start = monthStart(accountingState.month);
        const end = addMonths(start, 1);
        const selectedMonth = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`;
        const isCurrentMonth = selectedMonth === currentParisDate().slice(0, 7);
        renderCashForecast(null, isCurrentMonth ? undefined : 'Sélectionne le mois en cours pour établir une prévision à partir de la trésorerie d’aujourd’hui.');
        if (isCurrentMonth) loadCashForecast(sequence);
        renderStripeInstallmentTracking(null, 'Chargement des échéances Stripe…');
        renderPackRevenue(false, null, 'Chargement des ventes…');
        renderMonthlyResult(null, 'Chargement du calcul…');
        const payload = await fetchAccountingData({ start: start.toISOString(), end: end.toISOString(), includePlanning: '0' });
        if (sequence !== accountingState.loadSequence) return;
        accountingState.data = payload;
        renderMonthlyResult(payload.monthlyOperatingReturn);
        renderKpis(payload.summary);
        const detail = document.getElementById('accountingDetailPanel');
        if (detail?.classList.contains('active')) renderDetail(detail.dataset.detailType);
        renderStripeInstallmentTracking(payload.stripeInstallmentTracking);
        renderPackRevenue();
        renderBreakdown(payload.summary);
        renderIndicators(payload);
        renderInvoices(payload.invoices || []);
        renderCharts();
        setFeedback('');
    } catch (error) {
        if (sequence !== accountingState.loadSequence) return;
        console.error('Comptabilite:', error);
        setFeedback('Impossible de charger la comptabilite pour le moment.', 'error');
        renderMonthlyResult(null, 'Impossible de charger le résultat de ce mois.');
        renderStripeInstallmentTracking(null);
        renderPackRevenue(false, null);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    accountingState.month = monthStart(new Date());
    setupAccountingViews();
    document.getElementById('packRevenuePeriod')?.addEventListener('change', () => renderPackRevenue(true));
    const planningMonth = document.getElementById('plannedLessonMonth');
    if (planningMonth) {
        planningMonth.value = currentParisDate().slice(0, 7);
        planningMonth.addEventListener('change', loadPlannedLessonGain);
        document.getElementById('plannedLessonGranularity').addEventListener('change', () => renderPlannedLessonGain());
        document.getElementById('plannedLessonWeek').addEventListener('change', () => renderPlannedLessonGain());
        loadPlannedLessonGain();
    }
    document.getElementById('prevMonthBtn')?.addEventListener('click', () => {
        accountingState.month = addMonths(accountingState.month, -1);
        loadAccounting();
    });
    document.getElementById('nextMonthBtn')?.addEventListener('click', () => {
        accountingState.month = addMonths(accountingState.month, 1);
        loadAccounting();
    });
    document.getElementById('monthPicker')?.addEventListener('change', (event) => {
        if (!event.target.value) return;
        accountingState.month = monthStart(new Date(`${event.target.value}-01T12:00:00`));
        loadAccounting();
    });
    document.getElementById('downloadInvoicesBtn')?.addEventListener('click', downloadInvoicesCsv);
    document.getElementById('transferInvoicesBtn')?.addEventListener('click', transferInvoicesByEmail);
    const expenseDate = document.getElementById('expenseDate');
    if (expenseDate && !expenseDate.value) expenseDate.value = currentParisDate();
    const expenseForm = document.getElementById('accountingExpenseForm');
    if (expenseForm) {
        accountingState.expenseReceipt = window.AdminExpenseReceipt?.connect(expenseForm, currentParisDate) || null;
        accountingState.fixedExpense = connectFixedExpenses(expenseForm);
        expenseForm.addEventListener('submit', submitAccountingExpense);
    }
    document.getElementById('expenseVehicle')?.addEventListener('change', updateExpenseVehicleChoice);
    document.getElementById('refreshExpenseVehicles')?.addEventListener('click', loadExpenseVehicles);
    loadExpenseVehicles();
    document.getElementById('detailCloseBtn')?.addEventListener('click', () => {
        document.getElementById('accountingDetailPanel')?.classList.remove('active');
    });
    document.querySelectorAll('.kpi[data-detail]').forEach((card) => {
        const hint = card.querySelector('.kpi-hint');
        if (hint) {
            const extra = card.dataset.detail === 'decaissements'
                ? '<button type="button" class="charge-toggle" id="openExpenseFormBtn"><i class="fas fa-plus"></i> Entrer des charges</button>'
                : '';
            hint.innerHTML = `<button type="button" class="detail-toggle" data-detail="${card.dataset.detail}">D&eacute;tails</button>${extra}`;
        }
    });
    document.querySelectorAll('.detail-toggle[data-detail]').forEach((button) => {
        button.addEventListener('click', (event) => {
            event.stopPropagation();
            renderDetail(button.dataset.detail, button);
        });
    });
    document.getElementById('openExpenseFormBtn')?.addEventListener('click', (event) => {
        event.stopPropagation();
        showExpensePanel();
    });
    window.addEventListener?.('hashchange', openManualPackReceiptsFromHash);
    loadManualPackReceipts();
    loadAccounting();
});

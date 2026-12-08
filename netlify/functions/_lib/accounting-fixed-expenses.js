const LEGACY_EFFECTIVE_MONTH = '1000-01';
const FIXED_EXPENSE_TABLE = 'accounting_fixed_expense_versions';
const SAVE_FIXED_EXPENSE_RPC = 'save_accounting_fixed_expense';
const MONTH_FORMAT = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const UUID_FORMAT = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const SHARED_VEHICLE_INSURANCE_ID = '644f5b1d-b50a-4a33-a695-96d678c44d02';
const CATEGORIES = new Set([
    'Personnel',
    'Vehicules',
    'Local',
    'Informatique & logiciels',
    'Comptabilite & administratif',
    'Marketing & commercial',
    'Banque & paiements',
    'Fiscalite & taxes',
    'Pedagogie & reglementation',
    'Entretien general & fournitures',
    'Assurances',
    'Telecommunications',
    'Imprevus & pertes',
    'Amortissements hors vehicules',
    'Dirigeant'
]);

// Identifiers match the migration, so the default charges stay editable after installation.
const LEGACY_FIXED_EXPENSES = Object.freeze([
    { id: '644f5b1d-b50a-4a33-a695-96d678c44d01', label: 'Loyer local', category: 'Local', amount: 670 },
    { id: SHARED_VEHICLE_INSURANCE_ID, label: 'Assurance véhicules', category: 'Vehicules', amount: 1500 },
    { id: '644f5b1d-b50a-4a33-a695-96d678c44d03', label: 'Entoria', category: 'Assurances', amount: 300 },
    { id: '644f5b1d-b50a-4a33-a695-96d678c44d04', label: 'Mutuelle', category: 'Personnel', amount: 150 },
    { id: '644f5b1d-b50a-4a33-a695-96d678c44d05', label: 'Organisme de formation', category: 'Pedagogie & reglementation', amount: 700 }
].map(charge => Object.freeze({
    ...charge, effectiveMonth: LEGACY_EFFECTIVE_MONTH, version: charge.id,
    vendor: '', reference: '', notes: ''
})));

function validFixedExpenseMonth(value) {
    return typeof value === 'string' && MONTH_FORMAT.test(value);
}

function failure(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

function isFixedExpenseMigrationMissing(error) {
    return ['42P01', '42883', 'PGRST205', 'PGRST202'].includes(error?.code)
        || /(?:accounting_fixed_expense_versions|save_accounting_fixed_expense).*schema cache/i.test(String(error?.message || ''));
}

function toFixedExpenseVersion(row) {
    return {
        id: row.id,
        version: row.version,
        effectiveMonth: row.effective_month.slice(0, 7),
        label: row.label,
        category: row.category,
        amount: Number(row.amount),
        vendor: row.vendor || '',
        reference: row.reference || '',
        notes: row.notes || ''
    };
}

async function loadFixedExpenseVersions(supabase) {
    const versions = [];
    const pageSize = 1000;
    for (let start = 0; ; start += pageSize) {
        const { data, error } = await supabase.from(FIXED_EXPENSE_TABLE)
            .select('id,version,effective_month,label,category,amount,vendor,reference,notes')
            .order('id')
            .order('effective_month')
            .range(start, start + pageSize - 1);
        if (error) {
            if (!start && isFixedExpenseMigrationMissing(error)) {
                return { versions: LEGACY_FIXED_EXPENSES.map(row => ({ ...row })), writable: false };
            }
            throw error;
        }
        const rows = data || [];
        versions.push(...rows.map(toFixedExpenseVersion));
        if (rows.length < pageSize) return { versions, writable: true };
    }
}

function fixedChargesForMonth(versions, month) {
    const selected = new Map();
    for (const row of versions) {
        if (row.effectiveMonth > month) continue;
        const current = selected.get(row.id);
        if (!current || current.effectiveMonth < row.effectiveMonth) selected.set(row.id, row);
    }
    return [...selected.values()].sort((a, b) => a.label.localeCompare(b.label, 'fr') || a.id.localeCompare(b.id));
}

function optionalText(value, maxLength) {
    if (value == null) return '';
    if (typeof value !== 'string' || value.trim().length > maxLength) throw failure('INVALID_FIXED_EXPENSE_TEXT');
    return value.trim();
}

function cleanFixedExpense(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw failure('INVALID_JSON');
    const { id = null, version = null, requestId = null, effectiveMonth, category, amount } = body;
    if (id !== null && (typeof id !== 'string' || !UUID_FORMAT.test(id))) throw failure('INVALID_FIXED_EXPENSE_ID');
    if (id === null ? version !== null : typeof version !== 'string' || !UUID_FORMAT.test(version)) {
        throw failure('INVALID_FIXED_EXPENSE_VERSION');
    }
    if (requestId !== null && (id !== null || typeof requestId !== 'string' || !UUID_FORMAT.test(requestId))) {
        throw failure('INVALID_FIXED_EXPENSE_REQUEST');
    }
    if (!validFixedExpenseMonth(effectiveMonth)) throw failure('INVALID_FIXED_EXPENSE_MONTH');
    if (!CATEGORIES.has(category)) throw failure('INVALID_CATEGORY');
    const label = optionalText(body.label, 180);
    if (!label) throw failure('MISSING_LABEL');
    const amountText = typeof amount === 'number' || typeof amount === 'string' ? String(amount).trim() : '';
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(amountText) || (id === null && Number(amountText) === 0)) {
        throw failure('INVALID_AMOUNT');
    }
    return {
        id, version, requestId, effectiveMonth, category, label, amount: Number(amountText),
        vendor: optionalText(body.vendor, 160), reference: optionalText(body.reference, 120),
        notes: optionalText(body.notes, 700)
    };
}

async function saveFixedExpense(supabase, body, actorEmail) {
    const expense = cleanFixedExpense(body);
    const { error } = await supabase.rpc(SAVE_FIXED_EXPENSE_RPC, {
        p_id: expense.id,
        p_expected_version: expense.version,
        p_effective_month: expense.effectiveMonth + '-01',
        p_category: expense.category,
        p_label: expense.label,
        p_amount: expense.amount,
        p_vendor: expense.vendor,
        p_reference: expense.reference,
        p_notes: expense.notes,
        p_actor_email: actorEmail || null,
        p_request_id: expense.requestId
    });
    if (!error) return;
    if (isFixedExpenseMigrationMissing(error)) throw failure('ACCOUNTING_FIXED_EXPENSES_MIGRATION_REQUIRED', 424);
    if (error.message === 'ACCOUNTING_FIXED_EXPENSE_CONFLICT') throw failure(error.message, 409);
    if (error.message === 'ACCOUNTING_FIXED_EXPENSE_NOT_FOUND') throw failure(error.message, 404);
    throw error;
}

module.exports = {
    LEGACY_FIXED_EXPENSES, SHARED_VEHICLE_INSURANCE_ID, loadFixedExpenseVersions, fixedChargesForMonth,
    validFixedExpenseMonth, saveFixedExpense
};

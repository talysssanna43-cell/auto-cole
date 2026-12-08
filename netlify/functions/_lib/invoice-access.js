const { invoiceDescription } = require('./invoice-description');
function targetEmail(session, query = {}) {
    const email = String(session.app_role === 'admin' ? query.email || '' : session.email || '').trim().toLowerCase();
    if (!email) throw new Error('EMAIL_REQUIRED');
    return email;
}
function pattern(email) { return email.replace(/[\\%_]/g, '\\$&'); }
function needsPaymentEvidence(row) {
    if (row.issuance_snapshot?.version === 1) return row.issuance_snapshot.payment_evidence_required === true;
    return row.payment_method === 'admin' && /^FACT-ADMIN-\d{14}-/i.test(row.invoice_number || '') && !row.admin_operation_id;
}
function splitInvoices(rows) {
    const hidden = new Set(rows.flatMap(row => row.supersedes_invoice_ids || []));
    return { invoices: rows.filter(row => !hidden.has(row.id)), archived_invoices: rows.filter(row => hidden.has(row.id)) };
}

async function classicContractInvoiceSummaries(db, email) {
    if (typeof db.rpc !== 'function') return {};
    const result = await db.rpc('list_classic_contract_invoice_summaries', { p_student_email: email });
    if (!result.error && Array.isArray(result.data)) return { classic_contract_settlements: result.data };
    if (['PGRST202', '42883'].includes(result.error?.code)) return {};
    // The historical invoices still load if the additional reconciliation read fails.
    console.error('classic-contract-invoices:', result.error?.code || 'INVALID_RESULT');
    return { classic_reconciliation_unavailable: true };
}

async function listInvoices(db, email) {
    const rows = [];
    for (let offset = 0; ; offset += 200) {
        const result = await db.from('invoices').select('*').ilike('user_email', pattern(email))
            .order('payment_date', { ascending: false }).order('id').range(offset, offset + 199);
        if (result.error) throw result.error;
        rows.push(...(result.data || []).map(row => {
            const presentation = invoiceDescription(row);
            return { ...row, display_description: presentation.description, lesson_duration_label: presentation.durationLine,
                payment_evidence_required: needsPaymentEvidence(row) };
        }));
        if ((result.data || []).length < 200) return { ...splitInvoices(rows), ...await classicContractInvoiceSummaries(db, email) };
    }
}
module.exports = { targetEmail, pattern, splitInvoices, listInvoices, needsPaymentEvidence };

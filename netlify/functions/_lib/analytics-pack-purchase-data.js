const RECEIPT_FIELDS = 'id,created_at,user_email,customer_email,pack_id,amount_eur,amount,currency,payment_method,payment_status,stripe_payment_intent_id,payment_id,hours_purchased,transmission_type,lesson_unit_minutes,installments_count,metadata';
const INVOICE_FIELDS = 'id,invoice_number,created_at,payment_date,user_email,forfait,amount,payment_method,stripe_payment_intent_id,hours_purchased,lesson_unit_minutes,invoice_kind,pack_total_courses,admin_operation_id,lesson_contract_id';
const ORDER_FIELDS = 'id,user_email,pack_id,amount_cents,courses,lesson_unit_minutes,transmission,status,payment_reference,created_at,paid_at,lesson_contract_id';
const LEDGER_FIELDS = 'id,user_email,payment_reference,amount,source,created_at,hours_credited';
const PLAN_FIELDS = 'id,initial_payment_intent_id,pack_id,transmission_type,hours_purchased,paid_installments,status,created_at,total_amount_cents';

const reference = row => row.stripe_payment_intent_id || row.payment_id || row.payment_reference;
const unique = values => [...new Set(values.filter(Boolean))];

async function loadPackPurchaseBase(db, fetchAll, start, end) {
    const [orders, ledger] = await Promise.all([
        fetchAll(() => db.from('pack_purchase_orders').select(ORDER_FIELDS)
            .gte('paid_at', start).lt('paid_at', end)
            .in('status', ['paid_pending_review', 'active']).order('paid_at').order('id')),
        fetchAll(() => db.from('stripe_payment_ledger').select(LEDGER_FIELDS)
            .gte('created_at', start).lt('created_at', end).order('created_at').order('id'))
    ]);
    return { orders, ledger };
}

async function loadByReferences(db, fetchAll, table, fields, column, values) {
    const rows = [];
    for (let index = 0; index < values.length; index += 100) {
        rows.push(...await fetchAll(() => db.from(table).select(fields)
            .in(column, values.slice(index, index + 100)).order('id')));
    }
    return rows;
}

async function completePackPurchaseContext(db, fetchAll, base, { notifications, receipts, invoices }) {
    const references = unique([...notifications, ...receipts, ...invoices].map(reference));
    const orderReferences = new Set(base.orders.map(reference));
    const ledgerReferences = new Set(base.ledger.map(reference));
    const [linkedOrders, linkedLedger, plans] = await Promise.all([
        loadByReferences(db, fetchAll, 'pack_purchase_orders', ORDER_FIELDS, 'payment_reference',
            references.filter(value => !orderReferences.has(value))),
        loadByReferences(db, fetchAll, 'stripe_payment_ledger', LEDGER_FIELDS, 'payment_reference',
            references.filter(value => !ledgerReferences.has(value))),
        loadByReferences(db, fetchAll, 'installment_plans', PLAN_FIELDS, 'initial_payment_intent_id', references)
    ]);
    return { orders: [...base.orders, ...linkedOrders], ledger: [...base.ledger, ...linkedLedger], plans };
}

module.exports = { RECEIPT_FIELDS, INVOICE_FIELDS, loadPackPurchaseBase, completePackPurchaseContext };

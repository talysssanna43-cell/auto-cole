const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');

const manualMethods = new Set(['cash', 'cheque', 'virement']);
const paidStatuses = new Set(['paid', 'completed', 'succeeded']);
const receiptSources = new Set(['pack', 'installment', 'professional']);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const missingSchema = err => ['PGRST202', 'PGRST205', '42883', '42P01'].includes(err?.code);

function paymentMethod(value) {
    const key = String(value || '').trim().toLowerCase();
    if (/^stripe(?:_|$)/.test(key) || ['card', 'cb', 'carte'].includes(key)) return 'stripe';
    if (['cash', 'cash_installment', 'especes', 'espèces'].includes(key)) return 'cash';
    if (['cheque', 'chèque', 'check'].includes(key)) return 'cheque';
    if (['virement', 'bank_transfer', 'transfer'].includes(key)) return 'virement';
    return key.startsWith('paypal') ? 'paypal' : null;
}

function buildPaymentHistory(payments, invoices, plans, pendingReceipts) {
    const byReference = new Map(payments.filter(row => row.stripe_payment_intent_id)
        .map(row => [row.stripe_payment_intent_id, row]));
    const seen = new Set();
    const history = [];
    for (const invoice of invoices) {
        const method = paymentMethod(invoice.payment_method);
        const cents = Math.round(Number(invoice.amount) * 100);
        if (!method || !invoice.payment_date || !Number.isSafeInteger(cents) || cents <= 0
            || pendingReceipts.has(invoice.id) || invoice.invoice_kind === 'pack_amendment'
            || (invoice.stripe_payment_intent_id && seen.has(invoice.stripe_payment_intent_id))) continue;
        const linked = byReference.get(invoice.stripe_payment_intent_id);
        if (linked && !paidStatuses.has(linked.payment_status)) continue;
        seen.add(invoice.id);
        if (invoice.stripe_payment_intent_id) seen.add(invoice.stripe_payment_intent_id);
        history.push({ method, cents, date: invoice.payment_date, label: invoice.forfait,
            proof: invoice.invoice_number, contract_id: invoice.lesson_contract_id });
    }
    for (const payment of payments) {
        const method = paymentMethod(payment.payment_method);
        const cents = Math.round(Number(payment.amount_eur ?? payment.amount) * 100);
        const reference = payment.stripe_payment_intent_id || payment.payment_id;
        if (!method || !paidStatuses.has(payment.payment_status) || !payment.created_at
            || !Number.isSafeInteger(cents) || cents <= 0 || seen.has(reference)
            || seen.has(payment.metadata?.invoice_id)) continue;
        if (reference) seen.add(reference);
        history.push({ method, cents, date: payment.created_at, label: payment.pack_label || payment.pack_id,
            proof: payment.metadata?.invoice_number || null, contract_id: payment.metadata?.contract_id || null });
    }
    return {
        history: history.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 40),
        stripe_plans: plans.map(plan => ({ label: plan.pack_label, total_cents: plan.total_amount_cents,
            count: plan.installment_count, paid_count: plan.paid_installments, next: plan.next_charge_at, status: plan.status }))
    };
}

async function data(query) {
    const result = await query;
    if (result.error) throw result.error;
    return result.data;
}

async function loadProfile(db, student) {
    const email = student.email.replace(/[\\%_]/g, '\\$&');
    const recent = (table, fields, column = 'user_email', owner = email) =>
        db.from(table).select(fields).ilike(column, owner).order('created_at', { ascending: false }).limit(80);
    const paymentFields = 'id,created_at,amount,amount_eur,pack_id,pack_label,payment_method,payment_status,payment_id,stripe_payment_intent_id,metadata';
    const [payments, customerPayments, invoices, registrations, plans, agency, pack, professionalResult] = await Promise.all([
        data(recent('payments', paymentFields)),
        data(recent('payments', paymentFields, 'customer_email').is('user_email', null)),
        data(recent('invoices', 'id,amount,forfait,payment_date,payment_method,invoice_number,invoice_kind,stripe_payment_intent_id,lesson_contract_id')),
        data(recent('inscription_notifications', 'pack,payment_method,created_at').neq('pack', 'Paiement cash').limit(15)),
        data(recent('installment_plans', 'pack_label,total_amount_cents,installment_count,paid_installments,next_charge_at,status').limit(20)),
        data(db.from('agency_cash_installments').select('id,pack_label,payment_method,first_paid_on,first_amount_cents,second_due_on,second_paid_on,second_amount_cents,second_not_received_at,status')
            .eq('student_id', student.id).order('created_at', { ascending: false }).limit(40)),
        data(db.from('admin_pack_payment_receipts').select('id,pack_label,payment_method,amount_cents,status,invoice_id,paid_on')
            .eq('student_id', student.id).order('created_at', { ascending: false }).limit(40)),
        db.rpc('admin_student_professional_receipts', { p_student_id: student.id })
    ]);
    if (professionalResult.error && !missingSchema(professionalResult.error)) throw professionalResult.error;
    const collectionEnabled = !professionalResult.error;
    const professional = professionalResult.data || [];
    const manual = [
        ...pack.map(row => ({ kind: 'pack', id: row.id, label: row.pack_label, method: row.payment_method,
            cents: row.amount_cents, paid_on: row.paid_on })),
        ...agency.map(row => ({ kind: 'installment', id: row.id, label: row.pack_label, method: row.payment_method,
            cents: row.second_amount_cents, paid_on: row.second_paid_on, due_on: row.second_due_on,
            first_paid_on: row.first_paid_on, first_cents: row.first_amount_cents, checked_at: row.second_not_received_at })),
        ...professional.map(row => ({ kind: 'professional', id: row.id, contract_id: row.contract_id, label: row.label,
            method: row.method, cents: row.amount_cents, paid_on: row.paid_on, due_on: row.planned_on,
            stage: row.stage, can_collect: row.can_collect }))
    ].filter(row => manualMethods.has(row.method));
    if (collectionEnabled && manual.length) {
        const checks = await data(db.from('admin_payment_collection_checks').select('source,receipt_id,checked_at')
            .in('receipt_id', manual.map(row => row.id)));
        const byReceipt = new Map(checks.map(row => [row.source + ':' + row.receipt_id, row.checked_at]));
        for (const row of manual) row.checked_at ||= byReceipt.get(row.kind + ':' + row.id) || null;
    }
    const registration = registrations.find(row => row.pack === student.forfait) || registrations[0];
    return {
        ...buildPaymentHistory([...payments, ...customerPayments], invoices, plans, new Set(pack.filter(row => !row.paid_on).map(row => row.invoice_id))),
        selected_method: paymentMethod(registration?.payment_method),
        manual,
        collection_enabled: collectionEnabled
    };
}

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const body = event.httpMethod === 'POST' ? parseJsonBody(event) : event.queryStringParameters;
        const id = String(body?.student_id || '');
        if (!/^[1-9]\d{0,14}$/.test(id)) return response(400, { ok: false, error: 'INVALID_STUDENT_ID' });
        if (event.httpMethod === 'GET') {
            const student = await data(db.from('users').select('id,email,forfait').eq('id', id)
                .is('account_deleted_at', null).maybeSingle());
            if (!student) return response(404, { ok: false, error: 'STUDENT_NOT_FOUND' });
            return response(200, { ok: true, ...(await loadProfile(db, student)) });
        }
        if (body.action !== 'not_received' || !receiptSources.has(body.kind)
            || typeof body.id !== 'string' || !uuid.test(body.id)) {
            return response(400, { ok: false, error: 'INVALID_PAYMENT_CHECK' });
        }
        const checkedAt = await data(db.rpc('admin_mark_payment_not_collected', {
            p_student_id: id, p_source: body.kind, p_receipt_id: body.id, p_actor: session.email
        }));
        return response(200, { ok: true, checked_at: checkedAt });
    } catch (error) {
        if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error?.message)) {
            return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        }
        if (error?.message === 'PAYMENT_CHECK_NOT_OPEN') return response(409, { ok: false, error: error.message });
        console.error('admin-student-payments:', error?.code || error?.message);
        return response(503, { ok: false, error: 'PAYMENT_PROFILE_UNAVAILABLE' });
    }
};

exports.buildPaymentHistory = buildPaymentHistory;

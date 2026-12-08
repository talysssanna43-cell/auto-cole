const { response } = require('./http');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_CENTS = 2147483647;
const parisDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const LEGACY_PLAN_FIELDS = ['id', 'student_email', 'pack_id', 'pack_label', 'total_cents', 'first_amount_cents', 'first_paid_on',
    'first_invoice_id', 'second_amount_cents', 'second_due_on', 'second_paid_on', 'second_invoice_id', 'status'];
const PLAN_FIELDS = [...LEGACY_PLAN_FIELDS, 'payment_method', 'second_not_received_at'];
const CONFLICTS = new Set(['CASH_INSTALLMENT_ALREADY_PAID', 'CASH_INSTALLMENT_AMOUNT_MISMATCH', 'CASH_INSTALLMENT_REQUEST_REUSED',
    'AGENCY_MANUAL_INSTALLMENT_REQUIRED']);

function paymentDate(value, now = new Date()) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01' || value > parisDate.format(now)) return null;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function assertCashRegistrationInput(input, totalCents) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.request_id !== 'string' || !UUID.test(input.request_id)
        || !Number.isSafeInteger(totalCents) || totalCents <= 0 || totalCents > MAX_CENTS
        || !Number.isSafeInteger(input.first_amount_cents) || input.first_amount_cents <= 0 || input.first_amount_cents >= totalCents) {
        throw Error('INVALID_CASH_INSTALLMENT');
    }
    const paidOn = paymentDate(input.first_paid_on);
    if (!paidOn) throw Error('INVALID_CASH_PAYMENT_DATE');
    return { requestId: input.request_id.toLowerCase(), firstAmountCents: input.first_amount_cents, firstPaidOn: paidOn };
}

function assertCashCollectionInput(input) {
    if (!input || input.confirmed !== true || typeof input.plan_id !== 'string' || !UUID.test(input.plan_id)
        || typeof input.request_id !== 'string' || !UUID.test(input.request_id)
        || !Number.isSafeInteger(input.amount_cents) || input.amount_cents <= 0 || input.amount_cents > MAX_CENTS) {
        throw Error('INVALID_CASH_INSTALLMENT');
    }
    const paidOn = paymentDate(input.paid_on);
    if (!paidOn) throw Error('INVALID_CASH_PAYMENT_DATE');
    return { planId: input.plan_id.toLowerCase(), requestId: input.request_id.toLowerCase(), amountCents: input.amount_cents, paidOn };
}

function assertAgencyReceiptReference(value) {
    const reference = typeof value === 'string' ? value.trim() : '';
    if (reference.length < 3 || reference.length > 200) throw Error('INVALID_AGENCY_PAYMENT_REFERENCE');
    return reference;
}

function assertAgencyPlanId(value) {
    if (typeof value !== 'string' || !UUID.test(value)) throw Error('INVALID_CASH_INSTALLMENT');
    return value.toLowerCase();
}

function cashInstallmentErrorResponse(error) {
    const reason = error?.message;
    if (['PGRST202', 'PGRST205', '42883', '42P01'].includes(error?.code)
        && /agency_cash_installments|agency_cash_installment_registration|agency_cash_second_installment|mark_agency_second_installment_not_received/i.test(String(reason || ''))) {
        return response(503, { ok: false, error: 'CASH_INSTALLMENTS_NOT_INSTALLED' });
    }
    if (CONFLICTS.has(reason)) return response(409, { ok: false, error: reason });
    if (['INVALID_CASH_INSTALLMENT', 'INVALID_CASH_PAYMENT_DATE', 'INVALID_AGENCY_PAYMENT_REFERENCE'].includes(reason)) {
        return response(400, { ok: false, error: reason });
    }
    if (['STUDENT_NOT_FOUND', 'CASH_INSTALLMENT_NOT_FOUND'].includes(reason)) return response(404, { ok: false, error: reason });
    return null;
}

function publicCashPlan(plan, currentEmail = plan?.student_email) {
    if (!plan || !UUID.test(plan.id || '') || !['open', 'paid'].includes(plan.status)) throw Error('INVALID_CASH_INSTALLMENT_RESPONSE');
    return { ...Object.fromEntries(PLAN_FIELDS.map(field => [field, plan[field] ?? null])),
        student_email: currentEmail, payment_method: plan.payment_method ?? 'cash' };
}

module.exports = { PLAN_FIELDS, LEGACY_PLAN_FIELDS, assertCashRegistrationInput, assertCashCollectionInput,
    assertAgencyPlanId, assertAgencyReceiptReference, cashInstallmentErrorResponse, publicCashPlan };

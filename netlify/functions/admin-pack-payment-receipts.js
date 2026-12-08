const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { dateOnly, parisDate } = require('./_lib/vehicle-registry');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 200;

const pendingPackPayments = query => query.eq('status', 'pending');
const pendingAgencyInstallments = query => query.eq('status', 'open')
    .or(`payment_method.in.(cheque,virement),and(payment_method.eq.cash,second_due_on.lt.${parisDate()})`);

function manualInstallmentsNotInstalled(error) {
    return ['42P01', 'PGRST205'].includes(error.code)
        || (['42703', 'PGRST204'].includes(error.code)
            && /payment_method|second_not_received_at/.test(String(error.message || '')));
}

async function countPendingPayments(supabase) {
    const options = { count: 'exact' };
    const [reminders, installments] = await Promise.all([
        pendingPackPayments(supabase.from('admin_pack_payment_receipts').select('id', options)).limit(1),
        pendingAgencyInstallments(supabase.from('agency_cash_installments').select('id', options)).limit(1)
    ]);
    if (reminders.error) throw reminders.error;
    if (installments.error && !manualInstallmentsNotInstalled(installments.error)) throw installments.error;

    const counts = [reminders.count, installments.error ? 0 : installments.count];
    if (counts.some(count => !Number.isSafeInteger(count) || count < 0)) {
        throw Error('PACK_PAYMENT_RECEIPTS_UNAVAILABLE');
    }
    return counts[0] + counts[1];
}

async function listReminders(supabase) {
    const reminders = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
        const query = supabase.from('admin_pack_payment_receipts')
            .select('id,user_email,student_name,pack_label,amount_cents,payment_method,created_at');
        const { data, error } = await pendingPackPayments(query).order('created_at').order('id').range(offset, offset + PAGE_SIZE - 1);
        if (error) throw error;
        reminders.push(...data);
        if (data.length < PAGE_SIZE) return reminders;
    }
}

async function listManualInstallments(supabase) {
    const installments = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
        const query = supabase.from('agency_cash_installments')
            .select('id,student_email,pack_label,payment_method,second_amount_cents,first_paid_on,second_due_on,second_not_received_at,student:users!agency_cash_installments_student_id_fkey(email,prenom,nom)');
        const { data, error } = await pendingAgencyInstallments(query)
            .order('second_due_on').order('id').range(offset, offset + PAGE_SIZE - 1);
        if (error) {
            // Allow the previous one-payment receipts to remain available during migration.
            if (manualInstallmentsNotInstalled(error)) return [];
            throw error;
        }
        for (const { student, ...plan } of data) {
            installments.push({
                id: plan.id,
                user_email: student?.email || plan.student_email,
                student_name: [student?.prenom, student?.nom].filter(Boolean).join(' '),
                pack_label: plan.pack_label,
                payment_method: plan.payment_method,
                amount_cents: plan.second_amount_cents,
                first_paid_on: plan.first_paid_on,
                second_due_on: plan.second_due_on,
                second_not_received_at: plan.second_not_received_at
            });
        }
        if (data.length < PAGE_SIZE) return installments;
    }
}

function validReceiptEvidence(paidOn, reference) {
    return paidOn && paidOn >= '0001-01-01' && paidOn <= parisDate() && reference.length >= 3 && reference.length <= 200;
}

async function decideManualInstallment(supabase, body, actor) {
    if (body.confirmed !== true || typeof body.id !== 'string' || !UUID.test(body.id)) {
        return response(400, { ok: false, error: 'INVALID_PACK_PAYMENT_RECEIPT' });
    }
    if (body.action === 'not_received') {
        const { data, error } = await supabase.rpc('mark_agency_second_installment_not_received', {
            p_plan_id: body.id, p_actor: actor
        });
        if (error) throw error;
        if (data?.ok !== true || data.plan?.status !== 'open' || !data.plan.second_not_received_at) {
            throw Error('PACK_PAYMENT_RECEIPTS_UNAVAILABLE');
        }
        return response(200, { ok: true, second_not_received_at: data.plan.second_not_received_at });
    }
    const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
    const paidOn = dateOnly(body.paid_on);
    if (body.action !== 'received' || !validReceiptEvidence(paidOn, reference) || !Number.isSafeInteger(body.amount_cents)
        || body.amount_cents <= 0 || body.amount_cents > 2147483647) {
        return response(400, { ok: false, error: 'INVALID_PACK_PAYMENT_RECEIPT' });
    }
    const { data, error } = await supabase.rpc('record_agency_cash_second_installment', {
        p_plan_id: body.id, p_request_id: body.id, p_amount_cents: body.amount_cents,
        p_paid_on: paidOn, p_actor: actor, p_receipt_reference: reference
    });
    if (error) throw error;
    if (data?.ok !== true || data.plan?.status !== 'paid' || !data.invoice?.id) {
        throw Error('PACK_PAYMENT_RECEIPTS_UNAVAILABLE');
    }
    return response(200, { ok: true, invoice_id: data.invoice.id, duplicate: data.duplicate === true });
}

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);
        if (event.httpMethod === 'GET') {
            if (event.queryStringParameters?.view === 'count') {
                return response(200, { ok: true, count: await countPendingPayments(supabase) });
            }
            const [reminders, installments] = await Promise.all([listReminders(supabase), listManualInstallments(supabase)]);
            return response(200, { ok: true, reminders, installments });
        }

        const body = parseJsonBody(event);
        if (body?.kind === 'installment') return await decideManualInstallment(supabase, body, session.email);
        const reference = typeof body?.reference === 'string' ? body.reference.trim() : '';
        const paidOn = dateOnly(body?.paid_on);
        if (body?.confirmed !== true || typeof body.id !== 'string' || !UUID.test(body.id)
            || !validReceiptEvidence(paidOn, reference)) {
            return response(400, { ok: false, error: 'INVALID_PACK_PAYMENT_RECEIPT' });
        }
        const { data, error } = await supabase.rpc('confirm_admin_pack_payment_receipt', {
            p_receipt_id: body.id, p_paid_on: paidOn, p_receipt_reference: reference, p_actor: session.email
        });
        if (error) throw error;
        if (data?.ok !== true || !data.invoice_id) throw Error('PACK_PAYMENT_RECEIPTS_UNAVAILABLE');
        return response(200, { ok: true, invoice_id: data.invoice_id, duplicate: data.duplicate === true });
    } catch (error) {
        if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error?.message)) {
            return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        }
        if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error?.code)) {
            return response(503, { ok: false, error: 'PACK_PAYMENT_RECEIPTS_NOT_INSTALLED' });
        }
        const status = {
            INVALID_PACK_PAYMENT_RECEIPT: 400,
            PACK_PAYMENT_RECEIPT_NOT_FOUND: 404,
            PACK_PAYMENT_RECEIPT_ALREADY_CONFIRMED: 409,
            INVALID_AGENCY_PAYMENT_REFERENCE: 400,
            INVALID_CASH_INSTALLMENT: 400,
            INVALID_CASH_PAYMENT_DATE: 400,
            CASH_INSTALLMENT_NOT_FOUND: 404,
            AGENCY_MANUAL_INSTALLMENT_REQUIRED: 409,
            CASH_INSTALLMENT_ALREADY_PAID: 409,
            CASH_INSTALLMENT_AMOUNT_MISMATCH: 409,
            CASH_INSTALLMENT_REQUEST_REUSED: 409
        }[error?.message];
        if (status) return response(status, { ok: false, error: error.message });
        console.error('admin-pack-payment-receipts:', error?.code || error?.message || 'UNAVAILABLE');
        return response(503, { ok: false, error: 'PACK_PAYMENT_RECEIPTS_UNAVAILABLE' });
    }
};

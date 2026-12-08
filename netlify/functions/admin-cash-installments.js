const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { PLAN_FIELDS, LEGACY_PLAN_FIELDS, assertAgencyPlanId, assertAgencyReceiptReference,
    assertCashCollectionInput, cashInstallmentErrorResponse, publicCashPlan } = require('./_lib/agency-cash-installments');

async function listStudentPlans(supabase, value) {
    const email = String(value || '').trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return response(400, { ok: false, error: 'EMAIL_REQUIRED' });
    const student = await supabase.from('users').select('id,email')
        .ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (student.error) throw student.error;
    if (!student.data) throw Error('STUDENT_NOT_FOUND');
    const list = fields => supabase.from('agency_cash_installments').select(fields.join(','))
        .eq('student_id', student.data.id).order('created_at', { ascending: false }).order('id').limit(200);
    let result = await list(PLAN_FIELDS);
    if (['42703','PGRST204'].includes(result.error?.code)
        && /payment_method|second_not_received_at/.test(result.error?.message || '')) result = await list(LEGACY_PLAN_FIELDS);
    if (result.error) throw result.error;
    return response(200, { ok: true, plans: (result.data || []).map(plan => publicCashPlan(plan, email)) });
}

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);
        if (event.httpMethod === 'GET') return await listStudentPlans(supabase, event.queryStringParameters?.email);

        const body = parseJsonBody(event);
        if (body?.action === 'mark_not_received') {
            const planId = assertAgencyPlanId(body.plan_id);
            if (body.confirmed !== true) throw Error('INVALID_CASH_INSTALLMENT');
            const { data, error } = await supabase.rpc('mark_agency_second_installment_not_received', {
                p_plan_id: planId, p_actor: session.email
            });
            if (error) throw error;
            if (data?.ok !== true || !data.plan?.second_not_received_at) throw Error('INVALID_CASH_INSTALLMENT_RESPONSE');
            return response(200, { ok: true, plan: publicCashPlan(data.plan) });
        }
        const input = assertCashCollectionInput(body);
        const reference = body.reference == null ? null : assertAgencyReceiptReference(body.reference);
        const { data, error } = await supabase.rpc('record_agency_cash_second_installment', {
            p_plan_id: input.planId, p_request_id: input.requestId, p_amount_cents: input.amountCents,
            p_paid_on: input.paidOn, p_actor: session.email,
            ...(reference ? { p_receipt_reference: reference } : {})
        });
        if (error) throw error;
        if (data?.ok !== true || data.plan?.status !== 'paid' || !data.invoice?.id) throw Error('INVALID_CASH_INSTALLMENT_RESPONSE');
        return response(200, { ok: true, plan: publicCashPlan(data.plan), invoice: data.invoice, duplicate: data.duplicate === true });
    } catch (error) {
        if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error?.message)) {
            return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        }
        const cashError = cashInstallmentErrorResponse(error);
        if (cashError) return cashError;
        console.error('admin-cash-installments:', error?.code || error?.message || 'UNAVAILABLE');
        return response(503, { ok: false, error: 'CASH_INSTALLMENT_CONFIRMATION_UNAVAILABLE' });
    }
};

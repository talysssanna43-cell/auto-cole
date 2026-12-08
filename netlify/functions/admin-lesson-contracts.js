const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { packContractRpc } = require('./_lib/pack-contract-rpc');
const { loadPendingPackChanges } = require('./_lib/lesson-contracts');

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = verifySession(getBearerToken(event), ['admin']);
        await assertSessionActive(session, supabase);
        const body = event.httpMethod === 'POST' ? parseJsonBody(event) : event.queryStringParameters || {};
        const email = String(body.email || '').trim().toLowerCase();
        if (!email) return response(400, { ok: false, error: 'EMAIL_REQUIRED' });
        if (event.httpMethod === 'GET') {
            const userResult = await supabase.from('users')
                .select('id,email,prenom,nom,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,transmission_type,active_lesson_contract_id')
                .ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
            if (userResult.error) throw userResult.error;
            if (!userResult.data) return response(404, { ok: false, error: 'STUDENT_NOT_FOUND' });
            const orders = await supabase.from('pack_purchase_orders').select('id,pack_label,courses,amount_cents,status,paid_at,activated_at').eq('user_email', email).order('created_at', { ascending: false });
            const contracts = await supabase.from('lesson_contracts').select('id,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,started_at,closed_at').eq('user_email', email).order('created_at', { ascending: false });
            const audits = await supabase.from('lesson_contract_reconciliations').select('id,evidence,actor_email,after_state,created_at').eq('user_email', email).order('created_at', { ascending: false });
            for (const result of [orders, contracts, audits]) if (result.error) throw result.error;
            const pendingPackChanges = await loadPendingPackChanges(supabase, email, { includePaymentReference: true });
            return response(200, { ok: true, student: userResult.data, orders: orders.data, contracts: contracts.data, reconciliations: audits.data, pending_pack_changes: pendingPackChanges });
        }
        let result;
        if (body.action === 'activate') {
            result = await packContractRpc(supabase, 'activate_paid_pack_purchase', { p_order_id: body.order_id, p_email: email });
        } else if (body.action === 'add-hours' && body.confirmed === true) {
            const units = Number(body.units);
            const requestId = String(body.request_id || '').trim().toLowerCase();
            if (!Number.isInteger(units) || units < 1 || units > 20
                || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)) {
                return response(400, { ok: false, error: 'INVALID_BALANCE_ADJUSTMENT' });
            }
            result = await supabase.rpc('admin_add_student_hours_atomic', {
                p_email: email,
                p_units: units,
                p_actor: session.email,
                p_request_id: requestId
            });
        } else if (body.action === 'reconcile' && body.confirmed === true) {
            result = await supabase.rpc('reconcile_completed_contract', {
                p_email: email, p_expected_goal: body.expected_goal, p_expected_initial: body.expected_initial,
                p_expected_contract: body.expected_contract || null, p_minutes: Number(body.lesson_unit_minutes),
                p_completed: Number(body.completed_units), p_transmission: body.transmission,
                p_evidence: String(body.evidence || '').trim().slice(0, 4000), p_actor: session.email
            });
        } else return response(400, { ok: false, error: 'INVALID_ACTION' });
        if (result.error) throw result.error;
        return response(200, result.data);
    } catch (error) {
        const auth = ['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED'].includes(error.message);
        const knownError = ['STUDENT_NOT_FOUND', 'INVALID_BALANCE_ADJUSTMENT', 'CONTRACT_BALANCE_MISMATCH', 'REQUEST_ID_CONFLICT']
            .find(code => String(error.message || '').includes(code));
        console.error('admin-lesson-contracts:', error.message);
        if (auth) return response(401, { ok: false, error: 'AUTH_REQUIRED', message: 'Session administrateur requise.' });
        if (knownError) return response(knownError === 'STUDENT_NOT_FOUND' ? 404 : 409, {
            ok: false,
            error: knownError,
            message: knownError === 'STUDENT_NOT_FOUND'
                ? 'Aucun compte eleve ne correspond a cette adresse.'
                : knownError === 'REQUEST_ID_CONFLICT'
                    ? 'Cet identifiant appartient à un autre ajout. Aucun nouveau solde ajouté : vérifiez la fiche puis réessayez.'
                    : 'Le solde a change ou le contrat actif est incoherent. Rechargez la fiche avant de recommencer.'
        });
        return response(409, { ok: false, error: 'CONTRACT_UPDATE_BLOCKED',
            message: 'Releve non modifie : verifiez les valeurs, les seances a venir et la preuve de rapprochement. Rechargez la fiche si elle a change.' });
    }
};

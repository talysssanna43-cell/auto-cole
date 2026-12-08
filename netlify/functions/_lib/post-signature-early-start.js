'use strict';

const WORDING_VERSION = '2026-12-05-post-signature-early-start-v1';
const CONTRACT_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const ROLES = ['student', 'legal_representative'];
const ACKNOWLEDGEMENT = 'Cette demande permet de commencer les cours avant la fin du délai de rétractation. Le droit de rétractation sera perdu lorsque la prestation aura été entièrement exécutée. Si la rétractation intervient avant l’exécution complète, le montant dû peut être proportionnel au service déjà fourni, dans les conditions légales.';

function requestWording(role) {
    return role === 'legal_representative' ? 'Je veux que l’élève commence dès maintenant' : 'Je veux commencer dès maintenant';
}

function optionsFor(state, expectedContractId) {
    if (!state || state.requested_at || !CONTRACT_ID.test(state.contract_id || '') || !ROLES.includes(state.signer_role)
        || (expectedContractId && state.contract_id !== expectedContractId)) return null;
    return {
        contract_id: state.contract_id,
        signer_role: state.signer_role,
        version: WORDING_VERSION,
        request: requestWording(state.signer_role),
        acknowledgement: ACKNOWLEDGEMENT
    };
}

async function optionalStatus(db, email) {
    try {
        const { data, error } = await db.rpc('student_post_signature_early_start_status', { p_email: email });
        if (error) {
            if (error.code !== 'PGRST202' && error.code !== '42883') throw error;
            return null;
        }
        return data || null;
    } catch (error) {
        // The rest of the booking and contract views stay available if this action cannot load.
        console.error('post-signature early-start status:', error?.code || 'UNAVAILABLE');
        return null;
    }
}

async function recordRequest(db, email, body, role, expectedContractId) {
    const id = body?.contract_id;
    if (typeof id !== 'string' || !CONTRACT_ID.test(id) || (expectedContractId && id !== expectedContractId)
        || !ROLES.includes(role) || body.early_start_requested !== true || body.full_performance_acknowledged !== true
        || body.early_start_wording_version !== WORDING_VERSION) {
        throw new Error('INVALID_EARLY_START_CONSENT');
    }
    const { data, error } = await db.rpc('record_student_post_signature_early_start', {
        p_email: email,
        p_contract_id: id,
        p_signer_role: role,
        p_wording_version: WORDING_VERSION,
        p_request_text: requestWording(role),
        p_acknowledgement_text: ACKNOWLEDGEMENT
    });
    if (error) throw error;
    if (data?.contract_id !== id || data.signer_role !== role || !Number.isFinite(Date.parse(data.requested_at))) {
        throw new Error('EARLY_START_UNAVAILABLE');
    }
    return { ok: true, early_start_requested_at: data.requested_at };
}

function requestFailure(error) {
    const status = {
        INVALID_EARLY_START_CONSENT: 400,
        EARLY_START_WRONG_SIGNER: 403,
        EARLY_START_CONTRACT_NOT_ELIGIBLE: 409
    }[error?.message];
    if (status) return [status, { ok: false, error: error.message }];
    console.error('post-signature early-start request:', error?.code || 'UNAVAILABLE');
    return [503, { ok: false, error: 'EARLY_START_UNAVAILABLE' }];
}

module.exports = { optionsFor, optionalStatus, recordRequest, requestFailure };

const CONTRACT_URL = 'espace-eleve.html#mon-parcours-contract';
const REASONS = new Set(['workflow_inactive', 'existing_student', 'evaluation_required', 'contract_preparing',
    'contract_signature_required', 'school_signature_required', 'signature_with_agency_required', 'funding_evidence_required', 'contract_declined', 'complete', 'existing_signed', 'pack_contract_details_required', 'pack_contract_review_required']);
const BLOCKED_REASONS = new Set(['evaluation_required', 'contract_preparing', 'contract_signature_required',
    'school_signature_required', 'signature_with_agency_required', 'funding_evidence_required', 'contract_declined', 'pack_contract_details_required', 'pack_contract_review_required']);

function workflowPreviewEnabled() {
    return /^(true|1)$/i.test(String(process.env.STUDENT_CONTRACT_WORKFLOW_ENABLED || '').trim());
}

function inactiveContractGate() {
    return { required: false, completed: false, blocked: false, reason: 'workflow_inactive',
        contract_id: null, contract_url: CONTRACT_URL, evaluation_completed: false };
}

function normalizeContractGate(value) {
    if (!value || typeof value.required !== 'boolean' || typeof value.completed !== 'boolean'
        || typeof value.blocked !== 'boolean' || typeof value.evaluation_completed !== 'boolean'
        || value.blocked !== (value.required && !value.completed) || !REASONS.has(value.reason)
        || value.blocked !== BLOCKED_REASONS.has(value.reason)
        || (['complete', 'existing_signed'].includes(value.reason) && value.completed !== true)
        || (['workflow_inactive', 'existing_student'].includes(value.reason) && (value.required || value.completed))
        || (value.contract_id != null && (typeof value.contract_id !== 'string' || !value.contract_id.trim()))) {
        throw new Error('STUDENT_CONTRACT_STATUS_UNAVAILABLE');
    }
    return { required: value.required, completed: value.completed, blocked: value.blocked, reason: value.reason,
        contract_id: value.contract_id || null, contract_url: CONTRACT_URL, evaluation_completed: value.evaluation_completed,
        ...(value.pack_change === true ? { pack_change: true, can_confirm_personal_pack: value.can_confirm_personal_pack === true } : {}) };
}

function missingContractStatusRpc(error) {
    return error?.code === 'PGRST202' && /\bstudent_contract_booking_status\b/.test(String(error?.message || error?.details || ''));
}

async function studentContractBookingStatus(supabase, emailValue, {
    preview = workflowPreviewEnabled(), includePackRequirementId = false
} = {}) {
    const email = String(emailValue || '').trim().toLowerCase();
    if (!email) throw new Error('STUDENT_NOT_FOUND');
    try {
        const { data, error } = await supabase.rpc('student_contract_booking_status', { p_email: email, p_preview: preview === true });
        if (error) {
            // The workflow is dormant on the currently published schema. Once
            // explicitly enabled, an absent migration must fail closed too.
            if (preview !== true && missingContractStatusRpc(error)) return inactiveContractGate();
            if (error.message === 'STUDENT_NOT_FOUND') throw new Error('STUDENT_NOT_FOUND');
            throw error;
        }
        const gate = normalizeContractGate(data);
        if (includePackRequirementId && gate.pack_change
            && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(data.pack_requirement_id || '')) {
            gate.pack_requirement_id = data.pack_requirement_id;
        }
        return gate;
    } catch (cause) {
        if (cause?.message === 'STUDENT_NOT_FOUND') throw cause;
        const unavailable = new Error('STUDENT_CONTRACT_STATUS_UNAVAILABLE');
        unavailable.cause = cause;
        throw unavailable;
    }
}

function contractGateMessage(gate) {
    if (gate?.pack_change) {
        const messages = {
            evaluation_required: 'L’agence doit confirmer l’évaluation adaptée à ton nouveau forfait.',
            pack_contract_details_required: 'Complète les informations de ton nouveau forfait dans Mon parcours ou contacte l’agence.',
            pack_contract_review_required: 'L’agence doit vérifier ton nouveau contrat. Contacte-nous pour finaliser ton dossier.',
            contract_preparing: 'Le contrat de ton nouveau forfait est en préparation.',
            contract_signature_required: 'Signe le contrat de ton nouveau forfait dans Mon parcours avant de réserver.',
            school_signature_required: 'La signature de l’agence est requise pour le contrat de ton nouveau forfait.'
        };
        if (messages[gate.reason]) return messages[gate.reason];
    }
    const messages = {
        evaluation_required: 'Consulte ta fiche d’évaluation dans ton espace élève.',
        contract_preparing: 'Ton contrat est en cours de préparation. Tu pourras réserver dès qu’il sera signé.',
        signature_with_agency_required: 'Ton contrat est prêt. Prends contact avec l’agence pour le signer selon le mode choisi.',
        funding_evidence_required: 'Ton dossier est en préparation. L’agence vérifie la prise en charge de ta formation.',
        contract_signature_required: 'Signe ton contrat dans Mon parcours avant de réserver tes cours.',
        school_signature_required: 'Ton contrat attend la signature de l’agence. Tu pourras réserver dès qu’il sera signé.',
        contract_declined: 'Ton contrat a été refusé. Contacte l’agence pour recevoir un contrat à signer avant de réserver.'
    };
    return messages[gate?.reason] || messages.contract_signature_required;
}

module.exports = { CONTRACT_URL, studentContractBookingStatus, normalizeContractGate, inactiveContractGate, contractGateMessage,
    _test: { workflowPreviewEnabled, missingContractStatusRpc, CONTRACT_URL } };

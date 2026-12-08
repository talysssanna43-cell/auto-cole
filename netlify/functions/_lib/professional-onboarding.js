const { normalizedEmail, read } = require('./contract-workflow-common');
const { isCategoryBRegistration } = require('./contract-registration-details');
const { contractFramework } = require('./contract-framework');
const { normalizeContractPurchaseSnapshot } = require('./contract-purchase-snapshot');
const { digitalEvaluationReady, questionnaireContractCandidate } = require('./digital-starting-evaluation');
const { confirmedTeacherEvaluation } = require('./teacher-evaluation-pdf');
const { getPack } = require('./pack-change');

const EVALUATION_URL = 'evaluation-depart.html';
const CONTRACT_URL = 'espace-eleve.html#mon-parcours-contract';

async function readProfessionalOnboarding(db, profile, email, { contracts = [] } = {}) {
    const address = normalizedEmail(email);
    if (!address) return null;
    const emailPattern = address.replace(/[\\%_]/g, '\\$&');
    if (!profile) {
        profile = await read(db.from('users').select('id,email,forfait,active_lesson_contract_id,contract_student_details')
            .ilike('email', emailPattern).maybeSingle());
    }
    const pack = String(profile?.forfait || '').trim();
    if (address !== normalizedEmail(profile?.email) || !isCategoryBRegistration(pack)) return null;
    if (profile.contract_student_details?.classic_contract_id && contractFramework(profile)?.purpose === 'personal') return null;

    const registration = await read(db.from('inscription_notifications')
        .select('id,pack,status,payment_method,hours_purchased,contract_student_details,contract_purchase_snapshot')
        .ilike('user_email', emailPattern).eq('pack', pack)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle());
    if (!registration?.id || registration.payment_method !== 'contract_review'
        || !['pending', 'approved'].includes(registration.status)) return null;

    const framework = contractFramework(registration);
    if ((framework?.purpose && framework.purpose !== 'professional')
        || (framework?.payer && framework.payer !== 'student')
        || (framework?.conclusion_mode && framework.conclusion_mode !== 'distance')) return null;

    // The actual activation records the purchased courses on the original notification.
    // Credits on the student profile alone do not show that this contract was activated.
    if (registration.status === 'approved' && Number(registration.hours_purchased) > 0 && profile.active_lesson_contract_id) return null;

    const packLabel = getPack(pack)?.label;
    const state = stage => ({ stage, ...(packLabel ? { pack_label: packLabel } : {}), evaluation_url: EVALUATION_URL, contract_url: CONTRACT_URL });
    const purchase = normalizeContractPurchaseSnapshot(registration.contract_purchase_snapshot);
    if (!framework?.purpose || !framework.payer || !framework.conclusion_mode
        || purchase.pack_id !== pack || purchase.lesson_unit_minutes !== 45 || purchase.hours_purchased <= 0
        || !['manual', 'auto'].includes(purchase.transmission_type)
        || purchase.base_amount_cents <= 0 || purchase.installment_fee_cents !== 0) return state('needs_review');

    const availableStatuses = ['available', 'signed_copy'];
    const loadedContract = (contracts || []).find(row => normalizedEmail(row.student_email) === address
        && String(row.contract_data?.traceability?.registration_id) === String(registration.id) && availableStatuses.includes(row.status));
    const contract = loadedContract || await read(db.from('student_contracts')
        .select('student_id,status,storage_path,pdf_sha256,contract_data')
        .ilike('student_email', emailPattern).eq('contract_data->traceability->>registration_id', String(registration.id))
        .in('status', availableStatuses).order('created_at', { ascending: false }).limit(1).maybeSingle());

    if (contract) {
        const document = contract.contract_data?.document;
        if (String(contract.student_id) !== String(profile.id) || !contract.storage_path
            || !/^[a-f0-9]{64}$/.test(contract.pdf_sha256 || '') || document?.internal_funding_draft === true
            || (document?.signature_channel === 'verified_copy' && contract.status !== 'signed_copy')) return state('needs_review');
        return state('open_contract');
    }

    const evaluation = await read(db.from('student_evaluations').select('*').ilike('student_email', emailPattern)
        .order('evaluated_at', { ascending: false }).order('created_at', { ascending: false }).limit(1).maybeSingle());
    if (!evaluation) return state('evaluation_required');
    if (evaluation.source === 'student_questionnaire') return await questionnaireContractCandidate(db, evaluation)
        ? { ...state('contract_preparing'), can_resume: true }
        : state('evaluation_pending_review');
    const gearbox = purchase.transmission_type === 'auto' ? 'automatic' : 'manual';
    if (evaluation.transmission === gearbox) {
        if (digitalEvaluationReady(evaluation)) return { ...state('contract_preparing'), can_resume: true };
        if (confirmedTeacherEvaluation(evaluation)) return state('contract_preparing');
    }
    return state('needs_review');
}

module.exports = { readProfessionalOnboarding };

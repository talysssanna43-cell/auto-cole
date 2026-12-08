const { normalizedEmail, read, readPdf } = require('./contract-workflow-common');
const { response } = require('./http');

const METHOD = 'delegated_school_approval';
const APPROVAL_TEXT = 'J’approuve ce contrat au nom de l’auto-école et autorise sa contresignature automatique après la signature de l’élève.';
const DELEGATED_SIGNATURE_TEXT = 'Contresignature automatique de l’auto-école selon l’autorisation préalable du représentant habilité.';
const AUTHORIZATION_TEXT = 'J’autorise la contresignature automatique des contrats en ligne de permis personnel et de formation professionnelle autofinancée qui utilisent cette version des modèles. Chaque contresignature est enregistrée après la signature de l’élève.';
const TEMPLATE_VERSION = '2026-11-14-online-standard-v1';

function currentStamp() {
    return require('./contract-model-pdf').DELEGATED_SCHOOL_STAMP;
}

function isConfiguredSigner(session) {
    const expected = normalizedEmail(require('./auth').getEnv('SCHOOL_CONTRACT_AUTHORIZED_SIGNER_EMAIL'));
    return Boolean(expected && normalizedEmail(session?.email) === expected);
}

function isProfessionalPackRenewal(row) {
    return row?.contract_data?.traceability?.registration_origin === 'professional_pack_renewal';
}

async function pendingProfessionalPackContract(db, email) {
    const { data, error } = await db.rpc('professional_pack_renewal_status', { p_email: normalizedEmail(email) });
    if (['42883', 'PGRST202'].includes(error?.code)) return null;
    if (error) throw error;
    return data?.pending_contract_id || null;
}

function stampSnapshot(data) {
    if (data?.document?.signature_channel !== 'online' || data.document.internal_funding_draft === true) return null;
    const intake = data.traceability?.contract_intake;
    const paidPackContract = data.traceability?.registration_origin === 'pack_change'
        && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(data.traceability.pack_requirement_id || '');
    if (data.document.student_registration !== true && (intake?.source !== 'student_registration' || intake.version !== 1)
        && !paidPackContract
        && !require('./digital-starting-evaluation').isDigitalAssessmentContract(data)
        && !require('./classic-contract-switch-document').isClassicContractSwitch({contract_data: data})) return null;
    const state = require('./contract-framework').frameworkState(data);
    if (state.framework?.conclusion_mode !== 'distance' || state.framework?.payer !== 'student'
        || !['personal_driving', 'self_funded_professional'].includes(state.kind)) return null;
    const stamp = currentStamp();
    return { template_version: TEMPLATE_VERSION, stamp_id: stamp.id, stamp_sha256: stamp.sha256 };
}

function supportsAdvanceSchoolApproval(row) {
    const stored = row?.contract_data?.document?.advance_school_approval;
    if (!stored || !row.evaluation_id || !row.issued_at || !row.pdf_sha256 || !row.storage_path || row.status !== 'available') return false;
    const current = stampSnapshot(row.contract_data);
    return Boolean(current && stored.template_version === current.template_version && stored.stamp_id === current.stamp_id
        && stored.stamp_sha256 === current.stamp_sha256);
}

async function readAdvanceSchoolApproval(db, row) {
    if (!supportsAdvanceSchoolApproval(row)) return null;
    const result = await db.rpc('get_school_contract_advance_approval', {
        p_contract_id: row.id, p_email: normalizedEmail(row.student_email)
    });
    if (isProfessionalPackRenewal(row) && ['42883', 'PGRST202'].includes(result.error?.code)) return null;
    if (result.error) throw result.error;
    return result.data;
}

function visibleApproval(approval) {
    return approval ? { approver_name: approval.approver_name, approved_at: approval.approved_at } : null;
}

async function approveInAdvance(db, session, body) {
    if (!isConfiguredSigner(session)) return response(403, { ok: false, error: 'SCHOOL_APPROVER_NOT_AUTHORIZED' });
    if (body.confirmed !== true || body.approval_text !== APPROVAL_TEXT) return response(400, { ok: false, error: 'APPROVAL_TEXT_MISMATCH' });
    const row = await read(db.from('student_contracts').select('*').eq('id', body.contract_id).maybeSingle());
    if (!row) return response(404, { ok: false, error: 'CONTRACT_NOT_FOUND' });
    if (!supportsAdvanceSchoolApproval(row)) return response(409, { ok: false, error: 'SCHOOL_ADVANCE_APPROVAL_NOT_AVAILABLE' });
    if (row.pdf_sha256 !== body.document_sha256) return response(409, { ok: false, error: 'CONTRACT_DOCUMENT_CHANGED' });
    await readPdf(db, row.storage_path, row.pdf_sha256);
    const result = await db.rpc('approve_school_contract_in_advance', {
        p_contract_id: row.id, p_actor_email: session.email, p_pdf_sha256: row.pdf_sha256
    });
    if (result.error) return approvalFailure(result.error);
    return response(200, { ok: true, preapproval: visibleApproval(result.data) });
}

function approvalFailure(error) {
    if (error.code === 'PGRST202') return response(503, { ok: false, error: 'CONTRACT_ADVANCE_APPROVAL_NOT_INSTALLED' });
    const code = ['FORBIDDEN', 'SCHOOL_APPROVER_NOT_AUTHORIZED', 'SCHOOL_APPROVAL_SETTINGS_NOT_VERIFIED',
        'SCHOOL_ADVANCE_APPROVAL_NOT_AVAILABLE', 'SCHOOL_ADVANCE_APPROVAL_ALREADY_EXISTS', 'INVALID_SCHOOL_APPROVAL_CONFIGURATION',
        'REVOKE_EXISTING_SCHOOL_APPROVAL_POLICY', 'CONTRACT_CHANGED', 'ALREADY_DECIDED', 'VALIDATED_EVALUATION_REQUIRED']
        .find(value => String(error.message).includes(value));
    if (code) return response(['FORBIDDEN', 'SCHOOL_APPROVER_NOT_AUTHORIZED'].includes(code) ? 403 : 409, { ok: false, error: code });
    throw error;
}

async function canManagePolicy(db, session) {
    if (!isConfiguredSigner(session)) return false;
    const email = normalizedEmail(session.email);
    const emailPattern = email.replace(/[\\%_]/g, '\\$&');
    const [actor, school] = await Promise.all([
        read(db.from('users').select('prenom,nom,is_admin').ilike('email', emailPattern).maybeSingle()),
        read(db.from('school_contract_settings').select('settings,verified_at').eq('id', 'main').maybeSingle())
    ]);
    const normalize = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const operator = normalize(school?.settings?.operator_name);
    return Boolean(school?.verified_at && actor?.is_admin && actor.prenom && actor.nom && operator
        && [[actor.prenom, actor.nom], [actor.nom, actor.prenom]].some(names => normalize(names.join(' ')) === operator));
}

async function policyView(db, session) {
    const stamp = currentStamp();
    const [canManage, result] = await Promise.all([canManagePolicy(db, session), db.from('school_contract_automatic_approval_policies')
        .select('approved_at,approver_name,revoked_at,template_version,stamp_id,stamp_sha256')
        .order('approved_at', { ascending: false }).limit(1).maybeSingle()]);
    if (['PGRST205', '42P01'].includes(result.error?.code)) return response(200, {
        ok: true, policy: null, can_manage_policy: false, authorization_text: AUTHORIZATION_TEXT
    });
    if (result.error) return approvalFailure(result.error);
    const policy = result.data;
    const matchingPolicy = policy?.template_version === TEMPLATE_VERSION && policy?.stamp_id === stamp.id && policy?.stamp_sha256 === stamp.sha256;
    return response(200, { ok: true, policy: policy ? { ...visibleApproval(policy), revoked_at: policy.revoked_at,
        enabled: matchingPolicy && !policy.revoked_at } : null,
        can_manage_policy: canManage, authorization_text: AUTHORIZATION_TEXT });
}

async function configurePolicy(db, session, body) {
    if (!isConfiguredSigner(session)) return response(403, { ok: false, error: 'SCHOOL_APPROVER_NOT_AUTHORIZED' });
    if (typeof body.enabled !== 'boolean' || body.confirmed !== true || (body.enabled && body.approval_text !== AUTHORIZATION_TEXT)) {
        return response(400, { ok: false, error: 'APPROVAL_TEXT_MISMATCH' });
    }
    const stamp = currentStamp();
    const result = await db.rpc('configure_school_contract_automatic_approval', {
        p_actor_email: session.email, p_enabled: body.enabled, p_template_version: TEMPLATE_VERSION,
        p_stamp_id: stamp.id, p_stamp_sha256: stamp.sha256, p_authorization_text: body.enabled ? AUTHORIZATION_TEXT : null
    });
    if (result.error) return approvalFailure(result.error);
    return policyView(db, session);
}

async function activateAfterSignature(db, row, approverEmail) {
    if (!isProfessionalPackRenewal(row) && row.contract_data?.traceability?.registration_origin !== 'contract_review') return {};
    try {
        const activation = await db.rpc('manage_contract_review', {
            p_contract_id: row.id, p_actor: approverEmail, p_action: 'activate'
        });
        return { activation_pending: Boolean(activation.error) };
    } catch {
        return { activation_pending: true };
    }
}

module.exports = { METHOD, APPROVAL_TEXT, DELEGATED_SIGNATURE_TEXT, AUTHORIZATION_TEXT,
    stampSnapshot, supportsAdvanceSchoolApproval, readAdvanceSchoolApproval, visibleApproval,
    approveInAdvance, canManagePolicy, policyView, configurePolicy, activateAfterSignature,
    isProfessionalPackRenewal, pendingProfessionalPackContract };

const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { outdatedUnsignedProfessionalSchedule } = require('./_lib/professional-training-contract');
const { isProfessionalPackRenewal, pendingProfessionalPackContract, readAdvanceSchoolApproval } = require('./_lib/advance-school-approval');
const { isDigitalAssessmentContract, questionnaireContractCandidate } = require('./_lib/digital-starting-evaluation');
const { latestEvaluation } = require('./_lib/initial-questionnaire-evaluation');
const { readProfessionalOnboarding } = require('./_lib/professional-onboarding');
const { optionalStatus, optionsFor } = require('./_lib/post-signature-early-start');
const { isClassicContractSwitch, isAttachedClassicContract, classicContractSwitchStatus } = require('./_lib/classic-contract-switch-document');

function individuallySignable(row) {
    return Boolean(row.evaluation_id && (row.contract_data?.document?.manually_attributed === true
        || isDigitalAssessmentContract(row.contract_data)));
}

function missingStorage(error) {
    return ['42P01', 'PGRST205'].includes(error?.code) || /student_contracts|schema cache|does not exist/i.test(String(error?.message || error?.details || ''));
}

function safeDocument(row, signedUrl = '', decision = null, refundTicket = null) {
    if (!row) return null;
    let fileUrl = /^https:\/\//i.test(String(signedUrl || '')) ? String(signedUrl) : '';
    try {
        const url = new URL(String(row.file_url || ''));
        if (!fileUrl && url.protocol === 'https:') fileUrl = url.toString();
    } catch {}
    return {
        id: row.id,
        reference: String(row.contract_reference || '').slice(0, 100),
        label: String(row.label || 'Contrat individuel de formation').slice(0, 160),
        file_name: String(row.file_name || 'contrat.pdf').slice(0, 180),
        file_url: fileUrl,
        status: decision?.decision === 'accepted' ? 'accepted_online'
            : decision?.decision === 'declined' ? 'declined'
                : row.status === 'signed_copy' ? 'signed_copy' : 'available',
        issued_at: row.issued_at || null,
        signed_at: decision?.decision === 'accepted' ? decision.decided_at : row.signed_at || null,
        decided_at: decision?.decided_at || null,
        refund_status: decision?.decision === 'declined'
            ? refundTicket?.status === 'resolved' && refundTicket.metadata?.refund_outcome === 'refunded' ? 'refunded'
                : refundTicket?.status === 'resolved' && refundTicket.metadata?.refund_outcome === 'not_due' ? 'not_due'
                    : 'pending'
            : null,
        can_decide_online: Boolean(fileUrl && row.storage_path && row.contract_data?.evaluation?.answers?.length
            && row.contract_data?.document?.remote_contract === true && row.status === 'available' && !decision),
        requires_representative: row.contract_data?.student?.is_minor === true,
        uploaded_at: row.created_at || null
    };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student']), supabase);
        let result = await supabase.from('student_contracts')
            .select('*')
            .ilike('student_email', session.email.replace(/[\\%_]/g, '\\$&')).order('created_at', { ascending: false }).limit(20);
        if (result.error && missingStorage(result.error)) return response(200, { ok: true, storage_ready: false, contracts: [] });
        if (result.error) throw result.error;
        const classicSwitchRelevant = (result.data || []).some(row => isClassicContractSwitch(row)
            || ((row.school_signed_at || row.status === 'signed_copy')
                && require('./_lib/professional-training-contract').isSelfFundedProfessional(row.contract_data)));
        const [contractGate, professionalOnboarding, earlyStartState, classicSwitch] = await Promise.all([
            require('./_lib/student-contract-gate').studentContractBookingStatus(supabase, session.email),
            readProfessionalOnboarding(supabase, null, session.email, { contracts: result.data }),
            (result.data || []).some(row => row.school_signed_at) ? optionalStatus(supabase, session.email) : null,
            classicSwitchRelevant ? classicContractSwitchStatus(supabase, session.email) : null
        ]);
        const canPrepareInitialContract = !professionalOnboarding && !result.data?.length && !contractGate.pack_change
            && await questionnaireContractCandidate(supabase, await latestEvaluation(supabase, session.email));
        const acceptanceEnabled = getEnv('CONTRACT_ONLINE_ACCEPTANCE_ENABLED') === 'true'
            || getEnv('STUDENT_CONTRACT_WORKFLOW_ENABLED') === 'true' || contractGate.required === true;
        const renewalContractId = (result.data || []).some(isProfessionalPackRenewal)
            ? await pendingProfessionalPackContract(supabase, session.email) : null;
        const individualAcceptance = (result.data || []).some(individuallySignable);
        const decisionRows = result.data?.length
            ? await supabase.from('student_contract_decisions').select('*')
                .in('contract_id', result.data.map((row) => row.id))
            : { data: [], error: null };
        if (decisionRows.error && !missingStorage(decisionRows.error)) throw decisionRows.error;
        const decisions = new Map((decisionRows.data || []).map((row) => [row.contract_id, row]));
        const minorContractIds = (result.data || []).filter(row => row.evaluation_id && row.contract_data?.student?.is_minor === true)
            .map(row => row.id);
        const invitationRows = minorContractIds.length
            ? await supabase.from('minor_contract_signature_requests').select('contract_id,document_sha256,pupil_signed_at,completed_at,email_sent_at')
                .in('contract_id', minorContractIds)
            : { data: [], error: null };
        if (invitationRows.error && !['42P01', 'PGRST205'].includes(invitationRows.error.code)) throw invitationRows.error;
        const invitations = new Map((invitationRows.data || []).map(row => [row.contract_id, row]));
        const declinedReferences = (decisionRows.data || []).filter((row) => row.decision === 'declined')
            .map((row) => `contract-decision:${row.contract_id}`);
        const refundRows = declinedReferences.length
            ? await supabase.from('support_tickets').select('source_reference,status,metadata').in('source_reference', declinedReferences)
            : { data: [], error: null };
        if (refundRows.error) throw refundRows.error;
        const refunds = new Map((refundRows.data || []).map((row) => [row.source_reference, row]));
        const contracts = [];
        for (const row of result.data || []) {
            if (row.contract_data?.document?.internal_funding_draft === true) continue;
            const replacement = isClassicContractSwitch(row);
            const attachedReplacement = isAttachedClassicContract(row, classicSwitch);
            const canSignReplacement = attachedReplacement && classicSwitch.state === 'approved';
            const decision = decisions.get(row.id) || null;
            if (replacement && !attachedReplacement && !(row.school_signed_at && decision?.decision === 'accepted')) continue;
            const framework=require('./_lib/contract-framework-errors').publicFrameworkState(row.contract_data);
            let signedUrl = '';
            const path = row.school_signed_pdf_path || (decision?.decision === 'accepted' && decision.signed_pdf_path
                ? decision.signed_pdf_path : row.storage_path);
            if (path) {
                const signed = await supabase.storage.from('student-contracts').createSignedUrl(path, 15 * 60);
                if (!signed.error) signedUrl = signed.data?.signedUrl || '';
            }
            const document = safeDocument(row, signedUrl, decision, refunds.get(`contract-decision:${row.id}`));
            document.terms = require('./_lib/contract-cgv').contractTermsForSigner(row, decision?.decision === 'accepted');
            document.framework=framework;
            if (attachedReplacement) document.classic_contract_switch = true;
            if (row.id === classicSwitch?.original_contract_id && ['approved','payment_review','activated'].includes(classicSwitch.state)) {
                document.professional_payment_suspended = true;
            }
            const professionalRenewal = isProfessionalPackRenewal(row);
            const pendingRenewal = professionalRenewal && row.id === renewalContractId;
            if (pendingRenewal) document.professional_pack_renewal = true;
            if (row.evaluation_id) {
                const common = require('./_lib/contract-workflow-common');
                document.expected_phrase = common.approvalPhrase();
                document.document_sha256 = row.school_signed_pdf_sha256 || (decision?.decision === 'accepted'
                    ? decision.signed_pdf_sha256 : row.pdf_sha256);
                document.full_name = [row.contract_data?.student?.first_name,row.contract_data?.student?.last_name].filter(Boolean).join(' ');
                document.representative_name = row.contract_data?.student?.legal_representative || '';
                document.school_signed_at = row.school_signed_at || null;
                document.representative_signed_at = decision?.decision === 'accepted' && decision.representative_confirmed === true
                    ? decision.evidence?.representative_signed_at || decision.decided_at : null;
                document.school_signature_method = row.school_signature_evidence?.signature_method || null;
                document.automatic_school_stamp_enabled = Boolean(row.contract_data?.document?.automatic_school_stamp);
                if (row.school_signed_at && decision?.decision === 'accepted'
                    && row.school_signature_method !== 'automatic_school_stamp'
                    && row.school_signature_evidence?.signature_method !== 'automatic_school_stamp') document.status = 'fully_signed';
                document.can_decide_online = Boolean(signedUrl && row.pdf_sha256 && row.status === 'available' && !decision);
                if (document.requires_representative) {
                    document.representative_signature_separate = true;
                    const invitation = invitations.get(row.id);
                    if (decision?.decision === 'accepted' && decision.evidence?.pupil_signed_at) {
                        document.signed_at = decision.evidence.pupil_signed_at;
                    } else if (!decision && row.status === 'available' && invitation?.pupil_signed_at
                        && !invitation.completed_at && invitation.document_sha256 === row.pdf_sha256) {
                        document.signed_at = invitation.pupil_signed_at;
                        document.representative_invited = Boolean(invitation.email_sent_at);
                        document.representative_pending = true;
                        document.status = 'awaiting_representative';
                        document.can_decide_online = false;
                    }
                }
            }
            if (row.contract_data?.document?.signature_channel === 'verified_copy') document.signature_channel = 'verified_copy';
            const canAcceptThisDocument = replacement ? canSignReplacement
                : pendingRenewal || (!professionalRenewal && (acceptanceEnabled || individuallySignable(row)));
            if (document.signature_channel || !framework.can_sign || !canAcceptThisDocument) document.can_decide_online = false;
            if (contractGate.pack_change && row.id !== contractGate.contract_id && !pendingRenewal) document.can_decide_online = false;
            if (outdatedUnsignedProfessionalSchedule(row, decision)) document.can_decide_online = false;
            if (row.evaluation_id && document.can_decide_online) {
                if (!document.representative_signature_separate) {
                    document.early_start_options = require('./_lib/consumer-early-start').consumerEarlyStartOptions(row.contract_data);
                }
                document.automatic_school_countersignature = Boolean(await readAdvanceSchoolApproval(supabase, row));
            }
            if (decision?.evidence?.consumer_early_start?.requested === true) document.early_start_requested_at = decision.evidence.consumer_early_start.requested_at || null;
            if (earlyStartState?.contract_id === row.id && earlyStartState.requested_at) {
                document.early_start_requested_at = earlyStartState.requested_at;
            }
            contracts.push(document);
        }
        return response(200, { ok: true, storage_ready: true, acceptance_enabled: acceptanceEnabled || individualAcceptance || Boolean(renewalContractId)
                || Boolean(classicSwitch?.new_contract_id && classicSwitch.state === 'approved'),
            contractGate, earlyStart: contractGate.blocked ? null : optionsFor(earlyStartState), professional_onboarding: professionalOnboarding,
            ...(classicSwitchRelevant ? { classic_switch_available: true } : {}),
            ...(canPrepareInitialContract ? { initial_contract_preparation: { stage: 'contract_preparing', can_resume: true } } : {}), contracts });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('student-contracts:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'CONTRACTS_UNAVAILABLE' });
    }
};

exports._test = { safeDocument };

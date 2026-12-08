const {assertSessionActive,getBearerToken,getSupabaseAdmin,verifySession}=require('./_lib/auth');
const {handleOptions,parseJsonBody,response}=require('./_lib/http');
const {approvalPhrase,normalizedEmail,read,fileUrl}=require('./_lib/contract-workflow-common');
const {APPROVAL_TEXT, supportsAdvanceSchoolApproval, readAdvanceSchoolApproval, visibleApproval,
    approveInAdvance, canManagePolicy, policyView, configurePolicy}=require('./_lib/advance-school-approval');

async function contractView(db,row,decision,now=new Date(),canAuthorize=false,invitation=null) {
    const managed=Boolean(row.evaluation_id);
    const accepted=decision?.decision==='accepted';
    const stamped=row.school_signature_method==='automatic_school_stamp'
        ||row.school_signature_evidence?.signature_method==='automatic_school_stamp';
    const schoolSigned=Boolean(row.school_signed_at&&!stamped);
    const requiresRepresentative=row.contract_data?.student?.is_minor===true;
    const waitingForRepresentative=Boolean(requiresRepresentative && !decision && row.status==='available'
        && invitation?.pupil_signed_at && !invitation.completed_at && invitation.document_sha256===row.pdf_sha256);
    const framework=require('./_lib/contract-framework-errors').publicFrameworkState(row.contract_data);
    const canPreapprove=framework.can_sign&&managed&&!decision&&!row.school_signed_at&&supportsAdvanceSchoolApproval(row);
    const advanceApproval=canPreapprove?visibleApproval(await readAdvanceSchoolApproval(db,row)):null;
    const path=row.school_signed_pdf_path||(accepted&&decision.signed_pdf_path)||row.storage_path;
    const hash=row.school_signed_pdf_sha256||(accepted&&decision.signed_pdf_sha256)||row.pdf_sha256;
    return {id:row.id,reference:row.contract_reference,label:row.label,file_name:row.file_name,file_url:await fileUrl(db,path),
        issued_at:row.issued_at,signed_at:waitingForRepresentative ? invitation.pupil_signed_at
            : decision?.evidence?.pupil_signed_at||decision?.decided_at||row.signed_at,school_signed_at:schoolSigned?row.school_signed_at:null,
        school_stamped_at:stamped?row.school_signed_at:null,
        representative_signed_at:accepted&&decision.representative_confirmed===true
            ?decision.evidence?.representative_signed_at||decision.decided_at:null,
        school_signature_method:row.school_signature_evidence?.signature_method||null,
        status:schoolSigned&&accepted?'fully_signed':stamped&&accepted?'school_stamped':accepted?'accepted_online':decision?.decision==='declined'?'declined'
            :waitingForRepresentative?'awaiting_representative':row.status,
        expected_phrase:approvalPhrase(now),document_sha256:hash,full_name:[row.contract_data?.student?.first_name,row.contract_data?.student?.last_name].filter(Boolean).join(' '),
        requires_representative:requiresRepresentative,representative_name:row.contract_data?.student?.legal_representative||'',
        framework,
        signature_channel: row.contract_data?.document?.signature_channel || null,
        internal_funding_draft: row.contract_data?.document?.internal_funding_draft === true,
        can_countersign:framework.can_sign&&managed&&accepted&&!schoolSigned&&Boolean(decision.signed_pdf_path&&decision.signed_pdf_sha256)
            &&(!row.contract_data?.student?.is_minor||decision.representative_confirmed===true),
        ...(canPreapprove?{preapproval:advanceApproval,can_preapprove:!advanceApproval&&canAuthorize,advance_approval_text:APPROVAL_TEXT}:{}),
        evaluation_id:row.evaluation_id};
}
exports.handler=async event=>{
    const options=handleOptions(event);if(options)return options;
    if(!['GET','POST'].includes(event.httpMethod))return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
    try{
        const db=getSupabaseAdmin();const session=await assertSessionActive(verifySession(getBearerToken(event),['admin']),db);
        if(event.httpMethod==='GET'&&event.queryStringParameters?.action==='school_countersignature_policy')return await policyView(db,session);
        if(event.httpMethod==='POST'){
            const body=parseJsonBody(event);
            if(body?.action==='set_school_countersignature_policy')return await configurePolicy(db,session,body);
            if(!body||!/^[a-f0-9-]{36}$/i.test(String(body.contract_id||'')))return response(400,{ok:false,error:'INVALID_CONTRACT'});
            if(body.action==='approve_in_advance')return await approveInAdvance(db,session,body);
            return await require('./_lib/managed-contract-signature').countersignContract(db,session,{...body,user_agent:event.headers?.['user-agent']||''});
        }
        const email=normalizedEmail(event.queryStringParameters?.email);
        if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return response(400,{ok:false,error:'INVALID_STUDENT_EMAIL'});
        const rows=await read(db.from('student_contracts').select('*').eq('student_email',email).order('created_at',{ascending:false}).limit(20));
        const minorIds=rows.filter(row=>row.evaluation_id && row.status==='available' && row.contract_data?.student?.is_minor===true).map(row=>row.id);
        const [decisions,invitationResult]=await Promise.all([
            rows.length ? read(db.from('student_contract_decisions').select('*').in('contract_id',rows.map(row=>row.id))) : [],
            minorIds.length ? db.from('minor_contract_signature_requests').select('contract_id,document_sha256,pupil_signed_at,completed_at')
                .in('contract_id',minorIds) : {data:[]}
        ]);
        if(invitationResult.error && !['42P01','PGRST205'].includes(invitationResult.error.code)) throw invitationResult.error;
        const invitations=new Map((invitationResult.data||[]).map(row=>[row.contract_id,row]));
        const canAuthorize=rows.some(supportsAdvanceSchoolApproval)&&await canManagePolicy(db,session);
        const now=new Date();
        const contracts=await Promise.all(rows.map(row=>contractView(db,row,decisions.find(d=>d.contract_id===row.id),now,canAuthorize,invitations.get(row.id))));
        const signed=contracts.filter(item=>item.status==='fully_signed'&&item.signature_channel==='online');
        if(signed.length){
            const deliveries=await db.from('signed_contract_deliveries')
                .select('contract_id,recipient_role,status,sent_at,last_error,provider_event,provider_checked_at,terms_version:terms_acceptance->>version')
                .in('contract_id',signed.map(item=>item.id));
            for(const item of signed){
                if(deliveries.error)item.delivery_unavailable=true;
                else item.deliveries=(deliveries.data||[]).filter(delivery=>delivery.contract_id===item.id);
            }
        }
        const contractGate=await require('./_lib/student-contract-gate').studentContractBookingStatus(db,email);
        const workflow=await require('./_lib/admin-contract-state').adminContractState(db,email,contracts,contractGate);
        return response(200,{ok:true,contracts,contractGate,workflow,expected_phrase:approvalPhrase()});
    }catch(error){
        const auth=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED'];
        console.error('admin-student-contract:',error.code||error.message);
        const status=error.message==='FORBIDDEN'?403:auth.includes(error.message)?401:503;
        return response(status,{ok:false,error:status===403?'FORBIDDEN':status===401?'AUTH_REQUIRED':'CONTRACT_UNAVAILABLE'});
    }
};
exports._test={contractView};

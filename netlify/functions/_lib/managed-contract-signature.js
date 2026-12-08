const crypto=require('node:crypto');
const {normalizedEmail,normalizedName,parisDate,approvalPhrase,sha256,read,readPdf}=require('./contract-workflow-common');
const {response}=require('./http');
const {loadSchoolStampPolicy,missingAutomaticStampRpc,AUTOMATIC_APPROVAL,METHOD}=require('./contract-school-stamp-policy');
const {consumerEarlyStartEvidence}=require('./consumer-early-start');
const {sendMinorSignatureInvitation}=require('./minor-contract-invitation');
const {outdatedUnsignedProfessionalSchedule}=require('./professional-training-contract');
const {METHOD:DELEGATED_METHOD,DELEGATED_SIGNATURE_TEXT,readAdvanceSchoolApproval,activateAfterSignature,
    isProfessionalPackRenewal,pendingProfessionalPackContract}=require('./advance-school-approval');
const {requiredSchoolFields}=require('./contract-pdf');
const {signatureTermsAcceptance}=require('./contract-cgv');
const {isClassicContractSwitch,isAttachedClassicContract,classicContractSwitchStatus}=require('./classic-contract-switch-document');

function matchesMinorPupilSignature(row, invitation) {
    const student = row?.contract_data?.student;
    const pupilEmail = normalizedEmail(row?.student_email);
    const representativeEmail = normalizedEmail(student?.parent_email);
    const pupilName = [student?.first_name, student?.last_name].filter(Boolean).join(' ');
    const evidence = invitation?.pupil_evidence;
    const pupilTime = Date.parse(invitation?.pupil_signed_at);
    return student?.is_minor === true && Boolean(pupilEmail && representativeEmail && pupilName)
        && pupilEmail !== representativeEmail && Boolean(normalizedName(student.legal_representative))
        && invitation?.contract_id === row.id && invitation.document_sha256 === row.pdf_sha256
        && normalizedEmail(invitation.student_email) === pupilEmail
        && normalizedEmail(invitation.representative_email) === representativeEmail
        && evidence?.signer_role === 'student'
        && normalizedEmail(evidence.account_email) === pupilEmail
        && normalizedName(evidence.full_name) === normalizedName(pupilName)
        && evidence.original_pdf_sha256 === row.pdf_sha256
        && Number.isFinite(pupilTime) && Date.parse(evidence.decided_at) === pupilTime
        && evidence.approval_text === approvalPhrase(invitation.pupil_signed_at);
}

async function professionalSchoolDetailsCurrent(db, row, now) {
    const data = row.contract_data;
    if (data?.framework?.purpose !== 'professional') return true;
    const onDate = parisDate(now);
    const current = await read(db.from('school_contract_settings').select('settings,verified_at').eq('id', 'main').maybeSingle());
    if (!current?.verified_at || current.settings?.legal_confirmed !== true
        || requiredSchoolFields(data.school, { onDate }).length || requiredSchoolFields(current.settings, { onDate }).length) return false;
    const fields = ['financial_guarantee'];
    if (String(current.settings.financial_guarantee).toLowerCase() === 'oui') {
        fields.push('guarantor_name', 'guarantor_address', 'guarantee_contract_number', 'guarantee_valid_from',
            'guarantee_valid_until', 'guarantee_amount', 'guarantee_renewal_date');
    }
    return fields.every(field => String(data.school?.[field] || '').trim() === String(current.settings[field] || '').trim());
}

async function managedContractError(db,row,now) {
    if(!row.evaluation_id||!row.storage_path||!row.pdf_sha256||row.status!=='available')return response(409,{ok:false,error:'CONTRACT_NOT_READY'});
    if(row.contract_data?.document?.signature_channel==='verified_copy' || row.contract_data?.document?.internal_funding_draft===true)
        return response(409,{ok:false,error:'CONTRACT_SIGNATURE_WITH_AGENCY_REQUIRED'});
    if (isProfessionalPackRenewal(row) && await pendingProfessionalPackContract(db, row.student_email) !== row.id) {
        return response(409, { ok: false, error: 'CONTRACT_CHANGED' });
    }
    if (isClassicContractSwitch(row)) {
        const change = await classicContractSwitchStatus(db,row.student_email,row.contract_data.traceability.classic_contract_switch_id);
        if (change?.state !== 'approved' || !isAttachedClassicContract(row,change)) {
            return response(409,{ok:false,error:'CONTRACT_CHANGED'});
        }
    }
    const current=await read(db.from('student_evaluations').select('id,student_email,evaluated_at').eq('id',row.evaluation_id).maybeSingle());
    let latestEvaluation=db.from('student_evaluations').select('id').eq('student_email',normalizedEmail(row.student_email))
        .order('evaluated_at',{ascending:false}).order('created_at',{ascending:false});
    if (isClassicContractSwitch(row)) {
        latestEvaluation=latestEvaluation.eq('transmission',row.contract_data.training.transmission).order('id',{ascending:false});
    }
    const latest=await read(latestEvaluation.limit(1).maybeSingle());
    if(!current||current.id!==latest?.id||normalizedEmail(current.student_email)!==normalizedEmail(row.student_email)||current.evaluated_at>parisDate(now))return response(409,{ok:false,error:'EVALUATION_REQUIRED'});
    return null;
}

async function managedAcceptanceError(db,row,now) {
    if(outdatedUnsignedProfessionalSchedule(row,null))return response(409,{ok:false,error:'CONTRACT_REISSUE_REQUIRED'});
    if(!await professionalSchoolDetailsCurrent(db,row,now))return response(409,{ok:false,error:'CONTRACT_REISSUE_REQUIRED'});
    try { require('./contract-framework').assertContractFrameworkReady(row.contract_data); }
    catch(error) {
        const failure=require('./contract-framework-errors').contractFrameworkFailure(error);
        if(failure)return response(409,failure);
        throw error;
    }
    return null;
}

async function signManagedContract(db,session,body,row,now=new Date().toISOString()) {
    const contractError=await managedContractError(db,row,now);
    if(contractError)return contractError;
    const decision=body.decision;
    if(!['accepted','declined'].includes(decision)||body.confirmed!==true)return response(400,{ok:false,error:'INVALID_DECISION'});
    if(body.document_sha256!==row.pdf_sha256)return response(409,{ok:false,error:'CONTRACT_DOCUMENT_CHANGED'});
    const student=row.contract_data?.student||{};
    if (student.is_minor === true && (session.app_role !== 'student'
        || normalizedEmail(session.email) !== normalizedEmail(row.student_email)
        || !row.student_id || String(session.profile?.id) !== String(row.student_id))) {
        return response(409,{ok:false,error:'ACCOUNT_DISABLED'});
    }
    const expectedName=[student.first_name,student.last_name].filter(Boolean).join(' ');
    const phrase=approvalPhrase(now);
    if(decision==='accepted'){
        const acceptanceError=await managedAcceptanceError(db,row,now);
        if(acceptanceError)return acceptanceError;
        if(normalizedName(body.full_name)!==normalizedName(expectedName))return response(400,{ok:false,error:'NAME_MISMATCH'});
        if(body.approval_text!==phrase)return response(400,{ok:false,error:'APPROVAL_TEXT_MISMATCH'});
    }
    const evidence={signer_role:'student',conclusion_mode:'distance',contract_reference:row.contract_reference,full_name:expectedName,
        approval_text:decision==='accepted'?phrase:null,decided_at:now,account_email:normalizedEmail(session.email),
        original_pdf_sha256:row.pdf_sha256,evaluation_id:row.evaluation_id,user_agent:String(body.user_agent||'').slice(0,255)};
    if(decision==='accepted'){
        try{
            const terms=signatureTermsAcceptance(row.contract_data?.traceability?.terms_offer,body,now);
            if(terms)evidence.terms_acceptance=terms;
        }catch(error){
            if(error.message==='CONTRACT_TERMS_ACCEPTANCE_REQUIRED')return response(400,{ok:false,error:error.message});
            throw error;
        }
    }
    if(decision==='accepted' && student.is_minor === true){
        const parentEmail=normalizedEmail(student.parent_email);
        if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parentEmail)||parentEmail===evidence.account_email||!normalizedName(student.legal_representative)){
            return response(409,{ok:false,error:'LEGAL_REPRESENTATIVE_REQUIRED'});
        }
        await readPdf(db,row.storage_path,row.pdf_sha256);
        const staged=await db.rpc('record_minor_pupil_signature',{p_contract_id:row.id,p_email:evidence.account_email,p_evidence:evidence});
        if(staged.error){
            if(staged.error.code==='PGRST202')return response(503,{ok:false,error:'MINOR_SIGNATURE_NOT_INSTALLED'});
            const code=['CONTRACT_NOT_FOUND','ACCOUNT_DISABLED','ALREADY_DECIDED','CONTRACT_CHANGED','EVALUATION_CHANGED',
                'VALIDATED_EVALUATION_REQUIRED','LEGAL_REPRESENTATIVE_REQUIRED','APPROVAL_TEXT_MISMATCH'].find(c=>String(staged.error.message).includes(c));
            if(code)return response(409,{ok:false,error:code});
            throw staged.error;
        }
        let invited=Boolean(staged.data.email_sent_at);
        if(!invited){
            try{invited=(await sendMinorSignatureInvitation(db,{requestId:staged.data.id,deadlineAt:Date.now()+3500})).sent>0;}
            catch{/* The stored invitation remains in the retry queue. */}
        }
        return response(202,{ok:true,decision,decided_at:staged.data.pupil_signed_at,awaiting_representative:true,
            representative_invited:invited,fully_signed:false});
    }
    let earlyStartEvidence;
    try {
        earlyStartEvidence=consumerEarlyStartEvidence(row.contract_data,body,{
            decidedAt:now,documentHash:row.pdf_sha256,studentName:expectedName
        });
    } catch(error) {
        if(error.code==='INVALID_EARLY_START_CONSENT')return response(400,{ok:false,error:error.code});
        throw error;
    }
    if(earlyStartEvidence)evidence.consumer_early_start=earlyStartEvidence;
    return persistManagedDecision(db,row,evidence,{decision,now,applySchoolStamp:body.apply_school_stamp===true});
}

async function finishManagedMinorContract(db,row,invitation,body,now=new Date().toISOString()) {
    if (!matchesMinorPupilSignature(row, invitation) || invitation.completed_at
        || Date.parse(invitation.pupil_signed_at) > Date.parse(now)) {
        return response(409,{ok:false,error:'MINOR_SEPARATE_SIGNATURE_REQUIRED'});
    }
    const contractError=await managedContractError(db,row,now);
    if(contractError)return contractError;
    const acceptanceError=await managedAcceptanceError(db,row,now);
    if(acceptanceError)return acceptanceError;
    const student=row.contract_data.student;
    const representativeName=String(student.legal_representative||'').trim();
    const phrase=approvalPhrase(now);
    if(body.confirmed!==true)return response(400,{ok:false,error:'INVALID_DECISION'});
    if(body.document_sha256!==invitation.document_sha256)return response(409,{ok:false,error:'CONTRACT_DOCUMENT_CHANGED'});
    if(!representativeName||normalizedName(body.full_name)!==normalizedName(representativeName))return response(400,{ok:false,error:'REPRESENTATIVE_NAME_MISMATCH'});
    if(body.approval_text!==phrase)return response(400,{ok:false,error:'REPRESENTATIVE_APPROVAL_TEXT_MISMATCH'});
    const evidence={...invitation.pupil_evidence,pupil_signed_at:invitation.pupil_signed_at,
        representative_full_name:representativeName,representative_approval_text:phrase,representative_confirmed:true,
        representative_signed_at:now,representative_email:invitation.representative_email,
        representative_user_agent:String(body.user_agent||'').slice(0,255)};
    try {
        const terms=signatureTermsAcceptance(row.contract_data?.traceability?.terms_offer,body,now);
        if(terms)evidence.terms_acceptance=terms;
        const earlyStartEvidence=consumerEarlyStartEvidence(row.contract_data,{...body,decision:'accepted'},
            {decidedAt:now,documentHash:row.pdf_sha256,studentName:evidence.full_name});
        if(earlyStartEvidence)evidence.consumer_early_start=earlyStartEvidence;
    } catch(error) {
        if(error.message==='CONTRACT_TERMS_ACCEPTANCE_REQUIRED')return response(400,{ok:false,error:error.message});
        if(error.code==='INVALID_EARLY_START_CONSENT')return response(400,{ok:false,error:error.code});
        throw error;
    }
    return persistManagedDecision(db,row,evidence,{decision:'accepted',now,invitation});
}

async function persistManagedDecision(db,row,evidence,{decision,now,invitation=null,applySchoolStamp=false}) {
    const original=await readPdf(db,row.storage_path,row.pdf_sha256);
    let path=null,acceptedHash=null,schoolPath=null,schoolHash=null,schoolEvidence=null;
    let policy=null;
    let advanceApproval=null;
    if(decision==='accepted'){
        try{advanceApproval=await readAdvanceSchoolApproval(db,row);}
        catch(error){if(error.code==='PGRST202')return response(503,{ok:false,error:'CONTRACT_ADVANCE_APPROVAL_NOT_INSTALLED'});throw error;}
        if(isClassicContractSwitch(row) && !advanceApproval){
            return response(409,{ok:false,error:'SCHOOL_ADVANCE_APPROVAL_NOT_AVAILABLE'});
        }
    }
    if(decision==='accepted' && !advanceApproval && applySchoolStamp){
        try{policy=await loadSchoolStampPolicy(db,now);}
        catch(error){if(error.message==='SCHOOL_STAMP_POLICY_CHANGED')return response(409,{ok:false,error:error.message});throw error;}
    }
    if(policy&&(row.contract_data?.document?.automatic_school_stamp?.stamp_id!==policy.stamp_id
        ||row.contract_data?.document?.automatic_school_stamp?.stamp_sha256!==policy.stamp_sha256)){
        return response(409,{ok:false,error:'CONTRACT_REISSUE_REQUIRED'});
    }
    if(decision==='accepted'){
        const accepted=await require('./contract-model-pdf').appendContractSignaturePdf(original,evidence);
        acceptedHash=sha256(accepted);
        path=row.storage_path.replace(/\.pdf$/i,`-student-${crypto.randomUUID()}.pdf`);
        const uploaded=await db.storage.from('student-contracts').upload(path,accepted,{contentType:'application/pdf',upsert:false});
        if(uploaded.error)throw uploaded.error;
        if(advanceApproval || policy){
            const effectiveDate=parisDate(now);
            const authority=advanceApproval ? {
                signature_method:DELEGATED_METHOD,full_name:advanceApproval.approver_name,approval_text:DELEGATED_SIGNATURE_TEXT,
                stamp_id:advanceApproval.stamp_id,stamp_sha256:advanceApproval.stamp_sha256,
                authority_approval_id:advanceApproval.id,authority_approved_at:advanceApproval.approved_at,
                authority_approver_email:advanceApproval.approver_email,authority_approver_user_id:String(advanceApproval.approver_user_id),
                authority_approval_scope:advanceApproval.approval_scope,authority_template_version:advanceApproval.template_version,
                authority_authorization_text:advanceApproval.authorization_text
            } : {
                signature_method:METHOD,full_name:row.contract_data.school.legal_name,approval_text:AUTOMATIC_APPROVAL,
                stamp_id:policy.stamp_id,stamp_sha256:policy.stamp_sha256,authorized_at:policy.authorized_at,
                authorization_reference:policy.authorization_reference
            };
            schoolEvidence={signer_role:'school',conclusion_mode:'distance',signed_at:now,contract_reference:row.contract_reference,
                original_pdf_sha256:acceptedHash,contract_initial_sha256:row.pdf_sha256,effective_date:effectiveDate,
                end_date:require('../student-contract-decision')._test.addMonths(effectiveDate,Number(row.contract_data.training.duration_months)),
                ...authority};
            try{
                const schoolPdf=await require('./contract-model-pdf').appendContractSignaturePdf(accepted,schoolEvidence);
                schoolHash=sha256(schoolPdf);
                schoolPath=row.storage_path.replace(/\.pdf$/i,`-${advanceApproval?'school-countersigned':'school-stamped'}-${crypto.randomUUID()}.pdf`);
                const stamped=await db.storage.from('student-contracts').upload(schoolPath,schoolPdf,{contentType:'application/pdf',upsert:false});
                if(stamped.error)throw stamped.error;
            }catch(error){
                await db.storage.from('student-contracts').remove([path,...(schoolPath?[schoolPath]:[])]);
                if(error.message==='SCHOOL_STAMP_TARGET_UNAVAILABLE')return response(409,{ok:false,error:'CONTRACT_REISSUE_REQUIRED'});
                throw error;
            }
        }
    }
    const record={decision,full_name:decision==='accepted'?evidence.full_name:null,pdf_sha256:row.pdf_sha256,signed_pdf_path:path,
        signed_pdf_sha256:acceptedHash,decided_at:now,evidence,approval_text:evidence.approval_text,
        representative_full_name:evidence.representative_full_name||null,
        representative_approval_text:evidence.representative_approval_text||null,
        representative_confirmed:evidence.representative_confirmed===true};
    let saved;
    if(invitation){
        if(schoolPath)record.school_approval={storage_path:schoolPath,pdf_sha256:schoolHash,source_pdf_sha256:acceptedHash,evidence:schoolEvidence};
        try{saved=await db.rpc('finish_minor_contract_signature',{p_request_id:invitation.id,p_record:record});}
        catch{return response(503,{ok:false,error:'CONTRACT_SIGNATURE_STATUS_UNKNOWN'});}
        if(saved.error?.code==='PGRST202'){
            await db.storage.from('student-contracts').remove([path,...(schoolPath?[schoolPath]:[])]);
            return response(503,{ok:false,error:'MINOR_SIGNATURE_NOT_INSTALLED'});
        }
    }else if(schoolPath){
        const rpcName=advanceApproval?'record_student_contract_signature_with_delegated_approval':'record_student_contract_signature_with_school_stamp';
        const schoolRecordName=advanceApproval?'school_approval':'school_stamp';
        try{
            saved=await db.rpc(rpcName,{p_contract_id:row.id,p_email:normalizedEmail(row.student_email),
                p_record:{...record,[schoolRecordName]:{storage_path:schoolPath,pdf_sha256:schoolHash,source_pdf_sha256:acceptedHash,evidence:schoolEvidence}}});
        }catch{
            // The database may have committed before the transport failed. The files stay available for reconciliation.
            return response(503,{ok:false,error:'CONTRACT_SIGNATURE_STATUS_UNKNOWN'});
        }
        // An enabled policy is a promise to seal atomically. An installation fault must
        // not silently record only the pupil signature or attempt a second transaction.
        if(saved.error&&missingAutomaticStampRpc(saved.error)){
            await db.storage.from('student-contracts').remove([path,schoolPath]);
            return response(503,{ok:false,error:advanceApproval?'CONTRACT_ADVANCE_APPROVAL_NOT_INSTALLED':'AUTOMATIC_STAMP_NOT_INSTALLED'});
        }
    }else saved=await db.rpc('record_student_contract_signature',{p_contract_id:row.id,p_email:normalizedEmail(row.student_email),p_record:record});
    if(saved.error){
        // A response lost after commit must not delete a PDF the committed contract points to.
        if(/fetch|network|socket|timed?\s*out|timeout|aborted/i.test(String(saved.error.message||''))){
            return response(503,{ok:false,error:'CONTRACT_SIGNATURE_STATUS_UNKNOWN'});
        }
        if(path)await db.storage.from('student-contracts').remove([path,...(schoolPath?[schoolPath]:[])]);
        const codes=['ALREADY_DECIDED','ALREADY_COUNTERSIGNED','CONTRACT_CHANGED','EVALUATION_CHANGED','APPROVAL_TEXT_MISMATCH','LEGAL_REPRESENTATIVE_REQUIRED',
            'SCHOOL_STAMP_POLICY_CHANGED','CONTRACT_REISSUE_REQUIRED','AUTHORIZED_SCHOOL_COUNTERSIGNATURE_REQUIRED',
            'SCHOOL_ADVANCE_APPROVAL_NOT_AVAILABLE','DELEGATED_SCHOOL_SIGNATURE_MISMATCH','VALIDATED_EVALUATION_REQUIRED',
            'MINOR_SIGNATURE_REQUEST_NOT_FOUND','MINOR_SIGNATURE_REQUEST_EXPIRED','MINOR_SIGNATURE_EVIDENCE_MISMATCH',
            'MINOR_SEPARATE_SIGNATURE_REQUIRED','ACCOUNT_DISABLED'];
        const code=codes.find(c=>String(saved.error.message).includes(c));
        if(code)return response(409,{ok:false,error:code});
        throw saved.error;
    }
    if(invitation && saved.data?.duplicate===true){
        await db.storage.from('student-contracts').remove([path,...(schoolPath?[schoolPath]:[])]);
        return response(200,{ok:true,decision,decided_at:saved.data.completed_at,fully_signed:saved.data.fully_signed===true,
            representative_signed_at:saved.data.completed_at,school_signed_at:saved.data.school_signed_at||null,
            awaiting_school_signature:saved.data.awaiting_school_signature});
    }
    const classic = isClassicContractSwitch(row);
    if(classic && decision==='declined'){
        try { await classicContractSwitchStatus(db,row.student_email,row.contract_data.traceability.classic_contract_switch_id,'cancel'); }
        catch(error) { console.error('classic contract switch cancellation:',error.code||'CANCELLATION_PENDING'); }
    }
    const representativeSignature=invitation?{representative_signed_at:now}:{};
    if(advanceApproval){
        if(saved.data?.fully_signed!==true)return response(503,{ok:false,error:'CONTRACT_SIGNATURE_STATUS_UNKNOWN'});
        const activation=classic ? await activateClassicAfterSignature(db,row)
            : await activateAfterSignature(db,row,saved.data.school_signed_by||advanceApproval.approver_email);
        return response(201,{ok:true,decision,decided_at:now,awaiting_school_signature:false,fully_signed:true,
            school_signed_at:saved.data.school_signed_at||now,school_signature_method:DELEGATED_METHOD,...representativeSignature,...activation});
    }
    return response(201,{ok:true,decision,decided_at:now,awaiting_school_signature:decision==='accepted',fully_signed:false,
        ...representativeSignature,...(schoolPath?{school_stamped_at:now,school_signature_method:METHOD}:{})});
}
async function activateClassicAfterSignature(db,row) {
    try {
        const change=await classicContractSwitchStatus(db,row.student_email,row.contract_data.traceability.classic_contract_switch_id,'activate');
        return { classic_contract_switch:true, classic_switch_activated:change?.state==='activated' };
    } catch(error) {
        console.error('classic contract switch activation:',error.code||'ACTIVATION_PENDING');
        return { classic_contract_switch:true, classic_switch_activated:false };
    }
}

async function countersignContract(db,session,body,now=new Date().toISOString()) {
    const row=await read(db.from('student_contracts').select('*').eq('id',body.contract_id).maybeSingle());
    if(!row)return response(404,{ok:false,error:'CONTRACT_NOT_FOUND'});
    const stamped=row.school_signature_method===METHOD||row.school_signature_evidence?.signature_method===METHOD;
    if(row.school_signed_at && !stamped)return response(409,{ok:false,error:'ALREADY_COUNTERSIGNED'});
    if(body.confirmed!==true||body.approval_text!==approvalPhrase(now))return response(400,{ok:false,error:'APPROVAL_TEXT_MISMATCH'});
    if (isProfessionalPackRenewal(row) && await pendingProfessionalPackContract(db, row.student_email) !== row.id) {
        return response(409, { ok: false, error: 'CONTRACT_CHANGED' });
    }
    if (isClassicContractSwitch(row)) {
        const change=await classicContractSwitchStatus(db,row.student_email,row.contract_data.traceability.classic_contract_switch_id);
        if (change?.state!=='approved'||!isAttachedClassicContract(row,change)) {
            return response(409,{ok:false,error:'CONTRACT_CHANGED'});
        }
    }
    const decision=await read(db.from('student_contract_decisions').select('*').eq('contract_id',row.id).maybeSingle());
    if(decision?.decision!=='accepted'||!decision.signed_pdf_path||!decision.signed_pdf_sha256)return response(409,{ok:false,error:'STUDENT_SIGNATURE_REQUIRED'});
    if(!await professionalSchoolDetailsCurrent(db,row,now))return response(409,{ok:false,error:'CONTRACT_REISSUE_REQUIRED'});
    try { require('./contract-framework').assertContractFrameworkReady(row.contract_data); }
    catch(error) {
        const failure=require('./contract-framework-errors').contractFrameworkFailure(error);
        if(failure)return response(409,failure);
        throw error;
    }
    const sourcePath=stamped?row.school_signed_pdf_path:decision.signed_pdf_path;
    const sourceHash=stamped?row.school_signed_pdf_sha256:decision.signed_pdf_sha256;
    if(body.document_sha256!==sourceHash)return response(409,{ok:false,error:'CONTRACT_DOCUMENT_CHANGED'});
    const original=await readPdf(db,sourcePath,sourceHash);
    const evidence={signer_role:'school',conclusion_mode:'distance',signature_method:'personal_school_approval',full_name:row.contract_data.school.operator_name,approval_text:approvalPhrase(now),
        signed_at:now,contract_reference:row.contract_reference,original_pdf_sha256:sourceHash,
        account_email:normalizedEmail(session.email),user_agent:String(body.user_agent||'').slice(0,255),
        actor_id:String(session.profile?.id||''),school_name:row.contract_data.school.legal_name,
        effective_date:parisDate(now),end_date:require('../student-contract-decision')._test.addMonths(parisDate(now),Number(row.contract_data.training.duration_months)),
        authority_confirmed:true};
    const finalized=await require('./contract-model-pdf').appendContractSignaturePdf(original,evidence);
    const path=row.storage_path.replace(/\.pdf$/i,`-school-${crypto.randomUUID()}.pdf`);
    const uploaded=await db.storage.from('student-contracts').upload(path,finalized,{contentType:'application/pdf',upsert:false});
    if(uploaded.error)throw uploaded.error;
    const saved=await db.rpc('record_school_contract_signature',{p_contract_id:row.id,p_actor_email:session.email,
        p_record:{approval_text:approvalPhrase(now),source_pdf_sha256:sourceHash,storage_path:path,pdf_sha256:sha256(finalized),evidence}});
    if(saved.error){await db.storage.from('student-contracts').remove([path]);
        const code=['FORBIDDEN','ALREADY_COUNTERSIGNED','STUDENT_SIGNATURE_REQUIRED','EVALUATION_CHANGED','CONTRACT_CHANGED','APPROVAL_TEXT_MISMATCH'].find(c=>String(saved.error.message).includes(c));
        if(code)return response(code==='FORBIDDEN'?403:409,{ok:false,error:code});throw saved.error;}
    const traceability = row.contract_data?.traceability;
    const intake = traceability?.contract_intake;
    const fromStudentRegistration = row.contract_data?.document?.student_registration === true
        || (intake?.source === 'student_registration' && intake?.version === 1);
    const activate = fromStudentRegistration || require('./digital-starting-evaluation').isDigitalAssessmentContract(row.contract_data);
    const activation = isClassicContractSwitch(row) ? await activateClassicAfterSignature(db,row)
        : activate ? await activateAfterSignature(db, row, session.email) : {};
    return response(200,{ok:true,...saved.data,...activation});
}
module.exports={signManagedContract,finishManagedMinorContract,matchesMinorPupilSignature,managedContractError,managedAcceptanceError,countersignContract};

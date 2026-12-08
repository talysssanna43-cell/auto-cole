const crypto=require('node:crypto');
const {validateContractData}=require('./contract-pdf');
const {normalizeContractPurchaseSnapshot}=require('./contract-purchase-snapshot');
const {normalizeContractRegistrationDetails}=require('./contract-registration-details');
const {normalizedEmail,parisDate,sha256,preparationError,read}=require('./contract-workflow-common');
const {frameworkState}=require('./contract-framework');
const {confirmedTeacherEvaluation}=require('./teacher-evaluation-pdf');
const {digitalEvaluationReady,attachDigitalEvaluationPdf}=require('./digital-starting-evaluation');
const {findPreparedContract}=require('./professional-training-contract');
const {CONTRACT_URL,studentContractBookingStatus}=require('./student-contract-gate');

function buildAutomaticContractData(context,school,evaluation,{now=new Date(),reference,installmentPlan=null,professionalRenewal=false,digitalOnboarding=false}={}) {
    const schoolWorkflow=require('../admin-contracts')._workflow;
    const qualification=schoolWorkflow.resolveRegisteredQualification(context.user,context.registration);
    const details=normalizeContractRegistrationDetails({contract_student_details:context.user.contract_student_details||context.registration?.contract_student_details});
    const parent=details.legal_representative||{};
    const registered=context.registration||{};
    const date=parisDate(now);
    const data=schoolWorkflow.buildContractData({contract:{
        document:{reference,signing_date:date,signing_city:'Marseille',remote_contract:true,program_attached:true},
        student:{birth_place:details.birth_place,professional_purpose:details.professional_purpose},
        training:{practical_format:'individual',practical_locations:['open_roads'],duration_months:12},
        payment:{plan:installmentPlan?'installments':'single',method:registered.payment_method||context.invoice?.payment_method,
            schedule:installmentPlan?'Échéancier enregistré lors de l’inscription.':'Paiement en un seul versement selon le règlement enregistré.'},
        mandates:{administration:true}
    }},school,context.user,registered,context.invoice||{},{...context,officialEvaluation:evaluation});
    const framework=frameworkState(data);
    const fromRegistration=professionalRenewal || (qualification.intake?.source==='student_registration' && qualification.intake?.version===1);
    const fundedDraft=fromRegistration && framework.requires_funding_agreement;
    if(fromRegistration){
        data.document.student_registration=true;
        data.document.signature_channel=framework.framework?.conclusion_mode==='distance' && !fundedDraft ? 'online' : 'verified_copy';
    }
    if(digitalOnboarding){
        data.document.digital_assessment_contract=true;
        data.document.signature_channel='online';
    }
    if(fundedDraft)data.document.internal_funding_draft=true;
    if(fromRegistration && framework.kind==='personal_driving' && framework.framework.conclusion_mode==='agency'){
        data.payment.method='Règlement en agence';
        data.payment.schedule='Un versement en agence après la signature du contrat.';
    }
    if(framework.kind==='self_funded_professional' && (fromRegistration || digitalOnboarding)){
        data.payment.plan='installments';
        data.payment.professional_schedule_confirmed=true;
        data.payment.schedule='Échéancier prévu au contrat, calculé selon le prix et les cours confirmés.';
    }
    data.document.model_version='B-2024';
    data.document.signature_pending=true;
    data.student.legal_representative=[parent.first_name||registered.parent_prenom,parent.last_name||registered.parent_nom].filter(Boolean).join(' ');
    data.student.parent_address=[parent.address,parent.postal_code,parent.city].filter(Boolean).join(', ');
    data.student.parent_phone=parent.telephone||'';
    data.student.parent_email=parent.email||'';
    const purchase=normalizeContractPurchaseSnapshot(registered.contract_purchase_snapshot?.pack_id===context.user.forfait ? registered.contract_purchase_snapshot : context.user.contract_purchase_snapshot);
    if(!purchase.pack_id||purchase.base_amount_cents<=0)throw preparationError('CONTRACT_PURCHASE_SNAPSHOT_REQUIRED');
    if(purchase.pack_id!==context.user.forfait)throw preparationError('CONTRACT_PURCHASE_CHANGED');
    data.training.pack_id=purchase.pack_id;
    data.training.practical_lessons=String(purchase.hours_purchased);
    data.training.lesson_unit_minutes=String(purchase.lesson_unit_minutes);
    data.training.transmission=purchase.transmission_type==='auto'?'automatic':'manual';
    data.pricing.total_cents=purchase.base_amount_cents;
    data.pricing.items=[{label:`Forfait ${data.training.pack_label}`,quantity:1,unit_cents:purchase.base_amount_cents,total_cents:purchase.base_amount_cents}];
    data.traceability.purchase_snapshot={...purchase};
    // The base price and real instalment surcharge are distinct, frozen values.
    if(installmentPlan){
        const total=Number(installmentPlan.total_amount_cents);
        const amounts=installmentPlan.installment_amounts_cents;
        const base=purchase.base_amount_cents;
        if(!Number.isSafeInteger(total)||!Number.isSafeInteger(base)||!Array.isArray(amounts)
            ||amounts.some(n=>!Number.isSafeInteger(n)||n<=0)||amounts.reduce((a,b)=>a+b,0)!==total
            ||total!==purchase.total_due_cents||total<base
            ||!['active','completed'].includes(installmentPlan.status))throw preparationError('CONTRACT_PAYMENT_SCHEDULE_REQUIRED');
        data.pricing.total_cents=base;
        data.pricing.items=[{label:`Forfait ${data.training.pack_label}`,quantity:1,unit_cents:base,total_cents:base}];
        data.payment.installment_fee_cents=purchase.installment_fee_cents;
        data.payment.total_due_cents=total;
        data.payment.schedule=amounts.map((cents,i)=>`${i+1} : ${(cents/100).toFixed(2).replace('.',',')} €`).join(' · ')+' — échéances mensuelles selon l’autorisation de prélèvement enregistrée.';
        data.payment.paid_cents=amounts.slice(0,Number(installmentPlan.paid_installments||0)).reduce((a,b)=>a+b,0);
    }else{
        if(purchase.installment_fee_cents>0)throw preparationError('CONTRACT_PAYMENT_SCHEDULE_REQUIRED');
        data.payment.installment_fee_cents=0;
        data.payment.total_due_cents=purchase.total_due_cents;
        if(['cash','cash_installment','manual_cash','card','stripe','paypal','virement','cheque'].includes(registered.payment_method)
            &&registered.status==='approved')data.payment.paid_cents=Math.min(data.pricing.total_cents,Math.round(Number(registered.amount_paid||0)*100));
    }
    data.pricing.tariff_schedule_confirmed=true;
    const missing=validateContractData(data);
    const incomplete=fundedDraft ? missing.filter(field=>!field.startsWith('Financement :')) : missing;
    if(evaluation?.source==='student_questionnaire'&&!require('./questionnaire-contract-evaluation').questionnaireReady(evaluation))incomplete.push('Fiche initiale PDF disponible');
    if(data.student.is_minor){for(const [key,value]of Object.entries({parent_address:data.student.parent_address,parent_phone:data.student.parent_phone,parent_email:data.student.parent_email}))if(!value)incomplete.push(`Représentant légal : ${key}`);}
    if(evaluation?.evaluated_at>date||!evaluation?.id||!Array.isArray(evaluation?.answers)||!evaluation.answers.length)incomplete.push('Évaluation initiale validée');
    if(incomplete.length)throw preparationError('CONTRACT_FIELDS_INCOMPLETE',incomplete);
    return data;
}

async function ensureEvaluationContract(db,job,{now=new Date(),deadlineAt}={}) {
    if (job.pack_requirement_id) return require('./pack-change-contract').ensurePackChangeContract(db, job, { now, deadlineAt });
    if(deadlineAt&&Date.now()>deadlineAt-5000)throw Object.assign(new Error('CONTRACT_PREPARATION_TIMEOUT'),{retryable:true});
    const email=normalizedEmail(job.student_email);
    const flow=require('../admin-contracts')._workflow;
    const [{settings},context,evaluation]=await Promise.all([
        flow.loadSettings(db),flow.loadStudentContext(db,email),read(db.from('student_evaluations').select('*').eq('id',job.evaluation_id).maybeSingle())
    ]);
    const digital=digitalEvaluationReady(evaluation,now);
    if((!digital && !confirmedTeacherEvaluation(evaluation,now))||normalizedEmail(evaluation.student_email)!==email||context.officialEvaluation?.id!==evaluation.id)
        throw preparationError('VALIDATED_EVALUATION_REQUIRED');
    if(!digital) {
        const gate=await require('./student-contract-gate').studentContractBookingStatus(db,email);
        if(!gate.required || gate.completed)throw preparationError('CONTRACT_WORKFLOW_NOT_REQUIRED');
    }
    if(digital) {
        const eligibility=await digitalContractEligibility(db,email,evaluation.id);
        if(!eligibility?.eligible || String(eligibility.registration_id)!==String(context.registration?.id))
            throw preparationError('CONTRACT_WORKFLOW_NOT_REQUIRED');
        const expectedTransmission = normalizeContractPurchaseSnapshot(
            context.registration?.contract_purchase_snapshot?.pack_id===context.user.forfait
                ? context.registration.contract_purchase_snapshot : context.user.contract_purchase_snapshot).transmission_type;
        if((expectedTransmission==='auto'?'automatic':'manual')!==evaluation.transmission)
            throw preparationError('CONTRACT_EVALUATION_TRANSMISSION_CHANGED');
    }
    const {key,contract:existing}=await findPreparedContract(db,`initial:${context.user.id}:evaluation:${evaluation.id}`);
    if(existing){
        if(!existing.storage_path||!existing.pdf_sha256)throw preparationError('CONTRACT_PDF_UNAVAILABLE');
        return {ready:true,contract_id:existing.id,reference:existing.contract_reference,student_name:existing.contract_data?.student?.first_name||context.user.prenom,
            signature_channel:existing.contract_data?.document?.signature_channel,internal_funding_draft:existing.contract_data?.document?.internal_funding_draft===true,
            contract_url:'espace-eleve.html#mon-parcours-contract'};
    }
    let plan=null;
    if(context.registration?.stripe_payment_intent_id)plan=await read(db.from('installment_plans').select('*')
        .eq('initial_payment_intent_id',context.registration.stripe_payment_intent_id).maybeSingle());
    const reference=`AEB-${parisDate(now).replaceAll('-','')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const data=buildAutomaticContractData(context,settings,evaluation,{now,reference,installmentPlan:plan,digitalOnboarding:digital});
    const framework=frameworkState(data);
    if(!data.document.internal_funding_draft)require('./contract-framework').assertContractFrameworkReady(data);
    const useDistanceModel=framework.kind==='personal_driving' && framework.framework.conclusion_mode==='distance';
    const stampPolicy=useDistanceModel && !data.document.student_registration && !digital
        ? await require('./contract-school-stamp-policy').loadSchoolStampPolicy(db,now) : null;
    if(stampPolicy)data.document.automatic_school_stamp={...stampPolicy};
    const advanceApproval = require('./advance-school-approval').stampSnapshot(data);
    if (advanceApproval) data.document.advance_school_approval = advanceApproval;
    let pdf=useDistanceModel ? await require('./contract-model-pdf').buildIndividualContractPdf(data)
        : await require('./contract-pdf').buildContractPdf(data,{draft:data.document.internal_funding_draft===true});
    if(digital) pdf=await attachDigitalEvaluationPdf(db,pdf,evaluation);
    const id=crypto.randomUUID();
    const path=`students/${context.user.id}/initial/${evaluation.id}/${id}.pdf`;
    const upload=await db.storage.from('student-contracts').upload(path,pdf,{contentType:'application/pdf',upsert:false});
    if(upload.error)throw upload.error;
    const inserted=await db.from('student_contracts').insert({id,student_email:email,student_id:String(context.user.id),evaluation_id:evaluation.id,
        workflow_key:key,pdf_sha256:sha256(pdf),contract_reference:reference,storage_path:path,
        label:`${framework.document_title} · ${data.training.pack_label}`,file_name:`Contrat_Breteuil_${reference}.pdf`,file_url:'',
        contract_data:data,status:'available',issued_at:new Date(now).toISOString(),issued_by:evaluation.created_by || null}).select('*').single();
    if(inserted.error){
        const winner=await read(db.from('student_contracts').select('*').eq('workflow_key',key).maybeSingle());
        // A timeout can occur after commit. Only remove an unused file after
        // seeing the winning row or receiving a confirmed rollback.
        if(winner ? winner.id!==id : /^(22|23|42)/.test(inserted.error.code || ''))
            await db.storage.from('student-contracts').remove([path]);
        if(winner){
            return {ready:true,contract_id:winner.id,reference:winner.contract_reference,student_name:context.user.prenom,signature_channel:winner.contract_data?.document?.signature_channel,internal_funding_draft:winner.contract_data?.document?.internal_funding_draft===true,contract_url:'espace-eleve.html#mon-parcours-contract'};
        }
        throw inserted.error;
    }
    return {ready:true,contract_id:id,reference,student_name:context.user.prenom,signature_channel:data.document.signature_channel,internal_funding_draft:data.document.internal_funding_draft===true,contract_url:'espace-eleve.html#mon-parcours-contract'};
}

async function digitalContractEligibility(db,email,evaluationId) {
    return read(db.rpc('student_digital_assessment_contract_eligibility', {p_email:email,p_evaluation_id:evaluationId}));
}

async function digitalContractStatus(db,evaluation,{gate}={}) {
    gate??=await studentContractBookingStatus(db,evaluation.student_email,{includePackRequirementId:true});
    if(gate.pack_change) {
        if(gate.contract_id && gate.reason!=='contract_declined') return {
            ready:true,pending:false,contract_id:gate.contract_id,contract_url:CONTRACT_URL,signed:gate.completed
        };
        if(gate.reason==='pack_contract_details_required') return {
            ready:false,pending:false,reason:gate.reason,contract_url:CONTRACT_URL
        };
        if(gate.reason==='pack_contract_review_required') return {
            ready:false,pending:false,needs_review:true,reason:'missing_contract_data',contract_url:CONTRACT_URL
        };
        return gate.reason==='contract_preparing'
            ? {ready:false,pending:true,reason:'contract_preparing',contract_url:CONTRACT_URL}
            : {ready:false,pending:false,reason:'not_eligible',contract_url:CONTRACT_URL};
    }
    if(evaluation.questionnaire_data?.pack_requirement_id) return {ready:false,pending:false,reason:'not_eligible'};
    const contract=await read(db.from('student_contracts').select('id,status,storage_path,pdf_sha256')
        .eq('student_email',evaluation.student_email).eq('evaluation_id',evaluation.id)
        .in('status',['available','signed_copy']).limit(1).maybeSingle());
    if(contract?.storage_path && contract.pdf_sha256) return {
        ready:true, pending:false, contract_id:contract.id, contract_url:CONTRACT_URL
    };
    const eligibility=await digitalContractEligibility(db,evaluation.student_email,evaluation.id);
    return eligibility?.eligible===true
        ? {ready:false,pending:true}
        : {ready:false,pending:false,reason:'not_eligible'};
}

async function prepareDigitalContract(db,evaluation,options={}) {
    try {
        const gate=await studentContractBookingStatus(db,evaluation.student_email,{includePackRequirementId:true});
        const status=await digitalContractStatus(db,evaluation,{gate});
        if(!status.pending) return status;
        const job={student_email:evaluation.student_email,evaluation_id:evaluation.id};
        if(gate.pack_change) {
            if(!gate.pack_requirement_id || options.deadlineAt && Date.now() > options.deadlineAt - 5000) return status;
            const queued=await read(db.rpc('queue_recovered_paid_pack_contract',{
                p_pack_requirement_id:gate.pack_requirement_id,p_email:normalizedEmail(evaluation.student_email)
            }));
            if(queued!==true) return status;
            job.pack_requirement_id=gate.pack_requirement_id;
        }
        const prepared=await ensureEvaluationContract(db,job,options);
        return {ready:true,pending:false,contract_id:prepared.contract_id,contract_url:CONTRACT_URL};
    } catch(error) {
        if(error.code==='CONTRACT_WORKFLOW_NOT_REQUIRED') return {ready:false,pending:false,reason:'not_eligible'};
        if(['CONTRACT_CHANGED','EVALUATION_CHANGED'].includes(error.code)) return {ready:false,pending:true,reason:'contract_preparing',contract_url:CONTRACT_URL};
        if(error.retryable===false) return {ready:false,pending:false,needs_review:true,reason:'missing_contract_data'};
        console.error('digital contract preparation:',error.code || error.message);
        return {ready:false,pending:true,reason:'temporarily_unavailable'};
    }
}

async function prepareAfterEvaluation(db,evaluation) {
    if(digitalEvaluationReady(evaluation)) return prepareDigitalContract(db,evaluation);
    const gate=await require('./student-contract-gate').studentContractBookingStatus(db,evaluation.student_email);
    if(!gate.required||gate.completed)return {queued:false};
    const job=await read(db.from('contract_signature_jobs').select('*').eq('evaluation_id',evaluation.id).maybeSingle());
    if(!job)return {queued:false,needs_review:true};
    // Only the scheduled, atomically leased worker sends emails.
    // A confirmed questionnaire/legacy evaluation can prepare the PDF immediately,
    // only after its own persisted sheet exists, without claiming a mail.
    const result=await ensureEvaluationContract(db,job);
    return {queued:true,ready:true,contract_id:result.contract_id};
}
module.exports={ensureEvaluationContract,prepareAfterEvaluation,buildAutomaticContractData,digitalContractStatus,prepareDigitalContract};

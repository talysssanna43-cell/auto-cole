'use strict';
const {randomUUID}=require('node:crypto');
const {getSupabaseAdmin,getBearerToken,verifySession,assertSessionActive}=require('./_lib/auth');
const {handleOptions,parseJsonBody,response}=require('./_lib/http');
const {buildQuotePdf}=require('./_lib/quote-pdf');
const {freezeQuoteDocument}=require('./_lib/quote-document');
const {readDrivingCalendar,proposedTrainingProgram}=require('./_lib/partner-training-program');
const p=require('./_lib/partner-portal');
const firm=require('./_lib/partner-firm-quotes');
function lessonTotals(packCourses, unitCents, extras){
 return {
  base_lessons:packCourses, additional_lessons:extras?.additionalCourses||0,
  total_lessons:extras?.totalCourses||packCourses, additional_lesson_unit_cents:unitCents,
  additional_lessons_amount_cents:extras?.amountCents||0
 };
}
async function quoteReply(db,org,session,source,review,status=201){
 const quote=source.quote, extras=quote.partnerAdditionalLessons;
 const unitCents=extras?.unitCents??source.quote.additionalLessonUnitCents??0;
 const result={ok:true,quote_id:source.id,reference:quote.reference,amount_cents:quote.amountCents,
  base_amount_cents:quote.partnerExamBundle?.baseCents,...lessonTotals(quote.hours,unitCents,extras),
  pdf:buildQuotePdf(quote).toString('base64')};
 if(review){
  try{result.review_request=await firm.view(db,await firm.request(db,source.id,org.id,session.email));}
  catch(error){const failure=firm.failure(error);return response(failure.status,{ok:false,error:failure.error,quote_saved:true,quote_id:source.id,reference:source.quote.reference,estimate_pdf:result.pdf});}
 }
 return response(status,result);
}
exports.handler=async event=>{
 const options=handleOptions(event);if(options)return options;
 if(!['GET','POST'].includes(event.httpMethod))return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
 try{
  const db=getSupabaseAdmin(),session=verifySession(getBearerToken(event),['partner']);await assertSessionActive(session,db);
  const org=await p.read(db.from('partner_organizations').select(p.PUBLIC_ORG).eq('id',session.profile.id).single());
  if(event.httpMethod==='GET'){
   const range=p.period(event.queryStringParameters);
   const candidates=await p.rows(()=>db.from('partner_candidates').select('*').eq('organization_id',org.id).order('referred_at',{ascending:false}).order('id'));
   const quotes=await p.rows(()=>db.from('partner_quotes').select('id,reference,candidate_id,created_at').eq('organization_id',org.id).order('created_at',{ascending:false}).order('id'));
   const details=(await p.progressRows(db,candidates)).map(({created_by,linked_by,student_id,organization_id,...candidate})=>candidate);
   let quoteRequests=[],firmQuotesAvailable=true;
   try{quoteRequests=await firm.list(db,org.id);}catch(error){if(!firm.missing(error))throw error;firmQuotesAvailable=false;}
   return response(200,{ok:true,organization:org,range,metrics:p.metrics(candidates,quotes,range),candidates:details,quotes,offers:p.offers(),quote_requests:quoteRequests,firm_quotes_available:firmQuotesAvailable});
  }
  const body=parseJsonBody(event)||{};
  if(body.action==='request_quote_review'){
   if(!p.UUID.test(body.quote_id||''))throw Error('INVALID_QUOTE');
   const row=await firm.request(db,body.quote_id,org.id,session.email);
   return response(200,{ok:true,review_request:await firm.view(db,row)});
  }
  if(body.action==='download_approved_quote'){
   const row=await firm.get(db,body.request_id,org.id);
   if(row.status!=='approved'||!row.approved_quote)throw Error('QUOTE_NOT_APPROVED');
   return response(200,{ok:true,reference:row.approved_quote.reference,pdf:buildQuotePdf(row.approved_quote).toString('base64')});
  }
  if(body.action==='download_quote'){
   if(!p.UUID.test(body.quote_id||''))throw Error('INVALID_QUOTE');
   const stored=await p.read(db.from('partner_quotes').select('quote').eq('id',body.quote_id).eq('organization_id',org.id).maybeSingle());
   if(!stored)throw Error('QUOTE_NOT_FOUND');
   return response(200,{ok:true,pdf:buildQuotePdf(stored.quote).toString('base64'),reference:stored.quote.reference});
  }
  if(body.action!=='quote')throw Error('INVALID_ACTION');
  const createdAt=new Date();
  const pack=p.offers().find(row=>row.id===body.pack_id),prenom=p.clean(body.prenom,100),nom=p.clean(body.nom,100),email=p.email(body.email),telephone=p.clean(body.telephone,30),age=Number(body.age);
  if(!prenom||!nom||!p.validEmail(email)||telephone.replace(/\D/g,'').length<8||!Number.isInteger(age)||age<14||age>99)throw Error('INVALID_QUOTE');
  const review=body.request_review===true;
  if(Object.hasOwn(body,'request_review')&&typeof body.request_review!=='boolean')throw Error('INVALID_QUOTE');
  const additionalCourses=Object.hasOwn(body,'additional_lessons')?body.additional_lessons:0;
  const drivingCalendar=readDrivingCalendar(body.driving_calendar);
  const message=p.clean(body.message,1000);
  const fingerprint=firm.hash({pack:body.pack_id,prenom,nom,email,telephone,age,message,
   ...(Object.hasOwn(body,'code_option')?{codeOption:body.code_option}:{}),
   ...(additionalCourses?{additionalCourses}:{}),
   ...(drivingCalendar?{drivingCalendar}:{})});
  if(review){
   if(!p.UUID.test(body.submission_id||''))throw Error('INVALID_QUOTE_SUBMISSION');
   await firm.available(db);
   const existing=await p.read(db.from('partner_quotes').select('*').eq('id',body.submission_id).eq('organization_id',org.id).maybeSingle());
   if(existing){if(existing.quote.requestSubmission?.fingerprint!==fingerprint)throw Error('QUOTE_SUBMISSION_ALREADY_USED');return quoteReply(db,org,session,existing,true,200);}
  }
  if(!pack)throw Error('INVALID_QUOTE');
  const {amountCents,examBundle,additionalLessons}=p.pricePartnerOffer(pack,body.code_option,additionalCourses);
  if(Object.hasOwn(body,'expected_amount_cents') && body.expected_amount_cents!==amountCents){
   return response(409,{ok:false,error:'QUOTE_PRICE_CHANGED',amount_cents:amountCents,
    base_amount_cents:examBundle.baseCents,exam_fees:pack.exam_fees,
    ...lessonTotals(pack.courses,pack.additional_lesson_unit_cents,additionalLessons),
    message:'Le tarif a changé. Vérifiez le nouveau montant avant de créer le document.'});
  }
  const drivingPlan=drivingCalendar?await require('./_lib/partner-driving-calendar')
   .validateQuoteDrivingPlan(db,pack,drivingCalendar,pack.courses+additionalCourses,createdAt):null;
  const id=review?body.submission_id:randomUUID();
  const quote=freezeQuoteDocument({reference:'DEV-'+createdAt.toISOString().slice(0,10).replaceAll('-','')+'-'+id.slice(0,8).toUpperCase(),prenom,nom,email,telephone,age,nationalite:'',financement:'Prise en charge à confirmer',partnerRequest:{version:1,fundingStatus:'unconfirmed'},financedTraining:true,partnerExamBundle:examBundle,
   ...(additionalLessons?{partnerAdditionalLessons:additionalLessons}:{}),additionalLessonUnitCents:pack.additional_lesson_unit_cents,
   ...(drivingCalendar?{drivingCalendar}:{}),
   ...(drivingPlan?{drivingPlan}:{}),
   organisme:org.name,organismeEmail:org.email,packId:pack.id,amountCents,hours:pack.courses,transmission:pack.transmission,
   transmissionLabel:pack.transmission==='auto'?'Boîte automatique':'Boîte manuelle',
   hoursLabel:(additionalLessons?.totalCourses??pack.courses)+' cours',offerName:pack.label,message},createdAt);
  if(drivingCalendar)quote.trainingProgram=proposedTrainingProgram(quote);
  quote.organismeAddress=org.address;quote.organismeContact=[org.prenom,org.nom].filter(Boolean).join(' ');quote.organismeTelephone=org.telephone;
  if(review)quote.requestSubmission={fingerprint};
  let candidate=await p.read(db.from('partner_candidates').select('id').eq('organization_id',org.id).eq('email',email).maybeSingle());
  if(!candidate){try{candidate=await p.read(db.from('partner_candidates').insert({organization_id:org.id,prenom,nom,email,telephone,created_by:session.email}).select('id').single());}
   catch(error){if(error.code!=='23505')throw error;candidate=await p.read(db.from('partner_candidates').select('id').eq('organization_id',org.id).eq('email',email).single());}}
  const source={id,organization_id:org.id,candidate_id:candidate.id,reference:quote.reference,quote,created_by:session.email};
  try{await p.read(db.from('partner_quotes').insert(source));}catch(error){
   if(!review||error.code!=='23505')throw error;
   const existing=await p.read(db.from('partner_quotes').select('*').eq('id',id).eq('organization_id',org.id).single());
   if(!existing||existing.quote.requestSubmission?.fingerprint!==fingerprint)throw Error('QUOTE_SUBMISSION_ALREADY_USED');
   return quoteReply(db,org,session,existing,true,200);
  }
  return quoteReply(db,org,session,source,review);
 }catch(error){
  if(error.message==='QUOTE_DRIVING_START_UNAVAILABLE')return response(409,{ok:false,error:error.message,next_available_date:error.nextAvailableDate??null});
  if(error.message==='QUOTE_DRIVING_CALENDAR_UNAVAILABLE')return response(503,{ok:false,error:error.message});
  if(error.plan)return response(409,{ok:false,error:error.message,plan:error.plan});
  const auth=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED'].includes(error.message);
  if(!auth&&(firm.missing(error)||/^(QUOTE_|INVALID_QUOTE_)/.test(error.message||''))){const failure=firm.failure(error);return response(failure.status,{ok:false,error:failure.error});}
  return response(auth?403:p.missing(error)?503:409,{ok:false,error:auth?'AUTH_REQUIRED':p.missing(error)?'PARTNER_PORTAL_MIGRATION_REQUIRED':/^(INVALID_|QUOTE_NOT_FOUND)/.test(error.message)?error.message:'PARTNER_PORTAL_UNAVAILABLE'});
 }
};

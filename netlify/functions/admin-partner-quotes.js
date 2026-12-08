'use strict';
const {getSupabaseAdmin,getBearerToken,verifySession,assertSessionActive}=require('./_lib/auth');
const {response,parseJsonBody,handleOptions}=require('./_lib/http');
const p=require('./_lib/partner-portal'),firm=require('./_lib/partner-firm-quotes');
const {buildQuotePdf}=require('./_lib/quote-pdf');
const {getPack,PACKS}=require('./_lib/pack-change');
exports.handler=async event=>{
 const options=handleOptions(event);if(options)return options;
 if(!['GET','POST'].includes(event.httpMethod))return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
 try{
  const db=getSupabaseAdmin(),session=verifySession(getBearerToken(event),['admin']);await assertSessionActive(session,db);
  if(event.httpMethod==='GET'){
   if(event.queryStringParameters?.count==='1'){
    const result=await db.from('partner_quote_requests').select('id',{count:'exact',head:true}).eq('status','requested');
    if(result.error)throw result.error;if(!Number.isSafeInteger(result.count))throw Error('COUNT_UNAVAILABLE');
    return response(200,{ok:true,count:result.count});
   }
   const requests=await firm.list(db);return response(200,{ok:true,requests,count:requests.filter(row=>row.status==='requested').length});
  }
  const body=parseJsonBody(event);if(!body)return response(400,{ok:false,error:'INVALID_BODY'});
  const row=await firm.get(db,body.request_id);
  if(body.action==='download'){
   if(row.status!=='approved'||!row.approved_quote)throw Error('QUOTE_NOT_APPROVED');
   return response(200,{ok:true,reference:row.approved_quote.reference,pdf:buildQuotePdf(row.approved_quote).toString('base64')});
  }
  if(!['approve','decline'].includes(body.action))throw Error('INVALID_QUOTE_ACTION');
  if(!Number.isSafeInteger(body.expected_revision)||body.expected_revision<1)throw Error('INVALID_QUOTE_REVISION');
  const context=await firm.view(db,row,true),review={review_note:firm.value(body.review_note,2000)};
  if(body.action==='approve'){
   review.approved_quote=firm.firmQuote(context.estimate,row,body,row.reviewed_at||new Date());
   if(row.status==='requested'&&context.estimate.drivingCalendar){
    const now=new Date(),packId=context.estimate.packId;
    const pack=p.offers().find(offer=>offer.id===packId)||getPack(packId)
     ||(Object.hasOwn(PACKS,packId)&&PACKS[packId].legacy?{...PACKS[packId],id:packId}:null);
    if(!pack)throw Error('INVALID_QUOTE');
    const totalCourses=context.estimate.partnerAdditionalLessons?.totalCourses??pack.courses;
    const plan=await require('./_lib/partner-driving-calendar')
     .validateQuoteDrivingPlan(db,pack,context.estimate.drivingCalendar,totalCourses,now);
    if(plan)review.approved_quote.drivingPlan=plan;
   }else if(row.approved_quote?.drivingPlan){
    review.approved_quote.drivingPlan=row.approved_quote.drivingPlan;
   }
  }
  else if(review.review_note.length<3)throw Error('QUOTE_REVIEW_NOTE_REQUIRED');
  const result=await db.rpc('review_partner_quote_request',{p_request_id:row.id,p_actor:session.email,p_expected_revision:body.expected_revision,p_action:body.action==='approve'?'approved':'declined',p_review:review});
  if(result.error)throw result.error;
  return response(200,{ok:true,request:await firm.view(db,result.data,true)});
 }catch(error){
  if(error.message==='QUOTE_DRIVING_START_UNAVAILABLE')return response(409,{ok:false,error:error.message,next_available_date:error.nextAvailableDate??null});
  if(error.message==='QUOTE_DRIVING_CALENDAR_UNAVAILABLE')return response(503,{ok:false,error:error.message});
  if(error.plan)return response(409,{ok:false,error:error.message,plan:error.plan});
  if(['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED'].includes(error.message))return response(403,{ok:false,error:'AUTH_REQUIRED'});
  const failure=firm.failure(error);return response(failure.status,{ok:false,error:failure.error});
 }
};

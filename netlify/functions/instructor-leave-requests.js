const {assertSessionActive,getBearerToken,getSupabaseAdmin,verifySession}=require('./_lib/auth');
const {handleOptions,parseJsonBody,response}=require('./_lib/http');
const dates=require('../../assets/js/instructor-leave-dates');
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
function createHandler({getDb=getSupabaseAdmin,authenticate=async(event,db)=>assertSessionActive(verifySession(getBearerToken(event),['instructor','admin']),db),now=()=>new Date()}={}){
 return async event=>{const options=handleOptions(event);if(options)return options;if(!['GET','POST'].includes(event.httpMethod))return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
 try{
  const db=getDb(),session=await authenticate(event,db);if(!['admin','instructor'].includes(session.app_role))throw Error('FORBIDDEN');
  const body=event.httpMethod==='POST'?parseJsonBody(event):{},action=event.httpMethod==='GET'?'list':body?.action;
  if(!['list','submit','cancel','review'].includes(action))throw Error('INVALID_ACTION');
  const payload={};
  if(action==='submit'){
   if(session.app_role!=='instructor')throw Error('FORBIDDEN');
   const invalid=dates.error(body.start_date,body.end_date,now());if(invalid)throw Error(invalid);
   if(!uuid(body.request_id))throw Error('INVALID_REQUEST');Object.assign(payload,{request_id:body.request_id,start_date:body.start_date,end_date:body.end_date,note:String(body.note || '').trim().slice(0,500)});
  }
  if(['cancel','review'].includes(action)){
   if(!uuid(body.request_id))throw Error('INVALID_REQUEST');payload.request_id=body.request_id;
   if(action==='review'){if(session.app_role!=='admin')throw Error('FORBIDDEN');if(!['approved','rejected'].includes(body.status))throw Error('INVALID_ACTION');payload.status=body.status;payload.comment=String(body.comment || '').trim().slice(0,500);}
  }
  const result=await db.rpc('instructor_leave_request',{p_actor_email:String(session.email || '').trim().toLowerCase(),p_actor_role:session.app_role,p_action:action,p_payload:payload});
  if(result.error)throw result.error;return response(200,{ok:true,...result.data});
 }catch(error){
  const missing=['42P01','PGRST202','PGRST205','42883'].includes(error.code)&&/instructor_leave/i.test(String(error.message));
  if(missing)return response(503,{ok:false,error:'LEAVE_MIGRATION_REQUIRED'});
  const auth=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','ACCOUNT_DISABLED'].includes(error.message);
  const status=auth?401:error.message==='FORBIDDEN'?403:['LEAVE_ALREADY_REVIEWED','OVERLAPPING_LEAVE_REQUEST','REQUEST_ID_REUSED'].includes(error.message)?409:['INVALID_ACTION','INVALID_REQUEST','INVALID_LEAVE_DATES','LEAVE_NOTICE_REQUIRED'].includes(error.message)?400:500;
  console.error('instructor-leave-requests:',error.code || error.message);return response(status,{ok:false,error:auth?'AUTH_REQUIRED':status===500?'LEAVE_REQUEST_FAILED':error.message});
 }};
}
exports.handler=createHandler();exports.createHandler=createHandler;

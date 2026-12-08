const crypto=require('node:crypto');
const {getEnv,getSupabaseAdmin,getBearerToken,verifySession,assertSessionActive}=require('./_lib/auth');
const {response,handleOptions,parseJsonBody}=require('./_lib/http');
function sign(value){return crypto.createHmac('sha256',(getEnv('SUPABASE_JWT_SECRET') || getEnv('APP_SESSION_SECRET'))).update(value).digest('base64url');}
function ticket(info,actor){const body=Buffer.from(JSON.stringify({id:info.id,email:info.email,revision:info.revision,actor,exp:Date.now()+10*60*1000})).toString('base64url');return body+'.'+sign(body);}
function readTicket(value,actor){
 const [body,signature,...rest]=String(value||'').split('.');
 if(!body||!signature||rest.length)throw Error('INVALID_CONFIRMATION');
 const expected=Buffer.from(sign(body)),actual=Buffer.from(signature);
 if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))throw Error('INVALID_CONFIRMATION');
 let data;try{data=JSON.parse(Buffer.from(body,'base64url').toString());}catch{throw Error('INVALID_CONFIRMATION');}
 if(data.actor!==actor||!Number.isFinite(data.exp)||data.exp<=Date.now())throw Error('CONFIRMATION_EXPIRED');
 return data;
}
exports.handler=async event=>{
 const options=handleOptions(event);if(options)return options;
 if(!['GET','POST'].includes(event.httpMethod))return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
 try{
  const session=verifySession(getBearerToken(event),['admin']);const db=getSupabaseAdmin();await assertSessionActive(session,db);
  const actor=String(session.email).toLowerCase();
  if(event.httpMethod==='GET'){
   const email=String(event.queryStringParameters?.email||'').trim().toLowerCase();
   if(!email||email===actor||email===getEnv('ADMIN_EMAIL').trim().toLowerCase())throw Error('PROTECTED_ACCOUNT');
   const found=await db.from('users').select('id').ilike('email',email.replace(/[\\%_]/g,'\\$&')).maybeSingle();
   if(found.error)throw found.error;if(!found.data)throw Error('STUDENT_NOT_FOUND');
   const result=await db.rpc('student_account_removal_info',{p_user_id:String(found.data.id)});
   if(result.error)throw result.error;
   return response(200,{ok:true,student:result.data,confirmation:ticket(result.data,actor)});
  }
  const body=parseJsonBody(event),data=readTicket(body?.confirmation,actor);
  if(String(body?.email||'').trim().toLowerCase()!==data.email.toLowerCase())throw Error('INVALID_CONFIRMATION');
  if(data.email.toLowerCase()===actor||data.email.toLowerCase()===getEnv('ADMIN_EMAIL').trim().toLowerCase())throw Error('PROTECTED_ACCOUNT');
  const result=await db.rpc('admin_remove_student_account',{p_user_id:data.id,p_expected_email:data.email,p_revision:data.revision,p_actor:actor});
  if(result.error)throw result.error;
  return response(200,result.data);
 }catch(error){
  const reason=error.message||'REMOVAL_FAILED';
  const auth=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','ACCOUNT_DISABLED','FORBIDDEN'];
  if(auth.includes(reason))return response(401,{ok:false,error:'AUTH_REQUIRED'});
  if(reason==='PROTECTED_ACCOUNT')return response(403,{ok:false,error:reason});
  if(reason==='STUDENT_NOT_FOUND')return response(404,{ok:false,error:reason});
  if(['STUDENT_REMOVAL_STALE','STUDENT_HAS_FUTURE_RESERVATIONS','ACCOUNT_ALREADY_REMOVED'].includes(reason))return response(409,{ok:false,error:reason});
  if(['INVALID_CONFIRMATION','CONFIRMATION_EXPIRED'].includes(reason))return response(400,{ok:false,error:reason});
  if(['PGRST202','42883','42703','PGRST204'].includes(error.code))return response(503,{ok:false,error:'REMOVAL_NOT_INSTALLED'});
  console.error('admin-remove-student:',error.code||'FAILED');return response(500,{ok:false,error:'REMOVAL_FAILED'});
 }
};
exports._test={ticket,readTicket};

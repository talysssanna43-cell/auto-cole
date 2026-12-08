const {getSupabaseAdmin,getBearerToken,verifySession,assertSessionActive}=require('./_lib/auth');
const {response,handleOptions,parseJsonBody}=require('./_lib/http');
const {normalizeProfileChanges}=require('./_lib/student-profile-edit');
exports.handler=async event=>{
 const options=handleOptions(event);if(options)return options;
 if(event.httpMethod!=='POST')return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
 try{
  const session=verifySession(getBearerToken(event),['admin']);
  const db=getSupabaseAdmin();await assertSessionActive(session,db);
  const body=parseJsonBody(event);
  if(!body||!/^[1-9]\d*$/.test(String(body.student_id||'')))throw Error('INVALID_STUDENT_ID');
  const input=normalizeProfileChanges(body.changes,body.expected);
  const result=await db.rpc('admin_update_student_profile',{p_user_id:String(body.student_id),p_changes:input.changes,p_expected:input.expected});
  if(result.error){if(['PGRST202','42883'].includes(result.error.code))throw Error('PROFILE_EDITOR_NOT_INSTALLED');throw Error(result.error.message);}
  return response(200,result.data);
 }catch(error){
  const message=error.message;
  if(['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','ACCOUNT_DISABLED'].includes(message))return response(401,{ok:false,error:'AUTH_REQUIRED'});
  if(['FORBIDDEN','EMAIL_CORRECTION_ADMIN_REQUIRED','EMAIL_CORRECTION_STUDENT_ONLY'].includes(message))return response(403,{ok:false,error:message});
  if(['EMAIL_ALREADY_USED','EMAIL_REGISTRATION_ALREADY_EXISTS','PROFILE_STALE'].includes(message))return response(409,{ok:false,error:message});
  if(message==='STUDENT_NOT_FOUND')return response(404,{ok:false,error:message});
  if(['INVALID_STUDENT_ID','INVALID_PROFILE_CHANGES','EMPTY_PROFILE_CHANGES','INVALID_EMAIL','INVALID_PHONE','INVALID_NEPH','INVALID_BIRTH_DATE','PROFILE_EXPECTED_REQUIRED'].includes(message))return response(400,{ok:false,error:message});
  if(message==='PROFILE_EDITOR_NOT_INSTALLED')return response(503,{ok:false,error:message});
  console.error('admin-update-student-profile:',message);return response(500,{ok:false,error:'PROFILE_UPDATE_FAILED'});
 }
};

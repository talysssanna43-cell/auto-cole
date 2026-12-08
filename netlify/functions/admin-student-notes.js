const auth=require('./_lib/auth');
const {handleOptions,parseJsonBody,response}=require('./_lib/http');
function createHandler(deps={}){return async event=>{
 const options=handleOptions(event);if(options)return options;if(event.httpMethod!=='POST')return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
 try{
  const session=(deps.verify||auth.verifySession)(auth.getBearerToken(event),['admin','secretary']);const db=(deps.getDb||auth.getSupabaseAdmin)();await(deps.active||auth.assertSessionActive)(session,db);
  const body=parseJsonBody(event);if(!body||!/^[1-9]\d*$/.test(String(body.student_id||''))||typeof body.notes_admin!=='string'||body.notes_admin.length>4000||!(body.expected===null||typeof body.expected==='string')||Object.keys(body).some(key=>!['student_id','notes_admin','expected'].includes(key)))return response(400,{ok:false,error:'INVALID_NOTES'});
  let query=db.from('users').update({notes_admin:body.notes_admin}).eq('id',body.student_id).is('account_deleted_at',null);
  query=body.expected===null?query.is('notes_admin',null):query.eq('notes_admin',body.expected);
  const result=await query.select('id,notes_admin').maybeSingle();if(result.error)throw result.error;if(!result.data)return response(409,{ok:false,error:'NOTE_STALE'});return response(200,{ok:true,student:result.data});
 }catch(error){const forbidden=error.message==='FORBIDDEN',unauthorized=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','ACCOUNT_DISABLED'].includes(error.message);return response(forbidden?403:unauthorized?401:503,{ok:false,error:forbidden?'FORBIDDEN':unauthorized?'AUTH_REQUIRED':'NOTE_SAVE_FAILED'});}
};}
exports.handler=createHandler();exports._test={createHandler};

const crypto=require('node:crypto');
const auth=require('./_lib/auth');
const {handleOptions,parseJsonBody,response}=require('./_lib/http');
const {STAFF_ROLES,staffTableMissing}=require('./_lib/staff-access');
const FIELDS='id,prenom,nom,email,telephone,role,is_active,created_at,updated_at';
const publicRow=row=>row?Object.fromEntries(FIELDS.split(',').map(key=>[key,row[key]])):null;
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
function clean(value,max){if(typeof value!=='string'||value.length>max||/[<>\u0000-\u001f\u007f]/.test(value))throw Error('INVALID_STAFF_DATA');return value.trim();}
function fields(body,update){
 const data={prenom:clean(body.prenom,80),nom:clean(body.nom,100),email:clean(body.email,254).toLowerCase(),telephone:clean(body.telephone||'',40),role:body.role,is_active:body.is_active!==false};
 if(!data.prenom||!data.nom||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)||!STAFF_ROLES.includes(data.role))throw Error('INVALID_STAFF_DATA');
 if(body.is_active!==undefined&&typeof body.is_active!=='boolean')throw Error('INVALID_STAFF_DATA');
 if(!update||body.password){if(typeof body.password!=='string'||body.password.length<12||body.password.length>256)throw Error('PASSWORD_REQUIRED');data.password_hash=auth.hashPassword(body.password);}
 return data;
}
function createHandler(deps={}){return async event=>{
 const options=handleOptions(event);if(options)return options;
 if(!['GET','POST'].includes(event.httpMethod))return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
 try{
  const session=(deps.verify||auth.verifySession)(auth.getBearerToken(event),['admin']);
  const db=(deps.getDb||auth.getSupabaseAdmin)();await (deps.active||auth.assertSessionActive)(session,db);
  if(event.httpMethod==='GET'){const result=await db.from('staff_accounts').select(FIELDS).order('created_at',{ascending:false});if(result.error)throw result.error;return response(200,{ok:true,staff:(result.data||[]).map(publicRow)});}
  const body=parseJsonBody(event);if(!body||!['create','update','archive'].includes(body.action))throw Error('INVALID_STAFF_DATA');
  const id=body.id||(body.action==='create'?crypto.randomUUID():'');if(!uuid(id))throw Error('INVALID_STAFF_DATA');
  if(body.action==='archive'){const result=await db.from('staff_accounts').update({is_active:false,updated_at:new Date().toISOString()}).eq('id',id).select(FIELDS).maybeSingle();if(result.error)throw result.error;if(!result.data)return response(404,{ok:false,error:'STAFF_NOT_FOUND'});return response(200,{ok:true,staff:publicRow(result.data)});}
  const data=fields(body,body.action==='update');
  const pattern=data.email.replace(/[\\%_]/g,'\\$&');
  // A staff account must never silently take over an existing student/teacher/admin identity.
  for(const table of ['users','instructors']){const result=await db.from(table).select('id').ilike('email',pattern).limit(1);if(result.error)throw result.error;if(result.data?.length)throw Error('EMAIL_ALREADY_USED');}
  if(body.action==='create'){
   const before=await db.from('staff_accounts').select('*').eq('id',id).maybeSingle();if(before.error)throw before.error;
   if(before.data){const same=['prenom','nom','email','telephone','role','is_active'].every(key=>before.data[key]===data[key])&&auth.verifyPassword(body.password,before.data.password_hash);if(!same)throw Error('REQUEST_ID_REUSED');const row={};for(const key of FIELDS.split(','))row[key]=before.data[key];return response(200,{ok:true,staff:row,duplicate:true});}
  }
  const query=body.action==='create'?db.from('staff_accounts').insert({id,...data}):db.from('staff_accounts').update({...data,updated_at:new Date().toISOString()}).eq('id',id);
  const result=await query.select(FIELDS).maybeSingle();if(result.error)throw result.error;if(!result.data)return response(404,{ok:false,error:'STAFF_NOT_FOUND'});return response(body.action==='create'?201:200,{ok:true,staff:publicRow(result.data)});
 }catch(error){
  const authError=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','ACCOUNT_DISABLED'].includes(error.message);
  const missing=staffTableMissing(error);
  const conflict=['EMAIL_ALREADY_USED','REQUEST_ID_REUSED'].includes(error.message)||error.code==='23505';
  const invalid=['INVALID_STAFF_DATA','PASSWORD_REQUIRED'].includes(error.message);
  const status=authError?401:error.message==='FORBIDDEN'?403:missing?503:conflict?409:invalid?400:500;
  return response(status,{ok:false,error:authError?'AUTH_REQUIRED':missing?'STAFF_MIGRATION_REQUIRED':conflict?error.message==='REQUEST_ID_REUSED'?'REQUEST_ID_REUSED':'EMAIL_ALREADY_USED':invalid||status===403?error.message:'STAFF_SAVE_FAILED'});
 }
};}
exports.handler=createHandler();exports._test={createHandler,fields};

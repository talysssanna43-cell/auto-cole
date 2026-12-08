'use strict';
const {getSupabaseAdmin,getBearerToken,verifySession,assertSessionActive,hashPassword}=require('./_lib/auth');
const {handleOptions,parseJsonBody,response}=require('./_lib/http');
const p=require('./_lib/partner-portal');
exports.handler=async event=>{
 const options=handleOptions(event);if(options)return options;
 if(!['GET','POST'].includes(event.httpMethod))return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
 try {
  const db=getSupabaseAdmin(),session=verifySession(getBearerToken(event),['admin']);await assertSessionActive(session,db);
  if(event.httpMethod==='GET'){
   const range=p.period(event.queryStringParameters),id=event.queryStringParameters?.organization_id;
   const organizations=await p.rows(()=>db.from('partner_organizations').select(p.PUBLIC_ORG).order('name').order('id'));
   if(id&&!p.UUID.test(id))throw Error('INVALID_PARTNER');
   const candidates=await p.rows(()=>{let q=db.from('partner_candidates').select('*').order('referred_at',{ascending:false}).order('id');return id?q.eq('organization_id',id):q;});
   const quotes=await p.rows(()=>{let q=db.from('partner_quotes').select('id,organization_id,reference,created_at').order('created_at').order('id');return id?q.eq('organization_id',id):q;});
   const details=id?await p.progressRows(db,candidates):[];
   return response(200,{ok:true,range,organizations:organizations.map(org=>({...org,metrics:p.metrics(candidates.filter(c=>c.organization_id===org.id),quotes.filter(q=>q.organization_id===org.id),range)})),candidates:details});
  }
  const body=parseJsonBody(event)||{};
  if(body.action==='create'){
   const value=p.account(body);if(typeof body.password!=='string'||body.password.length<12||body.password.length>128||body.password!==body.password.trim())throw Error('INVALID_PASSWORD');
   for(const table of ['users','instructors','staff_accounts']){
    const found=await p.read(db.from(table).select('id').ilike('email',value.email.replace(/[\\%_]/g,'\\$&')).limit(1));if(found.length)throw Error('EMAIL_ALREADY_USED');
   }
   const organization=await p.read(db.from('partner_organizations').insert({...value,password_hash:hashPassword(body.password),created_by:session.email}).select(p.PUBLIC_ORG).single());
   return response(201,{ok:true,organization});
  }
  if(!p.UUID.test(body.organization_id||''))throw Error('INVALID_PARTNER');
  if(body.action==='set_active'){
   if(typeof body.is_active!=='boolean')throw Error('INVALID_PARTNER');
   const organization=await p.read(db.from('partner_organizations').update({is_active:body.is_active}).eq('id',body.organization_id).select(p.PUBLIC_ORG).single());
   return response(200,{ok:true,organization});
  }
  if(body.action==='link_student'){
   const studentEmail=p.email(body.email);if(!p.validEmail(studentEmail))throw Error('INVALID_STUDENT');
   const user=await p.read(db.from('users').select('id,email,prenom,nom,telephone,is_admin,is_moniteur,account_deleted_at').ilike('email',studentEmail.replace(/[\\%_]/g,'\\$&')).maybeSingle());
   if(!user||user.account_deleted_at||user.is_admin||user.is_moniteur)throw Error('STUDENT_NOT_FOUND');
   const previous=await p.read(db.from('partner_candidates').select('*').eq('student_id',String(user.id)).maybeSingle());
   if(previous){if(previous.organization_id!==body.organization_id)throw Error('PARTNER_ALREADY_LINKED');return response(200,{ok:true,candidate:previous});}
   // Upsert is scoped to the chosen organization. UNIQUE(student_id) forbids dual attribution.
   const existing=await p.read(db.from('partner_candidates').select('id').eq('organization_id',body.organization_id).eq('email',studentEmail).maybeSingle());
   const linked={prenom:user.prenom,nom:user.nom,telephone:user.telephone||'',student_id:String(user.id),linked_at:new Date().toISOString(),linked_by:session.email};
   const candidate=await p.read((existing?db.from('partner_candidates').update(linked).eq('id',existing.id):db.from('partner_candidates').insert({...linked,organization_id:body.organization_id,email:studentEmail,created_by:session.email})).select('*').single());
   return response(200,{ok:true,candidate});
  }
  if(body.action==='reset_password'){
   if(typeof body.password!=='string'||body.password.length<12||body.password.length>128||body.password!==body.password.trim())throw Error('INVALID_PASSWORD');
   await p.read(db.from('partner_organizations').update({password_hash:hashPassword(body.password)}).eq('id',body.organization_id));
   return response(200,{ok:true});
  }
  throw Error('INVALID_ACTION');
 }catch(error){
  const auth=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED'].includes(error.message);
  const knownError=/^(INVALID_|STUDENT_NOT_FOUND|EMAIL_ALREADY_USED|PARTNER_ALREADY_LINKED)/.test(error.message);
  return response(auth?403:p.missing(error)?503:409,{ok:false,error:auth?'AUTH_REQUIRED':p.missing(error)?'PARTNER_PORTAL_MIGRATION_REQUIRED':knownError?error.message:error.code==='23505'?'PARTNER_ALREADY_LINKED':'PARTNER_PORTAL_UNAVAILABLE'});
 }
};

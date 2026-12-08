'use strict';
const {getSupabaseAdmin,getBearerToken,verifySession,assertSessionActive}=require('./_lib/auth');
const {handleOptions,response}=require('./_lib/http');
const {loadPartnerInvoices}=require('./_lib/partner-invoices');
const {issuedInvoicePdf}=require('./_lib/issued-invoice-document');
exports.handler=async event=>{
 const options=handleOptions(event);if(options)return options;
 if(event.httpMethod!=='GET')return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
 try{
  const db=getSupabaseAdmin(),session=verifySession(getBearerToken(event),['partner','admin']);await assertSessionActive(session,db);
  const query=event.queryStringParameters||{},organizationId=session.app_role==='admin'?query.organization_id:session.profile.id;
  const result=await loadPartnerInvoices(db,organizationId,query.candidate_id);
  if(query.invoice_id){
   const invoice=result.rawInvoices.find(row=>row.id===query.invoice_id);if(!invoice)throw Error('INVOICE_NOT_FOUND');
   const safeName=String(invoice.invoice_number||invoice.id).replace(/[^a-z0-9_-]/gi,'_');
   const pdf=await issuedInvoicePdf(db,invoice);
   return response(200,{ok:true,reference:safeName,pdf:pdf.toString('base64')});
  }
  return response(200,{ok:true,student:result.student,invoices:result.invoices});
 }catch(error){
  const auth=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED'].includes(error.message);
  const missing=['CANDIDATE_NOT_FOUND','INVOICE_NOT_FOUND'].includes(error.message);
  return response(auth?403:missing?404:503,{ok:false,error:auth?'AUTH_REQUIRED':missing?error.message:'INVOICES_UNAVAILABLE'});
 }
};

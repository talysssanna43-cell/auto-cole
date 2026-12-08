'use strict';
const p=require('./partner-portal');
const {listInvoices,pattern,needsPaymentEvidence}=require('./invoice-access');
const {invoiceSource}=require('./invoice-pdf');
const organizationInvoices=require('./organization-invoices');
const paid=row=>['completed','paid','succeeded'].includes(row.payment_status)&&(!row.currency||row.currency.toLowerCase()==='eur');
const cents=value=>Math.round(Number(value)*100);
const methodName=method=>({cash:'Espèces',cheque:'Chèque',virement:'Virement',stripe:'Carte bancaire',stripe_card:'Carte bancaire',stripe_checkout:'Carte bancaire',stripe_checkout_parent:'Carte bancaire',stripe_card_installment:'Carte bancaire',paypal:'PayPal',admin:'Agence'}[method]||'Non renseigné');

function invoiceSummaries(invoices,payments,stripePlans,agencyPlans,evidenceInvoices=invoices){
 const visibleIds=new Set(invoices.map(row=>row.id));
 const confirmed=evidenceInvoices.filter(row=>!needsPaymentEvidence(row));
 const receipt=(id,amount)=>confirmed.some(row=>row.id===id&&cents(row.amount)===Number(amount));
 const descriptions=confirmed.map(invoice=>{
  const source=invoiceSource(invoice),recipient=source.billing_client||source.student;
  const amountCents=cents(invoice.amount),payment=payments.find(row=>paid(row)&&cents(row.amount_eur??row.amount)===amountCents&&(row.metadata?.invoice_id===invoice.id||Boolean(invoice.stripe_payment_intent_id&&[row.stripe_payment_intent_id,row.payment_id].includes(invoice.stripe_payment_intent_id))));
  const agency=agencyPlans.find(plan=>[plan.first_invoice_id,plan.second_invoice_id].includes(invoice.id));
  const reference=payment?.metadata?.installment_plan_reference;
  const stripe=stripePlans.find(plan=>plan.initial_payment_intent_id===(reference||invoice.stripe_payment_intent_id));
  let count=null,number=null,received=null,group=null;
  if(agency){
   count=2;number=agency.first_invoice_id===invoice.id?1:2;group='agency:'+agency.id;
   if(!receipt(invoice.id,number===1?agency.first_amount_cents:agency.second_amount_cents))number=null;
   received=Number(receipt(agency.first_invoice_id,agency.first_amount_cents))+Number(receipt(agency.second_invoice_id,agency.second_amount_cents));
  }else if(stripe&&[2,3].includes(Number(stripe.installment_count))){
   count=Number(stripe.installment_count);number=payment?(invoice.stripe_payment_intent_id===stripe.initial_payment_intent_id?1:Number(payment.metadata?.installment_number)||null):null;group='stripe:'+stripe.initial_payment_intent_id;
   if(number&&Array.isArray(stripe.installment_amounts_cents)&&Number(stripe.installment_amounts_cents[number-1])!==amountCents)number=null;
  }else if(payment){
   const stored=Number(payment.installments_count);
   if(Number.isInteger(stored)&&stored>0&&stored<=12)count=stored;
   else if(payment.payment_method!=='paypal'&&!payment.metadata?.installment_plan_reference&&!payment.metadata?.agency_cash_installment_id)count=1;
   number=count===1?1:Number(payment.metadata?.installment_number)||null;
  }
  if(count&&number&&number>count)number=null;
  if(count===1)received=1;
  return {id:invoice.id,invoice_number:invoice.invoice_number,payment_date:invoice.payment_date,forfait:invoice.forfait,
   billing_recipient:recipient?.name||source.student_name||null,
   description:invoice.display_description||invoice.description,duration:invoice.lesson_duration_label||'',amount_cents:amountCents,
   method:methodName(invoice.payment_method),installment_count:count,installment_number:number,received_installments:received,
   payment_note:invoice.payment_method==='paypal'&&!count?'Échéancier PayPal non communiqué':amountCents===0?'Sans encaissement supplémentaire':null,
   _group:group};
 });
 const receivedByGroup=new Map();
 for(const row of descriptions)if(row._group?.startsWith('stripe:')&&row.installment_number){if(!receivedByGroup.has(row._group))receivedByGroup.set(row._group,new Set());receivedByGroup.get(row._group).add(row.installment_number);}
 for(const row of descriptions){
  if(row._group?.startsWith('stripe:'))row.received_installments=receivedByGroup.get(row._group)?.size||0;
  delete row._group;
 }
 return descriptions.filter(row=>visibleIds.has(row.id));
}

async function loadPartnerInvoices(db,organizationId,candidateId){
 if(!p.UUID.test(organizationId||'')||!p.UUID.test(candidateId||''))throw Error('CANDIDATE_NOT_FOUND');
 const candidate=await p.read(db.from('partner_candidates').select('id,student_id,email,prenom,nom').eq('id',candidateId).eq('organization_id',organizationId).maybeSingle());
 if(!candidate)throw Error('CANDIDATE_NOT_FOUND');
 // Organization documents are billed to this organization for this exact
 // candidate; a pupil account/link is not needed to read its own receivable.
 let organizationRows;
 try{organizationRows=await organizationInvoices.list(db,{organizationId,candidateId});}
 catch(error){if(!organizationInvoices.missingMigration(error))throw error;organizationRows=[];}
 const organizationSummary=organizationRows.map(row=>({...organizationInvoices.summary(row),
  billing_recipient:row.billing_client?.name,amount_cents:Number(row.total_ttc_cents),
  payment_date:row.issued_at,method:'À payer',payment_note:'Facture émise, règlement non rapproché',
  duration:'',installment_count:null,installment_number:null,received_installments:0}));
 if(!candidate.student_id)return {student:{prenom:candidate.prenom,nom:candidate.nom},invoices:organizationSummary,rawInvoices:organizationRows};
 const user=await p.read(db.from('users').select('id,email,prenom,nom,telephone,account_deleted_at').eq('id',candidate.student_id).maybeSingle());
 if(!user||user.account_deleted_at||p.email(user.email)!==p.email(candidate.email)){
  if(organizationRows.length)return {student:{prenom:candidate.prenom,nom:candidate.nom},invoices:organizationSummary,rawInvoices:organizationRows};
  throw Error('CANDIDATE_NOT_FOUND');
 }
 const studentAddress=p.email(user.email);
 const emailPattern=pattern(studentAddress);
 const [invoiceList,payments,stripePlans,agencyPlans]=await Promise.all([
  listInvoices(db,studentAddress),
  p.rows(()=>db.from('payments').select('id,payment_id,stripe_payment_intent_id,amount,amount_eur,currency,payment_status,payment_method,installments_count,metadata').ilike('user_email',emailPattern).order('id')),
  p.rows(()=>db.from('installment_plans').select('initial_payment_intent_id,installment_count,installment_amounts_cents').ilike('user_email',emailPattern).order('id')),
  p.rows(()=>db.from('agency_cash_installments').select('id,first_invoice_id,second_invoice_id,first_amount_cents,second_amount_cents').eq('student_id',user.id).order('id'))
 ]);
 return {student:{prenom:user.prenom,nom:user.nom},user,rawInvoices:[...organizationRows,...invoiceList.invoices.filter(row=>!needsPaymentEvidence(row))],
  invoices:[...organizationSummary,...invoiceSummaries(invoiceList.invoices,payments,stripePlans,agencyPlans,[...invoiceList.invoices,...invoiceList.archived_invoices])]};
}
module.exports={invoiceSummaries,loadPartnerInvoices};

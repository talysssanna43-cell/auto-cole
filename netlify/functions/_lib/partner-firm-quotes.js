'use strict';
const {createHash}=require('node:crypto');
const p=require('./partner-portal');
const {freezeQuoteDocument,APPROVED_QUOTE_VERSION:VERSION,PARTNER_TRAINING_DECLARATION,FINANCED_QUOTE_DISCLOSURE,validatePartnerExamBundle,validatePartnerAdditionalLessons}=require('./quote-document');
const {partnerExamPackDetails}=require('./quote-pack-details');
const {validCalendarDate,proposedTrainingProgram}=require('./partner-training-program');
const missing=error=>['42P01','42883','PGRST202','PGRST205'].includes(error?.code);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function bad(code='INVALID_QUOTE_REVIEW'){throw Error(code);}
function value(input,max=500){return String(input??'').replace(/[<>\u0000-\u001f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);}
function paragraphs(input,required=false){
 if(!Array.isArray(input)||input.length>40||(required&&!input.length))bad('QUOTE_SERVICES_REQUIRED');
 const rows=input.map(item=>{if(typeof item!=='string'||item.length>1500)bad('QUOTE_SERVICES_REQUIRED');return value(item,1500);});
 if(rows.some(item=>!item))bad('QUOTE_SERVICES_REQUIRED');return rows;
}
function trainingProgram(input){
 if(input==null)bad('QUOTE_TRAINING_PROGRAM_REQUIRED');
 if(typeof input!=='object'||Array.isArray(input))bad('INVALID_QUOTE_TRAINING_PROGRAM');
 const {starts_on,ends_on,onsite_minutes,remote_minutes}=input;
 if(!validCalendarDate(starts_on)||!validCalendarDate(ends_on)||starts_on>ends_on)bad('INVALID_QUOTE_TRAINING_DATES');
 const total=onsite_minutes+remote_minutes;
 if(![onsite_minutes,remote_minutes].every(minutes=>Number.isSafeInteger(minutes)&&minutes>=0)
    ||!Number.isSafeInteger(total)||total<=0)bad('INVALID_QUOTE_TRAINING_DURATION');
 const program={starts_on,ends_on,onsite_minutes,remote_minutes};
 for(const field of ['objectives','content','means','delivery','tracking','assessment','payment_terms']){
  const raw=input[field];
  if(typeof raw!=='string'||raw.length>1800)bad('INVALID_QUOTE_TRAINING_PROGRAM');
  const text=raw.split(/\r?\n/).map(line=>value(line,1800)).join('\n').trim();
  if(!text)bad('QUOTE_TRAINING_PROGRAM_REQUIRED');
  program[field]=text;
 }
 return program;
}
function expiry(day,now=new Date()){
 if(!validCalendarDate(day))bad('INVALID_QUOTE_VALIDITY');
 const noon=new Date(day+'T12:00:00Z');
 const next=new Date(+noon+86400000).toISOString().slice(0,10),midnight=Date.parse(next+'T00:00:00Z');
 const offset=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',timeZoneName:'longOffset'}).formatToParts(new Date(midnight)).find(part=>part.type==='timeZoneName').value.match(/^GMT([+-])(\d{2}):(\d{2})$/);
 if(!offset)bad('INVALID_QUOTE_VALIDITY');
 const result=midnight-(offset[1]==='+'?1:-1)*(Number(offset[2])*60+Number(offset[3]))*60000;
 if(!Number.isFinite(result)||result<=+new Date(now))bad('INVALID_QUOTE_VALIDITY');
 return new Date(result).toISOString();
}
function firmQuote(estimate,request,body,now=new Date()){
 const amount=body.amount_cents;if(!Number.isSafeInteger(amount)||amount<1||amount>999999999)bad('INVALID_QUOTE_AMOUNT');
 const buyerType=body.buyer_type;if(!['student','organization'].includes(buyerType))bad('QUOTE_BUYER_REQUIRED');
 const buyer={type:buyerType,name:value(body.buyer_name,180),address:value(body.buyer_address,500),email:p.email(body.buyer_email)};
 if(buyer.name.length<2||buyer.address.length<6||(buyer.email&&!p.validEmail(buyer.email)))bad('QUOTE_BUYER_REQUIRED');
 if(buyerType==='organization'){
  buyer.siren=value(body.buyer_siren,30).replace(/\s/g,'');buyer.vat_number=value(body.buyer_vat_number,50);
  if(buyer.siren&&!/^\d{9}$/.test(buyer.siren))bad('QUOTE_BUYER_SIREN_INVALID');
 }
 const included=paragraphs(body.included,true),notIncluded=paragraphs(body.not_included),conditions=paragraphs(body.conditions,true);
 const services=included.concat(notIncluded).join(' ');
 if(!/frais (?:administratifs|de dossier|d[’']inscription)/i.test(services)||!/fournitures/i.test(services)
    ||conditions.some(item=>/doivent être détaillés dans le devis définitif/i.test(item)))bad('QUOTE_SERVICES_REQUIRE_CONFIRMATION');
 // A retry of an approval issued before the annex must keep its original fingerprint.
 const legacyReplay=request.status==='approved'&&request.approved_quote&&!request.approved_quote.trainingProgram&&body.training_program===undefined;
 const proposal=estimate.drivingCalendar&&(estimate.trainingProgram||proposedTrainingProgram(estimate));
 const program=legacyReplay?null:trainingProgram(proposal?{...proposal,payment_terms:body.training_program?.payment_terms}:body.training_program);
 const issuer=estimate.issuer||freezeQuoteDocument(estimate,now).issuer;
 const until=expiry(body.valid_until,now),last=new Date(Date.parse(until)-1000);
 const disclosure=`Devis validé par l’agence. Prix et prestations valables jusqu’au ${new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',dateStyle:'short',timeStyle:'medium'}).format(last)} (heure de Paris). Ce devis ne vaut ni inscription ni contrat de formation. La prise en charge éventuelle par un financeur reste soumise à son accord.`;
 const subtotal=Math.round(amount/1.2);
 let packDetails={included,notIncluded,conditions};
 let partnerExamBundle;
 const additionalLessons=validatePartnerAdditionalLessons(estimate.partnerAdditionalLessons);
 const additionalCents=additionalLessons?.amountCents||0;
 if(additionalLessons&&(estimate.partnerExamBundle===undefined||additionalLessons.baseCourses!==estimate.hours))bad('INVALID_QUOTE_ADDITIONAL_LESSONS');
 if(estimate.partnerExamBundle!==undefined){
  const source=validatePartnerExamBundle(estimate.partnerExamBundle,estimate.amountCents,additionalCents);
  const baseCents=amount-source.accompanimentCents-source.theoryCents-(source.preparationCents||0)-additionalCents;
  if(baseCents<0)bad('QUOTE_AMOUNT_BELOW_EXAM_FEES');
  partnerExamBundle={...source,baseCents};
  packDetails=partnerExamPackDetails(packDetails,partnerExamBundle);
 }
 return {...JSON.parse(JSON.stringify(estimate)),documentVersion:VERSION,reference:estimate.reference+'-V',createdAt:new Date(now).toISOString(),
  source_quote_id:request.source_quote_id,quote_request_id:request.id,validUntil:body.valid_until,validUntilExclusive:until,
  amountCents:amount,buyer,pricing:{total_cents:amount,subtotal_ht_cents:subtotal,vat_cents:amount-subtotal,vat_rate:20},
  ...(partnerExamBundle?{partnerExamBundle}:{}),
  issuer:program?{...issuer,trainingDeclaration:PARTNER_TRAINING_DECLARATION}:request.approved_quote.issuer||issuer,
  ...(program?{trainingProgram:program}:{}),
  packDetails,pricingTerms:{kind:'approved_quote',disclosure:estimate.financedTraining?`${disclosure} ${FINANCED_QUOTE_DISCLOSURE}`:disclosure}};
}
async function available(db){await p.read(db.from('partner_quote_requests').select('id').limit(1));}
async function request(db,quoteId,organizationId,actor){
 const result=await db.rpc('request_partner_quote_review',{p_quote_id:quoteId,p_organization_id:organizationId,p_actor:actor});
 if(result.error)throw result.error;return result.data;
}
async function get(db,id,organizationId){
 if(!p.UUID.test(id||''))bad('INVALID_QUOTE_REQUEST');
 let q=db.from('partner_quote_requests').select('*').eq('id',id);if(organizationId)q=q.eq('organization_id',organizationId);
 const row=await p.read(q.maybeSingle());if(!row)bad('QUOTE_REQUEST_NOT_FOUND');return row;
}
function recordedCodeOption(quote){
 if(!quote?.partnerExamBundle)return null;
 try{
  const lessons=validatePartnerAdditionalLessons(quote.partnerAdditionalLessons);
  return validatePartnerExamBundle(quote.partnerExamBundle,quote.amountCents,lessons?.amountCents).codeOption;
 }
 catch{return null;}
}
function makeView(row,organization,candidate,source,admin=false){
 if(!source||!candidate||!organization||source.organization_id!==row.organization_id||candidate.organization_id!==row.organization_id||source.candidate_id!==row.candidate_id)bad('QUOTE_ORGANIZATION_MISMATCH');
 return {id:row.id,source_quote_id:row.source_quote_id,organization_id:row.organization_id,candidate_id:row.candidate_id,status:row.status,revision:row.revision,
  requested_at:row.requested_at,reviewed_at:row.reviewed_at,review_note:row.review_note,organization,candidate,
  estimate:source.quote,approved_quote:row.approved_quote,approval_hash:row.approval_hash,
  ...(admin?{requested_by:row.requested_by,reviewed_by:row.reviewed_by,
   proposed_training_program:source.quote.trainingProgram||proposedTrainingProgram(source.quote),
   code_option:recordedCodeOption(row.status==='approved'?row.approved_quote:source.quote)}:{})};
}
async function view(db,row,admin=false){
 const [organization,candidate,source]=await Promise.all([
  p.read(db.from('partner_organizations').select(p.PUBLIC_ORG).eq('id',row.organization_id).single()),
  p.read(db.from('partner_candidates').select('id,organization_id,prenom,nom,email,telephone').eq('id',row.candidate_id).single()),
  p.read(db.from('partner_quotes').select('id,organization_id,candidate_id,quote').eq('id',row.source_quote_id).single())]);
 return makeView(row,organization,candidate,source,admin);
}
async function bulk(db,table,select,ids){
 const unique=[...new Set(ids)],rows=[];
 for(let offset=0;offset<unique.length;offset+=100)rows.push(...await p.rows(()=>db.from(table).select(select).in('id',unique.slice(offset,offset+100)).order('id')));
 return new Map(rows.map(row=>[row.id,row]));
}
async function list(db,organizationId){
 const rows=await p.rows(()=>{let q=db.from('partner_quote_requests').select('*').order('requested_at',{ascending:false}).order('id');return organizationId?q.eq('organization_id',organizationId):q;});
 const [organizations,candidates,sources]=await Promise.all([
  bulk(db,'partner_organizations',p.PUBLIC_ORG,rows.map(row=>row.organization_id)),
  bulk(db,'partner_candidates','id,organization_id,prenom,nom,email,telephone',rows.map(row=>row.candidate_id)),
  bulk(db,'partner_quotes','id,organization_id,candidate_id,quote',rows.map(row=>row.source_quote_id))]);
 return rows.map(row=>makeView(row,organizations.get(row.organization_id),candidates.get(row.candidate_id),sources.get(row.source_quote_id),!organizationId));
}
function failure(error){
 const message=String(error?.message||'');
 if(missing(error))return {status:503,error:'PARTNER_QUOTES_MIGRATION_REQUIRED'};
 const known=message.match(/\b(INVALID_QUOTE_[A-Z_]+|QUOTE_[A-Z_]+)\b/)?.[1];
 if(known)return {status:/ALREADY|REVISION_CHANGED|NOT_FOUND|NOT_APPROVED|ORGANIZATION_MISMATCH/.test(known)?409:400,error:known};
 return {status:500,error:'PARTNER_QUOTE_REVIEW_FAILED'};
}
module.exports={VERSION,hash,value,firmQuote,expiry,available,request,get,view,list,missing,failure};

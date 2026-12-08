'use strict';
const {randomUUID}=require('node:crypto');
const {getEnv}=require('./auth');
const {loadContext,proposal}=require('./admin-pack-change');
const {isExpressPack}=require('./catalog');
const {isDeepStrictEqual}=require('node:util');
const {prepareReplaceableCheckout}=require('./pack-checkout-replacement');
const {enabled: paypalEnabled, blocksLocalLivePayment, request: paypalRequest}=require('./paypal-checkout');
async function quoteStudentPackChange(db,email,packId){
 const context=await loadContext(db,email);
 // Self-service never accepts a declared historic receipt or a guessed lesson format.
 if(context.mode!=='amendment')throw Error('PACK_CHANGE_REQUIRES_ACTIVE_PACK');
 if(!context.priorPaymentKnown||!context.baseCoursesKnown||context.profileMetadataBefore)throw Error('PACK_CHANGE_EVIDENCE_REQUIRED');
 if(isExpressPack(packId))throw Error('EXPRESS_APPROVAL_REQUIRED');
 const quote=proposal(context,{new_pack:packId,request_id:randomUUID()});
 if(quote.amount_due_cents<=0||quote.credit_issued_cents!==0)throw Error('PACK_CHANGE_NO_COMPLEMENT');
 if(context.state.future>0&&context.user.transmission_type!==quote.transmission)throw Error('FUTURE_TRANSMISSION_REQUIRES_REVIEW');
 return {...quote,actor:email.trim().toLowerCase(),expires_at:Date.now()+60*60000};
}
async function createStudentPackChangeCheckout(db,student,email,body,event,Stripe){
 const {acceptedTerms,packOrderTermsParameters,packOrderTermsMetadata}=require('./legal-acceptance');
 if(!acceptedTerms(body))throw Error('TERMS_ACCEPTANCE_REQUIRED');
 if(body.payment_method&&body.payment_method!=='stripe_checkout')throw Error('PACK_CHANGE_CARD_REQUIRED');
 if(getEnv('PACK_PURCHASES_ENABLED')==='false')throw Error('PACK_PURCHASES_PAUSED');
 const secret=getEnv('STRIPE_SECRET_KEY');
 if(!secret)throw Error('STRIPE_NOT_CONFIGURED');
 const local=/(?:^|\/\/)(?:localhost|127\.0\.0\.1)(?::|\/|$)/.test(String(event.headers?.origin||''))||/^(localhost|127\.0\.0\.1)(:|$)/.test(String(event.headers?.host||''))||event.localPreview===true;
 if(local&&!/^sk_test_/.test(secret))throw Error('STRIPE_LIVE_BLOCKED_ON_LOCALHOST');
 const quote=await quoteStudentPackChange(db,email,body.new_pack);
 const params=packOrderTermsParameters();
 const stripe=new Stripe(secret);
 return prepareReplaceableCheckout(db,email,{
  kind:'pack_change',packId:quote.new_pack,paymentMethod:'stripe_checkout',amountCents:quote.amount_due_cents,
  termsSha256:params.p_terms_sha256,matchesQuote:oldQuote=>isDeepStrictEqual(oldQuote?.expected,quote.expected)
 },()=>db.rpc('prepare_student_pack_change',{p_email:email,p_quote:quote,...params}),async order=>{
  if(!order?.id)throw Error('PACK_CHANGE_ORDER_NOT_CREATED');
  const terms=packOrderTermsMetadata(order);
  const metadata={source:'pack_change',pack_order_id:order.id,pack_id:quote.new_pack,customer_email:email,...terms};
  const requestedOrigin=String(event.headers?.origin||'');
  const origin=local&&/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(requestedOrigin)?requestedOrigin:String(getEnv('URL',['SITE_URL'])||'https://autoecolebreteuil.com').replace(/\/$/,'');
  const checkout=await stripe.checkout.sessions.create({mode:'payment',payment_method_types:['card'],customer_email:email,client_reference_id:String(student.id),metadata,payment_intent_data:{metadata},expires_at:Math.floor(Date.parse(order.expires_at)/1000),line_items:[{price_data:{currency:'eur',unit_amount:order.amount_cents,product_data:{name:'Complément de forfait · '+quote.pack_label,description:'Montant déjà réglé conservé. Historique et cours effectués conservés.'}},quantity:1}],success_url:origin+'/espace-eleve.html?pack_upgrade_success=true&session_id={CHECKOUT_SESSION_ID}',cancel_url:origin+'/espace-eleve.html?pack_upgrade_success=false'},{idempotencyKey:'student-pack-change:'+order.id});
  return {ok:true,url:checkout.url,change:{to_pack:quote.new_pack,amount_due:order.amount_cents/100,previous_paid:quote.prior_paid_cents/100}};
 },{stripe,paypalRequest:paypalEnabled()&&!blocksLocalLivePayment(event)?paypalRequest:null});
}
function failure(error){
 const code=error.message||'';
 const messages={PACK_CHANGE_REQUIRES_ACTIVE_PACK:'Ton forfait est terminé. Choisis « Acheter un nouveau pack ».',PACK_CHANGE_EVIDENCE_REQUIRED:'Les justificatifs de ton ancien forfait doivent être complétés pour calculer le montant déjà réglé. Aucun paiement créé.',PACK_CHANGE_NO_COMPLEMENT:'Ce changement ne comporte pas de complément positif. Demande à l’agence de préparer le changement et l’éventuel avoir.',FUTURE_TRANSMISSION_REQUIRES_REVIEW:'Un cours est déjà réservé avec ta boîte actuelle. Fais vérifier ces réservations avant de changer de boîte.',PACK_CHANGE_CARD_REQUIRED:'Le complément de forfait se règle par carte en une fois.',PACK_CHANGE_MIGRATION_REQUIRED:'Le paiement du complément de forfait sera disponible après l’installation de cette fonctionnalité.',TERMS_ACCEPTANCE_REQUIRED:'Accepte les CGV avant de continuer.',STRIPE_LIVE_BLOCKED_ON_LOCALHOST:'Les paiements réels sont bloqués dans cet aperçu local.',STRIPE_NOT_CONFIGURED:'Stripe n’est pas configuré dans cet aperçu local.',PACK_PURCHASES_PAUSED:'Les achats de forfaits sont temporairement suspendus.',PACK_CHECKOUT_ALREADY_OPEN:'Un paiement de forfait est déjà ouvert. Reprends-le ou attends son expiration avant de changer de choix.'};
 if(['42883','PGRST202','42P01','PGRST205'].includes(error.code))return {error:'PACK_CHANGE_MIGRATION_REQUIRED',message:messages.PACK_CHANGE_MIGRATION_REQUIRED};
 return messages[code]?{error:code,message:messages[code]}:null;
}
module.exports={quoteStudentPackChange,createStudentPackChangeCheckout,failure};

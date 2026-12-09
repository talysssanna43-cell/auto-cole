const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
function load(p, stubs={}, extra={}) {
 const file = path.join(root,p), req=createRequire(file);
 const exported={}; const module={exports:exported};
 const ctx={ exports:exported, module, process, Buffer, console:{error(){},warn(){}}, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
   require:id=>Object.hasOwn(stubs,id)?stubs[id]:req(id), ...extra };
 vm.runInNewContext(read(p),ctx,{filename:file}); return module.exports;
}
test('PayPal unauthenticated budget and byte bound run before provider verification',async()=>{
 let provider=0;
 const api=load('netlify/functions/paypal-webhook.js',{
  './_lib/auth':{getSupabaseAdmin(){throw Error('must not query')}},
  './_lib/rate-limit':{consumeRateLimit:async()=>({allowed:false,retryAfter:60})},
  './_lib/paypal-checkout':{enabled:()=>true,request:async()=>{provider++;return {verification_status:'FAILURE'}}},
  './_lib/paypal-finalize':{finalizePayPalRegistration:async()=>{}},
  './_lib/paypal-pack-purchase':{findPayPalPackOrder:async()=>null,finalizePayPalPack:async()=>null}
 });
 const before=process.env.PAYPAL_WEBHOOK_ID; process.env.PAYPAL_WEBHOOK_ID='WH-SYNTHETIC';
 try{
  const headers=Object.fromEntries(['id','time','cert-url','sig'].map(x=>['paypal-transmission-'+x,'synthetic']));
  Object.assign(headers,{'paypal-cert-url':'https://api.paypal.com/cert','paypal-auth-algo':'SHA256withRSA','paypal-transmission-sig':'sig'});
  const request=body=>api.handler({httpMethod:'POST',headers,body});
  assert.equal((await request('{}')).statusCode,429);assert.equal(provider,0);
  assert.equal((await request(' '.repeat(350001))).statusCode,413);assert.equal(provider,0);
 }finally{if(before===undefined)delete process.env.PAYPAL_WEBHOOK_ID;else process.env.PAYPAL_WEBHOOK_ID=before;}
});
test('PayPal reuses an unexpired OAuth token and applies abort signals to outbound work',async()=>{
 const names=['PAYPAL_CHECKOUT_ENABLED','PAYPAL_MODE','PAYPAL_CLIENT_ID','PAYPAL_CLIENT_SECRET'];
 const before=names.map(n=>process.env[n]);let grants=0,apiCalls=0,signals=0;
 Object.assign(process.env,{PAYPAL_CHECKOUT_ENABLED:'true',PAYPAL_MODE:'sandbox',PAYPAL_CLIENT_ID:'synthetic-id',PAYPAL_CLIENT_SECRET:'synthetic-secret'});
 try{
  const helper=load('netlify/functions/_lib/paypal-checkout.js',{'node-fetch':async(url,options)=>{
   if(options.signal)signals++;
   if(url.includes('/oauth2/token')){grants++;return {ok:true,json:async()=>({access_token:'synthetic-access',expires_in:3600})}}
   apiCalls++;return {ok:true,json:async()=>({ok:true})};
  }});
  await Promise.all([helper.request('/test'),helper.request('/test')]);
  await helper.request('/test'); assert.equal(grants,1);assert.equal(apiCalls,3);assert.equal(signals,4);
 }finally{names.forEach((n,i)=>before[i]===undefined?delete process.env[n]:process.env[n]=before[i]);}
});
test('reset token is scrubbed before DOM readiness and new links never use a query capability',()=>{
 const replacements=[];const window={location:{search:'?token=synthetic-secret',hash:'',pathname:'/reset-password.html'},history:{replaceState(...args){replacements.push(args)}}};
 vm.runInNewContext(read('assets/js/reset-password.js'),{window,URLSearchParams,document:{addEventListener(){}}});
 assert.equal(replacements.length,1);assert.equal(replacements[0][2],'/reset-password.html');
 assert.match(read('netlify/functions/request-password-reset.js'),/reset-password\.html#token=/);
 const html=read('reset-password.html');assert.ok(html.indexOf('history.replaceState')<html.indexOf('<link'));
 assert.match(html,/<meta name="referrer" content="no-referrer">/);
 assert.match(read('netlify.toml'),/for = "\/reset-password.html"[\s\S]*?Referrer-Policy = "no-referrer"[\s\S]*?Cache-Control = "no-store"/);
});
test('static deployment excludes server Supabase code and SQL',()=>{
 const ignore=read('.netlifyignore').split(/\r?\n/);assert.ok(ignore.includes('supabase/'));assert.ok(ignore.includes('*.sql'));
 assert.match(read('netlify.toml'),/from = "\/supabase\/\*"[\s\S]*?status = 404[\s\S]*?force = true/);
});
test('recruitment rejects MIME-spoofed bytes and preserves a matching PDF',()=>{
 const api=require('../netlify/functions/submit-candidature')._test;
 const data=(mime,bytes)=>'data:'+mime+';base64,'+Buffer.from(bytes).toString('base64');
 assert.throws(()=>api.documentData(data('application/pdf','<html><script>bad()</script></html>')),/INVALID_DOCUMENT/);
 assert.throws(()=>api.documentData(data('image/png','MZ executable')),/INVALID_DOCUMENT/);
 const pdf=data('application/pdf','%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
 assert.equal(api.documentData(pdf),pdf);
});
test('partner managers are reserved case-insensitively as well as members',async()=>{
 const {hasPartnerMemberEmail}=require('../netlify/functions/_lib/registration-email-access');
 const db={from(table){return {select(){return this},eq(){return this},ilike(){return this},
 then(resolve){return Promise.resolve({data:table==='partner_organizations'?[{email:'Owner@Example.invalid',is_active:true}]:[],error:null}).then(resolve)}}}};
 assert.equal(await hasPartnerMemberEmail(db,'owner@example.invalid'),true);
});

test('matching recruitment PDF remains accepted',()=>{
 const api=require('../netlify/functions/submit-candidature')._test;
 const pdf='data:application/pdf;base64,'+Buffer.from('%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');
 assert.equal(api.documentData(pdf),pdf);
});

function syntheticDb(users=[]){
 const tokens=[],calls=[];
 return {tokens,calls,rpc:async(name)=>{calls.push(['rpc',name]);return {data:{user_id:'synthetic'},error:null}},
 from(table){calls.push(['from',table]);let rows=table==='users'?users:table==='password_reset_tokens'?tokens:table==='student_code_access'?[{id:'access'}]:[];let patch;
 const q={select(){return q},order(){return q},not(){return q},
 eq(k,v){rows=rows.filter(r=>r[k]===v);return q},ilike(k,v){rows=rows.filter(r=>String(r[k]||'').toLowerCase()===v.replace(/\\([\\%_])/g,'$1').toLowerCase());return q},
 is(k,v){rows=rows.filter(r=>(r[k]??null)===v);return q},gt(k,v){rows=rows.filter(r=>r[k]>v);return q},
 limit(n){rows=rows.slice(0,n);return q},range(a,b){return Promise.resolve({data:rows.slice(a,b+1),error:null})},
 update(v){patch=v;return q},
 insert(v){if(table==='password_reset_tokens'){if(tokens.some(r=>r.token_hash===v.token_hash))return Promise.resolve({error:{code:'23505'}});tokens.push({id:'token-'+tokens.length,used_at:null,...v})}return Promise.resolve({error:null})},
 maybeSingle(){if(patch&&rows[0])Object.assign(rows[0],patch);return Promise.resolve({data:rows[0]||null,error:null})},
 then(resolve,reject){if(patch)rows.forEach(r=>Object.assign(r,patch));return Promise.resolve({data:rows,error:null}).then(resolve,reject)}
 };return q;}}
}
const registrationBody={prenom:'Camille',nom:'Exemple',email:'camille@example.invalid',telephone:'0612345678',password:'Synthetic123!',pack:'code',codeObtained:'non'};
test('public registration never creates an identity before email proof; existing and new emails share the challenge response',async()=>{
 for(const exists of [false,true]){
  const db=syntheticDb(exists?[{id:'old',email:registrationBody.email}]:[]);
  const actual=require('../netlify/functions/_lib/auth');
  const endpoint=load('netlify/functions/create-registration-request.js',{
   './_lib/auth':{...actual,getSupabaseAdmin:()=>db,getEnv:()=>'',getBearerToken:()=>''},
   './_lib/rate-limit':{consumeRateLimit:async()=>({allowed:true})},
   './_lib/registration-discovery':{normalizeRegistrationDiscovery:()=>({}),assertRegistrationDiscoveryStorage:async()=>{},registrationDiscoveryResponse:()=>null},
   './_lib/registration-email-verification':{verifyRegistrationEmail:async()=>({statusCode:202,body:JSON.stringify({ok:true,verification_required:true,challenge_id:'synthetic-challenge'})})}
  });
  const result=await endpoint.handler({httpMethod:'POST',headers:{},body:JSON.stringify(registrationBody)});
  assert.equal(result.statusCode,202);assert.equal(JSON.parse(result.body).verification_required,true);
  assert.equal(db.calls.some(c=>c[0]==='rpc'||c[1]==='users'||c[1]==='partner_organization_members'),false);
 }
});
test('registration email code is bound to the address, expires, is rate limited and consumes once',async()=>{
 const db=syntheticDb(),mails=[];
 const helper=load('netlify/functions/_lib/registration-email-verification.js',{
  './auth':{getEnv:key=>({APP_SESSION_SECRET:'synthetic-session-secret-at-least-32-chars',RESEND_API_KEY:'synthetic',RESEND_FROM_EMAIL:'from@example.invalid'}[key]||'')},
  './rate-limit':{consumeRateLimit:async()=>({allowed:true})}
 },{fetch:async(url,options)=>{mails.push(JSON.parse(options.body));return {ok:true}}});
 const event={headers:{}},email=registrationBody.email;
 const issued=await helper.verifyRegistrationEmail(db,event,{},email),challenge=JSON.parse(issued.body).challenge_id,code=mails[0].html.match(/font-size:28px">(\d{6})</)[1];
 assert.equal(db.tokens.length,2);assert.equal(db.tokens[0].token_hash.includes(code),false);
 const proof={email_verification:{challenge_id:challenge,code}};
 assert.equal((await helper.verifyRegistrationEmail(db,event,proof,'other@example.invalid')).statusCode,400);
 assert.equal((await helper.verifyRegistrationEmail(db,event,{email_verification:{challenge_id:challenge,code:'abcdef'}},email)).statusCode,400);
 assert.equal(await helper.verifyRegistrationEmail(db,event,proof,email),null);
 assert.equal((await helper.verifyRegistrationEmail(db,event,proof,email)).statusCode,400);
 const expired=await helper.verifyRegistrationEmail(db,event,{},email);
 const last=db.tokens.at(-2);last.expires_at=new Date(0).toISOString();
 assert.equal((await helper.verifyRegistrationEmail(db,event,{email_verification:{challenge_id:JSON.parse(expired.body).challenge_id,code:mails.at(-1).html.match(/font-size:28px">(\d{6})</)[1]}},email)).statusCode,400);
});
test('voice recognition and failed proof never reveal whether a valid phone has an account',async()=>{
 const student={id:'voice-user',email:'voice@example.invalid',telephone:'0612345678',prenom:'Camille',nom:'Exemple',date_nais:'2000-01-02'};
 const publicResults=[],birthdateResults=[],otpResults=[];
 for(const users of [[student],[],[student,{...student,id:'sibling',email:'sibling@example.invalid'}]]){
  const db=syntheticDb(users),api=load('netlify/functions/_lib/vapi-student-tools.js',{
   './auth':{getSupabaseAdmin:()=>db,getEnv:key=>({VAPI_SESSION_SECRET:'synthetic-voice-secret',RESEND_API_KEY:'synthetic',RESEND_FROM_EMAIL:'from@example.invalid'}[key]||'')},
   './rate-limit':{consumeRateLimit:async()=>({allowed:true})}
  },{fetch:async()=>({ok:true})});
  const message={call:{id:'synthetic-call'}},event={headers:{}};
  const result=await api.handleStudentTool('identifier_eleve',{telephone:student.telephone},message,event);
  const {identityToken,...publicResult}=result;publicResults.push(JSON.parse(JSON.stringify(publicResult)));
  assert.equal(result.officialIdentity,undefined);assert.equal(result.matchedBy,undefined);assert.equal(result.contactMismatch,undefined);
  assert.ok(identityToken);
  const birthdate=await api.handleStudentTool('verifier_date_naissance',{identityToken,identityConfirmed:true,dateNaissance:'1999-01-01'},message,event);
  birthdateResults.push(JSON.parse(JSON.stringify(birthdate)));
  const otp=await api.handleStudentTool('demander_code_verification',{identityToken,identityConfirmed:true},message,event);
  const {challengeId,...visibleOtp}=otp;otpResults.push(JSON.parse(JSON.stringify(visibleOtp)));assert.ok(challengeId);
 }
 assert.deepEqual(publicResults[0],publicResults[1]);assert.deepEqual(publicResults[0],publicResults[2]);
 assert.deepEqual(birthdateResults[0],birthdateResults[1]);assert.deepEqual(birthdateResults[0],birthdateResults[2]);
 assert.deepEqual(otpResults[0],otpResults[1]);assert.deepEqual(otpResults[0],otpResults[2]);
});
function reviewApi(fetch,denyRefresh=false){
 return load('netlify/functions/google-reviews.js',{'./_lib/rate-limit':{consumeRateLimit:async(event,policy)=>({allowed:!denyRefresh||policy.scope!=='google-reviews-refresh-global',retryAfter:60})}},
  {fetch,AbortSignal,__dirname:path.join(root,'netlify/functions')});
}
test('Google reviews share a refresh, cache results and preserve real review content',async()=>{
 const names=['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GOOGLE_REFRESH_TOKEN','GOOGLE_BUSINESS_ACCOUNT_ID','GOOGLE_BUSINESS_LOCATION_ID'];
 const before=names.map(n=>process.env[n]);names.forEach(n=>process.env[n]='synthetic');
 let calls=0,signalled=0;
 try{
  const api=reviewApi(async(url,options)=>{calls++;if(options.signal)signalled++;return {ok:true,json:async()=>url.includes('oauth2')?{access_token:'synthetic'}:{averageRating:4.7,totalReviewCount:1,reviews:[{reviewId:'real-review',reviewer:{displayName:'Exemple'},starRating:'FIVE',comment:'Texte exact'}]}}});
  const results=await Promise.all([api.handler({httpMethod:'GET',headers:{}}),api.handler({httpMethod:'GET',headers:{}})]);
  const third=await api.handler({httpMethod:'GET',headers:{}});
  assert.equal(calls,2);assert.equal(signalled,2);
  assert.equal(JSON.parse(third.body).reviews[0].text,'Texte exact');assert.equal(JSON.parse(results[0].body).total,1);
  assert.match(third.headers['Cache-Control'],/max-age=300/);
  let deniedCalls=0;const denied=reviewApi(async()=>{deniedCalls++;throw Error('must not fetch')},true);
  await denied.handler({httpMethod:'GET',headers:{}});assert.equal(deniedCalls,0);
 }finally{names.forEach((n,i)=>before[i]===undefined?delete process.env[n]:process.env[n]=before[i])}
});
test('outbound deadlines abort hanging connections and response-body reads',async()=>{
 const {withOutboundDeadline}=require('../netlify/functions/_lib/outbound-deadline');
 let signal;await assert.rejects(withOutboundDeadline(s=>{signal=s;return new Promise(()=>{})},10),/PROVIDER_TIMEOUT/);
 assert.equal(signal.aborted,true);
});

test('registration UI requests email proof, preserves the draft and submits the code before claiming success',async()=>{
 const {parseHTML}=require('linkedom'),{window,document}=parseHTML(read('inscription.html'));
 const calls=[],redirects=[];let cleared=0;
 window.location={search:'',protocol:'http:',replace:url=>redirects.push(url)};
 window.registrationDraft={clear:()=>cleared++};
 const replies=[{ok:true,verification_required:true,challenge_id:'synthetic-challenge'},{ok:false,error:'EMAIL_VERIFICATION_REQUIRED'},{ok:true}];
 const ctx=vm.createContext({window,document,URLSearchParams,URL,console:{log(){},error(){}},alert(){},setTimeout,clearTimeout,
  fetch:async(url,options)=>{calls.push(JSON.parse(options.body));const result=replies.shift();return{ok:result.ok,json:async()=>result}}});
 vm.runInContext(read('assets/js/inscription.js'),ctx);
 vm.runInContext("isFreeCodeSelected=()=>true;isDrivingRegistration=()=>false;registrationNeedsAgencyReview=()=>false;registrationContractFramework=()=>({});",ctx);
 ctx.body=registrationBody;
 assert.equal(await vm.runInContext('processPublicRegistration(body,null)',ctx),false);
 assert.ok(document.getElementById('registrationEmailCode'));assert.equal(cleared,0);assert.equal(redirects.length,0);
 document.getElementById('registrationEmailCode').value='123456';
 assert.equal(await vm.runInContext('processPublicRegistration(body,null)',ctx),false);
 assert.equal(calls[1].email_verification.code,'123456');assert.equal(cleared,0);assert.equal(redirects.length,0);
 document.getElementById('registrationEmailCode').value='654321';
 assert.equal(await vm.runInContext('processPublicRegistration(body,null)',ctx),true);
 assert.equal(calls[2].email_verification.challenge_id,'synthetic-challenge');assert.equal(cleared,1);
 assert.deepEqual(redirects,['inscription-success.html?pack=code']);
});
test('legacy cleanup hashes every value, including blank historical rows, without altering existing account credentials',async()=>{
 const {migrate}=require('../scripts/migrate-legacy-registration-passwords.cjs');
 const auth=require('../netlify/functions/_lib/auth'),rows=[{id:'one',user_password:' Synthetic123! '},{id:'empty',user_password:'   '}];
 let pending=rows.slice();const converted=[];
 const db={from(table){assert.equal(table,'inscription_notifications');return{select(){return this},not(){return this},order(){return this},limit:async()=>({data:pending,error:null})}},
 async rpc(name,args){assert.equal(name,'migrate_legacy_registration_credential');const row=pending.find(r=>r.id===args.p_id);assert.equal(args.p_expected_digest,auth.sha256(row.user_password));
  assert.equal(auth.verifyPassword(row.user_password.trim(),args.p_password_hash),true);assert.match(args.p_password_hash,/^scrypt\$/);
  converted.push(args.p_id);pending=pending.filter(r=>r!==row);return{data:true,error:null}}};
 assert.deepEqual(await migrate(db),{execute:false,observed:2,changed:0,complete:false});assert.equal(converted.length,0);
 const result=await migrate(db,{execute:true});assert.equal(result.changed,2);assert.equal(result.complete,true);assert.equal(pending.length,0);
});
test('unverified phone references cannot attach official identity to a callback report',async()=>{
 const student={id:'voice-user',email:'voice@example.invalid',telephone:'0612345678',prenom:'Camille',nom:'Exemple'};
 const db=syntheticDb([student]),api=load('netlify/functions/_lib/vapi-student-tools.js',{
 './auth':{getSupabaseAdmin:()=>db,getEnv:()=> 'synthetic-voice-secret'},'./rate-limit':{consumeRateLimit:async()=>({allowed:true})}});
 const message={call:{id:'synthetic-callback'}};
 const known=await api.handleStudentTool('identifier_eleve',{telephone:student.telephone},message,{headers:{}});
 const identity=await api.resolveEscalationIdentity({identityToken:known.identityToken},message);
 assert.equal(identity.status,'declared');assert.equal(identity.officialIdentity,null);
});
test('type checks preserve real PDF, PNG and RTF and reject mismatched or active RTF content',async()=>{
 const {validateRecruitmentDocument:check}=require('../netlify/functions/_lib/recruitment-document');
 const encode=(mime,bytes)=>'data:'+mime+';base64,'+Buffer.from(bytes).toString('base64');
 const {PDFDocument}=require('pdf-lib'),doc=await PDFDocument.create();doc.addPage();
 assert.equal(check(encode('application/pdf',await doc.save())).extension,'pdf');
 assert.equal(check(encode('image/png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRVoAAAAASUVORK5CYII=','base64'))).extension,'png');
 assert.equal(check(encode('text/rtf','{\\rtf1\\ansi CV de candidature}')).extension,'rtf');
 assert.throws(()=>check(encode('text/rtf','{\\rtf1{\\object{\\objdata 1234}}}')),/INVALID_DOCUMENT/);
 assert.throws(()=>check(encode('image/webp','%PDF-1.7\n%%EOF')),/INVALID_DOCUMENT/);
});

test('voice quota state remains opaque across different declared email spellings',async()=>{
 const student={id:'voice-user',email:'voice@example.invalid',telephone:'0612345678',prenom:'Camille',nom:'Exemple',date_nais:'2000-01-02'};
 const results=[];
 for(const users of [[student],[]]){
  const db=syntheticDb(users),api=load('netlify/functions/_lib/vapi-student-tools.js',{
   './auth':{getSupabaseAdmin:()=>db,getEnv:()=> 'synthetic-voice-secret'},
   './rate-limit':{consumeRateLimit:async(event,policy)=>({allowed:policy.scope!=='vapi-student-code-send'})}});
  const failures=[],codes=[];
  for(let n=0;n<5;n++){
   const message={call:{id:'quota-call-'+n}},identified=await api.handleStudentTool('identifier_eleve',{telephone:student.telephone,email:'mistyped-'+n+'@example.invalid'},message,{headers:{}});
   const args={identityToken:identified.identityToken,identityConfirmed:true};
   failures.push(JSON.parse(JSON.stringify(await api.handleStudentTool('verifier_date_naissance',{...args,dateNaissance:'1999-01-01'},message,{headers:{}}))));
   const {challengeId,...visible}=await api.handleStudentTool('demander_code_verification',args,message,{headers:{}});
   assert.ok(challengeId);codes.push(JSON.parse(JSON.stringify(visible)));
  }
  assert.ok(failures.every(x=>x.error==='IDENTITY_VERIFICATION_FAILED'&&!Object.hasOwn(x,'attemptsRemaining')));
  assert.deepEqual(failures[0],failures[4]);results.push({failures,codes});
 }
 assert.deepEqual(results[0],results[1]);
});
test('Google repeated pagination tokens terminate provider work',async()=>{
 const names=['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GOOGLE_REFRESH_TOKEN','GOOGLE_BUSINESS_ACCOUNT_ID','GOOGLE_BUSINESS_LOCATION_ID'];
 const before=names.map(n=>process.env[n]);names.forEach(n=>process.env[n]='synthetic');
 let pages=0;
 try{
  const api=reviewApi(async url=>({ok:true,json:async()=>url.includes('oauth2')?{access_token:'synthetic'}:
   (++pages,{reviews:[],nextPageToken:pages<5?'repeated':'',totalReviewCount:1})}));
  const result=await api.handler({httpMethod:'GET',headers:{}});assert.equal(result.statusCode,200);assert.equal(pages,2);
 }finally{names.forEach((n,i)=>before[i]===undefined?delete process.env[n]:process.env[n]=before[i])}
});

test('paid mailbox authorization is short-lived, bound to email/password, and never accepts a forged grant',async()=>{
 let proofs=0,allow=true;
 const api=load('netlify/functions/_lib/paid-registration-email.js',{
 './auth':{getEnv:()=> 'synthetic-session-secret-at-least-32-chars'},
 './registration-email-verification':{verifyRegistrationEmail:async()=>{proofs++;return allow?null:{statusCode:202}}}
 });
 const body={registration:{password:'Synthetic123!'}},email='paid@example.invalid';
 const first=await api.verifyPaidRegistrationEmail({}, {}, body,email);
 assert.ok(first.verifiedAt);assert.ok(first.authorization);assert.equal(proofs,1);
 allow=false;
 const retry={...body,registration_email_authorization:first.authorization};
 assert.equal((await api.verifyPaidRegistrationEmail({}, {}, retry,email)).authorization,first.authorization);
 assert.equal(proofs,1);
 for(const [request,address] of [[retry,'other@example.invalid'],[{...retry,registration:{password:'Other123!'}},email],
 [{...retry,registration_email_authorization:first.authorization.slice(0,-1)+'z'},email],
 [{...retry,registration_email_authorization:'0'+first.authorization.slice(1)},email]]) {
  assert.equal((await api.verifyPaidRegistrationEmail({}, {}, request,address)).response.statusCode,202);
 }
});
test('both paid providers stop before account lookup and provider allocation until mailbox proof',async()=>{
 const legal=require('../netlify/functions/_lib/legal-acceptance');
 for(const name of ['create-payment-intent','paypal-create-order']){
  let providers=0;
  const db={from(){throw Error('account lookup before proof')}},
   Stripe=class{constructor(){this.paymentIntents={create:async()=>{providers++}}}};
  const api=load('netlify/functions/'+name+'.js',{
   stripe:Stripe,
   './_lib/auth':{getEnv:()=> 'sk_test_synthetic',getSupabaseAdmin:()=>db,hashPassword:()=> 'synthetic-hash'},
   './_lib/checkout-rate-limit':{checkoutRateLimit:async()=>null},
   './_lib/registration-discovery':{normalizeRegistrationDiscovery:()=>({}),assertRegistrationDiscoveryStorage:async()=>{},registrationDiscoveryResponse:()=>null},
   './_lib/contract-registration-details':{isCategoryBRegistration:()=>false,assertContractRegistrationDetails:()=>({}),studentRegistrationQualification:x=>x},
   './_lib/professional-training-contract':{assertStandardCheckoutAllowed:()=>{}},
   './_lib/registration-neph':{normalizeRegistrationNeph:()=>null},
   './_lib/paid-registration-email':{verifyPaidRegistrationEmail:async()=>({response:{statusCode:202}})},
   './create-payment-intent':{validateRegistration:()=>({})},
   './_lib/paypal-checkout':{enabled:()=>true,blocksLocalLivePayment:()=>false,request:async()=>{providers++}},
   './_lib/catalog':{getPurchaseBaseAmount:()=>79900,buildContractPurchaseSnapshot:()=>({}),normalizeTransmission:()=> 'manual',
     validatePurchase:()=>true,isExpressPack:()=>false,getInstallmentSchedule:()=>null},
   './_lib/contract-purchase-snapshot':{buildContractPurchaseSnapshot:()=>({})}
  });
  // Stripe's own validator is exercised with normal normalized fields.
  const result=await api.handler({httpMethod:'POST',headers:{},body:JSON.stringify({source:'registration',amount:79900,
   customerEmail:'paid@example.invalid',packId:'tarif-chill-20',cgvAccepted:true,cgvVersion:legal.TERMS_VERSION,
   registration:{email:'paid@example.invalid',prenom:'Camille',nom:'Exemple',telephone:'0612345678',password:'Synthetic123!'}})});
  assert.equal(result.statusCode,202,name);assert.equal(providers,0);
 }
});
function compoundDoc(extraName) {
 const b=Buffer.alloc(1536);Buffer.from('d0cf11e0a1b11ae1','hex').copy(b);
 b.writeUInt16LE(3,26);b.writeUInt16LE(0xfffe,28);b.writeUInt16LE(9,30);b.writeUInt16LE(6,32);
 b.writeUInt32LE(1,44);b.writeUInt32LE(1,48);b.writeUInt32LE(0xfffffffe,60);b.writeUInt32LE(0xfffffffe,68);
 for(let i=0;i<109;i++)b.writeUInt32LE(0xffffffff,76+i*4);b.writeUInt32LE(0,76);
 for(let i=512;i<1024;i+=4)b.writeUInt32LE(0xffffffff,i);
 b.writeUInt32LE(0xfffffffd,512);b.writeUInt32LE(0xfffffffe,516);
 function entry(at,name,type){const n=Buffer.from(name+'\0','utf16le');n.copy(b,at);b.writeUInt16LE(n.length,at+64);b[at+66]=type;}
 entry(1024,'Root Entry',5);entry(1152,'WordDocument',2);
 if(extraName)entry(1280,extraName,1);return b;
}
function cvDocx(relationships='',deflated=false,descriptor=false) {
 const parts={'[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
 'word/document.xml':'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Curriculum vitae</w:t></w:r></w:p></w:body></w:document>'};
 if(relationships)parts['word/_rels/document.xml.rels']=relationships;
 const locals=[],central=[];let offset=0;
 for(const [name,value] of Object.entries(parts)){
  const n=Buffer.from(name),b=Buffer.from(value),packed=deflated?require('node:zlib').deflateRawSync(b):b;let crc=0xffffffff;
  for(const byte of b){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}crc=(crc^0xffffffff)>>>0;
  const h=Buffer.alloc(30);h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(descriptor?8:0,6);h.writeUInt16LE(deflated?8:0,8);h.writeUInt32LE(descriptor?0:crc,14);h.writeUInt32LE(descriptor?0:packed.length,18);h.writeUInt32LE(descriptor?0:b.length,22);h.writeUInt16LE(n.length,26);
  const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(descriptor?8:0,8);c.writeUInt16LE(deflated?8:0,10);c.writeUInt32LE(crc,16);c.writeUInt32LE(packed.length,20);c.writeUInt32LE(b.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  const tail=Buffer.alloc(descriptor?16:0);if(descriptor){tail.writeUInt32LE(0x08074b50);tail.writeUInt32LE(crc,4);tail.writeUInt32LE(packed.length,8);tail.writeUInt32LE(b.length,12);}
  locals.push(h,n,packed,tail);central.push(c,n);offset+=h.length+n.length+packed.length+tail.length;
 }
 const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(Object.keys(parts).length,8);end.writeUInt16LE(Object.keys(parts).length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
 return 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,'+Buffer.concat([...locals,cd,end]).toString('base64');
}
test('DOCX rejects external templates/resources after XML entity decoding and retains ordinary portfolio links',()=>{
 const {validateRecruitmentDocument}=require('../netlify/functions/_lib/recruitment-document');
 const {safeOfficeXml}=require('../netlify/functions/_lib/recruitment-office-xml');
 assert.throws(()=>safeOfficeXml('<n>'.repeat(129)+'</n>'.repeat(129)),/OFFICE_XML_LIMIT/);
 const rel=(type,target,mode='External')=>'<r:Relationships xmlns:r="http://schemas.openxmlformats.org/package/2006/relationships"><r:Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/'+type+'" Target="'+target+'" TargetMode="'+mode+'"/></r:Relationships>';
 assert.equal(validateRecruitmentDocument(cvDocx()).extension,'docx');
 assert.equal(validateRecruitmentDocument(cvDocx('',true,true)).extension,'docx');
 assert.equal(validateRecruitmentDocument(cvDocx(rel('hyperlink','https://example.invalid/portfolio'))).extension,'docx');
 for(const xml of [rel('attachedTemplate','https://example.invalid/template.dotm'),rel('image','https://example.invalid/image.png'),rel('attachedTemplate','https://example.invalid/','Ext&#x65;rnal'),rel('attachedTemplate','https://example.invalid/',' External '),rel('hyperlink','file://example.invalid/share')])
  assert.throws(()=>validateRecruitmentDocument(cvDocx(xml)),/INVALID_DOCUMENT/);
});
test('unverified callers cannot exhaust another address checkout or email-proof budget',async()=>{
 const {checkoutRateLimit}=require('../netlify/functions/_lib/checkout-rate-limit');
 const attacker={headers:{'x-nf-client-connection-ip':'192.0.2.210'}},victim={headers:{'x-nf-client-connection-ip':'192.0.2.211'}},email='quota@example.invalid';
 for(let i=0;i<30;i++)assert.equal(await checkoutRateLimit(attacker,email),null);
 assert.equal((await checkoutRateLimit(attacker,email)).statusCode,429);
 assert.equal(await checkoutRateLimit(victim,email),null);
 const db=syntheticDb(),mails=[];
 const api=load('netlify/functions/_lib/registration-email-verification.js',{
 './auth':{getEnv:key=>({APP_SESSION_SECRET:'synthetic-session-secret-at-least-32-chars',RESEND_API_KEY:'synthetic',RESEND_FROM_EMAIL:'from@example.invalid'}[key]||'')}
 },{fetch:async(url,options)=>{mails.push(JSON.parse(options.body));return {ok:true}}});
 for(let i=0;i<10;i++)assert.equal((await api.verifyRegistrationEmail(db,attacker,{},email)).statusCode,202);
 assert.equal((await api.verifyRegistrationEmail(db,attacker,{},email)).statusCode,429);
 for(let i=0;i<6;i++)assert.equal((await api.verifyRegistrationEmail(db,attacker,{email_verification:{}},email)).statusCode,400);
 const issued=await api.verifyRegistrationEmail(db,victim,{},email);
 assert.equal(issued.statusCode,202);assert.equal(mails.length,3);assert.equal(db.tokens.length,6);
 const token=mails.at(-1).html.match(/registration-email-link=([A-Za-z0-9_-]{43})/)[1];
 // Codes may already be expired when the destination budget is full. The
 // mailbox-only link remains valid throughout the whole delivery window.
 for(let i=0;i<db.tokens.length;i+=2)db.tokens[i].expires_at=new Date(0).toISOString();
 assert.equal((await api.verifyRegistrationEmail(db,victim,{registration_email_link:token},'other@example.invalid')).statusCode,400);
 assert.equal(await api.verifyRegistrationEmail(db,victim,{registration_email_link:token},email),null);
 assert.equal((await api.verifyRegistrationEmail(db,victim,{registration_email_link:token},email)).statusCode,400);
});
test('verification delivery is capped across IPs without invalidating mailbox proof',async()=>{
 const db=syntheticDb(),mails=[];
 const api=load('netlify/functions/_lib/registration-email-verification.js',{
 './auth':{getEnv:key=>({APP_SESSION_SECRET:'synthetic-session-secret-at-least-32-chars',RESEND_API_KEY:'synthetic',RESEND_FROM_EMAIL:'from@example.invalid'}[key]||'')}
 },{fetch:async(url,options)=>{mails.push(JSON.parse(options.body));return {ok:true}}});
 for(let i=1;i<=12;i++){
  const result=await api.verifyRegistrationEmail(db,{headers:{'x-nf-client-connection-ip':'198.51.100.'+i}},{},'distributed@example.invalid');
  assert.equal(result.statusCode,202);
 }
 assert.equal(mails.length,3);assert.equal(db.tokens.length,6);
 const blocked=load('netlify/functions/_lib/registration-email-verification.js',{
 './rate-limit':{consumeRateLimit:async(event,opts)=>({allowed:opts.scope!=='registration-email-global'})}
 },{fetch:async()=>{throw Error('must not send')}});
 const empty=syntheticDb();assert.equal((await blocked.verifyRegistrationEmail(empty,{}, {},'global@example.invalid')).statusCode,202);
 assert.equal(empty.tokens.length,0);
});
test('global admission denial does not consume an undelivered recipient allowance',async()=>{
 let now=Date.now();const Clock=class extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
 const limiter=load('netlify/functions/_lib/rate-limit.js',{}, {Date:Clock});
 const seed={headers:{'x-nf-client-connection-ip':'203.0.113.201'}};
 for(let i=0;i<60;i++)assert.equal((await limiter.consumeRateLimit(seed,{scope:'registration-email-global',identifier:'all-destinations',limit:60,windowMs:60000})).allowed,true);
 const db=syntheticDb(),mails=[];
 const api=load('netlify/functions/_lib/registration-email-verification.js',{
 './rate-limit':limiter,'./auth':{getEnv:key=>({APP_SESSION_SECRET:'synthetic-session-secret-at-least-32-chars',RESEND_API_KEY:'synthetic',RESEND_FROM_EMAIL:'from@example.invalid'}[key]||'')}
 },{Date:Clock,fetch:async(url,options)=>{mails.push(JSON.parse(options.body));return {ok:true}}});
 for(let i=1;i<=3;i++)assert.equal((await api.verifyRegistrationEmail(db,{headers:{'x-nf-client-connection-ip':'203.0.113.'+i}},{},'admission@example.invalid')).statusCode,202);
 assert.equal(mails.length,0);assert.equal(db.tokens.length,0);
 now+=61000;
 assert.equal((await api.verifyRegistrationEmail(db,{headers:{'x-nf-client-connection-ip':'203.0.113.204'}},{},'admission@example.invalid')).statusCode,202);
 assert.equal(mails.length,1);assert.equal(db.tokens.length,2);
});
test('registration mail capability is stripped before external resources and forwarded in the form body',()=>{
 const html=read('inscription.html'),script=html.match(/<script>([\s\S]*?)<\/script>/)[1],changes=[];
 const token='x'.repeat(43),window={},location={hash:'#registration-email-link='+token,pathname:'/inscription.html',search:''};
 vm.runInNewContext(script,{window,location,URLSearchParams,history:{replaceState(...args){changes.push(args)}}});
 assert.equal(window.registrationEmailLink,token);assert.equal(changes[0][2],'/inscription.html');
 assert.ok(html.indexOf('history.replaceState')<html.indexOf('<link'));
 assert.match(read('assets/js/inscription.js'),/registration_email_link:window\.registrationEmailLink/);
});
test('DOCX rejects ambiguous end records, inconsistent names and corrupt compressed data',()=>{
 const {validateRecruitmentDocument}=require('../netlify/functions/_lib/recruitment-document');
 const original=Buffer.from(cvDocx().split(',')[1],'base64'),data=b=>'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,'+b.toString('base64');
 const duplicate=Buffer.concat([original,original.subarray(-22)]);
 assert.throws(()=>validateRecruitmentDocument(data(duplicate)),/INVALID_DOCUMENT/);
 const wrongComment=Buffer.from(original);wrongComment.writeUInt16LE(1,wrongComment.length-2);
 assert.throws(()=>validateRecruitmentDocument(data(wrongComment)),/INVALID_DOCUMENT/);
 const wrongName=Buffer.from(original);wrongName[30]^=1;
 assert.throws(()=>validateRecruitmentDocument(data(wrongName)),/INVALID_DOCUMENT/);
 const corrupted=Buffer.from(cvDocx('',true).split(',')[1],'base64');corrupted[60]^=1;
 assert.throws(()=>validateRecruitmentDocument(data(corrupted)),/INVALID_DOCUMENT/);
});
test('legacy Word directory blocks macro projects and embedded objects while ordinary DOC is retained',()=>{
 const api=require('../netlify/functions/_lib/recruitment-document');
 const data=b=>'data:application/msword;base64,'+b.toString('base64');
 assert.equal(api.validateRecruitmentDocument(data(compoundDoc())).extension,'doc');
 for(const name of ['Macros','VBA','_VBA_PROJECT_CUR','PROJECT','ObjectPool','MBD123','Package','\x01Ole10Native']){
  assert.throws(()=>api.validateRecruitmentDocument(data(compoundDoc(name))),/INVALID_DOCUMENT/,name);
 }
 const cycle=compoundDoc();cycle.writeUInt32LE(1,516);
 assert.throws(()=>api.validateRecruitmentDocument(data(cycle)),/INVALID_DOCUMENT/);
 const forged=Buffer.alloc(1536);Buffer.from('d0cf11e0a1b11ae1','hex').copy(forged);Buffer.from('WordDocument','utf16le').copy(forged,600);
 assert.throws(()=>api.validateRecruitmentDocument(data(forged)),/INVALID_DOCUMENT/);
});

test('paid browser forms pause before charging, then submit proof and retain a short-lived retry grant',async()=>{
 const {parseHTML}=require('linkedom');
 for(const installments of [false,true]){
  const {window,document}=parseHTML(read('inscription.html')),calls=[];let charges=0;
  window.location={search:'',protocol:'http:'};
  const replies=[{verification_required:true,challenge_id:'abcdefghijklmnopqrstuvwx'},
   {clientSecret:'synthetic-secret',registration_email_authorization:'synthetic-retry'}];
  const ctx=vm.createContext({window,document,URLSearchParams,URL,console:{log(){},error(){}},alert(){},setTimeout,clearTimeout,
   fetch:async(url,options)=>{calls.push(JSON.parse(options.body));return {ok:true,json:async()=>replies.shift()}}});
  vm.runInContext(read('assets/js/inscription.js'),ctx);
  vm.runInContext(read('assets/js/stripe-installments-payment.js'),ctx);
  const radio=document.querySelector('input[name="pack"]');radio.checked=true;radio.setAttribute('checked','');
  const mandate=document.getElementById('installmentsMandate');mandate.checked=true;
  ctx.syntheticStripe={confirmCardPayment:async()=>{charges++;return {paymentIntent:{id:'pi_synthetic',status:'succeeded'}}}};
  vm.runInContext("stripe=syntheticStripe; getSelectedPurchaseDetails=()=>({amountCents:79900,packId:'tarif-chill-20',packLabel:'Chill',hours:20,transmission:'manual'}); window.getSelectedPurchaseDetails=getSelectedPurchaseDetails; window.getRegistrationDiscoveryData=()=>({}); window.getContractRegistrationDetails=()=>({});",ctx);
  ctx.body=registrationBody;
  const expression=installments?'processStripeInstallmentsPayment(body,{})':'processStripePayment(body,{})';
  assert.equal(await vm.runInContext(expression,ctx),null);
  assert.equal(charges,0);assert.ok(document.getElementById('registrationEmailCode'));
  document.getElementById('registrationEmailCode').value='123456';
  const paid=await vm.runInContext(expression,ctx);
  assert.equal(paid.stripe_payment_intent_id,'pi_synthetic');assert.equal(charges,1);
  assert.equal(calls[1].email_verification.code,'123456');
  assert.equal(window.registrationEmailProofPayload().registration_email_authorization,'synthetic-retry');
 }
});

test('PayPal form confirms mailbox before loading its SDK and reuses the already prepared order',async()=>{
 const {parseHTML}=require('linkedom'),{window,document}=parseHTML(read('inscription.html'));
 const calls=[];let sdk=0,buttonOptions;
 window.location={search:'',protocol:'http:'};
 const replies=[{verification_required:true,challenge_id:'abcdefghijklmnopqrstuvwx'},
  {orderId:'5O190127TN364715T',registration_email_authorization:'paypal-retry'}];
 window.paypal={FUNDING:{PAYLATER:'paylater'},Buttons:options=>{buttonOptions=options;return {isEligible:()=>true,render:async()=>{}}}};
 const append=document.head.appendChild.bind(document.head);
 document.head.appendChild=node=>{sdk++;const result=append(node);queueMicrotask(()=>node.onload());return result};
 const ctx=vm.createContext({window,document,URLSearchParams,URL,console:{log(){},error(){}},alert(){},setTimeout,clearTimeout,
  fetch:async(url,options)=>{
   if(url.endsWith('paypal-config'))return {ok:true,json:async()=>({enabled:true,clientId:'synthetic',mode:'sandbox'})};
   calls.push(JSON.parse(options.body));return {ok:true,json:async()=>replies.shift()};
  }});
 vm.runInContext(read('assets/js/inscription.js'),ctx);
 vm.runInContext(read('assets/js/paypal-registration.js'),ctx);
 window.getRegistrationDiscoveryData=()=>({});window.getContractRegistrationDetails=()=>({});
 const purchase={amountCents:79900,packId:'tarif-chill-20',packLabel:'Chill',hours:20,transmission:'manual'};
 await window.preparePayPalRegistration(registrationBody,{},purchase);
 assert.equal(sdk,0);assert.ok(document.getElementById('registrationEmailCode'));
 document.getElementById('registrationEmailCode').value='123456';
 await window.preparePayPalRegistration(registrationBody,{},purchase);
 assert.equal(sdk,1);assert.equal(calls[1].email_verification.code,'123456');
 window.getSelectedPurchaseDetails=()=>purchase;
 assert.equal(await buttonOptions.createOrder(),'5O190127TN364715T');assert.equal(calls.length,2);
});

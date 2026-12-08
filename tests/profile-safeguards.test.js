const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createRequire} = require('node:module');
const root = path.resolve(__dirname, '..');
function functionSource(file, name) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const index = source.indexOf('function ' + name + '(');
    assert.ok(index >= 0);
    return source.slice(source.slice(index - 6, index) === 'async ' ? index - 6 : index, source.indexOf('\n}', index) + 2);
}
test('answered documents leave the review view; a replacement returns to pending', () => {
    const context = vm.createContext({});
    vm.runInContext(functionSource('assets/js/admin-planning.js', 'isPendingAdminDocument'), context);
    for (const status of ['accepted', 'rejected', ' ACCEPTED ']) assert.equal(context.isPendingAdminDocument({status, name:'file.pdf'}), false);
    assert.equal(context.isPendingAdminDocument({status:'pending', name:'replacement.pdf'}), true);
    assert.equal(context.isPendingAdminDocument({name:'old-unreviewed.pdf'}), true);
    assert.equal(context.isPendingAdminDocument({}), false);
});
test('an old notification cannot resurrect documents resolved in the latest notification', async () => {
    // Latest-row selection now runs in SQL. The live fixture also covers two
    // notifications for one email in verify-supabase-fixes.cjs.
    const sql = fs.readFileSync(path.join(root,'sql/release-20260924-registration-admin-reads.sql'),'utf8');
    const latest = sql.slice(sql.indexOf('SELECT latest.*'),sql.indexOf('LOOP\n        docs'));
    assert.match(latest,/DISTINCT ON \(lower\(trim\(n.user_email\)\)\)/);
    assert.match(latest,/n.created_at DESC, n.id DESC/);
    assert.match(latest,/\) latest WHERE latest.status IN \('approved', 'accepted'\)/);
    assert.doesNotMatch(latest,/WHERE n.status/);
    const {NOTIFICATION_START} = require('../netlify/functions/_lib/notification-start');
    const context = vm.createContext({NOTIFICATION_START});
    vm.runInContext(functionSource('netlify/functions/admin-planning-data.js','loadDocumentReviews'),context);
    const reviews = await context.loadDocumentReviews({async rpc(name,args){
        assert.equal(name,'admin_document_review_queue');assert.equal(args.p_since,NOTIFICATION_START);
        return {data:[{user_email:'b@example.test',pending_count:1}],error:null};
    },from(){throw Error('Must not download historical attachments');}});
    assert.equal(reviews.length,1);
    assert.equal(reviews[0].user_email,'b@example.test');
});
function harness(name, student, checkout = {}) {
    let writes=0;
    const requests=[];
    const query={select(){return this;},ilike(){return this;},maybeSingle:async()=>({data:student}),update(){writes++;throw Error('Unexpected write');}};
    const file=path.join(root,'netlify/functions',name+'.js');
    const nativeRequire=createRequire(file);
    const helperFile=path.join(root,'netlify/functions/_lib/pack-purchase.js');
    const helperRequire=createRequire(helperFile);
    const contractQuery={select(){return this;},eq(){return this;},order(){return this;},async limit(){return {data:[]};}};
    const mocks={
        './_lib/auth':{getSupabaseAdmin:()=>({from:table=>table === 'student_contracts' ? contractQuery : query}),verifySession:()=>({email:'student@example.test'}),getBearerToken:()=>'',assertSessionActive:async()=>{},getEnv:()=> 'test-secret'},
        './_lib/http':{handleOptions:()=>null,parseJsonBody:e=>JSON.parse(e.body),response:(statusCode,data)=>({statusCode,body:JSON.stringify(data)})},
        './_lib/student-requests':{createStudentRequest:async request=>{requests.push(request);return {ticket:{id:'request'},emailSent:false};}},
        './_lib/payment-processing':{sendInvoiceIfNeeded:async()=>{throw Error('Unexpected invoice email');}},
        stripe:class {constructor(){this.checkout={sessions:{retrieve:async()=>checkout,create:async()=>{throw Error('Unexpected checkout');}}};}}
    };
    const helperContext=vm.createContext({module:{exports:{}},require:key=>key==='./student-requests'?mocks['./_lib/student-requests']:helperRequire(key)});
    vm.runInContext(fs.readFileSync(helperFile,'utf8'),helperContext);
    mocks['./_lib/pack-purchase']=helperContext.module.exports;
    const context=vm.createContext({exports:{},console:{error(){}},require:key=>mocks[key]||nativeRequire(key)});
    vm.runInContext(fs.readFileSync(file,'utf8'),context);
    return {run:body=>context.exports.handler({httpMethod:'POST',headers:{origin:'http://localhost:3000'},body:JSON.stringify(body)}),requests,writes:()=>writes};
}
test('an older review request cannot create an approval ticket, change a pack or charge Stripe',async()=>{
    const h=harness('create-pack-upgrade-checkout',{email:'student@example.test',forfait:'boite-auto',lesson_unit_minutes:null,hours_goal:13});
    const result=await h.run({new_pack:'tarif-premium-auto-5',intent:'review'});
    assert.equal(result.statusCode,409);
    const body=JSON.parse(result.body);
    assert.equal(body.error,'PACK_MANUAL_REQUEST_REMOVED');
    assert.match(body.message,/payer le complément ou d’acheter un nouveau forfait/);
    assert.equal(h.requests.length,0);
    assert.equal(h.writes(),0);
});
test('spoofed localhost headers never authorize a simulated production upgrade',async()=>{
    const h=harness('confirm-pack-upgrade',{});
    const result=await h.run({simulateLocal:true,new_pack:'tarif-premium-auto-5'});
    assert.equal(result.statusCode,403);
    assert.equal(h.writes(),0);
});
test('unpaid Stripe session cannot change a pack',async()=>{
    const h=harness('confirm-pack-upgrade',{}, {payment_status:'unpaid',metadata:{source:'pack_upgrade'}});
    const result=await h.run({checkoutSessionId:'cs_test_unpaid'});
    assert.equal(result.statusCode,409);
    assert.equal(h.writes(),0);
});
test('a paid checkout cannot silently convert a legacy hours profile',async()=>{
    const h=harness('confirm-pack-upgrade',{email:'student@example.test',forfait:'tarif-accelere-10',lesson_unit_minutes:120},
        {payment_status:'paid',currency:'eur',amount_total:37900,payment_intent:'pi_confirmed',metadata:{source:'pack_upgrade',customer_email:'student@example.test'}});
    const result=await h.run({checkoutSessionId:'cs_test_paid'});
    assert.equal(result.statusCode,200);
    assert.equal(JSON.parse(result.body).activation_status,'pending_review');
    assert.equal(h.writes(),0);
});

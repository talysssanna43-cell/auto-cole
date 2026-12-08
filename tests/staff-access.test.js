const test=require('node:test'),assert=require('node:assert/strict');
const auth=require('../netlify/functions/_lib/auth');
const policy=require('../netlify/functions/_lib/staff-access');
const staff=require('../netlify/functions/admin-staff')._test;
const marketing=require('../netlify/functions/marketing-registration-data')._test;
const notes=require('../netlify/functions/admin-student-notes')._test;
const {secretaryProfile}=require('../netlify/functions/admin-planning-data')._test;
const page=require('../netlify/functions/admin-page-data')._test;
const {findAccount}=require('../netlify/functions/auth-login')._test;
const result=response=>JSON.parse(response.body);
const event=(method='GET',body,queryStringParameters={})=>({httpMethod:method,headers:{authorization:'Bearer fixture'},queryStringParameters,...(body?{body:JSON.stringify(body)}:{})});
const verifier=role=>(token,allowed)=>{if(!allowed.includes(role))throw Error('FORBIDDEN');return {email:role+'@example.invalid',app_role:role,profile:{id:'staff-1'}};};
const noAccessDb=()=>{throw Error('DB_MUST_NOT_BE_TOUCHED');};
test('staff never inherit global admin permissions; exact planning/contact/support allowlists',()=>{
 for(const role of ['student','marketing','instructor','unknown']){assert.throws(()=>policy.assertPlanningAccess({app_role:role},'booked-slots'),/FORBIDDEN/);assert.throws(()=>policy.assertPageDataAccess({app_role:role},'support','GET'),/FORBIDDEN/);}
 assert.doesNotThrow(()=>policy.assertPlanningAccess({app_role:'secretary'},'booked-slots'));
 for(const type of ['document-reviews','registrations','profitability','anything'])assert.throws(()=>policy.assertPlanningAccess({app_role:'secretary'},type),/FORBIDDEN/);
 assert.doesNotThrow(()=>policy.assertPageDataAccess({app_role:'secretary'},'contact','POST','update'));
 for(const [resource,method,action] of [['support','POST','delete'],['code','GET'],['registrations','GET'],['reviews','GET'],['contact','PATCH','update']])assert.throws(()=>policy.assertPageDataAccess({app_role:'secretary'},resource,method,action),/FORBIDDEN/);
});
test('staff sessions fail when deactivated, replaced or switched to another role',async(t)=>{
 const before=process.env.APP_SESSION_SECRET;process.env.APP_SESSION_SECRET='synthetic-staff-session-key-of-at-least-32-bytes';t.after(()=>{if(before===undefined)delete process.env.APP_SESSION_SECRET;else process.env.APP_SESSION_SECRET=before;});
 const payload=auth.verifySession(auth.signSession({role:'secretary',email:'staff@example.invalid',id:'staff-1'}));
 const db=row=>({from(table){assert.equal(table,'staff_accounts');return {select(){return this;},ilike(){return this;},maybeSingle:async()=>({data:row})};}});
 const row={id:'staff-1',role:'secretary',is_active:true,prenom:'Camille',nom:'Équipe'};
 assert.equal(await auth.assertSessionActive(structuredClone(payload),db(row))?.then(x=>x.app_role),'secretary');
 for(const value of [null,{...row,is_active:false},{...row,role:'marketing'},{...row,id:'another'}])await assert.rejects(auth.assertSessionActive(structuredClone(payload),db(value)),/ACCOUNT_DISABLED/);
 await assert.rejects(auth.assertSessionActive({...payload,app_role:'other'},db(row)),/FORBIDDEN/);
});
test('staff CRUD is admin-only; input cannot create admin roles, stores hashes only',async()=>{
 for(const role of ['secretary','marketing','instructor','student'])assert.equal((await staff.createHandler({verify:verifier(role),getDb:noAccessDb})(event('POST',{}))).statusCode,403);
 const body={prenom:'Prénom',nom:'Nom',email:'TEAM@EXAMPLE.INVALID',telephone:'',role:'secretary',is_active:true,password:'correct-long-password'};
 const data=staff.fields(body,false);assert.equal(data.email,'team@example.invalid');assert.match(data.password_hash,/^scrypt\$/);assert.equal(data.password,undefined);assert.ok(auth.verifyPassword(body.password,data.password_hash));
 assert.throws(()=>staff.fields({...body,role:'admin'},false),/INVALID_STAFF_DATA/);assert.throws(()=>staff.fields({...body,password:'short'},false),/PASSWORD_REQUIRED/);
 const payload={app_role:'secretary',email:body.email,profile:{id:'staff-1'}};process.env.APP_SESSION_SECRET='fixture-secret-that-is-at-least-32-characters-long';const token=auth.signSession({...body,id:'staff-1',role:'secretary'});assert.equal(auth.verifySession(token).app_role,'secretary');assert.throws(()=>auth.verifySession(token,['admin']),/FORBIDDEN/);
});
test('marketing exposes only counts, no PII, money or arbitrary user-provided pack labels',async()=>{
 const rows=[{id:'1',created_at:'2026-11-01T10:00:00Z',pack:'tarif-chill-20',status:'approved',transmission_type:'manual',user_email:'secret@example.invalid',amount_paid:100},
 {id:'2',created_at:'2026-10-02T10:00:00Z',pack:'code',status:'approved'},
 {id:'3',created_at:'2025-11-01T10:00:00Z',pack:'tarif-chill-20',status:'approved'},
 {id:'4',created_at:'2026-11-01T11:00:00Z',pack:'secret@example.invalid',status:'pending'},
 {id:'5',created_at:'2026-11-01T11:00:00Z',pack:'Ajout solde',status:'approved'}];
 const data=marketing.aggregate(rows,2026,'2026-11');assert.equal(data.total,2);assert.equal(data.previous_total,1);assert.equal(data.detail_total,1);assert.equal(data.months[10].count,1);assert.equal(data.details.packs[0].count,1);
 const text=JSON.stringify(data);assert.ok(!text.includes('@'));assert.ok(!text.includes('amount_paid'));assert.ok(!text.includes('user_email'));
 for(const role of ['secretary','student','instructor'])assert.equal((await marketing.createHandler({verify:verifier(role),getDb:noAccessDb})(event())).statusCode,403);
 const db={from(){return {select(fields){assert.equal(fields,'id,created_at,pack,status,transmission_type');return this;},gte(){return this;},lt(){return this;},order(){return this;},range:async()=>({data:rows})};}};
 const response=await marketing.createHandler({verify:verifier('marketing'),getDb:()=>db,active:async()=>{}})(event('GET',null,{year:'2026',month:'2026-11'}));assert.equal(response.statusCode,200);assert.equal(result(response).detail_total,1);
});
test('secretary student profile cannot expose documents, health, financial details, password or actor identity',()=>{
 const details=secretaryProfile({student:{id:1,prenom:'Camille',email:'student@example.invalid',telephone:'0612345678',notes_admin:'Info planning',documents:{id:'PRIVATE'},password_hash:'SECRET',amount_paid:500,medical:'PRIVATE'},notification:{secret:'PRIVATE'},reservations:[{id:'r1',status:'upcoming',payment:'PRIVATE',attendance:{status:'absent',marked_by:'PRIVATE'},slots:{start_at:'2026-11-04',instructor:'Nail',notes:'PRIVATE'}}],cancellations:[]});
 assert.equal(details.student.telephone,'0612345678');assert.equal(details.reservations[0].attendance.status,'absent');assert.ok(!JSON.stringify(details).includes('PRIVATE'));assert.ok(!JSON.stringify(details).includes('SECRET'));
});
test('secretary cannot bypass resource/field controls in admin-page-data',async()=>{
 let reads=0;const db={from(){reads++;throw Error('UNEXPECTED_DB_READ');}};
 const handler=page.createHandler({verify:verifier('secretary'),getDb:()=>db,active:async()=>{}});
 for(const request of [event('GET',null,{resource:'registrations'}),event('POST',{action:'delete',id:'x'},{resource:'support'}),event('POST',{action:'update',id:'x',status:'resolved',refund_amount:100},{resource:'support'})])assert.notEqual((await handler(request)).statusCode,200);
 assert.equal(reads,0);
});
test('notes endpoint accepts only notes with a compare-and-set snapshot, never arbitrary profile changes',async()=>{
 for(const role of ['marketing','instructor','student'])assert.equal((await notes.createHandler({verify:verifier(role),getDb:noAccessDb})(event('POST',{}))).statusCode,403);
 let fields;const db={from(table){assert.equal(table,'users');return {update(value){fields=value;return this;},eq(){return this;},is(){return this;},select(){return this;},maybeSingle:async()=>({data:{id:1,notes_admin:'Nouvelle note'}})};}};
 const handler=notes.createHandler({verify:verifier('secretary'),getDb:()=>db,active:async()=>{}});
 assert.equal((await handler(event('POST',{student_id:1,notes_admin:'Nouvelle note',expected:null}))).statusCode,200);assert.deepEqual(fields,{notes_admin:'Nouvelle note'});
 assert.equal((await handler(event('POST',{student_id:1,notes_admin:'note',expected:null,is_admin:true}))).statusCode,400);
});
test('staff login resolves dedicated roles without falling back to student/instructor when disabled',async()=>{
 let calls=[];const staffRow={id:'staff-1',prenom:'Nom',nom:'Équipe',email:'staff@example.invalid',role:'marketing',password_hash:'scrypt$fixture',is_active:true};
 const db=staff=>({from(table){calls.push(table);return {select(){return this;},ilike(){return this;},maybeSingle:async()=>({data:table==='staff_accounts'?staff:table==='users'?null:null})};}});
 const active=await findAccount(db(staffRow),staffRow.email);assert.equal(active.role,'marketing');assert.equal(active.account_table,'staff_accounts');assert.equal(active.disabled,false);assert.deepEqual(calls,['users','staff_accounts']);
 calls=[];const disabled=await findAccount(db({...staffRow,is_active:false}),staffRow.email);assert.equal(disabled.disabled,true);assert.deepEqual(calls,['users','staff_accounts']);
});
test('staff create retries with the same UUID return one account without resetting credentials',async()=>{
 let stored,insertions=0;const db={from(table){let id;return {select(){return this;},ilike(){return this;},limit:async()=>({data:[]}),eq(key,value){if(key==='id')id=value;return this;},insert(data){insertions++;stored={...data,created_at:'fixture',updated_at:'fixture'};return this;},maybeSingle:async()=>({data:stored&&(!id||stored.id===id)?stored:null})};}};
 const handler=staff.createHandler({verify:verifier('admin'),getDb:()=>db,active:async()=>{}}),body={action:'create',id:'11111111-1111-4111-8111-111111111111',prenom:'Camille',nom:'Équipe',email:'new@example.invalid',role:'secretary',is_active:true,password:'long-secret-password'};
 const created=await handler(event('POST',body));assert.equal(created.statusCode,201);assert.equal(result(created).staff.password_hash,undefined);const hash=stored.password_hash;
 const retried=await handler(event('POST',body));assert.equal(retried.statusCode,200);assert.equal(result(retried).duplicate,true);assert.equal(insertions,1);assert.equal(stored.password_hash,hash);
 assert.equal((await handler(event('POST',{...body,role:'marketing'}))).statusCode,409);
});

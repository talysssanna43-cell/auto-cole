const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {createRequire} = require('node:module');
const {loadPendingReports} = require('../netlify/functions/_lib/pending-lesson-reports');
const {evaluationStudentEmail} = require('../netlify/functions/_lib/evaluation-access');
const {issueUpload} = require('../netlify/functions/_lib/student-document-storage');

const owner = {id:'11111111-1111-4111-8111-111111111111', email:'anne@example.invalid', prenom:'Anne', nom:'Martin', is_active:true};
const retired = {...owner,id:'22222222-2222-4222-8222-222222222222',email:'retired@example.invalid',nom:'Dupont',is_active:false};
const slotId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const reservation = {id:'reservation',email:'student@example.invalid',status:'booked'};
function database(tables) {
    const writes=[];
    return {writes,from(table) {
        const filters=[];let inserted;
        const query={
            select(){return this;}, order(){return this;}, gte(){return this;}, lte(){return this;}, overlaps(){return this;},
            eq(k,v){filters.push(r=>r[k]===v);return this;},
            ilike(k,v){filters.push(r=>String(r[k]||'').toLowerCase()===v.toLowerCase());return this;},
            in(k,vs){filters.push(r=>vs.includes(r[k]));return this;},
            or(value){const id=/instructor_id\.eq\.([^,]+)/.exec(value)?.[1];if(id)filters.push(r=>r.instructor_id===id||r.instructor_id==null);return this;},
            insert(row){inserted=row;writes.push({table,row});return this;},
            rows(){return (tables[table]||[]).filter(r=>filters.every(f=>f(r)));},
            limit(){return this;},
            async range(a,b){return {data:this.rows().slice(a,b+1)};},
            async maybeSingle(){return {data:this.rows()[0]||null};},
            async single(){return {data:{id:'new',...inserted}};},
            then(resolve,reject){return Promise.resolve({data:this.rows()}).then(resolve,reject);}
        };return query;
    }};
}
function endpoint(name,db,extra='') {
    const file=require.resolve('../netlify/functions/'+name),realRequire=createRequire(file),output={};
    vm.runInNewContext(fs.readFileSync(file,'utf8')+extra,{exports:output,Buffer,Date,console:{error(){}},require(name){
        if(name==='./_lib/auth')return {getSupabaseAdmin:()=>db,getBearerToken:()=>'',verifySession:()=>({app_role:'instructor',email:owner.email,profile:{instructor_name:'Stale',instructor_id:retired.id}}),assertSessionActive:async session=>session};
        return realRequire(name);
    }});return output;
}
function lesson(id=owner.id,label='Anne') {return {id:slotId,instructor_id:id,instructor:label,reservations:[reservation]};}

test('lesson detail enforces immutable owner and denies ambiguous retired namesakes',async()=>{
    for(const slot of [lesson()]){
        const db=database({instructors:[owner,retired],slots:[slot]});
        assert.equal((await endpoint('instructor-lesson-report',db,'\nexports.loadLesson=loadLesson;').loadLesson(db,slotId,owner)).slot.id,slotId);
    }
    for(const slot of [lesson(retired.id),lesson(null),lesson(null,' ANNE ')]){
        const db=database({instructors:[owner,retired],slots:[slot]});
        await assert.rejects(endpoint('instructor-lesson-report',db,'\nexports.loadLesson=loadLesson;').loadLesson(db,slotId,owner),/LESSON_NOT_FOUND/);
        for(const [method,query] of [['GET',{}],['GET',{summary:'1'}],['POST',{}]]){
            const result=await endpoint('instructor-lesson-report',db).handler({httpMethod:method,headers:{},queryStringParameters:{slot_id:slotId,...query},body:JSON.stringify({slot_id:slotId})});
            assert.equal(result.statusCode,404);assert.equal(db.writes.length,0);
        }
    }
    for(const slot of [lesson(owner.id,'Old name'),lesson(owner.id,'')]){
        const db=database({instructors:[owner,retired],slots:[slot]});
        assert.equal((await endpoint('instructor-lesson-report',db,'\nexports.loadLesson=loadLesson;').loadLesson(db,slotId,owner)).slot.id,slotId);
    }
    const db=database({slots:[lesson(null)]});
    assert.equal((await endpoint('instructor-lesson-report',db,'\nexports.loadLesson=loadLesson;').loadLesson(db,slotId,null)).slot.id,slotId);
});

test('ambiguous legacy evaluation never authorizes matching cancelled or foreign slot identities',async()=>{
    const session={app_role:'instructor',email:owner.email},query={slot_id:slotId,student:reservation.email};
    for(const slot of [lesson(retired.id),{...lesson(),reservations:[{...reservation,status:'cancelled'}]}]){
        await assert.rejects(evaluationStudentEmail(database({instructors:[owner],slots:[slot]}),session,query),/FORBIDDEN/);
    }
});

test('pending reports paginate before filtering and expose only assigned lessons',async()=>{
    const slots=[...Array.from({length:200},(_,i)=>({...lesson(null),id:'ambiguous-'+i})),
        {...lesson(retired.id),id:'foreign'}, {...lesson(owner.id,'Renamed'),id:'own'}];
    const db=database({instructors:[owner,retired],slots});
    const rows=await loadPendingReports(db,owner);
    assert.deepEqual(rows.map(r=>r.slotId),['own']);
});

test('evaluation legacy labels include inactive owners in ambiguity checks',async()=>{
    const session={app_role:'instructor',email:owner.email},query={slot_id:slotId,student:reservation.email};
    const db=database({instructors:[owner,retired],slots:[lesson(null)]});
    await assert.rejects(evaluationStudentEmail(db,session,query),/FORBIDDEN/);
    assert.equal(await evaluationStudentEmail(database({instructors:[owner,retired],slots:[lesson(owner.id,'Old')]}),session,query),reservation.email);
    assert.equal(await evaluationStudentEmail(database({instructors:[owner],slots:[lesson(null,' ANNE ')]}),session,query),reservation.email);
});

test('expense API isolates same-name receipts and ignores submitted or stale ownership',async()=>{
    const own={id:'own',instructor_id:owner.id,instructor_name:'Old'},other={id:'other',instructor_id:retired.id,instructor_name:'Stale'},legacy={id:'legacy',instructor_name:'Stale'};
    const db=database({instructors:[owner,retired],expenses:[own,other,legacy]});
    const api=endpoint('instructor-expenses',db);
    const result=await api.handler({httpMethod:'GET',headers:{}});
    assert.equal(result.statusCode,200);assert.deepEqual(JSON.parse(result.body).expenses.map(r=>r.id),['own']);
    const saved=await api.handler({httpMethod:'POST',headers:{},body:JSON.stringify({kind:'fuel',plate:'TEST',amount:20,date:'2026-12-10',instructor_id:retired.id,instructor_name:'Forged'})});
    assert.equal(saved.statusCode,200);assert.equal(db.writes[0].row.instructor_id,owner.id);assert.equal(db.writes[0].row.instructor_name,owner.prenom);
});

test('missing expense ownership storage returns unavailable without a name fallback',async()=>{
    const db=database({instructors:[owner]}),from=db.from.bind(db);let expenseQueries=0;
    db.from=table=>{const q=from(table);if(table==='expenses'){
        expenseQueries++;q.then=(resolve,reject)=>Promise.resolve({error:{code:'42703',message:'column expenses.instructor_id does not exist'}}).then(resolve,reject);
    }return q;};
    const result=await endpoint('instructor-expenses',db).handler({httpMethod:'GET',headers:{}});
    assert.equal(result.statusCode,503);assert.equal(JSON.parse(result.body).error,'INSTRUCTOR_EXPENSE_MIGRATION_REQUIRED');
    assert.equal(expenseQueries,1);assert.equal(db.writes.length,0);
});

test('upload allowance is durable and consumed before even a one-byte upload can be signed',async()=>{
    const calls=[];
    const db={async rpc(name,args){calls.push({name,args});return {data:false};},storage:{from(){return {async createSignedUploadUrl(){calls.push('sign');return {data:{signedUrl:'https://example.invalid'}};}};}}};
    await assert.rejects(issueUpload(db,{userId:42,email:reservation.email,key:'pieceIdentite',type:'application/pdf',size:1},{secret:'synthetic-secret-at-least-thirty-two-characters'}),/DOCUMENT_UPLOAD_QUOTA_EXCEEDED/);
    assert.equal(calls.length,1);assert.equal(calls[0].name,'reserve_student_document_upload');
});

module.exports={database,endpoint,owner,retired,lesson,slotId,reservation};

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { parseHTML } = require('linkedom');
const { instructorStudentView } = require('../netlify/functions/_lib/instructor-student-privacy');
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');

test('instructor projection strips stored phones and embedded exam contacts without changing IDs or source records', () => {
    const id='01234567-8901-4123-8123-012345678901';
    const record={id,slot_id:id,email:'0612345678@example.invalid',phone:'0612345678',
        reservations:[{id,telephone:'06 12 34 56 78',parent_phone:'+33 6 12 34 56 78'}],
        notes:'PERMIS_JSON::'+JSON.stringify({location:'Centre · 04/11/2026',examDate:'2026-11-04',candidates:[
            {name:'Camille',phone:'06 12 34 56 78',email:'camille@example.invalid',transmission:'BA'}]})};
    const before=JSON.stringify(record), safe=instructorStudentView(record);
    assert.equal(safe.id,id);assert.equal(safe.slot_id,id);assert.equal(safe.email,record.email);
    assert.equal(safe.phone,undefined);assert.equal(safe.reservations[0].telephone,undefined);
    assert.equal(safe.reservations[0].parent_phone,undefined);
    const exam=JSON.parse(safe.notes.slice('PERMIS_JSON::'.length));
    assert.equal(exam.candidates[0].phone,undefined);assert.equal(exam.candidates[0].name,'Camille');
    assert.equal(exam.examDate,'2026-11-04');assert.equal(JSON.stringify(record),before);
    for(const raw of ['PERMIS - Marseille | Elève: Camille | Tel: 06 12 34 56 78',
        'Rappel +33 (0)6 12 34 56 78', 'Appeler +44 7700 900123', 'Rappel 0033 6 12 34 56 78']) {
        const redacted=instructorStudentView({notes:raw}).notes;
        assert.doesNotMatch(redacted,/06 12 34 56 78|7700 900123|0033 6 12/);
    }
});

function endpoint(name,role='instructor') {
    const file=path.join(__dirname,'../netlify/functions/',name+'.js'), originalRequire=createRequire(file);
    const queries=[],raw={id:'01234567-8901-4123-8123-012345678901',status:'booked',instructor:'Nail',instructor_id:'teacher',
        start_at:'2030-01-07T09:00:00Z',end_at:'2030-01-07T09:45:00Z',
        notes:'PERMIS_JSON::'+JSON.stringify({candidates:[{name:'Camille',phone:'0612345678'}]}),
        reservations:[{id:'01234567-8901-4123-8123-012345678902',email:'student@example.invalid',status:'booked',first_name:'Camille',last_name:'Test',phone:'0612345678'}]};
    const data=table=>table==='slots'?[raw]:table==='messages'?[{id:'message',content:'Rappeler au 06 12 34 56 78',reservations:{phone:'0612345678'}}]
        :table==='cancellations'?[{reason:'Contact 0612345678',reservations:{phone:'0612345678'}}]
        :table==='users'?[{email:'student@example.invalid',prenom:'Camille',nom:'Test',telephone:'0612345678'}]:[];
    const db={from(table){const query={table};queries.push(query);const chain={
        select(fields){query.fields=fields;return this;},ilike(){return this;},in(){return this;},gte(){return this;},lte(){return this;},order(){return this;},or(){return this;},limit(){return this;},
        async maybeSingle(){return {data:{id:'teacher',prenom:'Nail',nom:'Test',is_active:true},error:null};},
        async range(){return {data:data(table),error:null};},then(resolve,reject){return Promise.resolve({data:data(table),error:null}).then(resolve,reject);}
    };return chain;}};
    const context=vm.createContext({exports:{},console:{error(){}},Date,require(id){
        if(id==='./_lib/auth')return{getBearerToken:()=>'',verifySession:()=>({email:'teacher@example.invalid',app_role:role}),getSupabaseAdmin:()=>db,assertSessionActive:async()=>{}};
        if(id==='./_lib/lesson-attendance')return{annotateLessonAttendance:async(_db,rows)=>rows};
        if(id==='./_lib/instructor-student-access')return{instructorStudentAccess:async()=>({emails:['student@example.invalid'],instructor:'Nail'})};
        if(id==='./_lib/instructor-identity')return{trustedInstructorLabels:async()=>['Nail','Nail Test']};
        return originalRequire(id);
    }});
    vm.runInContext(fs.readFileSync(file,'utf8'),context);
    return {queries,raw,get:async params=>JSON.parse((await context.exports.handler({httpMethod:'GET',queryStringParameters:params})).body)};
}

test('planning restores the booked student contact while keeping private notes and other records redacted',async()=>{
    const f=endpoint('instructor-planning-data');const before=JSON.stringify(f.raw);
    const planning=await f.get({start:'2030-01-07',end:'2030-01-13'});
    assert.equal(planning.slots[0].id,f.raw.id);assert.equal(planning.slots[0].reservations[0].phone,undefined);
    assert.equal(planning.slots[0].reservations[0].telephone,'0612345678');
    assert.doesNotMatch(planning.slots[0].notes,/0612345678/);
    for(const type of ['messages','cancellations'])assert.doesNotMatch(JSON.stringify(await f.get({type})),/0612345678|06 12 34 56 78/);
    assert.equal(JSON.stringify(f.raw),before);
    assert.equal(f.queries.some(q=>/\bphone\b/.test(q.fields)),true);
});

test('student search keeps admin contact access while excluding phone from instructor responses and queries',async()=>{
    const instructor=endpoint('search-students');const result=await instructor.get({q:'Camille'});
    assert.equal(result.students[0].telephone,undefined);
    assert.equal(instructor.queries.some(q=>/telephone/.test(q.fields)),false);
    const admin=endpoint('search-students','admin');assert.equal((await admin.get({q:'Camille'})).students[0].telephone,'0612345678');
});

test('instructor profile displays a safe callable student phone without mounting chat',()=>{
    const source=read('assets/js/espace-moniteur.js');
    const {document}=parseHTML('<html><body><div id="studentModal"><div id="studentDetails"></div></div></body></html>');
    const mounts=[],destroyed=[];const context=vm.createContext({document,Date,window:{evaluationProfile:{mount(){}},instructorStudentMessaging:{destroy(){destroyed.push(true);}},BreteuilLessonMessaging:{mount(container,options){mounts.push({container,options});return{destroy(){}};}}}});
    vm.runInContext(source.slice(source.indexOf('function escapeHtml('),source.indexOf("const PERMIS_NOTES_PREFIX")),context);
    vm.runInContext(source.slice(source.indexOf('window.showStudent ='),source.indexOf('// ── Init')),context);
    context.window.showStudent({email:'student@example.invalid',prenom:'Camille',telephone:'0612345678'});
    assert.equal(document.querySelector('a[href^="tel:"]').getAttribute('href'),'tel:0612345678');
    assert.match(document.getElementById('studentDetails').textContent,/0612345678/);
    assert.equal(mounts.length,0);assert.equal(destroyed.length,0);
    context.window.showStudent({email:'student@example.invalid',prenom:'Camille',telephone:'06 12 34 56 78<img src=x>'});
    assert.equal(document.querySelector('#studentDetails img'),null);
    assert.equal(document.querySelector('a[href^="tel:"]').getAttribute('href'),'tel:0612345678');
    assert.doesNotMatch(source,/\.from\('slots'\)/,'private notes must not bypass the filtered instructor endpoint');
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createRequire} = require('node:module');
const {parseHTML} = require('linkedom');
const root = path.resolve(__dirname,'..');
const read = file => fs.readFileSync(path.join(root,file),'utf8');

function instructorHandler({disabled=false,unauthorized=false,inboxError=false}={}) {
    const calls=[];
    const db={from(table) {
        calls.push(table);
        return {select(){return this;},ilike(){return this;},gte(){return this;},lte(){return this;},order(){return this;},
            in(column,values){if(column==='instructor')assert.deepEqual(Array.from(values),['Audit','Audit Test']);return this;},
            maybeSingle:async()=>({data:{id:'own',prenom:'Audit',nom:'Test',is_active:!disabled},error:null}),
            limit:async()=>({data:table==='instructors'?[{id:'own',prenom:'Audit',nom:'Test'}]:[{id:'message'}],error:inboxError&&table!=='instructors'?{message:'timeout'}:null}),
            range:async()=>({data:table==='slots' ? [
                {id:'own-slot',instructor_id:'own',status:'indisponible'},
                {id:'namesake-slot',instructor_id:'different',status:'indisponible'},
                {id:'legacy-own-slot',instructor_id:null,instructor:'Audit',status:'indisponible'}
            ] : [],error:null})};
    }};
    const file=path.join(root,'netlify/functions/instructor-planning-data.js');const original=createRequire(file);
    const ctx=vm.createContext({exports:{},console:{error(){}},require(id){
        if(id==='./_lib/auth')return {verifySession(_t,roles){assert.deepEqual(Array.from(roles),['instructor']);if(unauthorized)throw new Error('AUTH_REQUIRED');return {email:'audit@example.invalid'};},getBearerToken:()=>'',getSupabaseAdmin:()=>db,assertSessionActive:async()=>{}};
        return original(id);
    }});
    vm.runInContext(read('netlify/functions/instructor-planning-data.js'),ctx);
    return {calls,async get(params={}){const r=await ctx.exports.handler({httpMethod:'GET',headers:{},queryStringParameters:params});return {status:r.statusCode,...JSON.parse(r.body)};}};
}

test('instructor cannot widen scope using an arbitrary name, including on a nonempty planning',async()=>{
    const f=instructorHandler();const r=await f.get({instructor:'Other'});
    assert.equal(r.status,403);assert.equal(r.error,'FORBIDDEN');assert.deepEqual(f.calls,['instructors']);
});
test('own first and full names work while a different instructor ID is excluded',async()=>{
    for(const instructor of [undefined,'Audit','Audit Test']) {
        const r=await instructorHandler().get({instructor});assert.equal(r.status,200);
        assert.deepEqual(r.slots.map(s=>s.id),['own-slot','legacy-own-slot']);
    }
});
test('messages and cancellations use the authenticated identity and errors are not empty results',async()=>{
    for(const type of ['messages','cancellations']) {
        const r=await instructorHandler().get({type});assert.equal(r.status,200);assert.equal(r[type].length,1);
        const failed=await instructorHandler({inboxError:true}).get({type});assert.equal(failed.status,500);assert.equal(failed.ok,false);
        assert.equal((await instructorHandler().get({type,instructor:'Other'})).status,403);
    }
});
test('disabled and unauthorized instructors cannot query the inbox',async()=>{
    for(const options of [{disabled:true},{unauthorized:true}]) {
        const f=instructorHandler(options);assert.ok([401,403].includes((await f.get({type:'messages'})).status));assert.ok(!f.calls.includes('messages'));
    }
});

test('AAC and supervised links retain their exact pack after Netlify rewrites HTML extensions',()=>{
    const source=read('tarifs.html');
    const start=source.indexOf('const fixedPacks =');const end=source.indexOf('const requestedParams =',start);
    const titleSource=source.slice(source.indexOf('function inscriptionPackTitle('),source.indexOf('function buildInscriptionUrl('));
    for(const prefix of ['inscription.html','/inscription']) {
        const {document}=parseHTML(`<html><body><div id="aac-manual"><a href="${prefix}?pack=aac">AAC</a><a href="${prefix}?pack=supervisee">SUP</a></div><div id="aac-auto"><div class="pricing-card"><div class="card-header"><h3>Conduite<br>boîte automatique</h3></div><a href="${prefix}?pack=aac">AAC</a></div><a href="${prefix}?pack=supervisee">SUP</a></div><a id="untouched" href="/contact?pack=aac">Contact</a></body></html>`);
        vm.runInNewContext(titleSource+source.slice(start,end),{document,URL,URLSearchParams,window:{location:{href:'https://example.test/tarifs'}}});
        for(const [scope,pack,hours,price] of [['aac-manual','tarif-aac-20','20','889'],['aac-auto','tarif-aac-auto-13','13','639']]) {
            const links=[...document.querySelectorAll(`#${scope} a`)];
            for(const [index,link] of links.entries()) {
                const params=new URL(link.href,'https://example.test').searchParams;
                assert.equal(params.get('pack'),index?pack.replace('aac','supervisee'):pack);assert.equal(params.get('hours'),hours);assert.equal(params.get('price'),price);
                if(scope === 'aac-auto' && index === 0) assert.equal(params.get('label'),'Conduite boîte automatique');
            }
        }
        assert.equal(document.getElementById('untouched').getAttribute('href'),'/contact?pack=aac');
    }
});

test('document action loads upload controls without relying on hashchange or legacy tabs',async()=>{
    const {document,CustomEvent}=parseHTML('<html><body class="student-journey-app"><main class="student-dashboard"><div class="tab-content active" id="sessionsTab"></div><div class="tab-content" id="documentsTab"><div id="studentDocumentsList">Chargement</div></div></main></body></html>');
    const calls=[];
    const context={document,CustomEvent,console,URL,Map,Set,setTimeout(){},localStorage:{getItem:()=>null},location:{hash:''},history:{replaceState(){}},
        fetch:async url=>{calls.push(url);return {ok:true,json:async()=>({ok:true,expected:['pieceIdentite'],documents:{}})};}};
    context.window=context;context.addEventListener=()=>{};context.scrollTo=()=>{};context.authSession={getToken:()=> 'test-token'};
    vm.createContext(context);
    vm.runInContext(read('assets/js/student-profile-upgrade.js'),context);
    vm.runInContext(read('assets/js/student-journey.js'),context);
    context.studentJourney.showExistingTab('documents');
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,['/.netlify/functions/student-documents']);
    assert.ok(document.getElementById('documentsTab').classList.contains('active'));
    assert.ok(!document.getElementById('sessionsTab').classList.contains('active'));
    assert.equal(document.querySelectorAll('input[type=file]').length,1);
    assert.equal(document.getElementById('studentDocumentsSubmit').textContent,'Valider et envoyer le dossier');
    assert.equal(document.getElementById('studentDocumentsSubmit').disabled,false,'incomplete dossiers keep a visible validation button to explain the missing pieces');
});

test('student labels distinguish code-only and Young from manual and automatic driving',()=>{
    const source=read('assets/js/student-journey.js');
    const part=source.slice(source.indexOf('function packLabel('),source.indexOf('function courseWord'));
    const ctx={};vm.createContext(ctx);vm.runInContext(part,ctx);
    assert.equal(ctx.packLabel({forfait:'code'}),'Code seulement');assert.equal(ctx.packLabel({forfait:'am'}),'Permis Young');
    assert.match(ctx.packLabel({forfait:'tarif-chill-20',transmission_type:'manual'}),/manuelle/);
    assert.match(ctx.packLabel({forfait:'tarif-chill-auto-13',transmission_type:'auto'}),/automatique/);
});

test('the learner sees a single shared lesson report with each assessment and keeps later individual edits visible', () => {
    const { document } = parseHTML('<html><body><section data-sj-panel="skills"></section><section data-sj-panel="overview"></section></body></html>');
    const context = { document, console, setTimeout() {} };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(read('assets/js/student-journey.js').replace('window.studentJourney = {', 'window.studentReportPreview = { renderSkills, renderOverview }; window.studentJourney = {'), context);
    const group = { consecutive_group_id: 'group-one', instructor_name: 'Mia', summary: 'Résumé commun', strengths: 'Progression', next_objective: 'Objectif commun' };
    const reports = [
        { ...group, course_number: 8, lesson_date: '2026-11-29T08:45:00Z', competencies: { c1_4: 1 },
            objective_assessments: [{ title: 'Stationnement <angle>', level: 1 }] },
        { ...group, course_number: 7, lesson_date: '2026-11-29T08:00:00Z', competencies: { c1_1: 3 },
            objective_assessments: [{ title: 'Contrôles', level: 3 }] },
        { course_number: 6, lesson_date: '2026-11-28T08:00:00Z', summary: 'Cours distinct', objective_assessments: [] }
    ];
    const initial = structuredClone(reports);
    const data = { reports, pedagogical: { completedLessons: 8 }, pending_reports: [{ lesson_date: '2026-11-28' }] };
    context.studentReportPreview.renderSkills(data);
    context.studentReportPreview.renderOverview(data);
    const cards = document.querySelectorAll('.sj-report');
    assert.equal(cards.length, 2);
    assert.match(cards[0].querySelector('h2').textContent, /Cours 7, 8 · Mia/);
    assert.equal(cards[0].textContent.match(/Résumé commun/g).length, 1);
    assert.equal(cards[0].textContent.match(/Objectif commun/g).length, 1);
    assert.match(cards[0].textContent, /Cours 7.*Contrôles Acquis.*Cours 8.*Stationnement <angle> En cours d’acquisition/);
    assert.match(document.querySelector('[data-sj-panel="overview"]').innerHTML, /2 objectifs évalués par le moniteur/);
    assert.deepEqual(reports, initial);

    reports[0].next_objective = 'Objectif modifié après le bilan';
    context.studentReportPreview.renderSkills(data);
    const revised = document.querySelectorAll('.sj-report');
    assert.equal(revised.length, 3);
    assert.match(revised[0].textContent, /Objectif modifié après le bilan/);
    assert.match(revised[1].textContent, /Objectif commun/);
});

test('starting training does not mark missing administrative documents as complete',()=>{
    const source=read('assets/js/student-journey.js');const part=source.slice(source.indexOf('function journeySteps('),source.indexOf('function latestReportCard'));
    const ctx={};vm.createContext(ctx);vm.runInContext(part,ctx);
    for(const complete of [true,false]) {
        const {document}=parseHTML(ctx.journeySteps(3,complete));const dossier=document.querySelectorAll('li')[1];
        assert.equal(dossier.classList.contains('done'),complete);assert.equal(dossier.querySelector('small').textContent,complete?'Terminée':'À compléter');
        assert.ok(document.querySelectorAll('li')[2].classList.contains('current'));
    }
});

test('free registration confirmation never asserts a payment and technical preview has no missing script',()=>{
    assert.doesNotMatch(read('inscription-success.html'),/paiement est confirmé/i);
    const page=read('apercu-videos-livret.html');
    for(const match of page.matchAll(/<script[^>]+src="(assets\/[^"?]+)/g))assert.ok(fs.existsSync(path.join(root,match[1])),match[1]);
});

test('profile placement reuses the main planning, keeps the student selected and can be cancelled',async()=>{
    const source=read('assets/js/admin-planning.js');
    const part=source.slice(source.indexOf('window.clearPlanningStudent ='),source.indexOf('window.switchInstructorTab ='));
    for(const unit of [45,120]) {
        const {document}=parseHTML('<html><body><div id="instructorSegment"><button data-instructor="Daho"></button><button data-instructor="Eric"></button><button data-instructor="Nail"></button></div><div id="planningGrid"></div></body></html>');
        const create=document.createElement.bind(document);document.createElement=(tag)=>{const e=create(tag);e.scrollIntoView=()=>{};return e;};
        const calls=[];const student={email:'audit@example.invalid',prenom:'AUDIT',nom:'TEST',lesson_unit_minutes:unit};
        const context={document,state:{instructor:'Daho'},console,
            fetchAdminPlanningData:async params=>{calls.push(params);return {student};},
            normalizeInstructor:x=>x,isCourseBasedStudent:s=>s.lesson_unit_minutes===45,
            isStudentCompatibleWithInstructor:(s,n)=>(s.lesson_unit_minutes===45)===(n==='Eric'),
            startOfWeek:x=>x,saveState:()=>{},closeStudentDetails:()=>calls.push('close'),
            studentUnitLabel:s=>s.lesson_unit_minutes===45?'cours':'heures',refreshPlanning:async()=>calls.push('refresh'),alert:message=>calls.push({error:message})};
        context.window=context;vm.createContext(context);vm.runInContext(part,context);
        await context.showSlotSelectionForStudent(student.email);
        assert.equal(context.state.instructor,unit===45?'Eric':'Daho');assert.equal(context.planningStudentToPlace,student);
        assert.equal(calls[0].type,'student-details');assert.equal(calls[0].purpose,'booking');
        assert.ok(calls.includes('refresh'));assert.match(document.getElementById('planningStudentToPlace').textContent,/AUDIT TEST/);
        document.querySelector('[aria-label="Annuler le placement"]').click();
        assert.equal(context.planningStudentToPlace,null);assert.equal(document.getElementById('planningStudentToPlace'),null);
    }
    assert.doesNotMatch(part,/supabaseClient|from\('slots'\)/);
});

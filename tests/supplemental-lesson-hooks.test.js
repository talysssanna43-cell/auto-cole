const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const reservationId = '22222222-2222-4222-8222-222222222222';
const slotId = '11111111-1111-4111-8111-111111111111';
const currentTime = '2026-10-28T12:00:00Z';
const user = { forfait:'tarif-chill-20', lesson_unit_minutes:45, transmission_type:'manual', active_lesson_contract_id:null };
const fixedDate = class extends Date {
    constructor(...args) { super(...(args.length ? args : [currentTime])); }
    static now() { return new Date(currentTime).getTime(); }
};

function booking(options = {}) {
    const file = path.resolve(__dirname, '../netlify/functions/_lib/booking-rpc.js');
    const originalRequire = createRequire(file), calls = [];
    let committed = false;
    const db = { rpc:async(name) => {
        assert.equal(name, 'book_lesson_with_weekly_limit');
        calls.push('book');
        if (options.conflict) return { data:{ok:false,error:'STUDENT_TIME_CONFLICT'} };
        committed = true;
        return { data:{ok:true,reservation_id:reservationId,slot_id:slotId} };
    } };
    const role = options.admin ? 'admin' : 'student';
    const module = { exports:{} };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), { module, Date:fixedDate, console:{error(){}}, require(id) {
        if (id === './auth') return {
            getSupabaseAdmin:()=>db, getBearerToken:()=>'',
            verifySession() { if(options.unauthorized) throw new Error('AUTH_REQUIRED'); return {email:'student@example.invalid'}; },
            assertSessionActive:async()=>calls.push('auth')
        };
        if (id === './first-booking-evaluation') return { firstBookingEvaluationStatus:async()=>({blocked:false}) };
        if (id === './student-contract-gate') return { studentContractBookingStatus:async()=>({blocked:false}), contractGateMessage:()=>'' };
        if (id === './instructor-profile-columns') return { withInstructorColumns:async()=>[] };
        if (id === './planning-vehicles') return {
            readPlanningVehicles:async()=>[{id:'c3-1',transmission:'manual'}], vehicleAvailableForRange:()=>true,
            planningVehicleId:value=>value, LEGACY_VEHICLES:[]
        };
        if (id === './supplemental-lesson-integration') return { refreshSupplementalPlan:async(received, email)=>{
            assert.equal(received,db); assert.equal(email,'student@example.invalid');
            assert.equal(committed,true,'preparation starts after the atomic booking commits');
            calls.push('plan');
            if(options.throwPlan) throw new Error('PLAN_OFFLINE');
            return {entries:[],storage_ready:options.storageReady !== false,persisted:options.persisted !== false};
        } };
        return originalRequire(id);
    } });
    return { calls, async call() {
        const result = await module.exports.makeBookHandler(role)({httpMethod:'POST',headers:{},body:JSON.stringify({
            instructor:'Marc',email:'student@example.invalid',vehicle_id:'c3-1',transmission_type:'manual',
            start_at:'2030-07-01T12:05:00Z',end_at:'2030-07-01T12:50:00Z'
        })});
        return {status:result.statusCode,...JSON.parse(result.body)};
    } };
}

function report(options = {}) {
    const file = path.resolve(__dirname, '../netlify/functions/instructor-lesson-report.js');
    const originalRequire = createRequire(file), calls = [], writes = [], reports = options.reports || [];
    const startAt = options.startAt || (options.future ? '2026-11-03T09:00:00Z' : '2026-10-27T09:00:00Z');
    const endAt = options.endAt || (options.future ? '2026-11-03T09:45:00Z' : '2026-10-27T09:45:00Z');
    const defaultEntries = [{reservationId,slotId,unitIndex:1,startAt,endAt,objectiveId:'c2_7',status:'assigned',source:'automatic'}];
    const db = { from(table) {
        let operation='read', payload;
        const q = {
            select(){return this;},ilike(){return this;},in(){return this;},eq(){return this;},order(){return this;},
            limit(){return this;},range(){return this;},single(){return this;},maybeSingle(){return this;},
            insert(value){operation='insert';payload=value;return this;},update(value){operation='update';payload=value;return this;},
            then(resolve,reject){ return Promise.resolve().then(()=>{
                calls.push(`${table}:${operation}`);
                if(operation !== 'read') {
                    assert.equal(table,'lesson_reports','hooks do not mutate booking or balance records');
                    if(options.writeError)return {error:{message:options.writeError,code:'P0001'}};
                    writes.push(payload);
                    const saved={id:'report-1',...payload,updated_at:options.persistWrites ? `new-version-${writes.length}` : 'new-version'};
                    if(options.persistWrites) {
                        const index=reports.findIndex(report=>report.reservation_id===payload.reservation_id);
                        if(index<0)reports.push(saved);else reports[index]=saved;
                    }
                    return {data:saved};
                }
                if(table==='instructors')return {data:{id:'teacher',prenom:'Nail',nom:'Test',email:'teacher@example.invalid',is_active:true}};
                if(table==='slots')return {data:options.wrongInstructor ? null : {id:slotId,instructor_id:'teacher',start_at:startAt,end_at:endAt,instructor:'Nail',reservations:[{id:reservationId,email:'student@example.invalid',status:'upcoming',lesson_contract_id:null}]}};
                if(table==='users')return {data:{...user,...options.user}};
                if(table==='reservations')return {data:[{id:reservationId,status:'upcoming',lesson_contract_id:null,slots:{start_at:startAt,end_at:endAt}}]};
                if(table==='lesson_reports')return {data:reports};
                if(table==='lesson_attendance')return {data:[]};
                throw new Error(`Unexpected ${table}`);
            }).then(resolve,reject); }
        };
        return q;
    } };
    const exports = {};
    let refreshCount=0;
    const ReportDate=class extends Date {
        constructor(...args){super(...(args.length ? args : [options.now || currentTime]));}
        static now(){return new Date(options.now || currentTime).getTime();}
    };
    vm.runInNewContext(fs.readFileSync(file,'utf8'), {exports,Date:ReportDate,console:{error(){}},require(id){
        if(id==='./_lib/auth')return {
            getSupabaseAdmin:()=>db,getBearerToken:()=>'',
            verifySession(_, roles){
                assert.deepEqual(Array.from(roles), ['instructor', 'admin']);
                if(options.unauthorized)throw new Error('FORBIDDEN');
                return options.admin ? {email:'admin@example.invalid',app_role:'admin'} : {email:'teacher@example.invalid',app_role:'instructor'};
            },
            assertSessionActive:async(session)=>{calls.push('auth');return session;}
        };
        if(id==='./_lib/pack-finish')return { getPackFinishContext:async()=>({eligible:false}),migrationMissing:()=>false };
        if(id==='./exam-requests')return {_private:{createRequest:async()=>{throw new Error('Unexpected exam request');}}};
        if(id==='./_lib/supplemental-lesson-integration')return {
            refreshSupplementalPlan:async(received,email)=>{
                assert.equal(received,db);assert.equal(email,'student@example.invalid');
                assert.ok(calls.includes('auth'));assert.ok(calls.includes('slots:read'));
                calls.push('plan');refreshCount++;
                if(options.throwPlan || (options.throwAfterWrite && writes.length))throw new Error('PLAN_OFFLINE');
                return {entries:options.entries || defaultEntries,nonAcquiredObjectives:options.nonAcquired || [{id:'c2_7'},{id:'c1_4'},{id:'c1_5'}],unassessedObjectives:options.unassessed || [],persisted:options.persisted !== false,storage_ready:options.storageReady !== false};
            },
            attachSupplementalPlan:(plan,result)=>{plan.supplementalSchedule=result.entries;plan.supplementalPlanPersisted=result.persisted;return plan;}
        };
        return originalRequire(id);
    } });
    return {calls,writes,advance(value){options.now=value;},get refreshCount(){return refreshCount;},async call(body={},method='POST'){
        const result=await exports.handler({httpMethod:method,headers:{},queryStringParameters:{slot_id:slotId},body:JSON.stringify({slot_id:slotId,...body})});
        return {status:result.statusCode,...JSON.parse(result.body)};
    } };
}

test('student and admin booking refresh the extra-course plan only after a successful atomic booking', async()=>{
    for(const admin of [false,true]) {
        const api=booking({admin}),result=await api.call();
        assert.equal(result.status,200);assert.equal(result.reservation_id,reservationId);
        assert.deepEqual(api.calls,['auth','book','plan']);
        assert.deepEqual(result.supplemental_plan,{storage_ready:true,persisted:true});
    }
});

test('an unavailable new migration or failed preparation never changes a committed booking into an error', async()=>{
    for(const options of [{throwPlan:true},{storageReady:false},{persisted:false}]) {
        const api=booking(options),result=await api.call();
        assert.equal(result.status,200);assert.equal(result.ok,true);assert.equal(result.reservation_id,reservationId);
        assert.equal(api.calls.filter(call=>call==='book').length,1);
        if(options.persisted===false)assert.deepEqual(result.supplemental_plan,{storage_ready:true,persisted:false});
        else assert.equal(result.supplemental_plan,undefined);
    }
});

test('unauthorized or rejected bookings never access supplemental student context', async()=>{
    for(const options of [{unauthorized:true},{conflict:true}]) {
        const api=booking(options),result=await api.call();
        assert.notEqual(result.status,200);assert.equal(api.calls.includes('plan'),false);
    }
});

test('report GET reads a saved extra-course theme only after authentication and lesson ownership',async()=>{
    const api=report({future:true}),result=await api.call({},'GET');
    assert.equal(result.status,200);assert.deepEqual(result.lesson.objective_ids,['c2_7']);
    assert.equal(result.lesson.themes_saved,true);assert.equal(result.pedagogical.supplementalPlanPersisted,true);
    assert.ok(api.calls.indexOf('auth')<api.calls.indexOf('plan'));
    assert.ok(api.calls.indexOf('slots:read')<api.calls.indexOf('plan'));
    assert.equal(api.writes.length,0);
    for(const options of [{unauthorized:true},{wrongInstructor:true}]) {
        const denied=report(options),response=await denied.call({},'GET');
        assert.notEqual(response.status,200);assert.equal(denied.refreshCount,0);
    }
});

test('an unassigned single supplemental lesson exposes an empty selection and can be saved with one actual theme', async () => {
    const { buildSupplementalLessonPlan } = require('../netlify/functions/_lib/supplemental-lesson-plan');
    const priorReport = { reservation_id: 'older', lesson_date: '2026-10-20T09:00:00Z',
        target_objective_ids: ['c2_7', 'c1_4'], competencies: { c2_7: 1, c1_4: 3 } };
    const history = buildSupplementalLessonPlan({ reports: [priorReport], now: currentTime });
    const api = report({ entries: [{ reservationId, unitIndex: 1, status: 'needs_instructor_preparation' }],
        reports: [priorReport], nonAcquired: history.nonAcquiredObjectives });
    const opened = await api.call({}, 'GET');
    assert.equal(opened.lesson.single_supplemental_theme, true);
    assert.deepEqual(opened.lesson.objective_ids, []);
    assert.deepEqual(opened.lesson.supplemental_theme_ids, ['c2_7']);
    const saved = await api.call({ summary: 'Stationnement travaillé', next_objective: 'Consolider',
        target_objective_ids: ['c2_7'], competencies: { c2_7: 1 }, revise_themes: true });
    assert.equal(saved.status, 200);
    assert.equal(api.writes.length, 1);
});

test('both educators can report actual worked themes while an earlier same-theme report is pending', async () => {
    const previous = { reservationId: 'older', unitIndex: 1, objectiveId: 'c2_7', status: 'awaiting_assessment',
        startAt: '2026-10-26T09:00:00Z' };
    const unassigned = { reservationId, unitIndex: 1, status: 'needs_instructor_preparation' };
    const nonAcquired = [{ id: 'c2_7', title: 'Stationnement' }, { id: 'c1_4', title: 'Démarrer' }];
    const notes = { summary: 'Cours effectué', next_objective: 'Consolider' };
    for (const admin of [false, true]) {
        const single = report({ admin, entries: [previous, unassigned], nonAcquired });
        const { lesson } = await single.call({}, 'GET');
        assert.equal(lesson.duration_minutes, 45);
        assert.deepEqual(lesson.supplemental_theme_ids, ['c2_7', 'c1_4']);
        const worked = await single.call({ ...notes, target_objective_ids: ['c2_7'], competencies: { c2_7: 1 } });
        assert.equal(worked.status, 200);
        assert.equal(single.writes.length, 1);
        const saved = await single.call({ ...notes, target_objective_ids: ['c1_4'], competencies: { c1_4: 1 } });
        assert.equal(saved.status, 200);
        assert.equal(saved.report.instructor_email, admin ? 'admin@example.invalid' : 'teacher@example.invalid');

        const multi = report({ admin, endAt: '2026-10-27T10:30:00Z',
            entries: [previous, unassigned, { ...unassigned, unitIndex: 2 }], nonAcquired });
        const multiLesson = (await multi.call({}, 'GET')).lesson;
        assert.equal(multiLesson.per_unit_reporting, true);
        assert.deepEqual(multiLesson.supplemental_units[0].objective_options.map(item => item.id), ['c2_7', 'c1_4']);
        const savedUnit = await multi.call({ ...notes, action: 'assess_unit', unit_index: 1, objective_id: 'c1_4', level: 1 });
        assert.equal(savedUnit.status, 200);
        assert.equal(savedUnit.report_completed, false);
        assert.equal(savedUnit.report.instructor_email, admin ? 'admin@example.invalid' : 'teacher@example.invalid');
    }
});

test('real first assessments also work without carryover while already graded themes remain guarded', async () => {
    const options = {
        user: { hours_completed_initial: 5 },
        entries: [{ reservationId, unitIndex: 1, status: 'needs_instructor_preparation' }],
        nonAcquired: [],
        unassessed: [{ id: 'c2_7', title: 'Stationnement' }, { id: 'c1_4', title: 'Démarrer' }]
    };
    const assessment = { summary: 'Stationnement travaillé', next_objective: 'Suite',
        target_objective_ids: ['c2_7'], competencies: { c2_7: 3 }, revise_themes: true };
    const api = report(options);
    const opened = await api.call({}, 'GET');
    assert.deepEqual(opened.lesson.supplemental_theme_ids, ['c2_7', 'c1_4']);
    assert.equal(opened.lesson.supplemental_first_assessment, true);
    assert.equal((await api.call(assessment)).status, 200);
    assert.deepEqual(api.writes[0].competencies, { c2_7: 3 });

    const alreadyGraded = report({ ...options, unassessed: [{ id: 'c1_4' }] });
    assert.equal((await alreadyGraded.call(assessment)).error, 'SUPPLEMENTAL_NON_ACQUIRED_THEME_REQUIRED');
    const knownRework = report({ ...options, nonAcquired: [{ id: 'c1_4' }] });
    const choices = (await knownRework.call({}, 'GET')).lesson;
    assert.deepEqual(choices.supplemental_theme_ids, ['c1_4', 'c2_7']);
    assert.equal(choices.supplemental_first_assessment, false);
    assert.equal((await knownRework.call(assessment)).status, 200);
    const notImported = report({ ...options, user: { hours_completed_initial: 0 } });
    assert.equal((await notImported.call(assessment)).status, 200);
    const future = report({ ...options, future: true });
    assert.equal((await future.call({ ...assessment, action: 'prepare' })).error, 'SUPPLEMENTAL_NON_ACQUIRED_THEME_REQUIRED');
});

test('stored themes are default assessment targets and a successful report survives subsequent preparation failure',async()=>{
    const api=report({throwAfterWrite:true});
    const result=await api.call({summary:'Bilan de stationnement',next_objective:'À consolider',competencies:{c2_7:1}});
    assert.equal(result.status,200);assert.equal(result.report_completed,true);
    assert.deepEqual(result.report.target_objective_ids,['c2_7']);assert.equal(api.writes.length,1);
    assert.equal(api.refreshCount,2);assert.equal(result.pedagogical.supplementalPlanPersisted,false);
});

test('changing the assigned theme requires an explicit revision and rejects acquired or duplicated future themes before saving',async()=>{
    const basic={action:'prepare',target_objective_ids:['c1_4']};
    const noFlag=report({future:true});
    assert.equal((await noFlag.call(basic)).error,'SUPPLEMENTAL_THEMES_CHANGED_RELOAD');assert.equal(noFlag.writes.length,0);
    const acquired=report({future:true,nonAcquired:[{id:'c2_7'}]});
    assert.equal((await acquired.call({...basic,revise_themes:true})).error,'SUPPLEMENTAL_NON_ACQUIRED_THEME_REQUIRED');assert.equal(acquired.writes.length,0);
    const entries=[{reservationId,unitIndex:1,objectiveId:'c2_7',status:'assigned',endAt:'2026-11-03T09:45:00Z'},
        {reservationId:'other',unitIndex:1,objectiveId:'c1_4',status:'assigned',endAt:'2026-11-04T09:45:00Z'}];
    const duplicate=report({future:true,entries});
    assert.equal((await duplicate.call({...basic,revise_themes:true})).error,'SUPPLEMENTAL_THEME_ALREADY_ASSIGNED');assert.equal(duplicate.writes.length,0);
    const valid=report({future:true});
    const saved=await valid.call({...basic,revise_themes:true});
    assert.equal(saved.status,200);assert.deepEqual(saved.report.target_objective_ids,['c1_4']);assert.equal(valid.writes.length,1);
});

test('two supplemental units use individual actual assessments and cannot be falsely completed by an aggregate form',async()=>{
    const entries=[{reservationId,unitIndex:1,objectiveId:'c2_7',status:'assigned'},
        {reservationId,unitIndex:2,objectiveId:'c1_4',status:'assigned'}];
    const api=report({entries,endAt:'2026-10-27T10:30:00Z',persistWrites:true});
    const loaded=await api.call({},'GET');assert.deepEqual(loaded.lesson.objective_ids,['c2_7','c1_4']);
    assert.equal(loaded.lesson.per_unit_reporting,true);
    const invalid=await api.call({summary:'Bilan',next_objective:'Suite',target_objective_ids:['c2_7'],competencies:{c2_7:1},revise_themes:true});
    assert.equal(invalid.error,'SUPPLEMENTAL_UNIT_ASSESSMENT_REQUIRED');assert.equal(api.writes.length,0);
    const first=await api.call({action:'assess_unit',unit_index:1,objective_id:'c2_7',level:1,summary:'Premier cours',next_objective:'Suite'});
    assert.equal(first.status,200);assert.equal(first.report_completed,false);
    const second=await api.call({action:'assess_unit',unit_index:2,objective_id:'c1_4',level:3,summary:'Second cours',next_objective:'Suite',expected_updated_at:first.report.updated_at});
    assert.equal(second.status,200);assert.equal(second.report_completed,true);
    assert.deepEqual(second.report.target_objective_ids,['c2_7','c1_4']);
});

test('two ended units record one shared report and both distinct themes in one write', async () => {
    const entries = [{ reservationId, unitIndex: 1, objectiveId: 'c2_7', status: 'assigned' },
        { reservationId, unitIndex: 2, objectiveId: 'c1_4', status: 'assigned' }];
    const api = report({ entries, endAt: '2026-10-27T10:30:00Z', persistWrites: true });
    assert.deepEqual((await api.call({}, 'GET')).lesson.batch_unit_indexes, [1, 2]);
    const units = [{ unit_index: 1, objective_id: 'c2_7', level: 1 }, { unit_index: 2, objective_id: 'c1_4', level: 3 }];
    const body = { action: 'assess_units', summary: 'Bilan des deux cours', next_objective: 'Suite' };
    assert.equal((await api.call({ ...body, unit_assessments: [...units].reverse() })).status, 409);
    assert.equal(api.writes.length, 0);
    const saved = await api.call({ ...body, unit_assessments: units });
    assert.equal(saved.status, 200);
    assert.equal(saved.report_completed, true);
    assert.equal(api.writes.length, 1);
    assert.deepEqual(saved.report.competencies, { c2_7: 1, c1_4: 3 });
    assert.equal(saved.report.summary, body.summary);
});

test('two all-acquired units keep their separate written facts and complete without creating a competency or exam request', async () => {
    const entries = [{ reservationId, unitIndex: 1, status: 'all_acquired' },
        { reservationId, unitIndex: 2, status: 'all_acquired' }];
    const api = report({ entries, nonAcquired: [], unassessed: [], endAt: '2026-10-27T10:30:00Z', persistWrites: true });
    const first = await api.call({ action: 'assess_unit', unit_index: 1, summary_only: true,
        summary: 'Maintien des acquis au premier cours.', next_objective: 'Poursuivre la régularité.' });
    assert.equal(first.status, 200);
    assert.equal(first.report_completed, false);
    assert.equal(first.report.supplemental_summary_only || false, false);
    const savedFact = first.report.supplemental_unit_assessments[0];
    const second = await api.call({ action: 'assess_unit', unit_index: 2, summary_only: true,
        summary: 'Consolidation pendant le deuxième cours.', next_objective: 'Préparer le passage pratique.',
        expected_updated_at: first.report.updated_at });
    assert.equal(second.status, 200);
    assert.equal(second.report_completed, true);
    assert.deepEqual(second.report.supplemental_unit_assessments[0], savedFact);
    assert.equal(second.report.supplemental_unit_assessments.length, 2);
    assert.deepEqual(second.report.competencies, {});
    assert.deepEqual(second.report.target_objective_ids, []);
    assert.deepEqual(second.exam_request, { ready: false, queued: false });
});

test('a booking crossing the pack boundary validates the supplemental unit without replacing the included unit theme',async()=>{
    const entries=[{reservationId,unitIndex:2,objectiveId:'c2_7',status:'assigned'}];
    const api=report({entries,endAt:'2026-10-27T10:30:00Z'});
    assert.equal((await api.call({}, 'GET')).lesson.supplemental_theme_ids, null);
    const saved=await api.call({summary:'Deux cours',next_objective:'Suite',target_objective_ids:['c1_1','c2_7'],competencies:{c1_1:3,c2_7:1}});
    assert.equal(saved.status,200);assert.deepEqual(saved.report.target_objective_ids,['c1_1','c2_7']);
});

test('an unprepared mixed booking can record one actual included theme and one eligible extra theme', async () => {
    const entries = [{ reservationId, unitIndex: 2, courseNumber: 21, objectiveId: null, status: 'needs_instructor_preparation' }];
    const api = report({ entries, endAt: '2026-10-27T10:30:00Z' });
    const opened = await api.call({}, 'GET');
    assert.equal(opened.lesson.course_number, 20);
    const saved = await api.call({ summary: 'Cours inclus puis stationnement supplémentaire.', next_objective: 'Consolider.',
        target_objective_ids: ['c1_1', 'c2_7'], competencies: { c1_1: 3, c2_7: 1 } });
    assert.equal(saved.status, 200);
    assert.equal(saved.report.course_number, 20);
    assert.deepEqual(saved.report.target_objective_ids, ['c1_1', 'c2_7']);
    const grouped = await report({ entries, endAt: '2026-10-27T10:30:00Z' }).call({
        summary: 'Groupe inclus puis cours supplémentaire.', next_objective: 'Suite.',
        target_objective_ids: ['c1_1', 'c1_2', 'c2_7'], competencies: { c1_1: 3, c1_2: 3, c2_7: 1 } });
    assert.equal(grouped.error, 'SUPPLEMENTAL_ONE_THEME_PER_COURSE_REQUIRED');
});

test('a mixed booking keeps several included curriculum objectives without treating the supplemental unit index as a target-array position',async()=>{
    const entries=[{reservationId,unitIndex:2,objectiveId:'c2_7',status:'assigned'}];
    const api=report({entries,endAt:'2026-10-27T10:30:00Z'});
    const saved=await api.call({summary:'Groupe inclus puis stationnement',next_objective:'Suite',
        target_objective_ids:['c1_1','c1_2','c2_7'],competencies:{c1_1:3,c1_2:3,c2_7:1}});
    assert.equal(saved.status,200);assert.deepEqual(saved.report.target_objective_ids,['c1_1','c1_2','c2_7']);
    assert.equal(api.writes.length,1);
    const missing=report({entries,endAt:'2026-10-27T10:30:00Z'});
    const rejected=await missing.call({summary:'Ne pas perdre le thème supplémentaire',next_objective:'Suite',
        target_objective_ids:['c1_1','c1_2','c1_3'],competencies:{c1_1:3,c1_2:3,c1_3:3},revise_themes:true});
    assert.equal(rejected.error,'SUPPLEMENTAL_ONE_THEME_PER_COURSE_REQUIRED');assert.equal(missing.writes.length,0);
});

test('existing completed supplemental assessments retain their themes even after scheduling recalculates another target',async()=>{
    const completed={id:'report-1',reservation_id:reservationId,lesson_date:'2026-10-27T09:00:00Z',target_objective_ids:['c2_7'],
        competencies:{c2_7:1},summary:'Terminé',next_objective:'Suite',updated_at:'old-version'};
    const api=report({reports:[completed],entries:[{reservationId,unitIndex:1,objectiveId:'c1_4',status:'assigned'}]});
    assert.deepEqual((await api.call({},'GET')).lesson.objective_ids,['c2_7']);
    const changed=await api.call({summary:'Correction',next_objective:'Suite',target_objective_ids:['c1_4'],competencies:{c1_4:3},revise_themes:true,expected_updated_at:'old-version'});
    assert.equal(changed.error,'SUPPLEMENTAL_ASSESSED_THEMES_IMMUTABLE');assert.equal(api.writes.length,0);
    const corrected=await api.call({summary:'Correction de note',next_objective:'Suite',competencies:{c2_7:3},expected_updated_at:'old-version'});
    assert.equal(corrected.status,200);assert.deepEqual(corrected.report.target_objective_ids,['c2_7']);
});

test('transactional preparation guards return an actionable conflict or input response without reporting a saved assessment',async()=>{
    for(const [writeError,status] of [['SUPPLEMENTAL_THEME_ALREADY_ASSIGNED',409],['SUPPLEMENTAL_THEME_ASSESSMENT_PENDING',409],['SUPPLEMENTAL_THEME_COUNT',400],['SUPPLEMENTAL_THEME_ACQUIRED',400]]) {
        const api=report({future:true,writeError});
        const result=await api.call({action:'prepare',target_objective_ids:['c2_7']});
        assert.equal(result.status,status);assert.equal(result.error,writeError);assert.equal(result.ok,false);
        assert.equal(api.writes.length,0);assert.equal(api.refreshCount,1);
    }
});

test('a started prepared supplemental lesson remains assessable on its immutable saved target after a late older grade marks it acquired',async()=>{
    const prepared={id:'prepared-1',reservation_id:reservationId,lesson_date:'2026-10-27T09:00:00Z',
        target_objective_ids:['c2_7'],competencies:{},updated_at:'prepared-version'};
    const olderGrade={id:'old-grade',reservation_id:'older',lesson_date:'2026-10-20T09:00:00Z',
        target_objective_ids:['c2_7'],competencies:{c2_7:3},updated_at:'late-grade-version'};
    const api=report({reports:[olderGrade,prepared],nonAcquired:[],entries:[{reservationId,unitIndex:1,
        objectiveId:'c1_4',status:'assigned',startAt:'2026-10-27T09:00:00Z',endAt:'2026-10-27T09:45:00Z'}]});
    const opened = await api.call({}, 'GET');
    assert.deepEqual(opened.lesson.supplemental_theme_ids, ['c2_7']);
    const result=await api.call({summary:'Bilan du cours réellement préparé',next_objective:'Suite',
        competencies:{c2_7:3},expected_updated_at:'prepared-version'});
    assert.equal(result.status,200);assert.equal(result.report_completed,true);
    assert.deepEqual(result.report.target_objective_ids,['c2_7']);assert.equal(result.report.competencies.c2_7,3);
    assert.equal(api.writes.length,1);assert.equal(api.writes[0].reservation_id,reservationId);
    assert.equal(olderGrade.competencies.c2_7,3,'the late older assessment is not rewritten');
    const changed=report({reports:[olderGrade,prepared],nonAcquired:[]});
    const rejected=await changed.call({summary:'Ne pas réattribuer un cours déjà commencé',next_objective:'Suite',
        target_objective_ids:['c1_4'],competencies:{c1_4:1},revise_themes:true,expected_updated_at:'prepared-version'});
    assert.equal(rejected.error,'SUPPLEMENTAL_STARTED_THEMES_IMMUTABLE');assert.equal(changed.writes.length,0);
});

test('a started persisted assignment can receive its real assessment despite a late acquired grade or a conflicting future plan',async()=>{
    const entries=[{reservationId,unitIndex:1,objectiveId:'c2_7',status:'assigned',startAt:'2026-10-27T09:00:00Z',endAt:'2026-10-27T09:45:00Z'},
        {reservationId:'later',unitIndex:1,objectiveId:'c2_7',status:'assigned',startAt:'2026-11-04T09:00:00Z',endAt:'2026-11-04T09:45:00Z'}];
    const api=report({nonAcquired:[],entries});
    const result=await api.call({summary:'Cours réellement suivi',next_objective:'Suite',competencies:{c2_7:3}});
    assert.equal(result.status,200);assert.deepEqual(result.report.target_objective_ids,['c2_7']);assert.equal(api.writes.length,1);
    const changed=report({nonAcquired:[{id:'c1_4'}],entries});
    const rejected=await changed.call({summary:'Ne pas changer le thème commencé',next_objective:'Suite',
        target_objective_ids:['c1_4'],competencies:{c1_4:1},revise_themes:true});
    assert.equal(rejected.error,'SUPPLEMENTAL_STARTED_THEMES_IMMUTABLE');assert.equal(changed.writes.length,0);
});

test('future preparation and preparation-only writes cannot bypass acquired or duplicate theme guards',async()=>{
    const prepared={id:'prepared-1',reservation_id:reservationId,target_objective_ids:['c2_7'],competencies:{},updated_at:'prepared-version'};
    for(const future of [false,true]) {
        const acquired=report({future,reports:[prepared],nonAcquired:[]});
        const result=await acquired.call({action:'prepare',target_objective_ids:['c2_7'],expected_updated_at:'prepared-version'});
        assert.equal(result.error,'SUPPLEMENTAL_NON_ACQUIRED_THEME_REQUIRED');assert.equal(acquired.writes.length,0);
    }
    const duplicate=report({future:true,reports:[prepared],entries:[
        {reservationId,unitIndex:1,objectiveId:'c2_7',status:'assigned',startAt:'2026-11-03T09:00:00Z',endAt:'2026-11-03T09:45:00Z'},
        {reservationId:'other',unitIndex:1,objectiveId:'c2_7',status:'assigned',startAt:'2026-11-04T09:00:00Z',endAt:'2026-11-04T09:45:00Z'}]});
    assert.equal((await duplicate.call({action:'prepare',target_objective_ids:['c2_7'],expected_updated_at:'prepared-version'})).error,
        'SUPPLEMENTAL_THEME_ALREADY_ASSIGNED');
    assert.equal(duplicate.writes.length,0);
});

test('a 90-minute booking with one remaining theme records the first actual lesson without inventing a second theme, then preserves both repeat assessments',async()=>{
    const entries=[{reservationId,unitIndex:1,objectiveId:'c2_7',status:'assigned',startAt:'2026-10-28T11:00:00Z',endAt:'2026-10-28T11:45:00Z'},
        {reservationId,unitIndex:2,objectiveId:null,status:'awaiting_assessment',startAt:'2026-10-28T11:45:00Z',endAt:'2026-10-28T12:30:00Z'}];
    const api=report({entries,startAt:'2026-10-28T11:00:00Z',endAt:'2026-10-28T12:30:00Z',persistWrites:true,nonAcquired:[{id:'c2_7',title:'Stationnement'}]});
    const first=await api.call({action:'assess_unit',unit_index:1,objective_id:'c2_7',level:1,summary:'Premier cours de stationnement',next_objective:'Reprendre ce thème'});
    assert.equal(first.status,200);assert.equal(first.report_completed,false);
    assert.deepEqual(first.report.target_objective_ids,['c2_7']);assert.equal(first.report.supplemental_unit_count,2);
    assert.deepEqual(first.report.supplemental_unit_assessments.map(f=>[f.unit_index,f.objective_id,f.level]),[[1,'c2_7',1]]);
    assert.equal(first.lesson.supplemental_units[1].status,'not_ended');assert.equal(first.lesson.supplemental_units[1].can_assess,false);
    assert.equal(first.exam_request.queued,false,'a partial booking cannot trigger an exam request');
    const early=await api.call({action:'assess_unit',unit_index:2,objective_id:'c2_7',level:3,summary:'Pas encore terminé',next_objective:'Suite',expected_updated_at:first.report.updated_at});
    assert.equal(early.error,'SUPPLEMENTAL_UNIT_NOT_ENDED');assert.equal(api.writes.length,1);
    api.advance('2026-10-28T12:31:00Z');
    const loaded=await api.call({},'GET');
    assert.equal(loaded.lesson.report_completed,false);assert.equal(loaded.lesson.supplemental_units[1].can_assess,true);
    assert.equal(loaded.lesson.supplemental_units[1].theme_prepared,false,'no retrospective advance assignment');
    const second=await api.call({action:'assess_unit',unit_index:2,objective_id:'c2_7',level:3,summary:'Deuxième cours, thème acquis',next_objective:'Suite',expected_updated_at:first.report.updated_at});
    assert.equal(second.status,200);assert.equal(second.report_completed,true);
    assert.equal(second.report.competencies.c2_7,3);
    assert.deepEqual(second.report.target_objective_ids,['c2_7']);
    assert.deepEqual(second.report.supplemental_unit_assessments.map(f=>[f.unit_index,f.objective_id,f.level]),[[1,'c2_7',1],[2,'c2_7',3]]);
    assert.deepEqual(second.report.supplemental_unit_assessments[0],first.report.supplemental_unit_assessments[0]);
    const rewrite=await api.call({action:'assess_unit',unit_index:1,objective_id:'c2_7',level:3,summary:'Ne pas réécrire',next_objective:'Suite',expected_updated_at:second.report.updated_at});
    assert.equal(rewrite.error,'SUPPLEMENTAL_UNIT_ALREADY_ASSESSED');assert.equal(api.writes.length,2);
});

test('per-unit reporting rejects future, unordered, unprepared acquired and mismatched assigned actual assessments',async()=>{
    const entries=[{reservationId,unitIndex:1,objectiveId:'c2_7',status:'assigned'},
        {reservationId,unitIndex:2,objectiveId:null,status:'awaiting_assessment'}];
    const body={action:'assess_unit',summary:'Bilan réel',next_objective:'Suite'};
    const future=report({future:true,endAt:'2026-11-03T10:30:00Z',entries});
    assert.equal((await future.call({...body,unit_index:1,objective_id:'c2_7',level:1})).error,'LESSON_NOT_STARTED');
    const outOfOrder=report({endAt:'2026-10-27T10:30:00Z',entries,persistWrites:true});
    assert.equal((await outOfOrder.call({...body,unit_index:2,objective_id:'c2_7',level:1})).error,'SUPPLEMENTAL_THEME_ASSESSMENT_PENDING');
    assert.equal((await outOfOrder.call({...body,unit_index:1,objective_id:'c1_4',level:1})).error,'SUPPLEMENTAL_UNIT_THEME_IMMUTABLE');
    assert.equal((await outOfOrder.call({...body,unit_index:1,objective_id:'c2_7',level:2})).error,'SUPPLEMENTAL_UNIT_ASSESSMENT_INVALID');
    const partial={id:'report-1',reservation_id:reservationId,published:true,summary:'Cours 1',next_objective:'Suite',updated_at:'partial',
        target_objective_ids:['c2_7'],competencies:{c2_7:3},supplemental_unit_count:2,
        supplemental_unit_assessments:[{unit_index:1,objective_id:'c2_7',level:3,assessed_at:'2026-10-27T09:45:00.123456Z'}]};
    const acquired=report({endAt:'2026-10-27T10:30:00Z',entries,reports:[partial],nonAcquired:[]});
    assert.equal((await acquired.call({...body,unit_index:2,objective_id:'c2_7',level:3,expected_updated_at:'partial'})).error,'SUPPLEMENTAL_NON_ACQUIRED_THEME_REQUIRED');
    const valid=report({endAt:'2026-10-27T10:30:00Z',entries,reports:[partial],nonAcquired:[{id:'c1_4',title:'Démarrer'}]});
    const saved=await valid.call({...body,unit_index:2,objective_id:'c1_4',level:1,expected_updated_at:'partial'});
    assert.equal(saved.status,200);
    assert.equal(saved.report.supplemental_unit_assessments[0].assessed_at,'2026-10-27T09:45:00.123456Z','database timestamp precision is immutable');
    assert.equal(outOfOrder.writes.length,0);assert.equal(acquired.writes.length,0);
});

test('a stored partial unit report stays partial and cannot fall back to an aggregate write when preparation storage is unavailable',async()=>{
    const partial={id:'report-1',reservation_id:reservationId,published:true,summary:'Cours 1',next_objective:'Suite',updated_at:'partial',
        target_objective_ids:['c2_7'],competencies:{c2_7:1},supplemental_unit_count:2,
        supplemental_unit_assessments:[{unit_index:1,objective_id:'c2_7',level:1,assessed_at:'2026-10-27T09:45:00Z'}]};
    const api=report({endAt:'2026-10-27T10:30:00Z',reports:[partial],persisted:false,storageReady:false});
    const loaded=await api.call({},'GET');
    assert.equal(loaded.lesson.per_unit_reporting,true);assert.equal(loaded.lesson.report_completed,false);
    assert.equal(loaded.lesson.supplemental_units[1].status,'storage_unavailable');
    assert.equal(loaded.lesson.supplemental_units[1].can_assess,false);
    assert.equal((await api.call({summary:'Ne pas contourner',next_objective:'Suite',competencies:{c2_7:3},expected_updated_at:'partial'})).error,
        'SUPPLEMENTAL_UNIT_ASSESSMENT_REQUIRED');
    const denied=await api.call({action:'assess_unit',unit_index:2,objective_id:'c2_7',level:1,summary:'Cours réel',next_objective:'Suite',expected_updated_at:'partial'});
    assert.equal(denied.status,503);assert.equal(denied.error,'SUPPLEMENTAL_PLAN_UNAVAILABLE');assert.equal(api.writes.length,0);
});

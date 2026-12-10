const test = require('node:test');
const assert = require('node:assert/strict');
const { isComplete, loadPendingReports, loadTransferredMockSlotIds } = require('../netlify/functions/_lib/pending-lesson-reports');

const complete = { reservation_id:'r', published:true, summary:'Cours terminé', next_objective:'Stationnement',
    target_objective_ids:['c2_7'], competencies:{c2_7:1} };

test('a published assessment is complete even when skills still need practice', () => {
    assert.equal(isComplete(complete), true);
    for (const patch of [{published:false}, {summary:''}, {next_objective:''}, {competencies:{}},
        {target_objective_ids:['c2_7','c1_1']}]) assert.equal(isComplete({...complete,...patch}), false);
});

test('a historical completed report with assessed themes is not requested again', () => {
    assert.equal(isComplete({ ...complete, target_objective_ids:undefined }), true);
    assert.equal(isComplete({ ...complete, target_objective_ids:undefined, competencies:{} }), false);
});

test('one unit assessment never completes a 90-minute reservation; repeated-theme evidence remains separate', () => {
    const first={unit_index:1,objective_id:'c2_7',level:1,assessed_at:'2026-10-27T09:45:00Z'};
    const partial={...complete,supplemental_unit_count:2,supplemental_unit_assessments:[first]};
    assert.equal(isComplete(partial),false);
    assert.equal(isComplete({...partial,supplemental_unit_assessments:[]}),false);
    assert.equal(isComplete({...partial,competencies:{c2_7:3},supplemental_unit_assessments:[first,
        {unit_index:2,objective_id:'c2_7',level:3,assessed_at:'2026-10-27T10:30:00Z'}]}),true);
});

test('a confirmed summary-only report completes the written obligation without creating a grade', () => {
    const summary = { published: true, summary: 'Consolidation des acquis.', next_objective: 'Préparation examen.',
        target_objective_ids: [], competencies: {}, supplemental_summary_only: true };
    assert.equal(isComplete(summary), true);
    assert.equal(isComplete({ ...summary, supplemental_summary_only: false }), false);
    assert.equal(isComplete({ ...summary, summary: '' }), false);
    const first = { unit_index: 1, objective_id: null, level: null, summary_only: true, assessed_at: '2026-10-27T09:45:00Z' };
    const second = { ...first, unit_index: 2, assessed_at: '2026-10-27T10:30:00Z' };
    const units = { ...summary, supplemental_summary_only: false, supplemental_unit_count: 2,
        supplemental_unit_assessments: [first] };
    assert.equal(isComplete(units), false);
    assert.equal(isComplete({ ...units, supplemental_unit_assessments: [first, second] }), true);
});

test('old lessons stay pending until transmitted; cancelled lessons are excluded', async () => {
    let reports = [];
    const db = { from(table) {
        const query = new Proxy({}, { get(_, key) {
            if (key === 'then') return resolve => resolve({data:table==='student_mock_exam_reports'?[]:reports,error:null});
            if (key === 'in') return (column, values) => {
                if (table === 'slots') { assert.equal(column,'instructor'); assert.deepEqual(values,['Eric','Eric Test']); }
                return query;
            };
            if (key === 'lte') return (column) => { assert.equal(column,'end_at'); return query; };
            if (key === 'range') return async () => ({data:[
                {id:'old',instructor_id:'teacher',start_at:'2020-01-01T09:00:00Z',reservations:[{id:'r',email:'test@example.com',status:'completed'}]},
                {id:'cancelled',instructor_id:'teacher',reservations:[{id:'c',email:'test@example.com',status:'cancelled'}]}
            ],error:null});
            return () => query;
        } });
        return query;
    } };
    const instructor={id:'teacher',prenom:'Eric',nom:'Test'};
    assert.equal((await loadPendingReports(db,instructor)).length,1);
    reports=[{...complete,competencies:{}}];
    assert.equal((await loadPendingReports(db,instructor)).length,1);
    reports=[complete];
    assert.equal((await loadPendingReports(db,instructor)).length,0);
});

test('a persisted absence suppresses the report request without creating an assessment', async () => {
    let reportReads=0;
    const db={from(table){const q={select(){return this;},in(){return this;},gte(){return this;},lte(){return this;},order(){return this;},range(){return this;},
        then(resolve){
            if(table==='lesson_reports')reportReads++;
            const data=table==='slots'?[{id:'slot-absent',start_at:'2026-11-01T09:00:00Z',end_at:'2026-11-01T09:45:00Z',reservations:[{id:'reservation-absent',email:'test@example.invalid',status:'completed'}]}]
                :table==='lesson_attendance'?[{reservation_id:'reservation-absent',status:'absent'}]:[];
            return Promise.resolve({data,error:null}).then(resolve);
        }};return q;}};
    assert.deepEqual(await loadPendingReports(db,null),[]);
    assert.equal(reportReads,0);
});

test('only a transferred mock sheet for the same student and exact lesson fulfills the report reminder', async()=>{
    const lessons=[{slot:{id:'slot-one'},reservation:{email:'one@example.invalid'}},{slot:{id:'slot-two'},reservation:{email:'two@example.invalid'}}];
    const rows=[{student_email:'one@example.invalid',slot_ids:['slot-one','slot-two'],status:'transferred'},
        {student_email:'two@example.invalid',slot_ids:['slot-two'],status:'draft'},
        {student_email:'two@example.invalid',slot_ids:['slot-two'],status:'transferred',cycle_key:'lesson:reservation-two'}];
    const db={from(table){assert.equal(table,'student_mock_exam_reports');return {select(){return this;},in(){return this;},eq(){return this;},overlaps(){return this;},then(resolve){resolve({data:rows});}};}};
    assert.deepEqual([...await loadTransferredMockSlotIds(db,lessons)],['slot-one']);
    assert.deepEqual([...await loadTransferredMockSlotIds(db,[])],[]);
});

test('optional missing mock storage preserves normal reminders, other errors remain visible', async()=>{
    const lessons=[{slot:{id:'slot-one'},reservation:{email:'one@example.invalid'}}];
    const dbFor=error=>({from(){return{select(){return this;},in(){return this;},eq(){return this;},overlaps(){return this;},then(resolve){resolve({error});}};}});
    assert.deepEqual([...await loadTransferredMockSlotIds(dbFor({code:'42P01'}),lessons)],[]);
    await assert.rejects(loadTransferredMockSlotIds(dbFor(new Error('network outage')),lessons),/network outage/);
});

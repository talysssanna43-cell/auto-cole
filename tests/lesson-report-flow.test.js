const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createRequire } = require('node:module');
const journey = require('../netlify/functions/_lib/student-journey');
const slotId = '11111111-1111-4111-8111-111111111111';
const reservationId = '22222222-2222-4222-8222-222222222222';
const instructor = { id: 1, prenom: 'Test', nom: 'Moniteur', email: 'teacher@example.invalid', is_active: true };
const user = { forfait: 'tarif-chill-20', lesson_unit_minutes: 45, transmission_type: 'manual', active_lesson_contract_id: null };

function harness(options = {}) {
    const writes = [];
    const reads = [];
    const reports = structuredClone(options.reports || []);
    const notes = options.notes || [];
    const caller = options.instructor || instructor;
    const booked = options.reservationId || reservationId;
    const db = { async rpc(name, params) {
        assert.equal(name, 'save_consecutive_lesson_reports');
        writes.push({ table: name, payload: params.p_reports });
        return { data: { reports: params.p_reports.map(row => row.payload) } };
    }, from(table) {
        const filters = [];
        const excluded = [];
        let operation = 'read', payload, from = 0, to = 199, single = false, selectedFields;
        const q = {
            select(fields) { selectedFields = fields; return this; }, order() { return this; }, limit() { return this; },
            is(key, value) { filters.push([key, value]); return this; },
            eq(key, value) { filters.push([key, value]); return this; },
            neq(key, value) { excluded.push([key, value]); return this; },
            ilike() { return this; }, in(key, values) { filters.push([key, values]); return this; },
            overlaps() { return this; },
            range(a, b) { from = a; to = b; return this; },
            insert(value) { operation = 'insert'; payload = value; return this; },
            update(value) { operation = 'update'; payload = value; return this; },
            delete() { operation = 'delete'; return this; },
            maybeSingle() { single = true; return this; }, single() { single = true; return this; },
            then(resolve, reject) { return Promise.resolve().then(() => {
                if (table === 'lesson_report_internal_notes') {
                    if (options.noteStorageMissing) return { error: { code: 'PGRST205' } };
                    const matches = notes.filter(row => filters.every(([key, value]) => row[key] === value)
                        && excluded.every(([key, value]) => row[key] !== value));
                    if (operation === 'read') {
                        reads.push({ table, filters });
                        return { data: matches.map(row => ({ ...row })) };
                    }
                    writes.push({ table, operation, payload, filters });
                    if (operation === 'insert') {
                        notes.push({ ...payload });
                        return { data: { ...payload } };
                    }
                    if (!matches[0]) return { data: null };
                    if (operation === 'delete') return { data: notes.splice(notes.indexOf(matches[0]), 1)[0] };
                    Object.assign(matches[0], payload);
                    return { data: { ...matches[0] } };
                }
                if (operation !== 'read') {
                    assert.ok(['lesson_reports', 'exam_requests', 'exam_deadline_entitlements'].includes(table), 'no balance, booking or payment mutation');
                    writes.push({ table, operation, payload, filters });
                    if (options.conflict) return { error: { code: '23505' } };
                    if(options.dated && table==='lesson_reports') reports.push({...payload,id:'report'});
                    return { data: { id: table === 'lesson_reports' ? 'report' : 'exam-request', ...payload, updated_at: '2026-09-12T00:00:00Z' } };
                }
                reads.push({ table, filters });
                if (table === 'instructors') return { data: single ? caller : options.legacyInstructorMatches || [caller] };
                if (table === 'lesson_attendance') return {data:options.absent ? [{reservation_id:reservationId,status:'absent'}] : []};
                if (table === 'users') return { data: options.user || user };
                if (table === 'lesson_contracts') return { data: options.archived || null };
                if (table === 'reservations') return { data: options.bookings || (options.dated ? [
                    ...Array.from({length:19},(_,i)=>({id:`history${i}`,lesson_contract_id:null,status:'completed',slots:{start_at:`2025-12-${String(i+1).padStart(2,'0')}T09:00:00Z`,end_at:`2025-12-${String(i+1).padStart(2,'0')}T09:45:00Z`}})),
                    {id:reservationId,lesson_contract_id:null,status:'completed',slots:{start_at:'2026-01-01T09:00:00Z',end_at:'2026-01-01T09:45:00Z'}}
                ] : [{ id: reservationId, lesson_contract_id: null }]) };
                if (table === 'slots') {
                    if (selectedFields === 'id,reservations(email,status)') return { data:
                        options.otherInstructor ? [] : [{ id: slotId, reservations: [{ email: 'student@example.invalid', status: 'upcoming' }] }] };
                    assert.equal(filters.some(([key]) => key === 'instructor'), false, 'display names are not an authorization filter');
                    if (options.groupSlots) return { data: options.groupSlots.find(slot => slot.id === filters.find(([key]) => key === 'id')?.[1]) || null };
                    return { data: options.otherInstructor ? null : { id: slotId, instructor:options.slotLabel || 'Nail', instructor_id: Object.hasOwn(options,'slotInstructorId') ? options.slotInstructorId : caller.id, start_at: options.startAt || (options.future ? '2099-01-01T09:00:00Z' : '2026-01-01T09:00:00Z'), end_at: options.endAt || (options.future ? '2099-01-01T09:45:00Z' : '2026-01-01T09:45:00Z'), reservations: [
                        { id: 'cancelled', email: 'wrong@example.invalid', status: 'cancelled' },
                        { id: booked, email: 'student@example.invalid', user_id: options.reservationUserId, created_at: options.reservationCreatedAt,
                            status: 'upcoming', lesson_contract_id: options.lessonContractId || null }
                    ] } };
                }
                if (table === 'lesson_reports') return options.missing ? { error: { code: '42P01', message: 'missing' } }
                    : { data: filters.some(([key]) => key === 'reservation_id')
                        ? reports.find(item => item.reservation_id === reservationId) || null : reports.slice(from, to + 1) };
                if (table === 'student_supplemental_lesson_assignments') return { data: options.assignments || [] };
                if (table === 'student_mock_exam_reports') return { data: options.mockExams || [] };
                if (table === 'inscription_notifications') return { data: null };
                if (table === 'exam_requests') return { data: options.existingExamRequest || null };
                if (table === 'exam_deadline_entitlements') return {data:null};
                throw new Error('Unexpected table ' + table);
            }).then(resolve, reject); }
        };
        return q;
    } };
    const file = path.resolve(__dirname, '../netlify/functions/instructor-lesson-report.js');
    const originalRequire = createRequire(file);
    const context = { exports: {}, Date: options.now ? class extends Date {
        constructor(...args) { super(...(args.length ? args : [options.now])); }
        static now() { return new Date(options.now).getTime(); }
    } : Date, console: { error(...args) { if (options.debug) console.error(...args); } }, require(id) {
        if (id === './_lib/consecutive-lesson-drafts') return options.consecutiveDrafts || {
            loadConsecutiveDraft: async () => ({ ready: false, draft: null }),
            saveConsecutiveDraft: async () => { throw Object.assign(new Error('CONSECUTIVE_DRAFTS_UNAVAILABLE'), { statusCode: 503 }); },
            clearConsecutiveDraft: async () => {}
        };
        if (id === './_lib/supplemental-lesson-integration') return {
            refreshSupplementalPlan: async () => typeof options.supplemental === 'function' ? options.supplemental(reports)
                : options.supplemental || { entries:[], persisted:false, storage_ready:false },
            attachSupplementalPlan: plan => plan
        };
        if (id === './_lib/pack-finish') return {
            getPackFinishContext: async () => options.finish ? { eligible:true,choice:options.finish.choice,
                pack:{last_course_numbers:options.finish.last_course_numbers || [19,20]},student:options.user || user } : {eligible:false},
            getLessonFinishContext: async () => options.finish,
            migrationMissing: () => false
        };
        if (id !== './_lib/auth') return originalRequire(id);
        return { getSupabaseAdmin: () => db, getBearerToken: () => '',
            verifySession(token, roles) { assert.deepEqual(Array.from(roles), ['instructor', 'admin']); if (options.unauthorized) throw new Error('FORBIDDEN'); return { email: options.admin ? 'admin@example.invalid' : caller.email, app_role:options.admin ? 'admin' : 'instructor' }; },
            assertSessionActive: async (session) => session };
    } };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
    return { writes, reads, async call(body, method = 'POST') {
        const response = await context.exports.handler({ httpMethod: method, headers: {}, queryStringParameters: { slot_id: slotId, ...body }, body: JSON.stringify({ slot_id: slotId, ...body }) });
        return { status: response.statusCode, ...JSON.parse(response.body) };
    } };
}
const assessment = { summary: 'Cours termine', next_objective: 'Stationnement', target_objective_ids: ['c2_7'], competencies: { c2_7: 1 } };

test('private lesson notes follow the verified learner and remain separate from the published report', async () => {
    const notes = [];
    const options = { user: { ...user, id: 64 }, reservationUserId: 64, notes };
    const author = harness({ ...options, slotInstructorId: instructor.id });
    const colleague = { id: 2, prenom: 'Autre', nom: 'Monitrice', email: 'other@example.invalid' };
    const nextReservation = '33333333-3333-4333-8333-333333333333';
    const next = harness({ ...options, instructor: colleague, slotInstructorId: colleague.id, reservationId: nextReservation });
    const admin = harness({ ...options, admin: true });
    const save = { action: 'save_internal_note', reservation_id: reservationId, expected_note_updated_at: null,
        internal_note: 'Reprendre la vérification des rétroviseurs.' };
    const original = await author.call(save);
    assert.equal(original.status, 200);
    assert.deepEqual(author.writes.map(write => write.table), ['lesson_report_internal_notes']);
    const later = await next.call({ reservation_id: nextReservation }, 'GET');
    assert.equal(later.internal_note, '');
    assert.equal(later.internal_notes_can_edit, true);
    assert.deepEqual(later.internal_notes.map(({ author_name, note }) => [author_name, note]), [['Test Moniteur', save.internal_note]]);
    assert.equal(later.lesson.reservation_id, nextReservation);
    const agency = await admin.call({}, 'GET');
    assert.equal(agency.internal_notes_can_edit, false);
    assert.equal(agency.internal_notes[0].note, save.internal_note);
    assert.equal((await admin.call(save)).status, 403);

    const updated = await author.call({ ...save, internal_note: 'Reprise prévue', expected_note_updated_at: original.internal_note_updated_at });
    assert.equal(updated.status, 200);
    assert.notEqual(updated.internal_note_updated_at, original.internal_note_updated_at);
    assert.equal((await author.call(save)).error, 'INTERNAL_NOTE_CHANGED');
    assert.equal((await author.call({ summary: '1' }, 'GET')).internal_notes, undefined);
    const report = await author.call({ ...assessment, target_objective_ids: ['c1_1'], competencies: { c1_1: 1 }, internal_note: 'Doit rester privé' });
    assert.equal(report.status, 200);
    assert.equal(report.report.internal_note, undefined);
    assert.equal(author.writes.find(write => write.table === 'lesson_reports').payload.internal_note, undefined);
    const removed = await author.call({ ...save, internal_note: ' ', expected_note_updated_at: updated.internal_note_updated_at });
    assert.equal(removed.status, 200);
    assert.equal(removed.internal_note, '');
    assert.equal(notes.length, 0);
});

test('private notes are blocked for unauthorised roles, replaced reservations and mismatched learner identities', async () => {
    const options = { user: { ...user, id: 64, created_at: '2025-12-01T00:00:00Z' }, reservationUserId: 64, slotInstructorId: instructor.id };
    const save = { action: 'save_internal_note', reservation_id: reservationId, expected_note_updated_at: null, internal_note: 'Remarque' };
    for (const [overrides, status] of [
        [{ unauthorized: true }, 401], [{ otherInstructor: true }, 404], [{ reservationUserId: 65 }, 503],
        [{ reservationId: '33333333-3333-4333-8333-333333333333' }, 404],
        [{ reservationUserId: null, reservationCreatedAt: '2025-11-30T10:00:00Z' }, 503],
        [{ slotInstructorId: null, slotLabel: 'Test', legacyInstructorMatches: [instructor, { ...instructor, id: 2 }] }, 404]
    ]) {
        const h = harness({ ...options, ...overrides });
        assert.equal((await h.call(save)).status, status);
        assert.equal(h.reads.some(read => read.table === 'lesson_report_internal_notes'), false);
        assert.equal(h.writes.length, 0);
    }
    const future = harness({ ...options, now: '2025-12-31T00:00:00Z' });
    assert.equal((await future.call(save)).error, 'LESSON_NOT_STARTED');
    const oldSchema = harness({ ...options, noteStorageMissing: true });
    const report = await oldSchema.call({}, 'GET');
    assert.equal(report.status, 200);
    assert.equal(report.internal_notes_ready, false);
    assert.equal((await oldSchema.call(save)).error, 'INTERNAL_NOTE_UNAVAILABLE');
});

test('the learner journey returns the published lesson report without reading its private remarks', async () => {
    const file = path.resolve(__dirname, '../netlify/functions/student-journey-data.js');
    const originalRequire = createRequire(file);
    const report = { reservation_id: reservationId, published: true, summary: 'Bilan visible', lesson_date: '2026-01-01T09:00:00Z' };
    const reads = [];
    const db = { from(table) {
        reads.push(table);
        assert.notEqual(table, 'lesson_report_internal_notes');
        const rows = { users: { ...user, id: 64 }, reservations: [], lesson_reports: [report], student_mock_exam_reports: [] };
        return { select() { return this; }, ilike() { return this; }, eq() { return this; }, order() { return this; },
            range() { return this; }, limit() { return this; }, maybeSingle() { return this; },
            then(resolve, reject) { return Promise.resolve({ data: rows[table] ?? null }).then(resolve, reject); } };
    } };
    const context = { exports: {}, console, require(id) {
        if (id === './_lib/auth') return { getSupabaseAdmin: () => db, getBearerToken: () => '',
            verifySession: () => ({ app_role: 'student', email: 'student@example.invalid' }), assertSessionActive: async session => session };
        if (id === './student-documents') return { expectedDocumentKeys: () => [], loadDocumentProfile: async () => ({}) };
        if (id === './_lib/pack-finish') return { finishPack: () => null, getPackFinishContext: async () => ({ eligible: false }) };
        if (id === './_lib/supplemental-lesson-integration') return { refreshSupplementalPlan: async () => ({}), attachSupplementalPlan() {} };
        return originalRequire(id);
    } };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
    const response = await context.exports.handler({ httpMethod: 'GET', headers: {} });
    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).reports[0].summary, report.summary);
    assert.doesNotMatch(response.body, /internal_note|author_key/);
    assert.ok(reads.includes('lesson_reports'));
});

test('separately booked consecutive lessons publish one group with shared prose and distinct assessments', async () => {
    const secondSlot = '33333333-3333-4333-8333-333333333333';
    const secondBooking = '44444444-4444-4444-8444-444444444444';
    const first = { id: slotId, start_at: '2026-01-01T09:00:00Z', end_at: '2026-01-01T09:45:00Z', instructor: 'Test', instructor_id: instructor.id };
    const second = { ...first, id: secondSlot, start_at: '2026-01-01T09:45:00Z', end_at: '2026-01-01T10:30:00Z' };
    const booking = { email: 'student@example.invalid', user_id: 64, status: 'completed' };
    const bookedSlots = (next = second) => [first, next].map((slot, index) => ({ ...slot,
        reservations: [{ ...booking, id: index ? secondBooking : reservationId }] }));
    const grouped = (next = second) => harness({ user: { ...user, id: 64 }, groupSlots: bookedSlots(next),
        bookings: bookedSlots(next).map(slot => ({ ...slot.reservations[0], slots: slot })) });
    const h = grouped();
    const opened = await h.call({}, 'GET');
    assert.deepEqual(opened.lesson.consecutive_slots.map(row => row.slot_id), [slotId, secondSlot]);
    assert.equal(opened.lesson.consecutive_can_publish, true);
    assert.equal((await h.call({ individual: '1' }, 'GET')).lesson.consecutive_slots, undefined);
    const shared = { action: 'assess_consecutive', reservation_id: reservationId, summary: 'Deux cours', next_objective: 'Reprendre la manœuvre' };
    const firstPart = { slot_id: slotId, reservation_id: reservationId, target_objective_ids: ['c1_1'], competencies: { c1_1: 1 } };
    const secondPart = { slot_id: secondSlot, reservation_id: secondBooking, target_objective_ids: ['c1_4'], competencies: { c1_4: 3 } };

    const refused = await h.call({ ...shared, lesson_reports: [firstPart, { ...secondPart, competencies: {} }] });
    assert.equal(refused.status, 400);
    assert.equal(h.writes.length, 0);
    const saved = await h.call({ ...shared, lesson_reports: [firstPart, secondPart] });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.saved_lessons.map(row => row.reservation_id), [reservationId, secondBooking]);
    assert.equal(h.writes.length, 1);
    assert.equal(h.writes[0].table, 'save_consecutive_lesson_reports');
    assert.deepEqual(Array.from(h.writes[0].payload, row => [row.payload.summary, Object.keys(row.payload.competencies)[0]]),
        [['Deux cours', 'c1_1'], ['Deux cours', 'c1_4']]);

    for (const other of [{ ...second, start_at: '2026-01-01T09:50:00Z' }, { ...second, instructor_id: 2 }, { ...second, status: 'permis' }]) {
        const split = grouped(other);
        assert.equal((await split.call({}, 'GET')).lesson.consecutive_slots, undefined);
        assert.equal((await split.call({ ...shared, lesson_reports: [firstPart, secondPart] })).status, 409);
        assert.equal(split.writes.length, 0);
    }
});

test('the first start opens the entire consecutive group for private drafts, with publication still blocked until the last end', async () => {
    const slotIds = [slotId, '33333333-3333-4333-8333-333333333333', '55555555-5555-4555-8555-555555555555'];
    const reservationIds = [reservationId, '44444444-4444-4444-8444-444444444444', '66666666-6666-4666-8666-666666666666'];
    const groupSlots = ['09:00', '09:45', '10:30'].map((clock, index) => ({
        id: slotIds[index], start_at: `2026-01-01T${clock}:00Z`, end_at: `2026-01-01T${['09:45', '10:30', '11:15'][index]}:00Z`,
        instructor: 'Test', instructor_id: instructor.id,
        reservations: [{ id: reservationIds[index], email: 'student@example.invalid', user_id: 64, status: 'upcoming' }]
    }));
    const bookings = groupSlots.map(slot => ({ ...slot.reservations[0], slots: slot }));
    const groupKey = 'same-private-group';
    const value = { summary: 'Résumé provisoire', strengths: '', next_objective: '', fields: { c1_1: '1' } };
    let draft;
    const assertScope = scope => {
        assert.equal(scope.studentId, 64);
        assert.equal(scope.actorEmail, instructor.email);
        assert.deepEqual(Array.from(scope.slots, member => member.reservation_id), reservationIds);
    };
    const consecutiveDrafts = {
        async loadConsecutiveDraft(_db, scope) { assertScope(scope); return { ready: true, draft: draft || null, groupKey }; },
        async saveConsecutiveDraft(_db, scope, submitted, revision, submittedGroup) {
            assertScope(scope);
            if (submittedGroup !== groupKey) throw new Error('CONSECUTIVE_REPORTS_CHANGED');
            if (revision !== (draft?.revision || 0)) throw new Error('CONSECUTIVE_DRAFT_CHANGED');
            draft = { ...submitted, revision: revision + 1 };
            return draft;
        }
    };
    const at = now => harness({ user: { ...user, id: 64 }, groupSlots, bookings, now, consecutiveDrafts });
    const early = at('2026-01-01T08:59:59Z');
    assert.equal((await early.call({}, 'GET')).lesson.consecutive_slots, undefined);
    const atStart = at('2026-01-01T09:00:00Z');
    const opened = await atStart.call({}, 'GET');
    assert.deepEqual(opened.lesson.consecutive_slots.map(member => member.slot_id), slotIds);
    assert.equal(opened.lesson.consecutive_can_publish, false);
    assert.equal(opened.lesson.consecutive_draft_ready, true);
    assert.equal(opened.lesson.consecutive_draft_group, groupKey);
    const payload = { action: 'save_consecutive_draft', draft: value, expected_draft_revision: 0, draft_group: groupKey };
    assert.deepEqual((await atStart.call(payload)).draft, { ...value, revision: 1 });
    assert.equal((await atStart.call(payload)).error, 'CONSECUTIVE_DRAFT_CHANGED');
    assert.equal((await atStart.call({ ...payload, draft_group: 'former-group' })).error, 'CONSECUTIVE_REPORTS_CHANGED');

    const second = await atStart.call({ slot_id: slotIds[1] }, 'GET');
    assert.equal(second.lesson.can_assess, false);
    assert.deepEqual(second.lesson.consecutive_draft, draft);
    assert.deepEqual((await atStart.call({ action: 'assess_consecutive' })), {
        status: 409, ok: false, error: 'CONSECUTIVE_REPORTS_NOT_ENDED'
    });
    assert.deepEqual(atStart.writes, []);
    const midway = await at('2026-01-01T10:30:00Z').call({}, 'GET');
    assert.deepEqual(midway.lesson.consecutive_slots.map(member => member.slot_id), slotIds);
    assert.equal(midway.lesson.consecutive_can_publish, false);
    const ended = await at('2026-01-01T11:15:00Z').call({}, 'GET');
    assert.equal(ended.lesson.consecutive_can_publish, true);
});

test('an incomplete history does not return unit-one topics for the ninth course', async () => {
    for (const admin of [false, true]) {
        const h = harness({ admin, user: { ...user, hours_completed_initial: 8 } });
        const opened = await h.call({ reservation_id: reservationId }, 'GET');
        assert.equal(opened.lesson.course_number, 9);
        assert.deepEqual(opened.lesson.objective_ids, ['c2_5']);
        assert.equal(opened.recommendation.curriculumLessonNumber, 9);
        const saved = await h.call({ ...assessment, reservation_id: reservationId,
            target_objective_ids: ['c2_5'], competencies: { c2_5: 1 } });
        assert.equal(saved.report.course_number, 9);
        assert.deepEqual(saved.report.target_objective_ids, ['c2_5']);
    }
});

test('ordinary report and theme summary use the calendar programme regardless of acquired or unacquired ratings', async () => {
    const preceding = { id: 'preceding', lesson_contract_id: null, status: 'completed',
        slots: { start_at: '2025-12-30T09:00:00Z', end_at: '2025-12-30T09:45:00Z' } };
    for (const level of [1, 3]) {
        const h = harness({
            bookings: [preceding], reports: [{ reservation_id: preceding.id, lesson_date: preceding.slots.start_at,
                target_objective_ids: ['c1_1', 'c1_4'], competencies: { c1_1: level, c1_4: level } }]
        });
        const summary = await h.call({ summary: '1', reservation_id: reservationId }, 'GET');
        assert.deepEqual(summary.lesson, { objective_ids: ['c1_4'], themes_saved: false, themes_source: 'programme' });
        assert.equal(h.writes.length, 0);
        const opened = await h.call({ reservation_id: reservationId }, 'GET');
        assert.equal(opened.lesson.course_number, 2);
        assert.deepEqual(opened.lesson.objective_ids, summary.lesson.objective_ids);
        assert.equal(opened.recommendation.isCorrection, false);
        const saved = await h.call({ ...assessment, reservation_id: reservationId,
            target_objective_ids: ['c1_4'], competencies: { c1_4: 3 } });
        assert.equal(saved.report.is_correction, false);
    }
});

test('a grouped future booking includes each of its own programme blocks', async () => {
    const h = harness({
        future: true, endAt: '2099-01-01T10:30:00Z', now: '2098-12-01T09:00:00Z',
        bookings: [{ id: 'booked-double', lesson_contract_id: null, status: 'booked',
            slots: { start_at: '2098-12-30T09:00:00Z', end_at: '2098-12-30T10:30:00Z' } }]
    });
    const summary = await h.call({ summary: '1' }, 'GET');
    assert.deepEqual(summary.lesson.objective_ids, ['c1_5', 'c1_6']);
    const opened = await h.call({}, 'GET');
    assert.equal(opened.lesson.course_number, 3);
    assert.equal(opened.pedagogical.completedLessons, 0);
    assert.deepEqual(opened.lesson.objective_ids, summary.lesson.objective_ids);
});

test('an archived manual pack keeps its own programme when the active pack is automatic', async () => {
    const h = harness({
        admin: true, lessonContractId: 'historic-cycle',
        user: { ...user, forfait: 'tarif-chill-auto-13', transmission_type: 'auto', active_lesson_contract_id: 'current-cycle' },
        archived: { ...user, hours_completed_initial: 3 }
    });
    const summary = await h.call({ summary: '1' }, 'GET');
    assert.deepEqual(summary.lesson.objective_ids, ['c1_6']);
    const opened = await h.call({}, 'GET');
    assert.equal(opened.lesson.course_number, 4);
    assert.deepEqual(opened.lesson.objective_ids, summary.lesson.objective_ids);
    assert.equal(opened.pedagogical.transmission, 'manual');
});

test('choice-gated final sessions have no programme topics before the pupil selects refinement', async () => {
    const finish = { in_final_pair: true, course_numbers: [19], last_course_numbers: [19, 20] };
    const h = harness({ finish, user: { ...user, hours_completed_initial: 18 } });
    const summary = await h.call({ summary: '1' }, 'GET');
    assert.equal(summary.lesson.choice_required, true);
    assert.deepEqual(summary.lesson.objective_ids, []);
    const refinement = harness({ finish: { ...finish, choice: 'refinement' }, user: { ...user, hours_completed_initial: 18 } });
    const selected = await refinement.call({ summary: '1' }, 'GET');
    assert.equal(selected.lesson.themes_source, 'refinement');
    assert.equal(selected.lesson.objective_ids.length, 1);
    assert.deepEqual((await refinement.call({}, 'GET')).lesson.objective_ids, selected.lesson.objective_ids);
});

test('lesson summary reads only themes assigned to the authorized reservation', async () => {
    const h = harness({ assignments: [{ objective_id: 'c2_7' }], reports: [
        { reservation_id: 'other-reservation', summary: 'Private', target_objective_ids: ['c1_1'] }
    ] });
    const summary = await h.call({ summary: '1', reservation_id: reservationId }, 'GET');
    assert.deepEqual(summary.lesson, { objective_ids: ['c2_7'], themes_saved: true });
    assert.equal(summary.objectives[0].id, 'c2_7');
    assert.equal(typeof summary.objectives[0].title, 'string');
    assert.ok(!('report' in summary));
    assert.ok(!('reports' in summary));
    assert.deepEqual(h.reads.map(item => item.table).sort(), ['instructors', 'lesson_reports', 'slots', 'student_supplemental_lesson_assignments']);
    assert.equal(h.writes.length, 0);
    const mismatched = harness({ admin: true });
    assert.equal((await mismatched.call({ summary: '1', reservation_id: 'expired-reservation' }, 'GET')).status, 404);
    assert.equal((await mismatched.call({ ...assessment, reservation_id: 'expired-reservation' })).status, 404);
    assert.equal((await harness({ slotInstructorId: 2 }).call({ summary: '1' }, 'GET')).status, 404);
    assert.equal(mismatched.writes.length, 0);
});

function pastSupplemental({ count = 1, assigned = null, nonAcquired = [], unassessed = [{ id: 'c2_7', title: 'Stationnement' }] } = {}) {
    return { persisted: true, storage_ready: true, nonAcquiredObjectives: nonAcquired, unassessedObjectives: unassessed,
        entries: Array.from({ length: count }, (_, index) => ({ reservationId, unitIndex: index + 1, isSupplemental: true,
            startAt: `2026-01-01T${index ? '09:45' : '09:00'}:00Z`,
            objectiveId: assigned, status: assigned ? 'awaiting_assessment' : 'needs_instructor_preparation' })) };
}

test('a past supplemental course with missing old reports accepts one real unassessed theme without carryover', async () => {
    for (const admin of [false, true]) {
        const plan = pastSupplemental();
        plan.entries.push({ reservationId: 'missing-old-report', objectiveId: 'c2_7', status: 'awaiting_assessment', startAt: '2025-12-01T09:00:00Z' });
        const h = harness({ admin, user: { ...user, hours_completed_initial: 0 }, supplemental: plan });
        const opened = await h.call({}, 'GET');
        assert.deepEqual(opened.lesson.supplemental_theme_ids, ['c2_7']);
        assert.equal(opened.lesson.supplemental_first_assessment, true);
        const saved = await h.call(assessment);
        assert.equal(saved.status, 200);
        assert.equal(saved.report_completed, true);
        assert.deepEqual(saved.report.target_objective_ids, ['c2_7']);
        assert.equal(saved.report.competencies.c2_7, 1);
        assert.equal(h.writes.filter(write => write.table === 'lesson_reports').length, 1);
    }
});

test('known acquired and assigned histories stay immutable while an unprepared course uses only eligible themes', async () => {
    const plan = pastSupplemental({ nonAcquired: [{ id: 'c2_7', title: 'Stationnement', level: 1 }],
        unassessed: [{ id: 'c1_1', title: 'Commandes' }] });
    const rejected = harness({ supplemental: plan });
    const invalid = await rejected.call({ ...assessment, target_objective_ids: ['c2_5'], competencies: { c2_5: 3 } });
    assert.equal(invalid.error, 'SUPPLEMENTAL_NON_ACQUIRED_THEME_REQUIRED');
    assert.equal(rejected.writes.length, 0);
    const both = harness({ supplemental: plan });
    const available = await both.call({}, 'GET');
    assert.deepEqual(available.lesson.supplemental_theme_ids, ['c2_7', 'c1_1']);
    assert.equal(available.lesson.supplemental_first_assessment, false);
    assert.equal((await both.call({ ...assessment, target_objective_ids: ['c1_1'], competencies: { c1_1: 1 } })).status, 200);
    const assigned = harness({ supplemental: pastSupplemental({ assigned: 'c2_7', nonAcquired: [], unassessed: [] }) });
    assert.equal((await assigned.call({ ...assessment, competencies: { c2_7: 3 } })).status, 200);
    const changed = await assigned.call({ ...assessment, target_objective_ids: ['c1_1'], competencies: { c1_1: 3 }, revise_themes: true });
    assert.equal(changed.error, 'SUPPLEMENTAL_STARTED_THEMES_IMMUTABLE');
});

test('all acquired practical themes allow a written single-course report without changing a competency', async () => {
    const ids = journey.curriculumFor(user).filter(group => group.id !== 'c4').flatMap(group => group.objectives.map(objective => objective.id));
    const previous = { id: 'all-acquired', reservation_id: 'prior', lesson_date: '2025-12-01T09:00:00Z', published: true,
        summary: 'Acquis constatés.', next_objective: 'Consolider.', target_objective_ids: ids,
        competencies: Object.fromEntries(ids.map(id => [id, 3])) };
    const h = harness({ reports: [previous], supplemental: pastSupplemental({ nonAcquired: [], unassessed: [] }) });
    const opened = await h.call({}, 'GET');
    assert.equal(opened.lesson.allow_summary_without_theme, true);
    assert.deepEqual(opened.lesson.supplemental_theme_ids, []);
    const saved = await h.call({ summary: 'Travail de maintien des acquis.', next_objective: 'Préparation du passage pratique.', target_objective_ids: [], competencies: {} });
    assert.equal(saved.status, 200);
    assert.equal(saved.report.supplemental_summary_only, true);
    assert.deepEqual(saved.report.competencies, {});
    assert.deepEqual(saved.report.target_objective_ids, []);
    assert.equal(saved.report_completed, true);
    assert.deepEqual(saved.exam_request, { ready: false, queued: false });
    assert.equal(h.writes.length, 1);
    const incomplete = await harness({ supplemental: pastSupplemental({ nonAcquired: [], unassessed: [] }) })
        .call({ summary: '', next_objective: 'Suite' });
    assert.equal(incomplete.error, 'REPORT_REQUIRED');
});

test('supplemental reports include skills acquired across several standalone admin assessments', async () => {
    const ids = journey.curriculumFor(user).filter(group => group.id !== 'c4')
        .flatMap(group => group.objectives.map(objective => objective.id));
    const reports = [ids.slice(0, 20), ids.slice(20)].map((objectives, index) => ({
        id: `standalone-${index + 1}`, reservation_id: null, assessment_source: 'standalone_admin',
        lesson_date: `2025-12-0${index + 1}T09:00:00Z`, published: true,
        target_objective_ids: objectives, competencies: Object.fromEntries(objectives.map(id => [id, 3]))
    }));
    const recap = { summary: 'Consolidation des acquis pendant le cours.', next_objective: 'Vérifier la régularité.' };

    const singlePlan = pastSupplemental({ nonAcquired: [], unassessed: [] });
    singlePlan.context = { reports, reservations: [] };
    const single = harness({ admin: true, reports, supplemental: singlePlan });
    const openedSingle = await single.call({}, 'GET');
    assert.deepEqual(openedSingle.lesson.supplemental_theme_ids, []);
    assert.equal(openedSingle.lesson.allow_summary_without_theme, true);
    const savedSingle = await single.call(recap);
    assert.equal(savedSingle.status, 200);
    assert.equal(savedSingle.report.supplemental_summary_only, true);
    assert.deepEqual(savedSingle.report.competencies, {});

    const doublePlan = pastSupplemental({ count: 2, nonAcquired: [], unassessed: [] });
    doublePlan.context = { reports, reservations: [] };
    const double = harness({ admin: true, reports, supplemental: doublePlan, endAt: '2026-01-01T10:30:00Z' });
    const openedDouble = await double.call({}, 'GET');
    assert.ok(openedDouble.lesson.supplemental_units.every(unit => unit.allow_summary_without_theme
        && unit.objective_options.length === 0));
    const savedDouble = await double.call({ ...recap, action: 'assess_units',
        unit_assessments: [1, 2].map(unit_index => ({ unit_index, summary_only: true })) });
    assert.equal(savedDouble.status, 200);
    assert.equal(savedDouble.report_completed, true);
    assert.deepEqual(savedDouble.report.competencies, {});
});

test('past 90-minute supplemental classes can record the actually worked unassessed theme unit by unit', async () => {
    const h = harness({ endAt: '2026-01-01T10:30:00Z', supplemental: pastSupplemental({ count: 2 }) });
    const opened = await h.call({}, 'GET');
    assert.equal(opened.lesson.per_unit_reporting, true);
    assert.equal(opened.lesson.supplemental_units[0].can_assess, true);
    assert.equal(opened.lesson.supplemental_units[1].can_assess, false);
    const saved = await h.call({ action: 'assess_unit', unit_index: 1, objective_id: 'c2_7', level: 1,
        summary: 'Travail réel du premier cours.', next_objective: 'Poursuivre la progression.' });
    assert.equal(saved.status, 200);
    assert.equal(saved.report.supplemental_unit_assessments.length, 1);
    assert.equal(saved.report_completed, false);
});

test('one multi-unit supplemental reservation exposes the entire plan as a draft without enabling premature assessment', async () => {
    const groupKey = 'multiunit-private-group';
    const stored = { summary: 'Exemples en brouillon', strengths: '', next_objective: '', fields: {}, revision: 1 };
    const options = { endAt: '2026-01-01T10:30:00Z', supplemental: pastSupplemental({ count: 2 }),
        user: { ...user, id: 64 }, reservationUserId: 64,
        consecutiveDrafts: {
            loadConsecutiveDraft: async (_db, scope) => {
                assert.deepEqual(Array.from(scope.slots, member => member.reservation_id), [reservationId]);
                return { ready: true, draft: stored, groupKey };
            },
            saveConsecutiveDraft: async (_db, scope, _value, revision, key) => {
                assert.deepEqual(Array.from(scope.slots, member => member.reservation_id), [reservationId]);
                assert.equal(revision, 1);
                assert.equal(key, groupKey);
                return { ...stored, revision: 2 };
            }
        } };
    const during = harness({ ...options, now: '2026-01-01T09:00:00Z' });
    const opened = await during.call({}, 'GET');
    assert.deepEqual(opened.lesson.planned_batch_unit_indexes, [1, 2]);
    assert.deepEqual(opened.lesson.batch_unit_indexes, []);
    assert.equal(opened.lesson.batch_can_publish, false);
    assert.deepEqual(opened.lesson.consecutive_draft, stored);
    assert.equal((await during.call({ action: 'save_consecutive_draft', draft: stored, expected_draft_revision: 1,
        draft_group: groupKey })).draft.revision, 2);
    const tooEarly = await during.call({ action: 'assess_units', unit_assessments: [{ unit_index: 1, objective_id: 'c2_7', level: 1 }],
        summary: 'Cours en cours.', next_objective: 'Suite.' });
    assert.equal(tooEarly.error, 'SUPPLEMENTAL_UNIT_NOT_ENDED');
    assert.deepEqual(during.writes, []);
    const ended = await harness({ ...options, now: '2026-01-01T10:30:00Z' }).call({}, 'GET');
    assert.equal(ended.lesson.batch_can_publish, true);
    assert.deepEqual(ended.lesson.batch_unit_indexes, [1, 2]);
});

test('all-acquired supplemental unit summaries require explicit summary_only and do not invent grades', async () => {
    const h = harness({ endAt: '2026-01-01T10:30:00Z', supplemental: pastSupplemental({ count: 2, nonAcquired: [], unassessed: [] }) });
    const opened = await h.call({}, 'GET');
    assert.equal(opened.lesson.supplemental_units[0].allow_summary_without_theme, true);
    const saved = await h.call({ action: 'assess_unit', unit_index: 1, summary_only: true,
        summary: 'Consolidation des acquis.', next_objective: 'Vérifier la régularité.' });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.report.competencies, {});
    assert.deepEqual(saved.report.target_objective_ids, []);
    assert.equal(saved.report.supplemental_unit_assessments[0].objective_id, null);
    assert.equal(saved.report.supplemental_unit_assessments[0].level, null);
    assert.equal(saved.report.supplemental_unit_assessments[0].summary_only, true);
    assert.equal(saved.report_completed, false);
    assert.deepEqual(saved.reports[0].objective_assessments, []);
});

test('actual report choices follow physical prior lessons even when an older grade was recorded late', async () => {
    const plan = pastSupplemental({ unassessed: [] });
    const source = { id: 'old-report', reservation_id: 'old-lesson', published: true,
        lesson_date: '2025-12-01T09:00:00Z', updated_at: '2026-01-05T12:00:00Z',
        target_objective_ids: ['c2_7'], competencies: { c2_7: 1 }, summary: 'Ancien cours', next_objective: 'Stationnement' };
    const future = { id: 'newer-report', reservation_id: 'newer-lesson', published: true,
        lesson_date: '2026-01-02T09:00:00Z', target_objective_ids: ['c2_7'], competencies: { c2_7: 3 },
        summary: 'Cours suivant', next_objective: 'Suite' };
    plan.context = { reports: [source, future], reservations: [
        { id: 'old-lesson', status: 'completed', slots: { start_at: source.lesson_date, end_at: '2025-12-01T09:45:00Z' } },
        { id: 'newer-lesson', status: 'completed', slots: { start_at: future.lesson_date, end_at: '2026-01-02T09:45:00Z' } }
    ] };
    const h = harness({ supplemental: plan });
    const choices = (await h.call({}, 'GET')).lesson.supplemental_theme_ids;
    assert.ok(choices.includes('c2_7'));
    assert.ok(choices.includes('c1_1'));
    assert.equal((await h.call(assessment)).status, 200);
});

test('supplemental report numbers use the real reserved course ordinal despite missing earlier reports', async () => {
    const older = Array.from({ length: 5 }, (_, index) => ({ id: `report-${index}`, reservation_id: `prior-${index}`,
        lesson_date: `2025-12-${String(index + 1).padStart(2, '0')}T09:00:00Z`, published: true,
        summary: 'Ancien bilan réel.', next_objective: 'Suite.', target_objective_ids: ['c1_1'], competencies: { c1_1: 1 } }));
    const singlePlan = pastSupplemental();
    singlePlan.entries[0].courseNumber = 8;
    const single = harness({ reports: older, supplemental: singlePlan });
    assert.equal((await single.call({}, 'GET')).lesson.course_number, 8);
    assert.equal((await single.call(assessment)).report.course_number, 8);
    const longPlan = pastSupplemental({ count: 2 });
    longPlan.entries.forEach((entry, index) => { entry.courseNumber = 8 + index; });
    const multi = harness({ reports: older, supplemental: longPlan, endAt: '2026-01-01T10:30:00Z' });
    assert.equal((await multi.call({}, 'GET')).lesson.course_number, 8);
    const saved = await multi.call({ action: 'assess_unit', unit_index: 1, objective_id: 'c2_7', level: 1,
        summary: 'Huitième cours réel.', next_objective: 'Suite.' });
    assert.equal(saved.report.course_number, 8);
    const existing = { id: 'existing', reservation_id: reservationId, course_number: 4, updated_at: 'existing-version',
        published: true, ...assessment };
    const immutable = harness({ reports: [...older, existing], supplemental: singlePlan });
    assert.equal((await immutable.call({}, 'GET')).lesson.course_number, 4);
});

test('an absence retains the reserved lesson but forbids preparation or assessment and creates no competency report',async()=>{
    const h=harness({absent:true});
    const loaded=await h.call({},'GET');assert.equal(loaded.status,200);assert.equal(loaded.lesson.can_assess,false);assert.equal(loaded.lesson.attendance.status,'absent');
    for(const body of [assessment,{action:'prepare',target_objective_ids:['c2_7']}]) {
        const saved=await h.call(body);assert.equal(saved.status,409);assert.equal(saved.error,'LESSON_MARKED_ABSENT');
    }
    assert.deepEqual(h.writes,[]);
});

test('an unevaluated assigned lesson does not hold up the next instructor themes', () => {
    const first = { reservation_id:'first', lesson_date:'2026-09-15', instructor_name:'Eric',
        target_objective_ids:['c1_1','c1_2','c1_3'], competencies:{} };
    const next = journey.summarizePedagogicalPlan([], user, { completedLessons:1, missingReports:1, historyReports:[first] });
    assert.equal(next.next.curriculumLessonNumber, 2);
    assert.deepEqual(next.next.objectiveIds, ['c1_4']);
    assert.ok(!next.next.needsInstructorPreparation);
    const second = { reservation_id:'second', lesson_date:'2026-09-16', instructor_name:'Nail',
        target_objective_ids:['c1_4'], competencies:{c1_4:3} };
    let progression = journey.summarizeCompetencies([first,second], user);
    const firstObjective = progression.items[0].objectives.find(o => o.id === 'c1_1');
    assert.equal(firstObjective.level,0);
    assert.equal(firstObjective.pendingEvaluations[0].instructorName,'Eric');
    assert.equal(progression.items[0].objectives.find(o => o.id === 'c1_4').evaluation.instructorName,'Nail');
    progression = journey.summarizeCompetencies([{...first,competencies:{c1_1:3,c1_2:3,c1_3:3}},second],user);
    assert.equal(progression.items[0].objectives.find(o => o.id === 'c1_1').evaluation.instructorName,'Eric');
    assert.deepEqual(progression.items[0].objectives.find(o => o.id === 'c1_1').pendingEvaluations,[]);
    assert.equal(progression.items[0].objectives.find(o => o.id === 'c1_4').level,3);
});

test('a prepared lesson keeps its assigned themes when completed later', async () => {
    const prepared = { id:'prepared', reservation_id:reservationId, lesson_date:'2026-01-01T09:00:00Z',
        target_objective_ids:['c2_7'], competencies:{}, published:true, updated_at:'2026-01-01' };
    const h = harness({ reports:[prepared] });
    const loaded = await h.call({}, 'GET');
    assert.deepEqual(loaded.lesson.objective_ids, ['c2_7']);
    assert.equal(loaded.lesson.themes_saved, true);
    assert.equal(loaded.lesson.report_completed, false);
    const saved = await h.call({ summary:'Bilan complété après le cours', next_objective:'Manœuvres',
        competencies:{ c2_7:3 }, expected_updated_at:prepared.updated_at });
    assert.equal(saved.status, 200);
    assert.equal(saved.report_completed, true);
    assert.deepEqual(saved.report.target_objective_ids, ['c2_7']);
    assert.equal(require('../netlify/functions/_lib/pending-lesson-reports').isComplete(saved.report), true);
    const progression = journey.summarizeCompetencies([
        { lesson_date:'2025-12-20', competencies:{c1_1:3} }, saved.report
    ], user);
    assert.equal(progression.items[0].objectives.find(o => o.id === 'c1_1').level, 3);
    assert.equal(progression.items[1].objectives.find(o => o.id === 'c2_7').level, 3);
});

test('assigned themes cannot silently be replaced by a new recommendation', async () => {
    const prepared = { id:'prepared', reservation_id:reservationId, target_objective_ids:['c2_7'],
        competencies:{}, updated_at:'2026-01-01' };
    const h = harness({ reports:[prepared] });
    const dropped = await h.call({ ...assessment, target_objective_ids:['c1_1'], competencies:{c1_1:3},
        expected_updated_at:prepared.updated_at });
    assert.equal(dropped.error, 'ASSESSMENT_REQUIRED');
    assert.equal(h.writes.length, 0);
    const adapted = await h.call({ ...assessment, target_objective_ids:['c1_1'], competencies:{c1_1:3},
        revise_themes:true, expected_updated_at:prepared.updated_at });
    assert.equal(adapted.status, 200);
    assert.deepEqual(adapted.report.target_objective_ids, ['c1_1']);
});

test('admin can complete a past lesson with admin authorship without changing bookings', async () => {
    const h = harness({admin:true});
    assert.equal((await h.call({}, 'GET')).status,200);
    assert.equal((await h.call(assessment)).status,200);
    assert.equal(h.writes.length,1);
    assert.equal(h.writes[0].payload.instructor_email,'admin@example.invalid');
    assert.equal(h.writes[0].payload.instructor_name,'Nail (saisie admin)');
    assert.equal(h.writes[0].payload.published,true);
});

test('automatic instructor report uses its own progression and refuses manual gear assessment', async () => {
    const h = harness({ user: { ...user, forfait: 'tarif-chill-auto-13', transmission_type: 'auto', hours_goal: 13 } });
    const result = await h.call({}, 'GET');
    assert.equal(result.pedagogical.correctionAllowance, 0);
    assert.ok(!result.curriculum[0].objectives.some(o => o.id === 'c1_6'));
    assert.ok(result.curriculum[0].objectives.every(o => o.question));
    assert.equal((await h.call({ ...assessment, target_objective_ids: ['c1_6'], competencies: { c1_6: 3 } })).status, 400);
    assert.equal(h.writes.length, 0);
});

test('refinement permits several unacquired assessments, but one acquired theme per 45-minute course', async () => {
    const finish={choice:'refinement',in_final_pair:true,course_numbers:[19]};
    const h=harness({finish});
    const loaded=await h.call({},'GET');
    assert.equal(loaded.lesson.max_validated_themes,1);
    assert.deepEqual(loaded.lesson.refinement_course_numbers,[19]);
    const saved=await h.call({...assessment,target_objective_ids:['c2_7','c1_4'],competencies:{c2_7:3,c1_4:1}});
    assert.equal(saved.status,200);
    assert.deepEqual(saved.report.refinement_course_assignments,[{course_number:19,objective_id:'c2_7'}]);
    const refused=await harness({finish}).call({...assessment,target_objective_ids:['c2_7','c1_4'],competencies:{c2_7:3,c1_4:3}});
    assert.equal(refused.error,'REFINEMENT_THEME_LIMIT');
    assert.equal(refused.status,400);
});

test('90-minute refinement attributes at most two validated themes to its two distinct courses', async () => {
    const finish={choice:'refinement',in_final_pair:true,course_numbers:[19,20]};
    const h=harness({finish,endAt:'2026-01-01T10:30:00Z'});
    const result=await h.call({...assessment,target_objective_ids:['c2_7','c1_4','c3_9'],competencies:{c2_7:3,c1_4:3,c3_9:1}});
    assert.equal(result.status,200);
    assert.deepEqual(result.report.refinement_course_assignments,[{course_number:19,objective_id:'c2_7'},{course_number:20,objective_id:'c1_4'}]);
    const invalid=await harness({finish}).call({...assessment,target_objective_ids:['c2_7','c1_4'],competencies:{c2_7:3,c1_4:3},
        refinement_course_assignments:[{course_number:19,objective_id:'c2_7'},{course_number:19,objective_id:'c1_4'}]});
    assert.equal(invalid.error,'REFINEMENT_ASSIGNMENTS_INVALID');
});

test('editing an existing refinement cannot validate a second theme using the same course', async () => {
    const report={id:'saved',reservation_id:reservationId,updated_at:'version1',...assessment,competencies:{c2_7:3},
        refinement_course_assignments:[{course_number:19,objective_id:'c2_7'}]};
    const h=harness({finish:{choice:'refinement',in_final_pair:true,course_numbers:[19]},reports:[report]});
    const result=await h.call({...assessment,target_objective_ids:['c1_4'],competencies:{c1_4:3},revise_themes:true,expected_updated_at:'version1'});
    assert.equal(result.error,'REFINEMENT_THEME_LIMIT');
    assert.equal(h.writes.length,0);
    const same=await h.call({...assessment,competencies:{c2_7:3},expected_updated_at:'version1'});
    assert.equal(same.status,200);
});

test('mock-exam recommendation never silently assigns or validates practical themes', async () => {
    const h=harness({finish:{choice:'mock_exam',in_final_pair:true,course_numbers:[19,20]}});
    const loaded=await h.call({},'GET');
    assert.deepEqual(loaded.lesson.objective_ids,[]);
    assert.equal(loaded.pedagogical.next.packFinishChoice,'mock_exam');
    assert.equal(h.writes.length,0);
});

test('past final lessons retain their confirmed course ordinal, including the first of a 90-minute pair', async()=>{
    for(const [courseNumbers,endAt] of [[[19],'2026-01-01T09:45:00Z'],[[19,20],'2026-01-01T10:30:00Z']]) {
        const h=harness({finish:{choice:'refinement',in_final_pair:true,course_numbers:courseNumbers},endAt,
            user:{...user,hours_completed_initial:18}});
        const loaded=await h.call({},'GET');
        assert.equal(loaded.lesson.course_number,19);
        assert.equal(loaded.pedagogical.next.courseNumber,19);
        const saved=await h.call({...assessment,competencies:{c2_7:3}});
        assert.equal(saved.report.course_number,19);
        assert.equal(saved.pedagogical.next.courseNumber,19);
    }
    const historical={id:'existing',reservation_id:reservationId,course_number:7,...assessment,updated_at:'old-version'};
    const h=harness({finish:{choice:'refinement',in_final_pair:true,course_numbers:[19]},reports:[historical]});
    const saved=await h.call({...assessment,expected_updated_at:'old-version'});
    assert.equal(saved.report.course_number,7,'Never renumber an existing report');
});

test('complete assessment uses only the active reservation and never changes balance', async () => {
    const h = harness(); const result = await h.call(assessment);
    assert.equal(result.status, 200);
    assert.equal(h.writes[0].payload.reservation_id, reservationId);
    assert.equal(result.report_completed, true);
    assert.equal(h.writes[0].payload.student_email, 'student@example.invalid');
});
test('each selected objective requires an explicit supported assessment', async () => {
    for (const value of [undefined, 0, 2, 4, '3']) {
        const h = harness(); const result = await h.call({ ...assessment, competencies: { c2_7: value } });
        assert.equal(result.status, 400); assert.equal(h.writes.length, 0);
    }
});
test('future course can be prepared but not assessed, and C4 is online only', async () => {
    const h = harness({ future: true });
    assert.equal((await h.call({}, 'GET')).lesson.can_assess, false);
    assert.equal((await h.call(assessment)).error, 'LESSON_NOT_STARTED');
    assert.equal((await h.call({ action: 'prepare', target_objective_ids: ['c2_7'] })).status, 200);
    assert.deepEqual(Object.keys(h.writes[0].payload.competencies), []);
    assert.equal((await harness().call({ ...assessment, target_objective_ids: ['c4_1'] })).status, 400);
});
test('other instructor, missing storage and invalid session never write a report', async () => {
    for (const [options, expected] of [[{ otherInstructor: true }, 404], [{ missing: true }, 503], [{ unauthorized: true }, 401]]) {
        const h = harness(options); assert.equal((await h.call(assessment)).status, expected); assert.equal(h.writes.length, 0);
    }
});

test('instructor and admin can save from the exact start, throughout and after a 15h-17h lesson', async () => {
    const startAt='2026-10-05T13:00:00Z',endAt='2026-10-05T15:00:00Z';
    for(const admin of [false,true]) {
        const before=harness({admin,startAt,endAt,now:'2026-10-05T12:59:59.999Z'});
        assert.equal((await before.call({},'GET')).lesson.can_assess,false);
        assert.equal((await before.call(assessment)).error,'LESSON_NOT_STARTED');
        assert.equal(before.writes.length,0);
        for(const now of [startAt,'2026-10-05T14:00:00Z',endAt]) {
            const h=harness({admin,startAt,endAt,now});
            assert.equal((await h.call({},'GET')).lesson.can_assess,true);
            const saved=await h.call(assessment);
            assert.equal(saved.status,200);
            assert.equal(h.writes.length,1);
            assert.equal(h.writes[0].table,'lesson_reports');
            assert.equal(saved.report.lesson_date,startAt);
            if(now!==endAt) assert.deepEqual(saved.exam_request,{ready:false,queued:false});
        }
        const previous={id:'report',reservation_id:reservationId,...assessment,updated_at:'version1'};
        const h=harness({admin,startAt,endAt,now:'2026-10-05T14:00:00Z',reports:[previous]});
        const corrected=await h.call({...assessment,competencies:{c2_7:3},expected_updated_at:'version1'});
        assert.equal(corrected.status,200);
        assert.equal(corrected.report.competencies.c2_7,3);
        assert.equal(h.writes[0].operation,'update');
        assert.deepEqual(corrected.exam_request,{ready:false,queued:false});
    }
});
test('existing completed report cannot be replaced by preparation or stale edits', async () => {
    const h = harness({ reports: [{ id: 'r', reservation_id: reservationId, ...assessment, updated_at: '2026-09-01' }] });
    assert.equal((await h.call({ ...assessment, action: 'prepare' })).error, 'REPORT_ALREADY_COMPLETED');
    assert.equal((await h.call(assessment)).error, 'REPORT_CHANGED_RELOAD');
    assert.equal(h.writes.length, 0);
    assert.equal((await h.call({ ...assessment, expected_updated_at: '2026-09-01' })).status, 200);
    assert.equal(h.writes[0].operation, 'update');
    assert.ok(h.writes[0].filters.some(([key, value]) => key === 'updated_at' && value === '2026-09-01'));
});

test('all practical skills acquired during the lesson do not submit an exam request before its end', async () => {
    const ids=journey.curriculumFor(user).filter(g=>['c1','c2','c3'].includes(g.id))
        .flatMap(g=>g.objectives.map(o=>o.id)).filter(id=>id!=='c2_7');
    const h=harness({startAt:'2026-10-05T13:00:00Z',endAt:'2026-10-05T15:00:00Z',now:'2026-10-05T14:00:00Z',reports:[{
        id:'previous',reservation_id:'previous',lesson_date:'2026-01-01T09:00:00Z',published:true,
        summary:'Acquis précédents',next_objective:'Stationnement',target_objective_ids:ids,
        competencies:Object.fromEntries(ids.map(id=>[id,3]))
    }]});
    const saved=await h.call({...assessment,competencies:{c2_7:3}});
    assert.equal(saved.status,200);
    assert.deepEqual(saved.exam_request,{ready:false,queued:false});
    assert.equal(h.writes.length,1);
    assert.equal(h.writes[0].table,'lesson_reports');
});
test('concurrent first submissions become reload conflicts, not duplicate lessons', async () => {
    assert.equal((await harness({ conflict: true }).call(assessment)).error, 'REPORT_CHANGED_RELOAD');
});
test('history is paginated beyond 200 reports without truncation', async () => {
    const reports = Array.from({ length: 205 }, (_, index) => ({ id: String(index), reservation_id: String(index), lesson_date: '2025-01-01', competencies: { c1_1: 3 } }));
    assert.equal((await harness({ reports }).call({}, 'GET')).reports.length, 205);
});
test('C4 consumes no driving sessions and flexible lessons have no imposed themes', () => {
    assert.ok(journey.DRIVING_LESSON_PLAN.every((lesson) => !lesson.objectiveIds.some((id) => id.startsWith('c4_'))));
    assert.ok(journey.DRIVING_LESSON_PLAN.slice(17).every((lesson) => lesson.flexible && !lesson.objectiveIds.length));
});
test('the final acquired practical objective automatically queues one admin exam request', async () => {
    const practicalObjectives = journey.curriculumFor(user)
        .filter((group) => ['c1', 'c2', 'c3'].includes(group.id))
        .flatMap((group) => group.objectives.map((objective) => objective.id));
    const reports = Array.from({length:19},(_,i)=>({
        id: `history${i}`, reservation_id: `history${i}`, lesson_date: `2025-12-${String(i+1).padStart(2,'0')}T09:00:00Z`,
        published:true,summary:'Cours évalué',next_objective:'Suite',
        target_objective_ids: practicalObjectives.filter((id) => id !== 'c3_9'),
        competencies: Object.fromEntries(practicalObjectives.filter((id) => id !== 'c3_9').map((id) => [id, 3]))
    }));
    const h = harness({ reports,dated:true });
    const result = await h.call({ summary: 'Dernier bilan', next_objective: 'Prêt pour l\'examen', target_objective_ids: ['c3_9'], competencies: { c3_9: 3 } });
    assert.equal(result.status, 200);
    assert.equal(result.exam_request.ready, true);
    assert.equal(result.exam_request.queued, true);
    const examWrites = h.writes.filter((write) => write.table === 'exam_requests');
    assert.equal(examWrites.length, 1);
    assert.equal(examWrites[0].operation, 'insert');
    assert.match(examWrites[0].payload.comment, /compétences pratiques/i);

    const existing = harness({ reports,dated:true, existingExamRequest: { id: 'existing-request', status: 'pending',
        requested_by_email: instructor.email, created_at: '2026-01-01T00:00:00Z' } });
    const repeated = await existing.call({ summary: 'Bilan corrigé', next_objective: 'Prêt pour l\'examen', target_objective_ids: ['c3_9'], competencies: { c3_9: 3 } });
    assert.equal(repeated.exam_request.queued, true);
    const repeatedExamWrites = existing.writes.filter((write) => write.table === 'exam_requests');
    assert.equal(repeatedExamWrites.length, 1);
    assert.equal(repeatedExamWrites[0].operation, 'update');
});
test('corrections across different themes accumulate once per lesson, including acquired refreshers', () => {
    const reports = Array.from({ length: 6 }, (_, i) => ({ id: String(i), reservation_id: String(i), lesson_date: `2026-01-0${i + 1}`, target_objective_ids: [i < 3 ? 'c1_4' : 'c2_7'], competencies: { [i < 3 ? 'c1_4' : 'c2_7']: 3 } }));
    assert.equal(journey.buildPedagogicalRecommendation(reports).estimatedExtraLessons, 1);
    assert.equal(journey.buildPedagogicalRecommendation([...reports, reports[5]]).estimatedExtraLessons, 1);
    assert.equal(journey.summarizePedagogicalPlan(reports, user).allowanceApplicable, true);
    assert.equal(journey.summarizePedagogicalPlan(reports, { ...user, lesson_unit_minutes: 120 }).allowanceApplicable, false);
    assert.equal(journey.summarizePedagogicalPlan(reports, { ...user, forfait: 'tarif-chill-auto-13' }).allowanceApplicable, false);
});
test('drafts do not consume courses, and completing 17 plus 3 repeats estimates zero extra', () => {
    const reports = journey.DRIVING_LESSON_PLAN.slice(0, 17).map((lesson, i) => ({ id: String(i), lesson_date: new Date(Date.UTC(2026, 0, i + 1)).toISOString(), target_objective_ids: lesson.objectiveIds, competencies: Object.fromEntries(lesson.objectiveIds.map((id) => [id, 3])) }));
    for (let i = 0; i < 3; i++) reports.push({ id: String(17 + i), lesson_date: new Date(Date.UTC(2026, 0, 18 + i)).toISOString(), target_objective_ids: ['c2_7'], competencies: { c2_7: 3 } });
    const next = journey.buildPedagogicalRecommendation([...reports, { id: 'draft', target_objective_ids: ['c1_1'], competencies: {} }]);
    assert.equal(next.courseNumber, 21); assert.equal(next.estimatedExtraLessons, 0); assert.deepEqual(next.objectiveIds, []);
});

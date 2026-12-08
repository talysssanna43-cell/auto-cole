const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { loadBookedSlots } = require('../netlify/functions/student-planning-data')._test;
const { instructorStudentAccess } = require('../netlify/functions/_lib/instructor-student-access');

function database(tables) {
    const writes = [], reads = [];
    return { writes, reads, from(table) {
        const filters = []; let insert = null;
        const query = {
            select(fields) { reads.push({ table, fields }); return this; },
            eq(key, value) { filters.push(row => row[key] === value); return this; },
            is(key, value) { return this.eq(key, value); },
            ilike(key, value) { filters.push(row => String(row[key] || '').toLowerCase() === value.toLowerCase()); return this; },
            in(key, values) { filters.push(row => values.includes(row[key])); return this; },
            order() { return this; }, gte() { return this; }, lte() { return this; }, lt() { return this; }, or() { return this; }, limit() { return this; },
            insert(row) { insert = row; writes.push([table, row]); return this; },
            update(row) { writes.push([table, row]); return this; },
            rows() { return (tables[table] || []).filter(row => filters.every(filter => filter(row))); },
            async range(from, to) { return { data: this.rows().slice(from, to + 1) }; },
            async maybeSingle() { return { data: this.rows()[0] || null }; },
            async single() { return { data: { id: 'new-result', ...insert } }; },
            then(resolve, reject) { return Promise.resolve({ data: this.rows() }).then(resolve, reject); }
        };
        return query;
    } };
}

test('both pupil planning projections retain occupation and admin openings without other pupils or staff notes', async () => {
    const slots = ['permis', 'indisponible', 'booked', 'available'].map((status, i) => ({
        id: String(i), instructor: 'Camille', status, start_at: '2025-01-02T09:00:00Z', end_at: '2025-01-02T10:00:00Z',
        notes: 'PERMIS_JSON::{"candidates":[{"name":"Private candidate","phone":"secret"}]} [ADMIN_OPEN]' }));
    const db = database({ slots, reservations: [{ slot_id: '2', email: 'other@example.invalid', status: 'booked' }] });
    for (const month of [false, true]) {
        const result = await loadBookedSlots(db, { instructor: 'Camille', start: '2025-01-01', end: '2025-01-04' }, 'self@example.invalid', { month });
        assert.deepEqual(result.items.map(row => row.notes), ['', '', '', '[ADMIN_OPEN]']);
        assert.equal(result.items.length, 4);
        assert.doesNotMatch(JSON.stringify(result), /Private candidate|secret|other@example/);
    }
});

test('teacher scope follows immutable assignment and only unambiguous historical names', async () => {
    const teachers = [{ id: 'teacher', email: 'teacher@example.invalid', prenom: 'Camille', nom: 'Test', is_active: true },
        { id: 'other', email: 'other@example.invalid', prenom: 'Camille', nom: 'Other', is_active: true }];
    const reservation = email => [{ email, status: 'done' }];
    const db = database({ instructors: teachers, slots: [
        { id: 'a', instructor_id: 'teacher', instructor: 'Old name', reservations: reservation('own@example.invalid') },
        { id: 'b', instructor_id: 'other', instructor: 'Camille', reservations: reservation('unrelated@example.invalid') },
        { id: 'c', instructor_id: null, instructor: 'Camille', reservations: reservation('ambiguous@example.invalid') },
        { id: 'd', instructor_id: null, instructor: 'Camille Test', reservations: reservation('historical@example.invalid') },
        { id: 'e', instructor_id: 'teacher', reservations: [{ email: 'cancelled@example.invalid', status: 'cancelled' }] }
    ] });
    assert.deepEqual((await instructorStudentAccess(db, { email: teachers[0].email })).emails.sort(),
        ['historical@example.invalid', 'own@example.invalid']);
});

test('the real instructor endpoint denies ambiguous historical pupil identities even after a namesake retires', async () => {
    const teachers = [{ id: 'teacher', email: 'teacher@example.invalid', prenom: 'Camille', nom: 'Test', is_active: true },
        { id: 'other', email: 'retired@example.invalid', prenom: 'Camille', nom: 'Other', is_active: false }];
    const slot = (id, instructor_id, email) => ({ id, instructor_id, instructor: 'Camille', status: 'booked',
        start_at: '2025-01-02T09:00:00Z', end_at: '2025-01-02T09:45:00Z',
        reservations: [{ id: 'reservation-' + id, email, status: 'booked', phone: '0612345678' }] });
    const db = database({ instructors: teachers, slots: [slot('own', 'teacher', 'own@example.invalid'),
        slot('ambiguous', null, 'private@example.invalid'), slot('foreign', 'other', 'foreign@example.invalid')] });
    const file = path.join(__dirname, '../netlify/functions/instructor-planning-data.js');
    const realRequire = createRequire(file);
    const context = { exports: {}, Date, console: { error() {} }, require(name) {
        if (name === './_lib/auth') return { getSupabaseAdmin: () => db, getBearerToken: () => '',
            verifySession: () => ({ email: teachers[0].email, app_role: 'instructor' }), assertSessionActive: async () => {} };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
    const response = await context.exports.handler({ httpMethod: 'GET', headers: {},
        queryStringParameters: { start: '2025-01-01', end: '2025-01-04' } });
    assert.equal(response.statusCode, 200);
    const result = JSON.parse(response.body);
    assert.deepEqual(result.slots.map(row => row.id), ['own']);
    assert.doesNotMatch(response.body, /private@example|foreign@example/);
});

function resultFixture(exams) {
    const email = 'pupil@example.invalid';
    const db = database({ users: [{ email, prenom: 'Camille' }], driving_exam_dates: exams });
    const effects = [];
    const file = path.join(__dirname, '../netlify/functions/submit-exam-result.js');
    const realRequire = createRequire(file);
    const context = { exports: {}, Date, console: { error() {} }, require(name) {
        if (name === './_lib/auth') return { getSupabaseAdmin: () => db, getBearerToken: () => '', getEnv: () => '',
            verifySession: () => ({ email }), assertSessionActive: async () => {} };
        if (name === './_lib/rate-limit') return { consumeRateLimit: () => ({ allowed: true }) };
        if (name === './_lib/exam-email') return { reviewTokenForResult: async () => '', resultReceivedHtml: () => '', sendResendEmail: async () => effects.push('mail') };
        if (name === './_lib/weekly-availability') return { disablePassedAvailability: async () => effects.push('passed') };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
    return { db, effects, submit: extra => context.exports.handler({ httpMethod: 'POST', headers: {},
        body: JSON.stringify({ result: 'passed', rating: 5, exam_date: '2025-01-01', ...extra }) }) };
}

test('self-reported results require a matching examination before any write, email or passed effect', async () => {
    const own = { id: 'exam', exam_date: '2025-01-01', student_email: 'pupil@example.invalid', instructor: 'Assigned' };
    for (const [exams, extra] of [[[], {}], [[{ ...own, student_email: 'other@example.invalid' }], {}],
        [[{ ...own, exam_date: '2025-01-02' }], {}], [[own], { exam_date_id: 'other-id' }], [[own], { exam_date: '2099-01-01' }]]) {
        const f = resultFixture(exams);
        assert.equal((await f.submit(extra)).statusCode, 400);
        assert.equal(f.db.writes.length, 0); assert.equal(f.effects.length, 0);
    }
    for (const extra of [{}, { exam_date_id: 'exam' }, { result: 'failed' }]) {
        const f = resultFixture([own]);
        const response = await f.submit(extra);
        assert.equal(response.statusCode, 200);
        assert.equal(JSON.parse(response.body).instructor, 'Assigned');
        assert.equal(f.db.writes[0][1].student_email, own.student_email);
    }
});

module.exports = { database };

test('assigned mixed-case addresses remain searchable after unrelated matching pages, without returning those pupils', async () => {
    const teacher = { id: 'teacher', email: 'teacher@example.invalid', prenom: 'Camille', nom: 'Test', is_active: true };
    const db = database({ instructors: [teacher], slots: [{ id: 'lesson', instructor_id: teacher.id,
        reservations: [{ email: 'own@example.invalid', status: 'done' }] }], users: [
        ...Array.from({ length: 100 }, (_, i) => ({ email: `other${i}@example.invalid`, prenom: 'Camille', nom: 'Other' })),
        { email: 'Own@Example.Invalid', prenom: 'Camille', nom: 'Zebra' }
    ] });
    const file = path.join(__dirname, '../netlify/functions/search-students.js'), original = createRequire(file);
    const context = { exports: {}, console: { error() {} }, require(name) {
        if (name === './_lib/auth') return { getSupabaseAdmin: () => db, getBearerToken: () => '',
            verifySession: () => ({ email: teacher.email, app_role: 'instructor' }), assertSessionActive: async () => {} };
        return original(name);
    } };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
    const response = await context.exports.handler({ httpMethod: 'GET', headers: {}, queryStringParameters: { q: 'Camille' } });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body).students.map(row => row.email), ['own@example.invalid']);
});

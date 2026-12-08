const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const file = path.resolve(__dirname, '../netlify/functions/instructor-planning-data.js');
const source = fs.readFileSync(file, 'utf8');
const originalRequire = createRequire(file);
const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture({ failedTable = null, noStudents = false, paginated = false, studentPhones = false } = {}) {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const calls = [];
    const booking = (id, email) => ({ id, status: 'booked', instructor_id: 'own', instructor: 'Audit',
        start_at: '2030-01-07T09:00:00Z', end_at: '2030-01-07T09:45:00Z',
        reservations: [{ id: `reservation-${id}`, email, first_name: id, last_name: 'Test' }] });
    const blocked = { id: 'blocked', status: 'indisponible', instructor_id: 'own', instructor: 'Audit' };
    const exam = { id: 'exam', status: 'permis', instructor_id: 'own', instructor: 'Audit' };
    const slots = noStudents ? [blocked, exam] : [
        booking('ada', 'Ada@example.invalid'), booking('bob', 'bob@example.invalid'), booking('charly', 'charly@example.invalid'),
        blocked, exam,
        { ...booking('namesake', 'other@example.invalid'), instructor_id: 'another-instructor' },
        { ...booking('available', 'available@example.invalid'), status: 'available', reservations: [] },
        { ...booking('orphan', 'orphan@example.invalid'), reservations: [] }
    ];
    const inscriptions = [
        { user_email: 'ada@example.invalid', pack: 'latest-pack', transmission_type: 'auto', created_at: '2030-01-06' },
        { user_email: 'ada@example.invalid', pack: 'older-pack', transmission_type: 'manual', created_at: '2029-01-01' },
        { user_email: 'charly@example.invalid', pack: '', transmission_type: 'auto', created_at: '2030-01-05' }
    ];
    const users = [
        { email: 'ada@example.invalid', forfait: 'profile-pack', transmission_type: 'manual', date_nais: '2000-01-07' },
        { email: 'bob@example.invalid', forfait: 'profile-fallback', transmission_type: 'auto' },
        { email: 'charly@example.invalid', forfait: 'not-used-when-registration-exists', transmission_type: null }
    ];
    if (studentPhones) {
        users[0].telephone = '+33600000001';
        slots[0].reservations[0].phone = '+33600000009';
        slots[1].reservations[0].phone = '+33600000002';
    }
    if (paginated) {
        inscriptions.splice(1, 0, ...Array.from({ length: 1000 }, (_, index) => ({
            user_email: 'ada@example.invalid', pack: `historic-${index}`, transmission_type: 'manual', created_at: '2029-12-01'
        })));
        users.push(...Array.from({ length: 1000 }, (_, index) => ({ email: `not-scheduled-${index}@example.invalid` })));
    }
    const db = {
        from(table) {
            const call = { table, filters: [], orders: [], ranges: [] }; calls.push(call);
            return {
                select(fields) { call.fields = fields; return this; },
                ilike(...filter) { call.filters.push(filter); return this; },
                in(...filter) { call.filters.push(filter); return this; },
                gte(...filter) { call.filters.push(filter); return this; },
                lte(...filter) { call.filters.push(filter); return this; },
                order(field, direction) { call.orders.push([field, direction]); return this; },
                maybeSingle: async () => ({ data: { id: 'own', prenom: 'Audit', nom: 'Test', is_active: true }, error: null }),
                limit: async () => ({ data: [{ id: 'own', prenom: 'Audit', nom: 'Test' }] }),
                async range(from, to) {
                    call.ranges.push([from, to]); call.started = true;
                    if (table === 'inscription_notifications' || table === 'users') await gate;
                    if (table === failedTable) return { error: { code: '57014', message: 'dependency timeout' } };
                    const data = table === 'slots' ? slots : table === 'inscription_notifications' ? inscriptions : table === 'users' ? users : [];
                    return { data: data.slice(from, to + 1), error: null };
                }
            };
        }
    };
    const context = vm.createContext({ exports: {}, Date, console: { error() {} }, require(id) {
        if (id === './_lib/auth') return {
            verifySession(_, roles) { assert.deepEqual(Array.from(roles), ['instructor']); return { email: 'audit@example.invalid' }; },
            getBearerToken: () => '', getSupabaseAdmin: () => db, assertSessionActive: async () => {}
        };
        return originalRequire(id);
    } });
    vm.runInContext(source, context);
    return { calls, slots, release, async get() {
        const response = await context.exports.handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {
            instructor: 'Audit', start: '2030-01-07T00:00:00Z', end: '2030-01-13T23:59:59Z'
        } });
        return { status: response.statusCode, ...JSON.parse(response.body) };
    } };
}

test('Independent metadata reads start together and preserve latest registration, profile fallback and transmission precedence', async () => {
    const f = fixture();
    const pending = f.get();
    await settle();
    const metadataReads = f.calls.filter(call => ['inscription_notifications', 'users'].includes(call.table));
    try {
        assert.equal(metadataReads.length, 2, 'Both reads start before either response is released');
        assert.ok(metadataReads.every(call => call.started));
        for (const call of metadataReads) {
            assert.deepEqual(Array.from(call.filters.find(filter => filter[0] === 'user_email' || filter[0] === 'email')[1]),
                ['ada@example.invalid', 'bob@example.invalid', 'charly@example.invalid']);
        }
        const registration = metadataReads.find(call => call.table === 'inscription_notifications');
        assert.equal(registration.orders[0][0], 'created_at');
        assert.equal(registration.orders[0][1].ascending, false);
    } finally { f.release(); }
    const response = await pending;
    assert.equal(response.status, 200);
    const unrecorded = { attendance: null, attendance_status: 'unrecorded', attendance_storage_ready: true };
    const expected = f.slots.slice(0, 5).map((slot, index) => ({ ...slot, source_slot_status: slot.status,
        ...unrecorded, birthday_on_lesson: index === 0,
        booking_status_mismatch: false, reservations: (slot.reservations || []).map(row => ({ ...row, ...unrecorded, telephone: '' })),
        pack: ['latest-pack', 'profile-fallback', null, null, null][index],
        transmission_type: ['manual', 'auto', 'auto', null, null][index] }));
    expected.push({ ...f.slots[7], source_slot_status: 'booked', source_slot_notes: '', status: 'indisponible',
        ...unrecorded, birthday_on_lesson: false,
        booking_status_mismatch: true, reopen_blocked: true,
        notes: 'INDISPONIBLE - Réservation absente ou annulée (à vérifier)', pack: null, transmission_type: null });
    assert.deepEqual(response.slots, expected);
    assert.equal(response.instructor, 'Audit');
});

test('visible reservations retain the current pupil phone and a reservation fallback without exposing raw contact fields', async () => {
    const f = fixture({ studentPhones: true });
    const pending = f.get();
    await settle(); f.release();
    const response = await pending;
    assert.equal(response.status, 200);
    assert.equal(response.slots.find(slot => slot.id === 'ada').reservations[0].telephone, '+33600000001');
    assert.equal(response.slots.find(slot => slot.id === 'bob').reservations[0].telephone, '+33600000002');
    assert.equal(response.slots.find(slot => slot.id === 'charly').reservations[0].telephone, '');
    assert.equal(response.slots.find(slot => slot.id === 'namesake'), undefined,
        'a matching instructor name never exposes another instructor reservation');
    for (const slot of response.slots) {
        for (const row of slot.reservations) assert.equal(row.phone, undefined, 'only the intended telephone field is restored');
    }
});

test('birthday uses the local day in Paris, ignores absence and validates leap day', () => {
    const { isLessonBirthday } = originalRequire('./_lib/lesson-birthday');
    assert.equal(isLessonBirthday('2026-11-04T23:30:00Z', '2000-11-05'), true);
    assert.equal(isLessonBirthday('2026-11-04T23:30:00Z', '2000-11-04'), false);
    assert.equal(isLessonBirthday('2026-11-04T23:30:00Z', '2000-11-05', 'absent'), false);
    assert.equal(isLessonBirthday('2028-02-29T08:00:00Z', '2004-02-29'), true);
    assert.equal(isLessonBirthday('2028-02-29T08:00:00Z', '2003-02-29'), false);
});

for (const failedTable of ['users', 'inscription_notifications']) {
    test(`A failed ${failedTable} dependency returns an error without partial or fabricated student metadata`, async () => {
        const f = fixture({ failedTable });
        const pending = f.get();
        await settle(); f.release();
        const response = await pending;
        assert.equal(response.status, 500);
        assert.equal(response.ok, false);
        assert.equal(response.error, 'INSTRUCTOR_PLANNING_FAILED');
        assert.equal(response.slots, undefined);
    });
}

test('Parallel metadata reads keep pagination beyond one thousand rows and all visible scheduled students', async () => {
    const f = fixture({ paginated: true });
    const pending = f.get();
    await settle(); f.release();
    const response = await pending;
    assert.equal(response.status, 200);
    assert.equal(response.slots.find(slot => slot.id === 'ada').pack, 'latest-pack');
    assert.equal(response.slots.find(slot => slot.id === 'charly').transmission_type, 'auto');
    for (const table of ['inscription_notifications', 'users']) {
        const pages = f.calls.filter(call => call.table === table).flatMap(call => call.ranges);
        assert.deepEqual(pages, [[0, 999], [1000, 1999]]);
    }
});

test('A week containing no students avoids metadata reads and retains unavailable and exam slots', async () => {
    const f = fixture({ noStudents: true });
    const response = await f.get();
    assert.equal(response.status, 200);
    assert.deepEqual(response.slots.map(slot => slot.id), ['blocked', 'exam']);
    assert.equal(f.calls.filter(call => ['users', 'inscription_notifications'].includes(call.table)).length, 0);
});

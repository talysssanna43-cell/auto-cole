const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function fixture(role) {
    const slots = [
        { id: 'historical-done', status: 'indisponible', notes: 'INDISPONIBLE - Ancien bloc' },
        { id: 'active-second', status: 'booked', notes: '[VEHICLE:c3-1]' },
        { id: 'cancelled-only', status: 'booked', notes: 'Old slot note' },
        { id: 'plain-block', status: 'indisponible', notes: 'INDISPONIBLE - Formation' },
        { id: 'opening-with-booking', status: 'available', notes: '[ADMIN_OPEN]' }
    ].map((slot, index) => ({ ...slot, instructor: 'Nail', instructor_id: 'teacher',
        start_at: `2000-01-03T${String(9 + index).padStart(2, '0')}:00:00Z`,
        end_at: `2000-01-03T${String(9 + index).padStart(2, '0')}:45:00Z` }));
    const reservations = [
        { id: 'done', slot_id: 'historical-done', status: 'done', email: 'done@example.invalid' },
        { id: 'cancelled-first', slot_id: 'active-second', status: 'cancelled', email: 'cancelled@example.invalid' },
        { id: 'active', slot_id: 'active-second', status: 'pending', email: 'active@example.invalid' },
        { id: 'cancelled', slot_id: 'cancelled-only', status: 'cancelled', email: 'cancelled@example.invalid' },
        { id: 'opening-active', slot_id: 'opening-with-booking', status: 'booked', email: 'opening@example.invalid' }
    ].map(reservation => ({ ...reservation, first_name: reservation.id, last_name: 'Test' }));
    slots.forEach(slot => { slot.reservations = reservations.filter(reservation => reservation.slot_id === slot.id); });
    const before = JSON.stringify({ slots, reservations }), reads = [];
    const profiles = ['done', 'active', 'opening'].map(name => ({ email: name + '@example.invalid',
        prenom: name, nom: 'Profile', lesson_unit_minutes: 45, hours_goal: 20, hours_completed_initial: 2 }));
    const db = { from(table) {
        const read = { table, filters: [] }; reads.push(read);
        return {
            select(fields) { read.fields = fields; return this; },
            eq(...filter) { read.filters.push(filter); return this; },
            ilike(...filter) { read.filters.push(filter); return this; },
            in(...filter) { read.filters.push(filter); return this; },
            gte() { return this; }, lte() { return this; }, order() { return this; },
            maybeSingle: async () => ({ data: { id: 'teacher', prenom: 'Nail', nom: 'Test', is_active: true }, error: null }),
            limit: async () => ({ data: [{ id: 'teacher', prenom: 'Nail', nom: 'Test' }] }),
            async range() {
                const data = table === 'slots' ? slots : table === 'users' ? profiles
                    : table === 'inscription_notifications' ? []
                    : read.fields.includes('slots(') ? reservations.map(reservation => ({ ...reservation,
                        slots: slots.find(slot => slot.id === reservation.slot_id) })) : reservations;
                return { data, error: null };
            }
        };
    } };
    const name = role === 'admin' ? 'admin-planning-data' : 'instructor-planning-data';
    const file = path.join(__dirname, '../netlify/functions', name + '.js'), originalRequire = createRequire(file);
    const context = vm.createContext({ exports: {}, Date, console: { error() {} }, require(id) {
        if (id === './_lib/auth') return { verifySession: () => ({ email: 'teacher@example.invalid', app_role: role }),
            getBearerToken: () => '', getSupabaseAdmin: () => db, assertSessionActive: async () => {} };
        return originalRequire(id);
    } });
    vm.runInContext(fs.readFileSync(file, 'utf8'), context);
    return { reads, slots, reservations, async get() {
        const response = await context.exports.handler({ httpMethod: 'GET', queryStringParameters: {
            type: 'booked-slots', instructor: 'Nail', start: '2000-01-03T00:00:00Z', end: '2000-01-09T23:59:59Z'
        } });
        assert.equal(response.statusCode, 200);
        assert.equal(JSON.stringify({ slots, reservations }), before, 'Display reads must preserve every source record');
        return JSON.parse(response.body);
    } };
}

test('admin planning displays a real completed reservation over a stale unavailable flag and prefers an active link over a cancelled one', async () => {
    const f = fixture('admin'), result = await f.get();
    const booking = id => result.items.find(item => item.booking.slot_uuid === id).booking;
    const historical = booking('historical-done');
    assert.equal(historical.status, 'done');
    assert.equal(historical.source_slot_status, 'indisponible');
    assert.equal(historical.booking_status_mismatch, true);
    assert.equal(historical.student.reservation_id, 'done');
    assert.equal(historical.student.email, 'done@example.invalid');
    assert.equal(historical.student.hours_completed, 3, 'The existing contract arithmetic is preserved');
    const active = booking('active-second');
    assert.equal(active.status, 'booked');
    assert.equal(active.student.reservation_id, 'active');
    assert.equal(active.student.email, 'active@example.invalid');
    assert.equal(active.student.hours_completed, 3, 'The cancelled link contributes no course');
    const stale = booking('cancelled-only');
    assert.equal(stale.status, 'indisponible');
    assert.equal(stale.source_slot_status, 'booked');
    assert.equal(stale.student, null);
    assert.equal(stale.reopen_blocked, true);
    assert.match(stale.notes, /Réservation absente ou annulée/);
    assert.equal(booking('opening-with-booking').status, 'booked', 'A stale opening cannot expose an occupied interval');
    const studentRead = f.reads.find(read => read.table === 'users');
    assert.deepEqual(Array.from(studentRead.filters.find(filter => filter[0] === 'email')[1]).sort(),
        ['active@example.invalid', 'done@example.invalid', 'opening@example.invalid']);
});

test('instructor planning applies the same reservation precedence and never treats a cancelled-only link as a course', async () => {
    const f = fixture('instructor'), result = await f.get();
    const slot = id => result.slots.find(row => row.id === id);
    assert.equal(slot('historical-done').status, 'done');
    assert.equal(slot('historical-done').source_slot_status, 'indisponible');
    assert.equal(slot('historical-done').reservations[0].id, 'done');
    assert.equal(slot('active-second').reservations.length, 1);
    assert.equal(slot('active-second').reservations[0].id, 'active');
    assert.equal(slot('cancelled-only').status, 'indisponible');
    assert.equal(slot('cancelled-only').reservations.length, 0);
    assert.equal(slot('cancelled-only').reopen_blocked, true);
    assert.equal(slot('opening-with-booking').status, 'booked');
    assert.equal(result.slots.filter(row => ['booked', 'done', 'completed'].includes(row.status)).length, 3);
});

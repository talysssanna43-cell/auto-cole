const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..');

function deferred() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
}
function authFixture() {
    const localStorage = new Map(), sessionStorage = new Map(), requests = [];
    for (const store of [localStorage, sessionStorage]) {
        store.getItem = key => store.get(key) || null;
        store.setItem = (key, value) => store.set(key, value);
        store.removeItem = key => store.delete(key);
    }
    sessionStorage.setItem('ae_access_token', 'session-a');
    const context = { window: {}, supabase: { createClient: () => ({}) }, localStorage, sessionStorage, fetch: () => {
        const request = deferred(); requests.push(request); return request.promise;
    } };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'assets/js/supabaseClient.js'), 'utf8'), context);
    return { ...context, requests, auth: context.window.authSession };
}
const valid = (name = 'Alice') => ({ ok: true, json: async () => ({ ok: true, user: { prenom: name, role: 'student' } }) });

test('simultaneous auth checks share one request, but a subsequent check verifies again', async () => {
    const f = authFixture();
    const first = f.auth.verify(), second = f.auth.requireRole('student');
    assert.equal(f.requests.length, 1);
    f.requests[0].resolve(valid());
    assert.equal((await first).prenom, 'Alice');
    assert.equal((await second).prenom, 'Alice');
    const later = f.auth.verify();
    assert.equal(f.requests.length, 2);
    f.requests[1].resolve({ ok: false });
    assert.equal(await later, null);
    assert.equal(f.auth.getToken(), '');
});

test('logout during an auth request cannot be reversed by the late response', async () => {
    const f = authFixture(), checking = f.auth.verify();
    f.auth.logout();
    f.requests[0].resolve(valid());
    assert.equal(await checking, null);
    assert.equal(f.auth.getCachedUser(), null);
    assert.equal(f.auth.getToken(), '');
});

test('an old-account response cannot erase or restore a switched account', async () => {
    for (const response of [valid('Alice'), { ok: false }]) {
        const f = authFixture(), old = f.auth.verify();
        f.sessionStorage.setItem('ae_access_token', 'session-b');
        const current = f.auth.verify();
        assert.equal(f.requests.length, 2);
        f.requests[0].resolve(response);
        assert.equal(await old, null);
        assert.equal(f.auth.getToken(), 'session-b');
        f.requests[1].resolve(valid('Bob'));
        assert.equal((await current).prenom, 'Bob');
        assert.equal(f.auth.getCachedUser().prenom, 'Bob');
    }
});

function loadEndpoint(relative, mocks) {
    const full = path.join(root, relative), module = { exports: {} }, native = createRequire(full);
    vm.runInNewContext(fs.readFileSync(full, 'utf8'), { module, exports: module.exports, require: key => mocks[key] || native(key), console: { error() {} }, URLSearchParams });
    return module.exports;
}

test('dashboard reads run concurrently after authorization and keep historical lessons out of the current balance', async () => {
    let authorized = false;
    const pending = [], allStarted = deferred();
    const user = { id: 1, email: 'student@example.test', forfait: 'tarif-chill-5', lesson_unit_minutes: 45, hours_goal: 5, active_lesson_contract_id: 'current' };
    const rows = {
        users: user,
        reservations: [
            { id: 1, status: 'done', lesson_contract_id: 'old', slots: { start_at: '2026-09-01T09:00:00Z', end_at: '2026-09-01T11:00:00Z', instructor: 'Nail' } },
            { id: 2, status: 'done', lesson_contract_id: 'current', slots: { start_at: '2026-09-02T09:00:00Z', end_at: '2026-09-02T09:45:00Z', instructor: 'Nail' } }
        ], pack_purchase_orders: [], student_pack_change_orders: [], lesson_contracts: [{ id: 'old', status: 'closed' }],
        inscription_notifications: null,
        lesson_attendance:[{reservation_id:1,status:'absent'}]
    };
    const db = { async rpc() { return { error: { code: 'PGRST202' } }; }, from(table) {
        assert.equal(authorized, true);
        const query = new Proxy({}, { get(_, key) {
            if (key === 'then') return (resolve, reject) => {
                if (table === 'users' || table === 'lesson_attendance') return Promise.resolve({ data: rows[table], error: null }).then(resolve, reject);
                const gate = deferred(); pending.push({ table, gate });
                if (pending.length === 6) allStarted.resolve();
                return gate.promise.then(() => ({ data: rows[table], error: null })).then(resolve, reject);
            };
            return () => query;
        } });
        return query;
    } };
    const handler = loadEndpoint('netlify/functions/student-dashboard-data.js', {
        './_lib/auth': { verifySession: () => ({ app_role: 'student', email: user.email }), getBearerToken: () => '', getSupabaseAdmin: () => db, assertSessionActive: async () => { authorized = true; }, getEnv: () => undefined },
        './_lib/http': { handleOptions: () => null, response: (statusCode, body) => ({ statusCode, body }) }
    }).handler;
    const result = handler({ httpMethod: 'GET' });
    let timeout;
    try {
        await Promise.race([allStarted.promise, new Promise((_, reject) => { timeout = setTimeout(() => reject(Error('Dashboard queries ran sequentially')), 500); })]);
    } finally { clearTimeout(timeout); pending.forEach(({ gate }) => gate.resolve()); }
    const response = await result;
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.sessions.length, 2);
    assert.equal(response.body.totals.completed_hours, 1);
    assert.equal(response.body.totals.remaining_hours, 4);
    assert.equal(response.body.totals.absent_units,0,'historical absences do not consume the current contract');
    assert.equal(response.body.totals.attended_completed_units,1);
    assert.equal(response.body.lesson_contract_history.length, 1);
});

test('a calendar-month read covers the last day and returns occupancy without querying pupil identities', async () => {
    const { loadBookedSlots } = require('../netlify/functions/student-planning-data')._test;
    const start = '2026-11-30T23:00:00.000Z';
    const end = '2026-12-31T23:00:00.000Z';
    const calls = [];
    const slot = { id: 'occupied', instructor: 'Nail', start_at: '2026-12-31T08:00:00.000Z',
        end_at: '2026-12-31T08:45:00.000Z', status: 'booked', notes: 'private' };
    const db = { from(table) {
        assert.equal(table, 'slots');
        const query = new Proxy({}, { get(_, method) {
            if (method === 'range') return async () => ({ data: [slot,
                { ...slot, id: 'opening', status: 'available', notes: 'private [ADMIN_OPEN]' },
                { ...slot, id: 'regular', status: 'available', notes: '' }] });
            return (...args) => { calls.push([method, ...args]); return query; };
        } });
        return query;
    } };
    const result = await loadBookedSlots(db, { instructor: 'Nail', start, end }, 'pupil@example.invalid', { month: true });
    assert.deepEqual(result.range, { start, end });
    assert.ok(calls.some(([method, field, date]) => method === 'lt' && field === 'start_at' && date === end));
    assert.deepEqual(result.items.map(item => [item.id, item.notes]), [['occupied', ''], ['opening', '[ADMIN_OPEN]']]);
    await loadBookedSlots(db, { instructors: JSON.stringify(['Nail', 'Anne', 'Éric']), start, end }, 'pupil@example.invalid', { month: true });
    assert.ok(calls.some(([method, field, names]) => method === 'in' && field === 'instructor' && names.join(',') === 'Nail,Anne'));
    await assert.rejects(loadBookedSlots(db, { instructor: 'Nail', start, end: '2027-01-30' }, '', { month: true }), /INVALID_PLANNING_RANGE/);
});

test('instructor metadata queries overlap and the retired instructor remains hidden', async () => {
    const { loadInstructors } = require('../netlify/functions/student-planning-data')._test;
    const pending = [], allStarted = deferred();
    const db = { from(table) {
        const query = new Proxy({}, { get(_, key) {
            if (key === 'range') return async () => {
                const gate = deferred(); pending.push(gate);
                if (pending.length === 3) allStarted.resolve();
                await gate.promise;
                return { data: table === 'instructors' ? ['Nail', 'Daho'].map(prenom => ({ id: prenom, prenom, is_active: true, visible_to_students: true })) : [], error: null };
            };
            return () => query;
        } });
        return query;
    } };
    const result = loadInstructors(db);
    let timeout;
    try {
        await Promise.race([allStarted.promise, new Promise((_, reject) => { timeout = setTimeout(() => reject(Error('Instructor queries ran sequentially')), 500); })]);
    } finally { clearTimeout(timeout); pending.forEach(gate => gate.resolve()); }
    assert.deepEqual((await result).instructors.map(item => item.prenom), ['Nail']);
});

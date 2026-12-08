const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { parseHTML } = require('linkedom');
const root = path.join(__dirname, '..');

test('application JWTs have an independent signer, audience and no Supabase role claim', () => {
    const auth = require('../netlify/functions/_lib/auth');
    const keys = ['APP_SESSION_SECRET', 'SUPABASE_JWT_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SERVICE_KEY'];
    const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    try {
        process.env.SUPABASE_JWT_SECRET = 'synthetic-supabase-project-secret-of-at-least-32-bytes';
        delete process.env.APP_SESSION_SECRET;
        assert.throws(() => auth.signSession({ email: 'synthetic@example.invalid', role: 'student' }), /SESSION_SECRET_NOT_CONFIGURED/);
        process.env.APP_SESSION_SECRET = process.env.SUPABASE_JWT_SECRET;
        assert.throws(() => auth.signSession({ email: 'synthetic@example.invalid', role: 'student' }), /MUST_BE_INDEPENDENT/);
        process.env.APP_SESSION_SECRET = 'independent-synthetic-app-key-of-at-least-32-bytes';
        delete process.env.SUPABASE_SERVICE_ROLE_KEY; delete process.env.SUPABASE_SERVICE_KEY;
        const token = auth.signSession({ email: 'synthetic@example.invalid', role: 'student' });
        const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
        assert.equal(payload.aud, 'breteuil-app');
        assert.equal(payload.role, undefined);
        assert.equal(auth.verifySession(token, ['student']).email, 'synthetic@example.invalid');
    } finally { for (const key of keys) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key]; }
});

test('PayPal unpaid recovery preserves old references, blocks wrong passwords and refuses processing payments', async () => {
    const { releasePendingPayPal } = require('../netlify/functions/_lib/release-pending-paypal');
    const previous = { stripe_payment_intent_id: 'PAYPAL123456789', profile: { password_hash: 'owner-hash' }, expires_at: '2020-01-01' };
    const writes = [], requests = [];
    const db = { from(table) { const q = { update(value) { writes.push([table, value]); return q; }, eq() { return q; }, is() { return q; }, select() { return q; },
        maybeSingle: async () => ({ data: { stripe_payment_intent_id: previous.stripe_payment_intent_id } }) }; return q; } };
    const verify = password => password === 'owner-password';
    const request = async url => { requests.push(url); return { status: 'CREATED' }; };
    await assert.rejects(releasePendingPayPal(db, [previous], 'wrong-password', verify, request), /REGISTRATION_ALREADY_STARTED/);
    assert.equal(requests.length, 0); assert.equal(writes.length, 0);
    assert.deepEqual(await releasePendingPayPal(db, [previous], 'owner-password', verify, request), []);
    assert.equal(writes.length, 0, 'old reservation remains active until the atomic replacement RPC');
    for (const status of ['APPROVED', 'COMPLETED']) {
        const before = writes.length;
        await assert.rejects(releasePendingPayPal(db, [previous], 'owner-password', verify, async () => ({ status })), /PAYMENT_ALREADY_PROCESSING/);
        assert.equal(writes.length, before);
    }
});

function endpoint(role = 'admin', result = [], authError = '', rpcError = null) {
    const file = path.join(root, 'netlify/functions/private-data.js');
    const realRequire = createRequire(file), calls = [];
    const db = { rpc: async (name, args) => { calls.push(['rpc', name, args]); return { data: { ok: true }, error: rpcError }; }, from(table) {
        calls.push(['from', table]); const q = {};
        for (const method of ['select', 'update', 'insert', 'delete', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'is', 'in', 'like', 'ilike', 'or', 'order', 'range', 'limit', 'single', 'maybeSingle'])
            q[method] = (...args) => { calls.push([method, ...args]); return q; };
        q.then = (ok, fail) => Promise.resolve({ data: result, error: null }).then(ok, fail);
        return q;
    } };
    const context = { exports: {}, console, require(name) {
        if (name === './_lib/auth') return { getSupabaseAdmin: () => db, getBearerToken: () => '',
            verifySession: () => { if (authError) throw new Error(authError); return { app_role: role, email: 'Own_%@Example.Invalid' }; },
            assertSessionActive: async () => {} };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
    return { calls, request: body => context.exports.handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify(body) }) };
}
test('anonymous and non-admin callers cannot use the compatibility route to query slots or mutate accounts', async () => {
    const anon = endpoint('admin', [], 'AUTH_REQUIRED');
    assert.equal((await anon.request({ table: 'slots' })).statusCode, 401);
    assert.equal(anon.calls.length, 0);
    const student = endpoint('student');
    assert.equal((await student.request({ table: 'slots', select: '*' })).statusCode, 403);
    assert.equal((await student.request({ table: 'users', action: 'update', values: { notes_admin: 'x' }, filters: [['eq', 'email', 'other@x']] })).statusCode, 403);
    assert.equal(student.calls.length, 0);
});
test('student joins force a credential-free projection and an escaped server-owned email restriction', async () => {
    const api = endpoint('student');
    assert.equal((await api.request({ table: 'reservations', select: '*,slots(*)', filters: [['eq', 'email', 'other@example.invalid']] })).statusCode, 200);
    const select = api.calls.find(row => row[0] === 'select')[1];
    assert.doesNotMatch(select, /\*|notes|password|telephone/);
    assert.deepEqual(api.calls.find(row => row[0] === 'ilike'), ['ilike', 'email', 'Own\\_\\%@Example.Invalid']);
    assert.ok(api.calls.some(row => row[0] === 'eq' && row[2] === 'other@example.invalid'), 'caller filter can only narrow server ownership');
});

test('hidden team notes cannot be probed by a pupil through predicates, OR clauses or ordering', async () => {
    for (const body of [
        { filters: [['ilike', 'notes_admin', '%STAFF-ONLY%']] },
        { filters: [['or', 'notes_admin.ilike.%STAFF-ONLY%']] },
        { order: [{ column: 'notes_admin' }] },
        { filters: [['eq', 'is_admin', true]] }
    ]) {
        const api = endpoint('student', [{ id: 'own-id', prenom: 'Camille' }]);
        assert.equal((await api.request({ table: 'users', select: 'id,prenom', ...body })).statusCode, 400);
    }
    const allowed = endpoint('student', [{ id: 'own-id', prenom: 'Camille' }]);
    assert.equal((await allowed.request({ table: 'users', filters: [['ilike', 'prenom', 'Cam%']], order: [{ column: 'prenom' }] })).statusCode, 200);
    const reservations = endpoint('student');
    assert.equal((await reservations.request({ table: 'reservations', filters: [['gte', 'slots.start_at', '2027-01-01']],
        order: [{ column: 'created_at' }] })).statusCode, 200);
});
test('admin selectors, aliases, filter and joined relation tricks cannot extract credentials', async () => {
    for (const body of [
        { select: 'alias:password_hash' }, { select: 'instructors(password)' }, { select: 'profile->>password_hash' },
        { select: 'unknown_private_relation(*)' }, { filters: [['eq', 'password_hash', 'guess']] },
        { filters: [['or', 'password.ilike.%guess%,email.eq.x']] }, { order: [{ column: 'password_hash' }] }
    ]) {
        const api = endpoint();
        assert.equal((await api.request({ table: 'users', ...body })).statusCode, 400, JSON.stringify(body));
    }
    const api = endpoint('admin', [{ email: 'valid@example.invalid', password: 'legacy', password_hash: 'hash', profile: { password_hash: 'nested', prenom: 'Camille' } }]);
    const reply = await api.request({ table: 'users', select: '*' });
    assert.equal(reply.statusCode, 200);
    assert.doesNotMatch(reply.body, /legacy|nested|password/);
    assert.match(reply.body, /Camille|valid@example/);
});
test('normal admin exam notes, pupil search and notes updates remain available; financial or credential updates do not', async () => {
    const api = endpoint('admin', [{ id: 'slot', notes: 'PERMIS_JSON::private' }]);
    assert.equal((await api.request({ table: 'slots', select: 'id,start_at,end_at,instructor,notes', filters: [['eq', 'status', 'permis']] })).statusCode, 200);
    assert.equal((await api.request({ table: 'users', select: 'email,prenom,nom,telephone,transmission_type,forfait',
        filters: [['or', 'prenom.ilike.%Cam%,nom.ilike.%Cam%,email.ilike.%Cam%']], limit: 10 })).statusCode, 200);
    assert.equal((await api.request({ table: 'users', action: 'update', values: { notes_admin: "O'Connor & Fils" }, filters: [['eq', 'email', 'valid@example.invalid']] })).statusCode, 200);
    for (const values of [{ password_hash: 'x' }, { hours_goal: 999 }, { is_admin: true }])
        assert.equal((await api.request({ table: 'users', action: 'update', values, filters: [['eq', 'email', 'x']] })).statusCode, 400);
});
test('absence blocks use a server compare-and-set and cannot overwrite a booked lesson', async () => {
    const api = endpoint();
    assert.equal((await api.request({ table: 'slots', action: 'update', values: {
        status: 'indisponible', notes: 'CONGES', end_at: '2027-01-01T10:00:00Z' }, filters: [['eq', 'id', 'slot']] })).statusCode, 200);
    const guard = api.calls.find(row => row[0] === 'in');
    assert.equal(guard[1], 'status');
    assert.deepEqual(Array.from(guard[2]), ['available', 'indisponible']);
    assert.equal((await api.request({ table: 'slots', action: 'delete', filters: [['eq', 'id', 'slot']] })).statusCode, 400);
});

test('secretary cancellation follow-up can read one slot without notes, but cannot browse or alter pupil accounts', async () => {
    const api = endpoint('secretary', { id: 'slot', start_at: '2027-01-01', notes: 'private exam candidate' });
    const reply = await api.request({ table: 'slots', select: '*', filters: [['eq', 'id', 'slot']], single: 'one' });
    assert.equal(reply.statusCode, 200);
    assert.doesNotMatch(reply.body, /notes|private exam/);
    assert.equal((await api.request({ table: 'slots', select: '*' })).statusCode, 403);
    assert.equal((await api.request({ table: 'users', select: '*' })).statusCode, 403);
});

test('exam deletion preserves the existing atomic reservation and exam-result guards', async () => {
    const id = '00000000-0000-0000-0000-000000000001';
    for (const role of ['admin', 'secretary']) {
        const api = endpoint(role);
        const body = { table: 'slots', action: 'delete', select: 'id', filters: [['eq', 'id', id], ['eq', 'status', 'permis']] };
        assert.equal((await api.request(body)).statusCode, 200);
        assert.deepEqual(JSON.parse(JSON.stringify(api.calls)), [['rpc', 'cancel_exam_block_atomic', { p_slot_id: id }]]);
        const blocked = endpoint(role, [], '', { message: 'EXAM_RESULT_ALREADY_RECORDED' });
        assert.equal((await blocked.request(body)).statusCode, 409);
        assert.equal(blocked.calls.some(row => row[0] === 'delete'), false);
    }
});
test('real browser SDK compatibility forwards bounded query operations to Netlify with the current app token', async () => {
    const storage = new Map([['ae_access_token', 'synthetic-app-token']]), calls = [];
    const context = { window: {}, localStorage: { getItem: key => storage.get(key) }, sessionStorage: { getItem: () => '' },
        supabase: { createClient: () => ({ from: table => ({ publicTable: table }) }) },
        fetch: async (url, options) => { calls.push([url, options]); return { ok: true, json: async () => ({ data: [{ id: 'slot' }], error: null }) }; } };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'assets/js/supabaseClient.js'), 'utf8'), context);
    const q = context.window.supabaseClient.from('slots').delete().eq('id', 'slot').eq('status', 'permis').select('id');
    assert.equal((await q).data[0].id, 'slot'); await q;
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], '/.netlify/functions/private-data');
    assert.equal(calls[0][1].headers.Authorization, 'Bearer synthetic-app-token');
    assert.equal(JSON.parse(calls[0][1].body).action, 'delete');
    storage.clear();
    assert.equal((await context.window.supabaseClient.from('users').select('*')).error.code, 'AUTH_REQUIRED');
    assert.equal(calls.length, 1);
});
test('referral welcome accepts historical and modern codes while URL markup never reaches the DOM', () => {
    const source = fs.readFileSync(path.join(root, 'assets/js/inscription.js'), 'utf8');
    const { document } = parseHTML('<html><body><div id="step1"></div></body></html>');
    const context = { document };
    for (const name of ['normalizeRegistrationReferralCode', 'showReferralWelcome']) {
        const start = source.indexOf('function ' + name + '(');
        vm.runInNewContext(source.slice(start, source.indexOf('\n}', start) + 2), context);
    }
    for (const value of ['<img src=x onerror=alert(1)>', 'BRET-AAAA0000<script>', 'a&quot;b', 'abc/def']) context.showReferralWelcome(value);
    assert.equal(document.querySelector('#step1').children.length, 0);
    for (const value of ['bret aabb0011', 'OLD123']) context.showReferralWelcome(value);
    assert.deepEqual([...document.querySelectorAll('strong')].map(node => node.textContent), ['OLD123', 'BRET-AABB0011']);
    assert.equal(document.querySelector('img,script'), null);
});
test('Stripe and PayPal share a canonical account quota before any checkout allocation', async () => {
    const { checkoutRateLimit } = require('../netlify/functions/_lib/checkout-rate-limit');
    const event = { headers: { 'x-nf-client-connection-ip': '192.0.2.178' } };
    const email = `checkout-${process.pid}@example.invalid`;
    for (let i = 0; i < 6; i++) assert.equal(await checkoutRateLimit(event, i % 2 ? email.toUpperCase() : ` ${email} `), null);
    assert.equal((await checkoutRateLimit(event, email)).statusCode, 429);
    assert.equal((await checkoutRateLimit({ headers: { 'x-nf-client-connection-ip': '192.0.2.179' } }, email)).statusCode, 429);
    assert.equal(await checkoutRateLimit(event, `other-${process.pid}@example.invalid`), null);
});

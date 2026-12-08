const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const file = path.join(__dirname, '../netlify/functions/auth-login.js');
const realRequire = createRequire(file);
const auth = realRequire('./_lib/auth');

function fixture(passwordHash, resetDuringMigration = false) {
    const writes = [], reads = [];
    const account = { id: 'isolated-user', email: 'student@example.invalid', password_hash: passwordHash };
    const db = { from(table) {
        reads.push(table);
        let updating = false;
        const query = {
            select() { return this; }, ilike() { return this; }, not() { return this; },
            in() { return this; }, order() { return this; }, limit() { return this; }, eq() { return this; }, neq() { return this; }, is() { return this; },
            update(value) { updating = true; writes.push(value); return this; },
            async maybeSingle() { return { data: updating && resetDuringMigration ? null : table === 'users' ? account : null }; },
            then(resolve, reject) { return Promise.resolve({ data: table === 'inscription_notifications'
                ? [{ legacy_password_hash: auth.hashPassword('OldPassword123!'), status: 'approved' }] : null }).then(resolve, reject); }
        };
        return query;
    } };
    const context = { exports: {}, console: { error() {} }, require(name) {
        if (name === './_lib/auth') return { ...auth, getSupabaseAdmin: () => db,
            getEnv: () => '', assertStudentEnrollmentAccess: async () => {},
            signSession: () => 'isolated-session', publicProfile: () => ({}) };
        if (name === './_lib/rate-limit') return { consumeRateLimit: () => ({ allowed: true }) };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    return { writes, reads, login: password => context.exports.handler({ httpMethod: 'POST', headers: {},
        body: JSON.stringify({ email: account.email, password }) }) };
}

test('a reset hash is authoritative; old registration passwords cannot replace it', async () => {
    for (const hash of [auth.hashPassword('NewPassword456!'), auth.sha256('NewPassword456!'), 'scrypt$broken', 'unknown-format']) {
        const f = fixture(hash);
        assert.equal((await f.login('OldPassword123!')).statusCode, 401);
        assert.equal(f.writes.length, 0);
        assert.equal(f.reads.includes('inscription_notifications'), false);
    }
});

test('a concurrent reset that wins the credential comparison prevents legacy session issuance', async () => {
    const f = fixture(null, true);
    assert.equal((await f.login('OldPassword123!')).statusCode, 401);
});

test('current credentials and migration of a genuinely missing credential still work', async () => {
    const current = fixture(auth.hashPassword('NewPassword456!'));
    assert.equal((await current.login('NewPassword456!')).statusCode, 200);
    assert.equal(current.writes.length, 0);
    for (const empty of [null, '']) {
        const legacy = fixture(empty);
        assert.equal((await legacy.login('OldPassword123!')).statusCode, 200);
        assert.equal(legacy.writes.length, 1);
        assert.equal(auth.verifyPassword('OldPassword123!', legacy.writes[0].password_hash), true);
    }
});

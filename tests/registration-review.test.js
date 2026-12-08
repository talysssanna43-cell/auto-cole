const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { listRegistrationReviews, withStudentInfo } = require('../netlify/functions/_lib/registration-review');

function database(notifications, users = [], profileError = null, notificationResponse = null) {
    const calls = [];
    return { calls, from(table) {
        const call = { table, filters: [] }; calls.push(call);
        return { select(fields) { call.fields = fields; return this; },
            is(...args) { call.filters.push(['is', ...args]); return this; },
            neq(...args) { call.filters.push(['neq', ...args]); return this; },
            or(...args) { call.filters.push(['or', ...args]); return this; },
            not(...args) { call.filters.push(['not', ...args]); return this; },
            gte(...args) { call.filters.push(['gte', ...args]); return this; },
            order(...args) { call.order = args; return this; },
            in(...args) { call.filters.push(['in', ...args]); return this; },
            then(resolve, reject) { return Promise.resolve(table === 'users'
                ? { data: users, error: profileError }
                : notificationResponse ? notificationResponse(call) : { data: notifications, error: null }).then(resolve, reject); }
        };
    } };
}

test('balance adjustments never become registrations; genuine cash, free and no-pack registrations remain', async () => {
    const originals = [
        { id: 'admin-credit', pack: 'Ajout de solde admin', payment_method: 'cash', status: 'approved' },
        { id: 'cash', pack: 'chill', payment_method: 'cash', status: 'approved' },
        { id: 'free', pack: 'code', payment_method: 'free', status: 'approved' },
        { id: 'no-pack', pack: null, payment_method: 'none', status: 'pending' }
    ];
    const snapshot = JSON.stringify(originals);
    const db = database(originals);
    assert.deepEqual((await listRegistrationReviews(db)).data.map(item => item.id), ['cash', 'free', 'no-pack']);
    assert.equal(JSON.stringify(originals), snapshot);
    const query = db.calls[0];
    assert.ok(query.filters.some(filter => filter[0] === 'or' && filter[1] === 'pack.is.null,pack.neq."Ajout de solde admin"'));
    assert.ok(query.filters.some(filter => filter[0] === 'is' && filter[1] === 'admin_reviewed_at'));
    assert.ok(!query.fields.includes('*'));
});

test('missing contact info comes from the actual student without overwriting registration facts', async () => {
    const notification = { id: 'new', user_email: 'student@example.invalid', pack: 'code', user_telephone: 'snapshot-phone',
        user_adresse: '', user_date_naissance: null, code_obtained: false, amount_paid: 0 };
    const db = database([notification], [{ email: notification.user_email, prenom: 'Élève', nom: 'Exemple', telephone: 'new-phone',
        date_nais: '2000-01-01', adresse: 'Adresse de test', code_postal: '13006', ville: 'Marseille', numero_neph: 'test-neph' }]);
    const result = (await listRegistrationReviews(db)).data[0];
    assert.equal(result.user_telephone, 'snapshot-phone');
    assert.equal(result.user_adresse, 'Adresse de test');
    assert.equal(result.user_date_naissance, '2000-01-01');
    assert.equal(result.user_name, 'Élève Exemple');
    assert.equal(result.numero_neph, 'test-neph');
    assert.equal(result.code_obtained, false);
    assert.equal(result.amount_paid, 0);
    assert.equal(notification.user_adresse, '');
    assert.equal(db.calls.filter(call => call.table === 'users').length, 1);
    assert.doesNotMatch(db.calls[1].fields, /password|documents|\*/);
});

test('unknown profile info stays unknown and does not acquire invented data', () => {
    const result = withStudentInfo({ user_email: 'missing@example.invalid', pack: null, user_date_naissance: null });
    assert.equal(result.user_date_naissance, null);
    assert.equal(result.user_telephone, undefined);
    assert.equal(result.pack, null);
});

test('an empty review queue requires no profile reads', async () => {
    const db = database([]);
    assert.deepEqual((await listRegistrationReviews(db)).data, []);
    assert.equal(db.calls.length, 1);
});

test('failed profile reads return an error rather than a fabricated empty queue', async () => {
    const failure = { code: '57014', message: 'timeout' };
    const result = await listRegistrationReviews(database([{ user_email: 'student@example.invalid', pack: 'code' }], [], failure));
    assert.equal(result.error, failure);
    assert.equal(result.data, null);
});

test('acquisition answers belong to the registration and survive contact-info enrichment unchanged', async () => {
    const notification = { id: 'new', user_email: 'student@example.invalid', pack: 'tarif-premium-auto-5',
        discovery_source: 'other', discovery_source_detail: 'Association du quartier', code_obtained: false };
    const snapshot = JSON.stringify(notification);
    const db = database([notification], [{ email: notification.user_email, prenom: 'Élève', nom: 'Exemple',
        telephone: 'snapshot-phone', date_nais: '2000-01-01', adresse: 'Adresse de test', code_postal: '13006',
        ville: 'Marseille', numero_neph: 'test-neph', discovery_source: 'google', discovery_source_detail: null }]);
    const result = await listRegistrationReviews(db);
    assert.equal(result.error, null);
    assert.equal(result.data[0].discovery_source, 'other');
    assert.equal(result.data[0].discovery_source_detail, 'Association du quartier');
    assert.equal(result.data[0].user_telephone, 'snapshot-phone');
    assert.equal(JSON.stringify(notification), snapshot);
    assert.ok(db.calls[0].fields.split(',').includes('discovery_source'));
    assert.ok(db.calls[0].fields.split(',').includes('discovery_source_detail'));
    assert.ok(db.calls.every(call => typeof call.fields === 'string'), 'Only bounded reads are performed');
});

for (const [code, message] of [
    ['42703', 'column inscription_notifications.discovery_source does not exist'],
    ['PGRST204', "Could not find the 'discovery_source_detail' column of 'inscription_notifications' in the schema cache"]
]) {
    test(`uninstalled discovery migration (${code}) retries the exact legacy registration query without writes`, async () => {
        const complete = { id: 'old', user_email: 'old@example.invalid', user_name: 'Ancien élève', pack: 'boite-auto',
            user_prenom: 'Ancien', user_nom: 'Élève', user_telephone: 'snapshot-phone', user_date_naissance: '2000-01-01',
            user_adresse: 'Adresse de test', user_code_postal: '13006', user_ville: 'Marseille', numero_neph: 'test-neph',
            status: 'approved', admin_reviewed_at: null };
        const snapshot = JSON.stringify(complete);
        const db = database([complete], [], null, call => call.fields.includes('discovery_source')
            ? { data: null, error: { code, message } } : { data: [complete], error: null });
        const result = await listRegistrationReviews(db);
        assert.equal(result.error, null);
        assert.equal(result.data.length, 1);
        assert.equal(result.data[0].id, 'old');
        assert.equal(result.data[0].discovery_source, undefined);
        assert.equal(result.data[0].status, 'approved');
        assert.equal(JSON.stringify(complete), snapshot);
        assert.equal(db.calls.length, 2);
        const [first, retry] = db.calls;
        assert.equal(first.table, retry.table);
        assert.equal(first.fields.split(',').filter(field => !['discovery_source', 'discovery_source_detail'].includes(field)).join(','), retry.fields);
        assert.deepEqual(first.filters, retry.filters);
        assert.deepEqual(first.order, retry.order);
        assert.ok(retry.filters.some(filter => filter[0] === 'is' && filter[1] === 'admin_reviewed_at'));
        assert.ok(retry.filters.some(filter => filter[0] === 'neq' && filter[1] === 'payment_method' && filter[2] === 'admin'));
        assert.ok(!retry.fields.includes('*'));
    });
}

for (const failure of [
    { code: '42703', message: 'column user_telephone does not exist' },
    { code: 'PGRST204', message: "Could not find the 'pack_label' column in the schema cache" },
    { code: '57014', message: 'query timeout reading discovery_source' },
    { code: '42501', message: 'permission denied for discovery_source' }
]) {
    test(`unrelated ${failure.code} (${failure.message}) remains an error with no fallback or fake queue`, async () => {
        const db = database([], [], null, () => ({ data: null, error: failure }));
        const result = await listRegistrationReviews(db);
        assert.equal(result.error, failure);
        assert.equal(result.data, null);
        assert.equal(db.calls.length, 1);
    });
}

test('a failed legacy-schema retry returns its actual error without fabricating notifications', async () => {
    const failure = { code: '57014', message: 'legacy query timeout' };
    const db = database([], [], null, call => call.fields.includes('discovery_source')
        ? { data: null, error: { code: '42703', message: 'column discovery_source does not exist' } }
        : { data: null, error: failure });
    const result = await listRegistrationReviews(db);
    assert.equal(result.error, failure);
    assert.equal(result.data, null);
    assert.equal(db.calls.length, 2);
});

test('registration reviews remain restricted to an active administrator', async () => {
    const file = path.join(__dirname, '../netlify/functions/admin-page-data.js');
    const original = createRequire(file);
    const db = database([]);
    const context = vm.createContext({ exports: {}, console: { error() {} }, require(id) {
        if (id === './_lib/auth') return { getBearerToken() { return ''; }, getSupabaseAdmin() { return db; },
            verifySession() { throw Error('FORBIDDEN'); }, assertSessionActive: async () => {} };
        return original(id);
    } });
    vm.runInContext(fs.readFileSync(file, 'utf8'), context);
    const result = await context.exports.handler({ httpMethod: 'GET', queryStringParameters: { resource: 'registrations' } });
    assert.equal(result.statusCode, 401);
    assert.equal(db.calls.length, 0);
});

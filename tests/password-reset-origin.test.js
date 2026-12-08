const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const http = require('../netlify/functions/_lib/http');

// Execute the real handler with isolated dependencies. No live database or email is used.
const source = fs.readFileSync(path.join(__dirname, '../netlify/functions/request-password-reset.js'), 'utf8');
function fixture(config = {}, account = { id: 'isolated-user', prenom: 'Marie', email: 'student@example.invalid' }, pending = null) {
    const environment = { RESEND_API_KEY: 'isolated-provider-key', RESEND_FROM_EMAIL: 'mail@example.invalid', ...config };
    const inserts = [], messages = [], lookups = [], logs = [];
    const database = { from(table) {
        return {
            select() { return this; },
            limit() { return this; },
            ilike(column, value) { lookups.push({ table, column, value }); return this; },
            async maybeSingle() { return { data: table === 'users' ? account : table === 'pending_registrations' ? pending : null, error: null }; },
            async insert(value) { inserts.push({ table, value }); return { error: null }; }
        };
    } };
    const module = { exports: {} };
    vm.runInNewContext(source, {
        module, exports: module.exports, Buffer, URL,
        console: { error: (...args) => logs.push(args) },
        require(name) {
            if (name === 'crypto') return { randomBytes: size => Buffer.alloc(size, 7) };
            if (name === './_lib/http') return http;
            if (name === './_lib/rate-limit') return { consumeRateLimit: () => ({ allowed: true }) };
            if (name === './_lib/auth') return {
                getEnv: (name, aliases = []) => [name, ...aliases].map(key => environment[key]).find(Boolean) || '',
                getSupabaseAdmin: () => database,
                sha256: value => crypto.createHash('sha256').update(String(value)).digest('hex')
            };
            throw new Error('Unexpected dependency: ' + name);
        },
        fetch: async (url, options) => {
            assert.equal(url, 'https://api.resend.com/emails');
            messages.push(JSON.parse(options.body));
            return { ok: true };
        }
    }, { filename: 'request-password-reset.js' });
    return { ...module.exports, inserts, messages, lookups, logs };
}

const request = extra => ({ httpMethod: 'POST', headers: {},
    body: JSON.stringify({ email: ' Student@Example.Invalid ' }), ...extra });
const href = message => message.html.match(/<a href="([^"]+)"/)[1];

test('production uses URL before SITE_URL and browser headers', () => {
    const f = fixture({ URL: 'https://autoecolebreteuil.com/', SITE_URL: 'https://other.example.invalid' });
    assert.equal(f._test.getSiteOrigin(request({ headers: { origin: 'http://localhost:8899' } })),
        'https://autoecolebreteuil.com');
});

test('SITE_URL remains the configured production fallback', () => {
    const f = fixture({ SITE_URL: 'https://autoecolebreteuil.com/' });
    assert.equal(f._test.getSiteOrigin(request()), 'https://autoecolebreteuil.com');
});

test('without site configuration an untrusted browser origin cannot receive reset tokens', () => {
    const f = fixture();
    assert.equal(f._test.getSiteOrigin(request({ headers: { origin: 'https://preview.example.invalid/' } })),
        'https://autoecolebreteuil.com');
    assert.equal(f._test.getSiteOrigin(request()), 'https://autoecolebreteuil.com');
});

test('trusted server context overrides production environment only for explicit localhost HTTP origins', () => {
    const f = fixture({ URL: 'https://autoecolebreteuil.com' });
    for (const port of [8899, 8901]) {
        const origin = 'http://localhost:' + port;
        assert.equal(f._test.getSiteOrigin(request({ localPasswordResetOrigin: origin })), origin);
    }
});

test('malformed local server context cannot redirect tokens elsewhere', () => {
    const f = fixture({ URL: 'https://autoecolebreteuil.com' });
    for (const origin of [
        '', null, {}, 'http://localhost', 'http://localhost:0', 'http://localhost:65536',
        'https://localhost:8899', 'http://127.0.0.1:8899', 'http://localhost.example.invalid:8899',
        'http://localhost:8899/path', 'http://localhost:8899?query=1', 'http://localhost:8899#fragment',
        'http://localhost:8899@evil.example.invalid', 'http://user@localhost:8899',
        'http://localhost:8899/', 'http://localhost:8899\n'
    ]) {
        assert.equal(f._test.getSiteOrigin(request({ localPasswordResetOrigin: origin })),
            'https://autoecolebreteuil.com', 'rejected local origin: ' + String(origin));
    }
});

test('a real handler invocation from localhost builds the email href with the trusted server port', async () => {
    const f = fixture({ URL: 'https://autoecolebreteuil.com' });
    const started = Date.now();
    const result = await f.handler(request({ localPasswordResetOrigin: 'http://localhost:8899' }));
    assert.equal(result.statusCode, 200);
    assert.deepEqual(JSON.parse(result.body), { ok: true });
    assert.equal(f.messages.length, 1);
    assert.equal(f.messages[0].to, 'student@example.invalid');
    const link = new URL(href(f.messages[0]));
    assert.equal(link.origin, 'http://localhost:8899');
    assert.equal(link.pathname, '/reset-password.html');
    const token = new URLSearchParams(link.hash.slice(1)).get('token');
    assert.ok(token);
    assert.equal(f.inserts.length, 1);
    assert.equal(f.inserts[0].table, 'password_reset_tokens');
    assert.equal(f.inserts[0].value.user_email, 'student@example.invalid');
    assert.equal(f.inserts[0].value.token_hash, crypto.createHash('sha256').update(token).digest('hex'));
    assert.equal(Object.hasOwn(f.inserts[0].value, 'token'), false);
    assert.ok(new Date(f.inserts[0].value.expires_at).getTime() >= started + 30 * 60 * 1000);
    assert.equal(f.logs.length, 0);
});

test('client body and headers cannot impersonate the server context in a production email', async () => {
    const f = fixture({ URL: 'https://autoecolebreteuil.com' });
    const result = await f.handler(request({
        headers: { origin: 'http://localhost:8899', host: 'localhost:8899',
            'x-forwarded-host': 'evil.example.invalid', localPasswordResetOrigin: 'http://localhost:8899' },
        queryStringParameters: { localPasswordResetOrigin: 'http://localhost:8899',
            redirectTo: 'https://evil.example.invalid' },
        body: JSON.stringify({ email: 'student@example.invalid', localPasswordResetOrigin: 'http://localhost:8899',
            origin: 'https://evil.example.invalid', redirectTo: 'https://evil.example.invalid' })
    }));
    assert.equal(result.statusCode, 200);
    assert.equal(new URL(href(f.messages[0])).origin, 'https://autoecolebreteuil.com');
    assert.doesNotMatch(f.messages[0].html, /localhost|evil\.example/);
});

test('local origin support does not reveal unknown accounts or create tokens for them', async () => {
    const f = fixture({ URL: 'https://autoecolebreteuil.com' }, null);
    const result = await f.handler(request({ localPasswordResetOrigin: 'http://localhost:8899' }));
    assert.equal(result.statusCode, 200);
    assert.deepEqual(JSON.parse(result.body), { ok: true });
    assert.deepEqual(f.lookups.map(row => row.table), ['users', 'instructors', 'pending_registrations']);
    assert.equal(f.messages.length, 0);
    assert.equal(f.inserts.length, 0);
});

test('an unpaid registration can recover only through a token delivered to its email owner', async () => {
    const f = fixture({}, null, { user_email: 'student@example.invalid', profile: { prenom: 'Camille' } });
    const result = await f.handler(request({ headers: { origin: 'https://attacker.example.invalid' } }));
    assert.equal(result.statusCode, 200);
    assert.equal(f.messages.length, 1);
    assert.equal(f.messages[0].to, 'student@example.invalid');
    assert.match(href(f.messages[0]), /^https:\/\/autoecolebreteuil.com\/reset-password.html#token=/);
    assert.equal(f.inserts.length, 1);
    assert.equal(f.inserts[0].value.user_email, 'student@example.invalid');
    assert.doesNotMatch(result.body, /token|Camille|pending/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const file = path.join(__dirname, '../netlify/functions/_lib/rate-limit.js');
function fixture(shared, production = false, fail = false) {
    const realRequire = createRequire(file), requests = [];
    const context = { module: { exports: {} }, Date, Map,
        process: { env: production ? {} : { NODE_ENV: 'test' } }, require(name) {
            if (name === './auth') return { getSupabaseAdmin: () => ({ async rpc(name, args) {
                requests.push({ name, args });
                if (fail) return { error: new Error('offline') };
                let allowed = true;
                for (const { key, limit } of args.p_keys) {
                    shared.set(key, (shared.get(key) || 0) + 1);
                    if (shared.get(key) > limit) allowed = false;
                }
                return { data: { allowed, retryAfter: allowed ? 0 : 60 } };
            } }) };
            return realRequire(name);
        } };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
    return { consume: context.module.exports.consumeRateLimit, requests };
}
test('rotating email and forged forwarding headers cannot reset the trusted ingress quota', async () => {
    const f = fixture(new Map());
    for (let i = 0; i < 21; i++) {
        const result = await f.consume({ headers: { 'x-nf-client-connection-ip': '192.0.2.1',
            'x-forwarded-for': '192.0.2.' + (i + 2), 'client-ip': '198.51.100.' + i } },
            { scope: 'registration', identifier: `pupil${i}@example.invalid`, limit: 1 });
        assert.equal(result.allowed, i < 20);
    }
    assert.equal((await f.consume({ headers: { 'x-nf-client-connection-ip': '192.0.2.2' } },
        { scope: 'registration', identifier: 'ordinary@example.invalid', limit: 1 })).allowed, true);
});
test('deployed instances and fresh cold starts share quotas, with no memory fallback during outages', async () => {
    const shared = new Map(), event = { headers: { 'X-Nf-Client-Connection-Ip': '192.0.2.5' } };
    for (let i = 0; i < 4; i++) {
        const f = fixture(shared, true);
        assert.equal((await f.consume(event, { scope: 'reset', identifier: 'pupil@example.invalid', limit: 3 })).allowed, i < 3);
        assert.equal(f.requests[0].name, 'consume_application_rate_limit');
        assert.doesNotMatch(JSON.stringify(f.requests), /pupil@example|192\.0\.2/);
    }
    assert.equal((await fixture(shared, true, true).consume(event)).allowed, false);
});

const { createHash } = require('node:crypto');
const { isIP } = require('node:net');
const buckets = new Map();
const MAX_LOCAL_BUCKETS = 10000;

function clientIp(event) {
    // Netlify replaces this at ingress. Caller-controlled forwarding headers
    // must not create fresh quotas.
    const value = Object.entries(event?.headers || {}).find(([name]) => name.toLowerCase() === 'x-nf-client-connection-ip')?.[1]
        || event?.requestContext?.identity?.sourceIp || '';
    return isIP(String(value)) ? String(value).toLowerCase() : 'unknown';
}

function limits(event, options) {
    const windowMs = Math.max(1000, Math.min(86400000, Number(options.windowMs) || 60000));
    const limit = Math.max(1, Math.min(10000, Math.floor(Number(options.limit) || 10)));
    const scope = String(options.scope || 'request').slice(0, 100);
    const digest = value => createHash('sha256').update(value).digest('hex');
    const keys = [{ key: digest(scope + ':ip:' + clientIp(event)), limit: Math.max(20, limit * 5) }];
    const identifier = String(options.identifier || '').trim().toLowerCase();
    if (identifier) keys.push({ key: digest(scope + ':identity:' + identifier), limit });
    else keys[0].limit = limit;
    return { keys, windowMs };
}

function consumeLocal({ keys, windowMs }) {
    const now = Date.now();
    for (const [key, bucket] of buckets) if (bucket.expiresAt <= now) buckets.delete(key);
    if (buckets.size + keys.filter(({ key }) => !buckets.has(key)).length > MAX_LOCAL_BUCKETS)
        return { allowed: false, retryAfter: 60 };
    let retryAfter = 0;
    for (const { key, limit } of keys) {
        const bucket = buckets.get(key) || { count: 0, expiresAt: now + windowMs };
        bucket.count++;
        buckets.set(key, bucket);
        if (bucket.count > limit) retryAfter = Math.max(retryAfter, Math.ceil((bucket.expiresAt - now) / 1000));
    }
    return { allowed: retryAfter === 0, retryAfter };
}

async function consumeRateLimit(event, options = {}) {
    const policy = limits(event, options);
    // Only local previews/tests use memory. All deployed contexts share atomic
    // database counters across function instances and cold starts.
    if (process.env.NODE_ENV === 'test' || process.env.NETLIFY_DEV === 'true') return consumeLocal(policy);
    try {
        const { getSupabaseAdmin } = require('./auth');
        const { data, error } = await getSupabaseAdmin().rpc('consume_application_rate_limit', {
            p_keys: policy.keys, p_window_seconds: Math.ceil(policy.windowMs / 1000)
        });
        if (error || typeof data?.allowed !== 'boolean') throw new Error('RATE_LIMIT_UNAVAILABLE');
        return { allowed: data.allowed, retryAfter: Number(data.retryAfter) || 0 };
    } catch {
        return { allowed: false, retryAfter: 60, unavailable: true };
    }
}

module.exports = { consumeRateLimit };

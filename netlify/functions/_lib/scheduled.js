const { response } = require('./http');

function isNetlifyScheduledInvocation(event) {
    const headers = event?.headers || {};
    const entry = Object.entries(headers).find(([name]) => name.toLowerCase() === 'x-nf-event');
    const value = entry?.[1] || '';
    if (String(value).toLowerCase() === 'schedule') return true;
    // Netlify's scheduler also invokes Lambda handlers with next_run in the payload.
    // The platform prevents public URL invocation for functions declared as scheduled.
    try {
        const payload = typeof event?.body === 'string' ? JSON.parse(event.body) : event?.body || event;
        return typeof payload?.next_run === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(payload.next_run)
            && Number.isFinite(new Date(payload.next_run).getTime());
    } catch (_) { return false; }
}

function requireScheduledInvocation(event) {
    return isNetlifyScheduledInvocation(event)
        ? null
        : response(404, { ok: false, error: 'NOT_FOUND' });
}

module.exports = { requireScheduledInvocation };

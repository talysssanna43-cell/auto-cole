// Bound the response body as well as connection time; no retries of mutations.
async function withOutboundDeadline(work, timeoutMs = 5000) {
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
            controller.abort();
            reject(Object.assign(new Error('PROVIDER_TIMEOUT'), { code: 'PROVIDER_TIMEOUT' }));
        }, timeoutMs);
    });
    try { return await Promise.race([Promise.resolve().then(() => work(controller.signal)), deadline]); }
    finally { clearTimeout(timer); }
}
module.exports = { withOutboundDeadline };

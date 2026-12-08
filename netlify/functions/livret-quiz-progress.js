const crypto = require('node:crypto');
const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const registry = require('../../assets/js/livret-c1-data');
require('../../assets/js/livret-c1-quizzes');
require('../../assets/js/livret-c1-parcours')(registry);
require('../../assets/js/livret-c2-data')(registry);

const BUCKET = 'livret-quiz-progress';
const prefixFor = email => crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
const filename = theme => `${theme.id}-v${theme.quizVersion}.json`;
function isPerfect(theme, answers) {
    if (!theme || !answers || typeof answers !== 'object' || Array.isArray(answers)) return false;
    const questions = theme.quizzes[theme.quizId];
    return questions.length > 0 && questions.every((question, index) => Number.isInteger(answers[index]) && answers[index] === question.answer);
}
function missing(error) { return /not found|does not exist/i.test(String(error?.message)); }
async function ensureBucket(supabase) {
    const existing = await supabase.storage.getBucket(BUCKET);
    if (!existing.error) {
        if (existing.data.public) throw new Error('PROGRESS_STORAGE_NOT_PRIVATE');
        return;
    }
    if (!missing(existing.error)) throw existing.error;
    const created = await supabase.storage.createBucket(BUCKET, { public: false, fileSizeLimit: 32768, allowedMimeTypes: ['application/json'] });
    if (created.error && !/already exists|duplicate/i.test(created.error.message)) throw created.error;
}
exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['student']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);
        if (!session.email) return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        const prefix = prefixFor(session.email), bucket = supabase.storage.from(BUCKET);
        if (event.httpMethod === 'GET') {
            const result = await bucket.list(prefix, { limit: 100 });
            if (result.error && !missing(result.error)) throw result.error;
            const names = new Set((result.data || []).map(item => item.name));
            return response(200, { ok: true, passed: Object.values(registry.themes).filter(theme => names.has(filename(theme))).map(theme => theme.id) });
        }
        const body = parseJsonBody(event), theme = registry.themes[body?.themeId];
        if (!isPerfect(theme, body?.answers)) return response(400, { ok: false, error: 'QUIZ_NOT_PASSED' });
        await ensureBucket(supabase);
        // Only the authenticated server writes these private, versioned completion records.
        const result = await bucket.upload(`${prefix}/${filename(theme)}`, Buffer.from(JSON.stringify({ themeId: theme.id, version: theme.quizVersion, passedAt: new Date().toISOString() })), { contentType: 'application/json', upsert: true });
        if (result.error) throw result.error;
        return response(200, { ok: true, themeId: theme.id, passed: true });
    } catch (error) {
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'INSCRIPTION_PENDING', 'INSCRIPTION_REJECTED'].includes(error.message);
        console.error('livret-quiz-progress:', error.message);
        return response(auth ? 401 : 503, { ok: false, error: auth ? 'AUTH_REQUIRED' : 'PROGRESS_UNAVAILABLE' });
    }
};
exports._test = { isPerfect, prefixFor, ensureBucket, registry };

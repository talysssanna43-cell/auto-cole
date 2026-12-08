const crypto = require('node:crypto');
const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const C = require('../../assets/js/code-b-core');
const D = require('../../assets/js/code-b-data');
const Rousseau = require('../../assets/data/code-b-rousseau-local.json');
const ReadyCatalog = require('../../assets/data/code-b-ready-catalog.json');
const RousseauCore = require('../../assets/js/code-b-rousseau-local-core');
const BUCKET = 'breteuil-code-progress';
const ROUSSEAU_VERSION = 1;
const ROUSSEAU_PROTOCOL = 1;
const rousseauEnabled = () => typeof process !== 'undefined' && process.env.ROUSSEAU_STUDENT_RELEASE_ENABLED === 'true';
const prefixFor = email => crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
const missing = error => /not found|does not exist/i.test(String(error?.message));

function rousseauCatalog(catalog = ReadyCatalog, corpus = Rousseau) {
    const result = { schemaVersion: 1, ready: false, sessions: [], themes: [], exams: [],
        counts: { sessions: 0, questions: 0, themes: 0, exams: 0 } };
    if (catalog?.schemaVersion !== 1 || catalog.ready !== true || catalog.publicationStatus !== 'local_only'
        || !Array.isArray(catalog.sessions)) return result;
    const seen = new Set();
    for (const item of catalog.sessions) {
        const source = corpus.sessions.find(session => session.id === item?.id);
        if (!source || seen.has(source.id) || source.kind !== 'training-series' || source.trainingEnabled !== true
            || source.questions.length !== 40 || item.questionCount !== 40 || item.sourceHash !== source.sourceHash) continue;
        seen.add(source.id);
        result.sessions.push({ id: source.id, title: source.title, sourceHash: source.sourceHash, questionCount: 40 });
    }
    result.ready = true;
    result.counts.sessions = result.sessions.length;
    result.counts.questions = result.sessions.length * 40;
    return result;
}

async function ensureBucket(supabase) {
    const existing = await supabase.storage.getBucket(BUCKET);
    if (!existing.error) {
        if (existing.data.public) throw new Error('PROGRESS_STORAGE_NOT_PRIVATE');
        return;
    }
    if (!missing(existing.error)) throw existing.error;
    const created = await supabase.storage.createBucket(BUCKET, { public:false, fileSizeLimit:65536, allowedMimeTypes:['application/json'] });
    if (created.error) {
        if (!/already exists|duplicate/i.test(created.error.message)) throw created.error;
        const check = await supabase.storage.getBucket(BUCKET);
        if (check.error || check.data?.public !== false) throw new Error('PROGRESS_STORAGE_NOT_PRIVATE');
    }
}
function validateAttempt(body, now = Date.now()) {
    const a = body?.attempt;
    if (!C.valid(a) || a.finishedAt === null || a.startedAt > now + 5000 || a.finishedAt > now + 5000) throw new Error('INVALID_ATTEMPT');
    return C.record(a);
}
function validateRousseauAttempt(body, now = Date.now(), corpus = Rousseau) {
    const attempt = body?.attempt;
    const session = corpus.sessions.find(item => item.id === attempt?.sessionId);
    if (!session || session.kind !== 'training-series' || !session.trainingEnabled || session.questions.length !== 40
        || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(attempt.id || '')
        || attempt.sourceHash !== session.sourceHash || !['pedagogique', 'examen'].includes(attempt.mode)
        || !Number.isFinite(attempt.startedAt) || !Number.isFinite(attempt.finishedAt)
        || attempt.startedAt < 0 || attempt.startedAt > attempt.finishedAt || attempt.finishedAt > now + 5000
        || !attempt.answers || typeof attempt.answers !== 'object' || Array.isArray(attempt.answers)) {
        throw new Error('INVALID_ROUSSEAU_ATTEMPT');
    }
    const questionIds = session.questions.map(q => q.id);
    if (Object.keys(attempt.answers).length !== questionIds.length) throw new Error('INVALID_ROUSSEAU_ATTEMPT');
    const answers = {};
    const wrong = [];
    for (const q of session.questions) {
        const selected = attempt.answers[q.id];
        if (!Array.isArray(selected) || selected.length > q.sourceQuestion.choices.length
            || new Set(selected).size !== selected.length
            || selected.some(i => !Number.isInteger(i) || i < 0 || i >= q.sourceQuestion.choices.length)
            || RousseauCore.groups(q.sourceQuestion).some(group => group.type === 'radio'
                && selected.filter(i => group.indexes.includes(i)).length > 1)) {
            throw new Error('INVALID_ROUSSEAU_ATTEMPT');
        }
        answers[q.id] = [...selected];
        if (!RousseauCore.same(selected, q.sourceQuestion.correct)) wrong.push(q.id);
    }
    return {
        version: ROUSSEAU_VERSION, protocol: ROUSSEAU_PROTOCOL, kind: 'rousseau_series',
        id: attempt.id, sessionId: session.id, title: session.title, sourceHash: session.sourceHash,
        mode: attempt.mode, answers, score: questionIds.length - wrong.length,
        total: questionIds.length, wrong, startedAt: attempt.startedAt, finishedAt: attempt.finishedAt
    };
}
async function download(bucket,name) {
    const result = await bucket.download(name);
    if (result.error) throw result.error;
    return JSON.parse(await result.data.text());
}
async function readProgress(bucket,prefix,allowRousseau = false) {
    const files = [];
    const filePattern = allowRousseau ? /^(attempt|course|rousseau)-v\d+-[a-z0-9-]+\.json$/
        : /^(attempt|course)-v\d+-[a-z0-9-]+\.json$/;
    // Paginate names, then load immutable records in bounded batches.
    for (let offset = 0; ; offset += 1000) {
        const result = await bucket.list(prefix, { limit:1000, offset, sortBy:{column:'name',order:'desc'} });
        if (result.error) throw result.error;
        files.push(...(result.data || []).filter(f => filePattern.test(f.name)));
        if ((result.data || []).length < 1000) break;
    }
    const records = [], courses = [], rousseauRecords = [];
    for (let i=0;i<files.length;i+=8) {
        const batch = await Promise.all(files.slice(i,i+8).map(file => download(bucket,`${prefix}/${file.name}`)));
        for (const item of batch) {
            if (item.version === ROUSSEAU_VERSION && item.protocol === ROUSSEAU_PROTOCOL && item.kind === 'rousseau_series') {
                rousseauRecords.push(item);
                continue;
            }
            if (item.version !== D.version) continue;
            if (item.kind === 'course' && D.topics.some(t => t.id === item.topic)) courses.push(item.topic);
            else if (item.sessionId) records.push(item);
        }
    }
    rousseauRecords.sort((a,b) => b.finishedAt - a.finishedAt);
    return { records, courses:[...new Set(courses)], rousseauRecords };
}
exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET','POST'].includes(event.httpMethod)) return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
    try {
        const session = verifySession(getBearerToken(event),['student']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session,supabase);
        if (!session.email) return response(401,{ok:false,error:'AUTH_REQUIRED'});
        const prefix = prefixFor(session.email), bucket = supabase.storage.from(BUCKET);
        const allowRousseau = rousseauEnabled();
        if (event.httpMethod === 'GET') {
            const catalog = allowRousseau ? { rousseauCatalog: rousseauCatalog() } : {};
            const storage = await supabase.storage.getBucket(BUCKET);
            if (storage.error && missing(storage.error)) return response(200,{ok:true,records:[],courses:[],rousseauRecords:[],rousseauEnabled:allowRousseau,...catalog});
            if (storage.error) throw storage.error;
            if (storage.data.public) throw new Error('PROGRESS_STORAGE_NOT_PRIVATE');
            return response(200,{ok:true,...await readProgress(bucket,prefix,allowRousseau),rousseauEnabled:allowRousseau,...catalog});
        }
        if (Buffer.byteLength(event.body || '') > 65536) return response(413,{ok:false,error:'BODY_TOO_LARGE'});
        const body = parseJsonBody(event);
        if (body?.kind === 'rousseau_series' && !allowRousseau) return response(403,{ok:false,error:'ROUSSEAU_NOT_RELEASED'});
        let record, name, upsert = false;
        if (body?.kind === 'course') {
            if (!D.topics.some(t => t.id === body.topic)) throw new Error('INVALID_COURSE');
            record = { version:D.version,kind:'course',topic:body.topic,finishedAt:Date.now() };
            name = `course-v${D.version}-${body.topic}.json`; upsert = true;
        } else if (body?.kind === 'rousseau_series') {
            record = validateRousseauAttempt(body);
            name = `rousseau-v${ROUSSEAU_VERSION}-${record.id}.json`;
        } else {
            record = validateAttempt(body);
            name = `attempt-v${D.version}-${record.id}.json`;
        }
        await ensureBucket(supabase);
        const result = await bucket.upload(`${prefix}/${name}`,Buffer.from(JSON.stringify(record)),{contentType:'application/json',upsert});
        if (result.error) {
            if (!upsert && /already exists|duplicate/i.test(result.error.message)) {
                const previous = await download(bucket,`${prefix}/${name}`);
                if (record.kind === 'rousseau_series' && JSON.stringify(previous) !== JSON.stringify(record)) {
                    return response(409,{ok:false,error:'ATTEMPT_CONFLICT'});
                }
                return response(200,{ok:true,record:previous,duplicate:true});
            }
            throw result.error;
        }
        return response(200,{ok:true,record});
    } catch (error) {
        if (['INVALID_ATTEMPT','INVALID_COURSE','INVALID_ROUSSEAU_ATTEMPT'].includes(error.message)) return response(400,{ok:false,error:error.message});
        const auth = ['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED','INSCRIPTION_PENDING','INSCRIPTION_REJECTED'].includes(error.message);
        console.error('code-b-learning:',error.message);
        return response(auth ? 401 : 503,{ok:false,error:auth ? 'AUTH_REQUIRED' : 'PROGRESS_UNAVAILABLE'});
    }
};
exports._test = { validateAttempt, validateRousseauAttempt, rousseauEnabled, rousseauCatalog, prefixFor, ensureBucket, readProgress };

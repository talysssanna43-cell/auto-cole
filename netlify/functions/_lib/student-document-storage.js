const crypto = require('node:crypto');

const BUCKET = 'student-documents';
const MAX_BYTES = 20_000_000;
const TICKET_TTL_SECONDS = 15 * 60;
const PURPOSE = 'student-document-upload-v1';
const TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const KEYS = new Set(['pieceIdentite', 'assr', 'jdc', 'justifDomicile', 'ephoto', 'certifHebergement', 'pieceHebergeur', 'pieceIdentiteParent', 'codeStudentCardFile']);
const REFERENCE = /^storage:\/\/student-documents\/([1-9][0-9]*)\/(pieceIdentite|assr|jdc|justifDomicile|ephoto|certifHebergement|pieceHebergeur|pieceIdentiteParent|codeStudentCardFile)\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;

function fail(code) { return Object.assign(new Error(code), {code}); }
function normalizeEmail(value) { return String(value || '').trim().toLowerCase(); }
function userId(value) {
    const id = String(value || '');
    if (!/^[1-9][0-9]*$/.test(id)) throw fail('INVALID_DOCUMENT');
    return id;
}
function cleanName(value) {
    return String(value || 'document').replace(/[\\/<>:"|?*\u0000-\u001f]/g, '_').slice(0, 180) || 'document';
}
function parseStorageReference(value) {
    const match = REFERENCE.exec(String(value || ''));
    return match ? { path: `${match[1]}/${match[2]}/${match[3]}`, userId: match[1], key: match[2], uploadId: match[3] } : null;
}
function settings(options = {}) {
    const secret = options.secret || (process.env.SUPABASE_JWT_SECRET || process.env.APP_SESSION_SECRET);
    if (typeof secret !== 'string' || secret.length < 32) throw fail('SESSION_SECRET_NOT_CONFIGURED');
    const instant = typeof options.now === 'function' ? options.now() : options.now ?? Date.now();
    return { secret, now: Math.floor(Number(instant) / 1000) };
}
function sign(payload, secret) {
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${encoded}.${crypto.createHmac('sha256', secret).update(`${PURPOSE}.${encoded}`).digest('base64url')}`;
}
function verify(ticket, options) {
    if (typeof ticket !== 'string' || ticket.length > 4096) throw fail('INVALID_DOCUMENT_UPLOAD');
    const {secret, now} = settings(options), parts = ticket.split('.');
    if (parts.length !== 2 || parts.some(part => !/^[a-zA-Z0-9_-]+$/.test(part))) throw fail('INVALID_DOCUMENT_UPLOAD');
    const expected = crypto.createHmac('sha256', secret).update(`${PURPOSE}.${parts[0]}`).digest();
    const actual = Buffer.from(parts[1], 'base64url');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) throw fail('INVALID_DOCUMENT_UPLOAD');
    let data;
    try { data = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); }
    catch { throw fail('INVALID_DOCUMENT_UPLOAD'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw fail('INVALID_DOCUMENT_UPLOAD');
    if (data.purpose !== PURPOSE || !Number.isInteger(data.exp) || !Number.isInteger(data.iat) || data.iat > now + 30 || data.exp - data.iat !== TICKET_TTL_SECONDS) throw fail('INVALID_DOCUMENT_UPLOAD');
    if (data.exp <= now) throw fail('DOCUMENT_UPLOAD_EXPIRED');
    return data;
}
async function issueUpload(db, input, options = {}) {
    const owner = userId(input.userId), email = normalizeEmail(input.email), key = String(input.key || '');
    const type = String(input.type || '').trim().toLowerCase(), size = Number(input.size);
    if (!email || email.length > 320 || !KEYS.has(key) || !TYPES.has(type)) throw fail('INVALID_DOCUMENT');
    if (!Number.isInteger(size) || size <= 0) throw fail('INVALID_DOCUMENT');
    if (size > MAX_BYTES) throw fail('DOCUMENT_TOO_LARGE');
    const {secret, now} = settings(options);
    const path = `${owner}/${key}/${crypto.randomUUID()}`;
    // Charge a full bucket-sized capability, not the untrusted declared size.
    // Never refund: an issued URL may outlive this ticket or finish after a timeout.
    let allowance;
    try { allowance = await db.rpc('reserve_student_document_upload', { p_user_id: owner }); }
    catch { throw fail('DOCUMENT_STORAGE_UNAVAILABLE'); }
    if (allowance.error || ![true, false].includes(allowance.data)) throw fail('DOCUMENT_STORAGE_UNAVAILABLE');
    if (!allowance.data) throw fail('DOCUMENT_UPLOAD_QUOTA_EXCEEDED');
    const signed = await db.storage.from(BUCKET).createSignedUploadUrl(path, {upsert: false});
    if (signed.error || !signed.data?.signedUrl) throw fail('DOCUMENT_STORAGE_UNAVAILABLE');
    const ticket = sign({purpose: PURPOSE, userId: owner, email, key, path, name: cleanName(input.name), type, size, iat: now, exp: now + TICKET_TTL_SECONDS}, secret);
    return {upload_url: signed.data.signedUrl, ticket};
}
function detectedType(bytes) {
    if (bytes.length >= 5 && bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) return 'application/pdf';
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))) return 'image/png';
    if (bytes.length >= 12 && bytes.subarray(0,4).toString('ascii') === 'RIFF' && bytes.subarray(8,12).toString('ascii') === 'WEBP') return 'image/webp';
    return '';
}
async function headerBytes(url, fetchImpl) {
    let result;
    try { result = await fetchImpl(url, {headers: {Range: 'bytes=0-1023'}, signal: AbortSignal.timeout(10000), redirect: 'error'}); }
    catch { throw fail('DOCUMENT_READ_FAILED'); }
    if (!result.ok || ![200,206].includes(result.status) || !result.body?.getReader) throw fail('DOCUMENT_READ_FAILED');
    const reader = result.body.getReader(), chunks = [];
    let length = 0;
    try {
        while (length < 1024) {
            const {done, value} = await reader.read();
            if (done) break;
            const chunk = Buffer.from(value.buffer, value.byteOffset, Math.min(value.byteLength,1024 - length));
            chunks.push(chunk); length += chunk.length;
        }
    } finally {
        // Even if a storage gateway ignores Range, never buffer the complete document.
        await reader.cancel().catch(() => {});
    }
    return Buffer.concat(chunks, length);
}
async function signedDocumentRead(db, file) {
    const reference = parseStorageReference(file?.data);
    if (!reference) throw fail('INVALID_DOCUMENT');
    const signed = await db.storage.from(BUCKET).createSignedUrl(reference.path, 5 * 60);
    if (signed.error || !signed.data?.signedUrl) throw fail('DOCUMENT_READ_FAILED');
    return signed.data.signedUrl;
}
async function finalizeUpload(db, input, options = {}) {
    const data = verify(input.ticket, options), owner = userId(input.userId), email = normalizeEmail(input.email), key = String(input.key || '');
    const marker = `storage://${BUCKET}/${data.path}`, reference = parseStorageReference(marker);
    if (data.userId !== owner || data.email !== email || data.key !== key || !reference || reference.userId !== owner || reference.key !== key || !TYPES.has(data.type) || !Number.isInteger(data.size) || data.size < 1 || data.size > MAX_BYTES) throw fail('INVALID_DOCUMENT_UPLOAD');
    const bucket = db.storage.from(BUCKET), info = await bucket.info(reference.path);
    if (info.error || !info.data) throw fail('INVALID_DOCUMENT_UPLOAD');
    const metadata = info.data.metadata || {}, actualSize = Number(info.data.size ?? metadata.size);
    const actualType = String(info.data.contentType || info.data.content_type || metadata.mimetype || metadata.contentType || '').toLowerCase();
    if (!Number.isInteger(actualSize) || actualSize !== data.size || actualSize > MAX_BYTES) throw fail(actualSize > MAX_BYTES ? 'DOCUMENT_TOO_LARGE' : 'INVALID_DOCUMENT_UPLOAD');
    if (actualType !== data.type) throw fail('DOCUMENT_UNSUPPORTED_TYPE');
    const signed = await bucket.createSignedUrl(reference.path, 60);
    if (signed.error || !signed.data?.signedUrl) throw fail('DOCUMENT_READ_FAILED');
    const prefix = await headerBytes(signed.data.signedUrl, options.fetchImpl || fetch);
    if (detectedType(prefix) !== data.type) throw fail('DOCUMENT_UNSUPPORTED_TYPE');
    return {name: cleanName(data.name), type: data.type, data: marker, size_bytes: actualSize};
}

module.exports = {BUCKET, MAX_BYTES, TICKET_TTL_SECONDS, parseStorageReference, issueUpload, finalizeUpload, signedDocumentRead};

const crypto = require('node:crypto');
const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { isMinor, validBirthDate } = require('./_lib/contract-registration-details');
const consent = require('./_lib/image-consent');

function preparedProfile(user, now = new Date()) {
    const student = consent.studentIdentity(user), scope = consent.defaultScope(now);
    let block = !student.first_name || !student.last_name ? 'STUDENT_IDENTITY_INCOMPLETE' : !validBirthDate(student.birth_date, now) ? 'STUDENT_BIRTH_DATE_REQUIRED' : '';
    if (!block && !scope.channels.length) block = 'SOCIAL_ACCOUNTS_REQUIRED';
    const prepared = { student, scope, document_version: consent.VERSION, requires_representative: isMinor(student.birth_date, now),
        representative_suggestions: consent.representativeSuggestions(user), can_request: !block, block_reason: block };
    return prepared;
}
function createHandler({ verify = verifySession, active = assertSessionActive, getDb = getSupabaseAdmin, send, now = () => new Date(), limit = consumeRateLimit } = {}) {
    return async event => {
        const options = handleOptions(event); if (options) return options;
        if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        try {
            const session = verify(getBearerToken(event), ['admin']);
            const db = getDb(); await active(session, db);
            if (event.httpMethod === 'POST' && (event.body || '').length > 20000) return response(413, { ok: false, error: 'REQUEST_TOO_LARGE' });
            const body = event.httpMethod === 'POST' ? parseJsonBody(event) : null;
            if (event.httpMethod === 'POST' && !body) return response(400, { ok: false, error: 'INVALID_REQUEST' });
            const studentEmail = consent.email(event.httpMethod === 'GET' ? event.queryStringParameters?.email : body.email);
            if (!consent.validEmail(studentEmail)) return response(400, { ok: false, error: 'INVALID_STUDENT_EMAIL' });
            const user = await consent.readStudent(db, studentEmail);
            if (event.httpMethod === 'GET') {
                const prepared = preparedProfile(user, now());
                let rows;
                try {
                    const result = await db.from('student_image_consents').select('*').eq('student_email', studentEmail).order('created_at', { ascending: false }).limit(20);
                    if (result.error) throw result.error; rows = result.data || [];
                } catch (error) {
                    if (consent.missingStorage(error)) return response(200, { ok: true, storage_ready: false, prepared, consents: [] });
                    throw error;
                }
                const items = [];
                for (const row of rows) {
                    const found = await consent.readConsent(db, row.id);
                    items.push(consent.publicConsent(found.row, found.signers, null, { admin: true, now: now() }));
                }
                return response(200, { ok: true, storage_ready: true, prepared, consents: items });
            }
            if (body.action === 'revoke') {
                if (!consent.UUID.test(body.id || '')) return response(400, { ok: false, error: 'INVALID_REQUEST' });
                const found = await consent.readConsent(db, body.id);
                if (found.row.student_email !== studentEmail) return response(404, { ok: false, error: 'IMAGE_CONSENT_NOT_FOUND' });
                await consent.rpc(db, 'image_consent_admin_revoke', { p_consent_id: found.row.id, p_admin_email: session.email });
                const updated = await consent.readConsent(db, body.id);
                return response(200, { ok: true, consent: consent.publicConsent(updated.row, updated.signers, null, { admin: true, now: now() }) });
            }
            if (!['preview', 'request'].includes(body.action)) return response(400, { ok: false, error: 'INVALID_ACTION' });
            const snapshot = consent.freezeSnapshot(consent.prepareSnapshot(user, body, now()));
            const digest = consent.documentHash(snapshot);
            const prepared = { student: snapshot.student, scope: snapshot.scope, requires_representative: snapshot.requires_representative,
                guardians: snapshot.guardians, authority_mode: snapshot.authority_mode, document_version: consent.VERSION, document_sha256: digest,
                can_request: true, block_reason: '' };
            if (body.action === 'preview') return response(200, { ok: true, prepared, snapshot, document: snapshot.document });
            if (body.document_version !== consent.VERSION || body.document_sha256 !== digest) return response(409, { ok: false, error: 'DOCUMENT_CHANGED' });
            if (!consent.UUID.test(body.idempotency_key || '')) return response(400, { ok: false, error: 'IDEMPOTENCY_KEY_REQUIRED' });
            const allowed = await limit(event, { scope: 'image-consent-invite', identifier: session.email, limit: 30, windowMs: 3600000 });
            if (!allowed.allowed) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS' }, { 'Retry-After': String(allowed.retryAfter) });
            const id = crypto.randomUUID(), tokens = {};
            const recipients = [{ ...snapshot.student, role: 'student' }, ...snapshot.guardians.map(parent => ({ ...parent, role: 'representative' }))];
            const signers = recipients.map((recipient, ordinal) => {
                const signerId = crypto.randomUUID(), token = crypto.randomBytes(32).toString('base64url');
                tokens[signerId] = token;
                return { id: signerId, role: recipient.role, ordinal, name: `${recipient.first_name} ${recipient.last_name}`, email: recipient.email, token_sha256: consent.hash(token) };
            });
            const created = await consent.rpc(db, 'image_consent_create', { p_id: id, p_request_key: body.idempotency_key, p_student_email: studentEmail,
                p_snapshot: snapshot, p_document_version: consent.VERSION, p_document_sha256: digest, p_signers: signers, p_admin_email: session.email });
            let sent = false, outcomes = [];
            const found = await consent.readConsent(db, created.id);
            if (created.created) {
                outcomes = await consent.deliverInvitations(db, found.row, found.signers, tokens, { ...(send ? { send } : {}) });
                sent = outcomes.every(item => item.sent);
            }
            const updated = await consent.readConsent(db, created.id);
            return response(200, { ok: true, sent, already_requested: !created.created,
                email_failures: outcomes.filter(item => !item.sent).length, consent: consent.publicConsent(updated.row, updated.signers, null, { admin: true, now: now() }) });
        } catch (error) {
            const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
            if (auth.includes(error.message)) return response(401, { ok: false, error: 'AUTH_REQUIRED' });
            if (consent.missingStorage(error)) return response(503, { ok: false, error: 'IMAGE_CONSENT_STORAGE_NOT_READY' });
            const invalid = ['STUDENT_IDENTITY_INCOMPLETE', 'STUDENT_BIRTH_DATE_REQUIRED', 'PARENTAL_AUTHORITY_VERIFICATION_REQUIRED', 'LEGAL_REPRESENTATIVES_REQUIRED', 'SOCIAL_ACCOUNTS_REQUIRED', 'INVALID_SCOPE', 'SCOPE_REQUIRED'];
            if (invalid.includes(error.message)) return response(400, { ok: false, error: error.message });
            if (['STUDENT_NOT_FOUND', 'IMAGE_CONSENT_NOT_FOUND'].includes(error.message)) return response(404, { ok: false, error: error.message });
            if (/IMAGE_CONSENT_RATE_LIMIT/.test(error.message)) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS' });
            if (/IMAGE_CONSENT_IDEMPOTENCY_CONFLICT/.test(error.message)) return response(409, { ok: false, error: 'IDEMPOTENCY_CONFLICT' });
            console.error('admin-image-consent:', error.code || 'REQUEST_FAILED');
            return response(503, { ok: false, error: 'IMAGE_CONSENT_UNAVAILABLE' });
        }
    };
}
exports.handler = createHandler();
exports._test = { createHandler, preparedProfile };

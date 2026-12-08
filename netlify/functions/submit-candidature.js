const { getSupabaseAdmin } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { notifyRecruitment } = require('./_lib/recruitment-email');
const { deliverRecruitmentReceipt } = require('./_lib/recruitment-receipt');
const detailsApi = require('../../assets/js/recruitment-details');

const ALLOWED_DOCUMENTS = /^(application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document|rtf)|text\/rtf|image\/(png|jpe?g|webp));base64,/i;
const MAX_DOCUMENT_LENGTH = 2_100_000;
const MAX_DOCUMENT_BYTES = 1_500_000;

function text(value, maxLength) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, maxLength);
}

function email(value) {
    return text(value, 254).toLowerCase();
}

function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function documentData(value, required = false) {
    const data = String(value || '');
    if (!data) return required ? null : null;
    const encoded = data.slice(data.indexOf(',') + 1);
    if (!/^data:/i.test(data) || !ALLOWED_DOCUMENTS.test(data.slice(5)) || data.length > MAX_DOCUMENT_LENGTH
        || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0
        || Buffer.from(encoded, 'base64').length > MAX_DOCUMENT_BYTES) {
        throw new Error('INVALID_DOCUMENT');
    }
    return data;
}

function createHandler({ getDb = getSupabaseAdmin, notify = notifyRecruitment, receipt = deliverRecruitmentReceipt, rateLimit = consumeRateLimit } = {}) {
return async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    const body = parseJsonBody(event);
    if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });

    const address = email(body.email);
    const limited = await rateLimit(event, {
        scope: 'candidature',
        identifier: address,
        limit: 3,
        windowMs: 6 * 60 * 60 * 1000
    });
    if (!limited.allowed) {
        return response(429, { ok: false, error: 'TOO_MANY_REQUESTS', retryAfter: limited.retryAfter }, {
            'Retry-After': String(limited.retryAfter)
        });
    }

    try {
        const application = {
            prenom: text(body.prenom, 100),
            nom: text(body.nom, 100),
            email: address,
            telephone: text(body.telephone, 30),
            poste: text(body.poste, 120),
            disponibilites: text(body.disponibilites, 500) || null,
            message: text(body.message, 4000) || null,
            cv_url: documentData(body.cv, true),
            lettre_url: documentData(body.lettre, false),
            status: 'nouveau'
        };
        // Requests from the still-published legacy form remain compatible.
        // This new position has no legacy form: never let a missing details payload bypass its portfolio requirements.
        if (application.poste === detailsApi.COMMUNICATION_POSITION && body.recruitment_details === undefined) throw Error('INVALID_RECRUITMENT_DETAILS');
        if (body.recruitment_details !== undefined) application.recruitment_details = detailsApi.normalize(body.recruitment_details, application.poste);

        if (!application.prenom || !application.nom || !validEmail(address)
            || !application.telephone || !application.poste || !application.cv_url) {
            return response(400, { ok: false, error: 'INVALID_APPLICATION' });
        }

        const db = getDb();
        const { data: saved, error } = await db.from('candidatures').insert(application)
            .select('id,created_at').single();
        if (error) throw error;
        // An email outage must never erase an application or invite a duplicate submission.
        const candidate = { ...application, ...saved };
        const [notification, acknowledgement] = await Promise.allSettled([
            Promise.resolve().then(() => notify(candidate)),
            Promise.resolve().then(() => receipt(db, candidate, { deadlineAt: Date.now() + 10000 }))
        ]);
        if (notification.status === 'rejected') {
            console.error('submit-candidature: RECRUITMENT_EMAIL_FAILED; application saved');
        }
        if (acknowledgement.status === 'rejected') console.error('submit-candidature: RECEIPT_EMAIL_PENDING; application saved');
        return response(200, { ok: true, notification_email_sent: notification.status === 'fulfilled',
            receipt_email_sent: acknowledgement.status === 'fulfilled' && acknowledgement.value?.sent === true });
    } catch (error) {
        console.error('submit-candidature:', error.message === 'INVALID_DOCUMENT' ? 'INVALID_DOCUMENT' : 'APPLICATION_FAILED');
        return response(400, { ok: false, error: ['INVALID_DOCUMENT', 'INVALID_RECRUITMENT_DETAILS', 'AUTHORIZATION_DATE_MISMATCH'].includes(error.message)
            ? error.message : 'APPLICATION_FAILED' });
    }
};
}

exports.handler = createHandler();
exports._test = { createHandler, documentData };

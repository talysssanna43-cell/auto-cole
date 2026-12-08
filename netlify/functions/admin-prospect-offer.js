const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { previewProspectOffer } = require('./_lib/prospect-offer-delivery');
const { PROSPECT_OFFER_CATEGORIES, PROSPECT_OFFER_COURSE_COUNTS } = require('./_lib/prospect-offer-email');

function clean(value, length) {
    return typeof value === 'string' ? value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, length) : '';
}

function createHandler({ verify = verifySession, active = assertSessionActive, getDb = getSupabaseAdmin,
    preview = previewProspectOffer, now = () => new Date() } = {}) {
    return async event => {
        const options = handleOptions(event);
        if (options) return options;
        if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        try {
            const session = verify(getBearerToken(event), ['admin', 'secretary']);
            const db = getDb();
            await active(session, db);
            const body = parseJsonBody(event);
            if (!['preview', 'send'].includes(body?.action)) return response(400, { ok: false, error: 'INVALID_REQUEST' });
            if (typeof body.category !== 'string' || !Object.hasOwn(PROSPECT_OFFER_CATEGORIES, body.category)) {
                return response(400, { ok: false, error: 'INVALID_OFFER_CATEGORY' });
            }
            const courseOptions = PROSPECT_OFFER_COURSE_COUNTS[body.category];
            const courseCount = body.courseCount === undefined ? courseOptions?.defaultCount ?? null : body.courseCount;
            if (courseOptions ? !courseOptions.counts.includes(courseCount) : courseCount !== null) {
                return response(400, { ok: false, error: 'INVALID_OFFER_COURSE_COUNT' });
            }

            const prospect = { prenom: clean(body.firstName, 100), nom: clean(body.lastName, 100),
                email: clean(body.email, 254).toLowerCase(), source: 'admin',
                offer_category: body.category, offer_course_count: courseCount };
            if (!prospect.prenom || !prospect.nom || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(prospect.email) || prospect.email.endsWith('.local')) {
                return response(400, { ok: false, error: 'INVALID_CONTACT' });
            }
            const draft = preview(prospect, now());
            if (body.action === 'preview') {
                const mascot = '/assets/campaigns/prospects/mascotte-breteuil.png';
                const html = draft.html.replace('https://autoecolebreteuil.com' + mascot, mascot);
                return response(200, { ok: true, preview: { ...draft, html } });
            }
            if (body.consent !== true) return response(400, { ok: false, error: 'CONSENT_REQUIRED' });
            if (draft.approval !== body.approval) return response(409, { ok: false, error: 'PREVIEW_CHANGED' });
            const { data: status, error } = await db.rpc('enqueue_admin_prospect_offer', {
                p_email: prospect.email, p_first: prospect.prenom, p_last: prospect.nom,
                p_approval: draft.approval, p_category: prospect.offer_category, p_course_count: prospect.offer_course_count
            }).abortSignal(AbortSignal.timeout(5000));
            if (error) throw error;
            if (status === 'ineligible') return response(409, { ok: false, error: 'PROSPECT_INELIGIBLE' });
            if (status === 'offer_exists') return response(409, { ok: false, error: 'PROSPECT_OFFER_EXISTS' });
            if (!['queued', 'sent', 'duplicate'].includes(status)) throw Error('OFFER_QUEUE_STATUS_INVALID');
            return response(200, { ok: true, status });
        } catch (error) {
            if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message)) {
                return response(401, { ok: false, error: 'AUTH_REQUIRED' });
            }
            console.error('admin-prospect-offer:', error.code || 'REQUEST_FAILED');
            return response(503, { ok: false, error: 'TEMPORARILY_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

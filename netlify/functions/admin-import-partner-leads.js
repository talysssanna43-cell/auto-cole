const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { parseJsonBody, response } = require('./_lib/http');
const { normalizeRequest, storePartnerLeads } = require('./import-partner-lead');

function createHandler({ verify = verifySession, active = assertSessionActive, getDb = getSupabaseAdmin,
    now = () => new Date() } = {}) {
    return async event => {
        if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        try {
            const session = verify(getBearerToken(event), ['admin']);
            const db = getDb();
            await active(session, db);
            if (typeof event.body !== 'string' || event.body.length > 250000 || event.isBase64Encoded) {
                return response(400, { ok: false, error: 'INVALID_BATCH' });
            }
            const body = parseJsonBody(event);
            if (!['pagesjaunes', 'permifast'].includes(body?.source) ||
                !['preview', 'import'].includes(body.action) ||
                !Array.isArray(body.leads) || body.leads.length < 1 || body.leads.length > 50) {
                return response(400, { ok: false, error: 'INVALID_BATCH' });
            }

            const asOf = now();
            const items = body.leads.map(lead => normalizeRequest(body.source, lead, asOf));
            const invalid = items.flatMap((item, index) => item ? [] : [index + 1]);
            if (invalid.length) return response(400, { ok: false, error: 'INVALID_LEADS', invalid });
            const unique = [...new Map(items.map(item => [item.lead_source_ref, item])).values()];
            if (body.action === 'preview') {
                const { data, error } = await db.from('contact_requests').select('lead_source_ref')
                    .eq('lead_source', body.source).in('lead_source_ref', unique.map(item => item.lead_source_ref))
                    .abortSignal(AbortSignal.timeout(5000));
                if (error) throw error;
                return response(200, { ok: true, existing: data.length, ready: unique.length - data.length,
                    repeated: items.length - unique.length });
            }
            const { data, error } = await storePartnerLeads(db, unique);
            if (error) throw error;
            return response(200, { ok: true, imported: data.length, skipped: items.length - data.length });
        } catch (error) {
            if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message)) {
                return response(401, { ok: false, error: 'AUTH_REQUIRED' });
            }
            console.error('admin-import-partner-leads:', error.code || 'IMPORT_FAILED');
            return response(503, { ok: false, error: 'IMPORT_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

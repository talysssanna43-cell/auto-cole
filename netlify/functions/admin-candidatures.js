const { assertSessionActive: assertActiveSession, getBearerToken, getSupabaseAdmin, verifySession: verifyAppSession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');

// Files are fetched only when opening one dossier, keeping the list lightweight.
const LIST_FIELDS = 'id,created_at,prenom,nom,email,telephone,poste,disponibilites,message,status,recruitment_details,receipt:recruitment_receipt_emails(status)';
function validId(value) { return /^[a-z0-9-]{1,80}$/i.test(String(value || '')); }

async function countUnseen(db) {
    const { count, error } = await db.from('candidatures').select('id', { count: 'exact', head: true })
        .eq('status', 'nouveau');
    if (error) throw error;
    return Number(count || 0);
}

function createHandler({ getDb = getSupabaseAdmin, verify: verifySession = verifyAppSession, active: assertSessionActive = assertActiveSession } = {}) {
    return async event => {
        const options = handleOptions(event);
        if (options) return options;
        try {
            const session = verifySession(getBearerToken(event), ['admin']);
            const db = getDb();
            await assertSessionActive(session, db);
            const params = event.queryStringParameters || {};
            if (event.httpMethod === 'GET') {
                if (params.count === '1') {
                    return response(200, { ok: true, count: await countUnseen(db) });
                }
                if (params.documents === '1') {
                    if (!validId(params.id)) return response(400, { ok: false, error: 'INVALID_ID' });
                    const { data, error } = await db.from('candidatures').select('id,cv_url,lettre_url')
                        .eq('id', params.id).maybeSingle();
                    if (error) throw error;
                    return data ? response(200, { ok: true, item: data }) : response(404, { ok: false, error: 'NOT_FOUND' });
                }
                const offset = Number(params.offset || 0);
                if (!Number.isSafeInteger(offset) || offset < 0) return response(400, { ok: false, error: 'INVALID_OFFSET' });
                if ((params.poste && !['Moniteur','Accueil','Administratif','Alternance','Communication et réseaux','Autre'].includes(params.poste))
                    || (params.workload && !['full_time','half_time'].includes(params.workload))
                    || (params.period && !['morning','afternoon','evening'].includes(params.period))
                    || (params.saturday && !['yes','no'].includes(params.saturday))) return response(400, { ok: false, error: 'INVALID_FILTER' });
                let query = db.from('candidatures').select(LIST_FIELDS, { count: 'exact' });
                if (params.poste) query = query.eq('poste', params.poste);
                if (params.workload) query = query.eq('recruitment_details->>workload', params.workload);
                if (params.period) query = query.contains('recruitment_details', { periods: [params.period] });
                if (params.saturday) query = query.eq('recruitment_details->>saturday', params.saturday === 'yes' ? 'true' : 'false');
                const { data, count, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 49);
                if (error) throw error;
                return response(200, { ok: true, items: data || [], count: Number(count || 0) });
            }
            if (event.httpMethod === 'POST') {
                const body = parseJsonBody(event);
                if (body?.action === 'mark_seen' && validId(body?.id)) {
                    const { data, error } = await db.from('candidatures').update({ status: 'vu' })
                        .eq('id', body.id).select('id,status').maybeSingle();
                    if (error) throw error;
                    if (!data) return response(404, { ok: false, error: 'NOT_FOUND' });
                    // A count outage must not report a failed acknowledgement after it was saved.
                    const unseenCount = await countUnseen(db).catch(() => null);
                    return response(200, { ok: true, item: data, unseen_count: unseenCount });
                }
                if (body?.action !== 'delete' || !validId(body?.id)) return response(400, { ok: false, error: 'INVALID_REQUEST' });
                const { data, error } = await db.from('candidatures').delete().eq('id', body.id).select('id').maybeSingle();
                if (error) throw error;
                if (!data) return response(404, { ok: false, error: 'NOT_FOUND' });
                // The deletion is already saved even if the count cannot be read.
                const unseenCount = await countUnseen(db).catch(() => null);
                return response(200, { ok: true, unseen_count: unseenCount });
            }
            return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        } catch (error) {
            const unauthorized = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message);
            if (!unauthorized) console.error('admin-candidatures: DATA_FAILED');
            return response(unauthorized ? 401 : 500, { ok: false, error: unauthorized ? 'AUTH_REQUIRED' : 'CANDIDATURES_FAILED' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

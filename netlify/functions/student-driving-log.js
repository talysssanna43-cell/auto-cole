const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const model = require('../../assets/js/driving-log-model');
const fields = 'id,date,duration_minutes,distance_km,route,conditions,remarks';

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST', 'DELETE'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['student']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const email = String(session.email || '').trim().toLowerCase();
        if (!email) throw new Error('AUTH_REQUIRED');
        const emailPattern = email.replace(/[\\%_]/g, '\\$&');
        const profile = await db.from('users').select('forfait').ilike('email', emailPattern).maybeSingle();
        if (profile.error) throw profile.error;
        const mode = model.mode(profile.data?.forfait);
        if (!mode) return response(403, { ok: false, error: 'DRIVING_LOG_NOT_INCLUDED' });
        if (event.httpMethod === 'GET') {
            const rows = [];
            for (let offset = 0; ; offset += 1000) {
                const result = await db.from('driving_log').select(fields).ilike('user_email', emailPattern)
                    .order('date', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 999);
                if (result.error) throw result.error;
                rows.push(...(result.data || []).map(model.decode));
                if ((result.data || []).length < 1000) break;
            }
            return response(200, { ok: true, mode, trips: rows, totals: model.totals(rows) });
        }
        const body = parseJsonBody(event);
        if (!body) return response(400, { ok: false, error: 'INVALID_TRIP' });
        if (event.httpMethod === 'DELETE') {
            if (!/^[0-9a-f-]{36}$/i.test(body.id || '')) return response(400, { ok: false, error: 'INVALID_TRIP' });
            const result = await db.from('driving_log').delete().eq('id', body.id).ilike('user_email', emailPattern).select('id');
            if (result.error) throw result.error;
            return response(result.data?.length ? 200 : 404, { ok: Boolean(result.data?.length), error: result.data?.length ? undefined : 'TRIP_NOT_FOUND' });
        }
        const trip = model.validate(body);
        const row = model.encode(trip, email);
        const result = await db.from('driving_log').insert(row).select(fields).single();
        if (result.error?.code === '23505') {
            const previous = await db.from('driving_log').select(fields).eq('id', trip.id).ilike('user_email', emailPattern).maybeSingle();
            if (previous.error) throw previous.error;
            const same = previous.data && Object.entries(row).every(([key, value]) => key === 'user_email' || (key === 'distance_km' ? Number(previous.data[key]) === value : previous.data[key] === value));
            if (!same) return response(409, { ok: false, error: 'TRIP_CONFLICT' });
            return response(200, { ok: true, duplicate: true, trip: model.decode(previous.data) });
        }
        if (result.error) throw result.error;
        return response(200, { ok: true, trip: model.decode(result.data) });
    } catch (error) {
        const code = String(error?.message || '');
        if (code === 'INVALID_TRIP') return response(400, { ok: false, error: code });
        if (/AUTH_REQUIRED|INVALID_SESSION|SESSION_EXPIRED|ACCOUNT_DISABLED|INSCRIPTION_PENDING|INSCRIPTION_REJECTED|FORBIDDEN/.test(code)) return response(401, { ok: false, error: 'AUTH_REQUIRED' });
        console.error('student-driving-log', error?.code || 'FAILED');
        return response(500, { ok: false, error: 'DRIVING_LOG_UNAVAILABLE' });
    }
};

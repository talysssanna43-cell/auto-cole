const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { dateOnly, parisDate } = require('./_lib/vehicle-registry');

function clean(value, max = 300) {
    return String(value || '').trim().slice(0, max);
}

function todayDate() {
    return parisDate(new Date());
}

function validDate(value) {
    return Boolean(dateOnly(value));
}

function buildMotif(body) {
    const kind = clean(body.kind, 40) === 'incident' ? 'Incident vehicule' : 'Ticket essence';
    const pieces = [
        kind,
        `Plaque: ${clean(body.plate, 40) || 'non renseignee'}`
    ];
    if (body.time) pieces.push(`Heure: ${clean(body.time, 20)}`);
    if (body.vendor) pieces.push(`Fournisseur: ${clean(body.vendor, 160)}`);
    if (body.reference) pieces.push(`Reference: ${clean(body.reference, 120)}`);
    if (kind === 'Incident vehicule') {
        pieces.push(`Type: ${clean(body.incident_type, 120) || 'incident non precise'}`);
    }
    if (body.comment) pieces.push(`Detail: ${clean(body.comment, 500)}`);
    return pieces.join(' | ');
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) {
        return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    }

    try {
        const session = verifySession(getBearerToken(event), ['instructor']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const emailPattern = String(session.email || '').trim().replace(/[\\%_]/g, '\\$&');
        const { data: instructor, error: identityError } = await supabase.from('instructors')
            .select('id,prenom,nom').ilike('email', emailPattern).maybeSingle();
        if (identityError) throw identityError;
        if (!instructor?.id) return response(403, { ok: false, error: 'INSTRUCTOR_NOT_FOUND' });
        const instructorName = clean(instructor.prenom || [instructor.prenom, instructor.nom].filter(Boolean).join(' '), 120);

        if (event.httpMethod === 'GET') {
            const { data, error } = await supabase
                .from('expenses')
                .select('id, motif, montant, date, created_at, photo_url, instructor_name')
                .eq('instructor_id', instructor.id)
                .order('date', { ascending: false })
                .order('created_at', { ascending: false })
                .limit(30);
            if (error) throw error;
            return response(200, { ok: true, expenses: data || [] });
        }

        const body = parseJsonBody(event);
        if (!body) return response(400, { ok: false, error: 'INVALID_JSON' });

        const amount = Number(body.amount);
        const date = clean(body.date || todayDate(), 20);
        const plate = clean(body.plate, 40);
        const kind = clean(body.kind, 40);

        if (!['fuel', 'incident'].includes(kind)) return response(400, { ok: false, error: 'INVALID_KIND' });
        if (!plate) return response(400, { ok: false, error: 'MISSING_PLATE' });
        if (!Number.isFinite(amount) || amount <= 0) return response(400, { ok: false, error: 'INVALID_AMOUNT' });
        if (!validDate(date)) return response(400, { ok: false, error: 'INVALID_DATE' });
        if (kind === 'incident' && !clean(body.incident_type, 120)) {
            return response(400, { ok: false, error: 'MISSING_INCIDENT_TYPE' });
        }
        const attachment = body.attachmentDataUrl;
        if (attachment != null && attachment !== '') {
            if (typeof attachment !== 'string') return response(400, { ok: false, error: 'INVALID_ATTACHMENT' });
            if (attachment.length > 1200000) return response(400, { ok: false, error: 'FILE_TOO_LARGE' });
            const match = /^data:(image\/jpeg|application\/pdf);base64,([a-z0-9+/]+={0,2})$/i.exec(attachment);
            if (!match || match[2].length % 4 !== 0) return response(400, { ok: false, error: 'INVALID_ATTACHMENT' });
            const bytes = Buffer.from(match[2], 'base64');
            const jpeg = match[1].toLowerCase() === 'image/jpeg';
            const valid = jpeg ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
                : bytes.subarray(0, 5).toString() === '%PDF-';
            if (!valid) return response(400, { ok: false, error: 'INVALID_ATTACHMENT' });
        }

        const { data, error } = await supabase
            .from('expenses')
            .insert({
                instructor_id: instructor.id,
                instructor_name: instructorName,
                motif: buildMotif(body),
                montant: Number(amount.toFixed(2)),
                date,
                photo_url: attachment || clean(body.photo_url, 1000) || null
            })
            .select('id, motif, montant, date, created_at, photo_url, instructor_name')
            .single();

        if (error) throw error;
        return response(200, { ok: true, expense: data });
    } catch (error) {
        if (['42703', 'PGRST204'].includes(error.code) && /instructor_id/i.test(error.message || '')) {
            return response(503, { ok: false, error: 'INSTRUCTOR_EXPENSE_MIGRATION_REQUIRED' });
        }
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('instructor-expenses:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'INSTRUCTOR_EXPENSE_FAILED' });
    }
};

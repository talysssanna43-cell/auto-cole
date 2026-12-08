const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { CATEGORIES, createStudentRequest } = require('./_lib/student-requests');

function clean(value, max) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

function missingColumns(error) {
    return /category|subject|updated_at|admin_response|responded_at|metadata|source_reference|schema cache|column/i.test(String(error?.message || error?.details || ''));
}

function normalizeTicket(row) {
    const message = String(row.message || '');
    const prefix = message.match(/^\[([^\]]+)\]\s*([^\n]*)\n?/);
    const automaticActivation = row.category === 'pack_change' && row.status === 'resolved'
        && String(row.source_reference || '').startsWith('pack-purchase:')
        && row.metadata?.payment_status === 'paid' && row.metadata?.activation_status === 'active';
    return {
        id: row.id,
        category: row.category || 'other',
        category_label: CATEGORIES[row.category] || prefix?.[1] || CATEGORIES.other,
        subject: automaticActivation ? 'Nouveau forfait activé' : row.subject || prefix?.[2] || 'Demande d’assistance',
        message: automaticActivation ? 'Paiement confirmé. Ton forfait a été activé automatiquement.'
            : prefix ? message.slice(prefix[0].length) : message,
        ...(automaticActivation ? { automatic_activation: true } : {}),
        status: row.status || 'pending',
        created_at: row.created_at,
        updated_at: row.updated_at || row.created_at,
        resolved_at: row.resolved_at || null,
        admin_response: row.admin_response || '',
        responded_at: row.responded_at || null,
        responded_by: row.responded_by || '',
        metadata: row.metadata && typeof row.metadata === 'object' ? row.metadata : {}
    };
}

async function listTickets(supabase, email) {
    let result = await supabase.from('support_tickets')
        .select('id,category,subject,message,status,created_at,resolved_at,updated_at,admin_response,responded_at,responded_by,metadata,source_reference')
        .or('category.is.null,category.neq.availability')
        .ilike('user_email', email.replace(/[\\%_]/g, '\\$&')).order('created_at', { ascending: false }).limit(50);
    if (result.error && missingColumns(result.error)) {
        result = await supabase.from('support_tickets')
            .select('id,message,status,created_at,resolved_at')
            .ilike('user_email', email.replace(/[\\%_]/g, '\\$&')).order('created_at', { ascending: false }).limit(50);
    }
    if (result.error) throw result.error;
    return (result.data || [])
        .filter((row) => !String(row.source_reference || '').startsWith('evaluation-depart:'))
        .map(normalizeTicket);
}

async function createTicket(supabase, session, body) {
    const category = CATEGORIES[body.category] ? body.category : 'other';
    const subject = clean(body.subject, 120);
    const message = clean(body.message, 4000);
    if (!subject || !message) return { error: 'INVALID_TICKET' };
    const created = await createStudentRequest({ supabase, session, category, subject, message });
    return { ticket: normalizeTicket(created.ticket), email_sent: created.emailSent };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student']), supabase);
        if (event.httpMethod === 'GET') {
            return response(200, { ok: true, categories: CATEGORIES, tickets: await listTickets(supabase, session.email) });
        }
        const rate = await consumeRateLimit(event, { scope: 'student-support-ticket', identifier: session.email, limit: 8, windowMs: 24 * 60 * 60 * 1000 });
        if (!rate.allowed) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS', retryAfter: rate.retryAfter }, { 'Retry-After': String(rate.retryAfter) });
        const body = parseJsonBody(event);
        if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });
        const created = await createTicket(supabase, session, body);
        if (created.error) return response(400, { ok: false, error: created.error });
        return response(201, { ok: true, ...created });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('student-support-tickets:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'SUPPORT_TICKETS_FAILED' });
    }
};

exports._test = { CATEGORIES, normalizeTicket };

const { getSupabaseAdmin, sha256, signSession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');

function email(value) { return String(value || '').trim().toLowerCase(); }

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    const body = parseJsonBody(event);
    const parentEmail = email(body?.email);
    const code = String(body?.code || '').trim();
    if (!/^\S+@\S+\.\S+$/.test(parentEmail) || !/^\d{6}$/.test(code)) return response(400, { ok: false, error: 'INVALID_CODE' });
    const rate = await consumeRateLimit(event, { scope: 'parent-login', identifier: parentEmail, limit: 8, windowMs: 15 * 60 * 1000 });
    if (!rate.allowed) return response(429, { ok: false, error: 'TOO_MANY_ATTEMPTS', retryAfter: rate.retryAfter }, { 'Retry-After': String(rate.retryAfter) });
    try {
        const supabase = getSupabaseAdmin();
        const { data: invitation, error } = await supabase.from('student_parent_access').select('*').ilike('parent_email', parentEmail.replace(/[\\%_]/g, '\\$&')).in('status', ['pending', 'active']).eq('code_hash', sha256(code)).gt('code_expires_at', new Date().toISOString()).order('code_expires_at', { ascending: false }).limit(1).maybeSingle();
        if (error) throw error;
        if (!invitation) return response(401, { ok: false, error: 'INVALID_CODE' });
        const now = new Date().toISOString();
        const { data: activated, error: updateError } = await supabase.from('student_parent_access').update({ status: 'active', code_hash: null, code_expires_at: null, last_access_at: now }).eq('id', invitation.id).eq('status', invitation.status).eq('code_hash', invitation.code_hash).select('id').maybeSingle();
        if (updateError) throw updateError;
        if (!activated) return response(401, { ok: false, error: 'INVALID_CODE' });
        const token = signSession({ id: invitation.id, email: parentEmail, role: 'parent', prenom: invitation.parent_name || 'Parent', nom: '' }, false);
        return response(200, { ok: true, token, parent_name: invitation.parent_name || '', scopes: invitation.scopes || [] });
    } catch (error) {
        console.error('parent-login:', error.message);
        return response(500, { ok: false, error: 'PARENT_LOGIN_FAILED' });
    }
};

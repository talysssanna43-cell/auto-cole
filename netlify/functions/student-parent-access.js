const crypto = require('crypto');
const { assertSessionActive, getBearerToken, getSupabaseAdmin, sha256, verifySession } = require('./_lib/auth');
const { sendResendEmail } = require('./_lib/exam-email');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { missingStorage } = require('./_lib/parent-access');
const { consumeRateLimit } = require('./_lib/rate-limit');

const ALLOWED_SCOPES = ['progress', 'schedule', 'lesson_history', 'documents', 'document_details', 'skills', 'code', 'purchase'];
function email(value) { return String(value || '').trim().toLowerCase(); }
function clean(value, max = 120) { return String(value || '').trim().slice(0, max); }
function escapeHtml(value) { return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function safeScopes(value) {
    const values = Array.isArray(value) ? value : [];
    const scopes = values.filter((item) => ALLOWED_SCOPES.includes(item));
    return [...new Set(scopes)];
}
function publicAccess(row) {
    return {
        id: row.id,
        parent_email: row.parent_email,
        parent_name: row.parent_name || '',
        status: row.status,
        scopes: safeScopes(row.scopes),
        created_at: row.created_at,
        last_access_at: row.last_access_at || null
    };
}
function invitationHtml({ parentName, studentName, code, link }) {
    const name = escapeHtml(parentName || 'Bonjour');
    return `<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#172033;line-height:1.6"><h1 style="font-size:24px">Accès parent Auto-Ecole Breteuil</h1><p>${name},</p><p>${escapeHtml(studentName)} souhaite partager avec vous certaines informations de son parcours.</p><p style="font-size:30px;font-weight:800;letter-spacing:6px">${escapeHtml(code)}</p><p>Ce code est valable 15 minutes. Vous ne pourrez voir que les rubriques autorisées par l’élève. L’achat de cours n’est possible que si l’élève l’a expressément autorisé.</p><p><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 18px;background:#ed267d;color:white;text-decoration:none;border-radius:5px">Ouvrir l’espace parent</a></p><p>Si vous n’attendiez pas ce message, vous pouvez l’ignorer.</p></div>`;
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = verifySession(getBearerToken(event), ['student']);
        await assertSessionActive(session, supabase);
        const studentEmail = email(session.email);

        if (event.httpMethod === 'GET') {
            const { data, error } = await supabase.from('student_parent_access')
                .select('id,parent_email,parent_name,status,scopes,created_at,last_access_at')
                .ilike('student_email', studentEmail.replace(/[\\%_]/g, '\\$&')).neq('status', 'revoked').order('created_at', { ascending: false });
            if (error && missingStorage(error)) return response(200, { ok: true, storage_ready: false, access: [] });
            if (error) throw error;
            return response(200, { ok: true, storage_ready: true, access: (data || []).map(publicAccess) });
        }

        const body = parseJsonBody(event);
        if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });
        if (body.action === 'revoke') {
            const id = clean(body.id, 80);
            const { error } = await supabase.from('student_parent_access').update({ status: 'revoked', revoked_at: new Date().toISOString(), code_hash: null, code_expires_at: null }).eq('id', id).ilike('student_email', studentEmail.replace(/[\\%_]/g, '\\$&'));
            if (error) throw error;
            return response(200, { ok: true });
        }

        if (body.action === 'update_scopes') {
            const id = clean(body.id, 80);
            const scopes = safeScopes(body.scopes);
            if (!id || body.consent !== true || !scopes.length) return response(400, { ok: false, error: 'INVALID_SCOPES' });
            const { data, error } = await supabase.from('student_parent_access')
                .update({ scopes, updated_at: new Date().toISOString() })
                .eq('id', id).ilike('student_email', studentEmail.replace(/[\\%_]/g, '\\$&'))
                .eq('status', 'active').select('id').maybeSingle();
            if (error) throw error;
            return data ? response(200, { ok: true }) : response(404, { ok: false, error: 'ACCESS_NOT_FOUND' });
        }

        const parentEmail = email(body.parent_email);
        const parentName = clean(body.parent_name);
        const scopes = safeScopes(body.scopes);
        if (!/^\S+@\S+\.\S+$/.test(parentEmail) || parentEmail === studentEmail || body.consent !== true || !scopes.length) return response(400, { ok: false, error: 'INVALID_INVITATION' });
        const rate = await consumeRateLimit(event, { scope: 'parent-invite', identifier: studentEmail, limit: 4, windowMs: 24 * 60 * 60 * 1000 });
        if (!rate.allowed) return response(429, { ok: false, error: 'TOO_MANY_ATTEMPTS', retryAfter: rate.retryAfter }, { 'Retry-After': String(rate.retryAfter) });

        const code = String(crypto.randomInt(100000, 1000000));
        const expires = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        const record = { student_email: studentEmail, parent_email: parentEmail, parent_name: parentName || null, status: 'pending', scopes, code_hash: sha256(code), code_expires_at: expires, revoked_at: null };
        const { data: saved, error } = await supabase.from('student_parent_access').upsert(record, { onConflict: 'student_email,parent_email' }).select('id').single();
        if (error && missingStorage(error)) return response(503, { ok: false, error: 'PARENT_ACCESS_NOT_CONFIGURED' });
        if (error) throw error;
        const studentName = `${session.profile?.prenom || ''} ${session.profile?.nom || ''}`.trim() || 'Un élève';
        const baseUrl = String(process.env.URL || process.env.SITE_URL || 'https://autoecolebreteuil.com').replace(/\/$/, '');
        const link = `${baseUrl}/espace-parent.html?email=${encodeURIComponent(parentEmail)}`;
        try {
            await sendResendEmail({ to: parentEmail, subject: `${studentName} vous invite dans son espace parent`, html: invitationHtml({ parentName, studentName, code, link }) });
        } catch (mailError) {
            await supabase.from('student_parent_access').update({ status: 'email_failed', code_hash: null, code_expires_at: null }).eq('id', saved.id);
            throw mailError;
        }
        return response(200, { ok: true, expires_at: expires });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : error.message === 'EMAIL_NOT_CONFIGURED' ? 503 : 500;
        console.error('student-parent-access:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : error.message === 'EMAIL_NOT_CONFIGURED' ? 'EMAIL_NOT_CONFIGURED' : 'PARENT_ACCESS_FAILED' });
    }
};

exports._test = { ALLOWED_SCOPES, invitationHtml, publicAccess, safeScopes };

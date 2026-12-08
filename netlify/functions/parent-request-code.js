const crypto = require('node:crypto');
const { getEnv, getSupabaseAdmin, sha256 } = require('./_lib/auth');
const { sendResendEmail } = require('./_lib/exam-email');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    const parentEmail = String(parseJsonBody(event)?.email || '').trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(parentEmail)) return response(400, { ok: false, error: 'INVALID_EMAIL' });
    const rate = await consumeRateLimit(event, { scope: 'parent-request-code', identifier: parentEmail, limit: 4, windowMs: 24 * 60 * 60 * 1000 });
    if (!rate.allowed) return response(429, { ok: false, error: 'TOO_MANY_ATTEMPTS' });
    try {
        const supabase = getSupabaseAdmin();
        const { data, error } = await supabase.from('student_parent_access')
            .select('id,parent_name').ilike('parent_email', parentEmail.replace(/[\\%_]/g, '\\$&'))
            .eq('status', 'active').order('created_at', { ascending: false }).limit(5);
        if (error) throw error;
        const baseUrl = String(getEnv('URL', ['SITE_URL']) || 'https://autoecolebreteuil.com').replace(/\/$/, '');
        for (const access of data || []) {
            const code = String(crypto.randomInt(100000, 1000000));
            const codeHash = sha256(code);
            const { error: updateError } = await supabase.from('student_parent_access')
                .update({ code_hash: codeHash, code_expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString() })
                .eq('id', access.id).eq('status', 'active');
            if (updateError) throw updateError;
            const link = `${baseUrl}/espace-parent.html?email=${encodeURIComponent(parentEmail)}`;
            try {
                await sendResendEmail({ to: parentEmail, subject: 'Votre nouveau code Espace parent Breteuil',
                    html: `<p>Bonjour,</p><p>Votre code d’accès est <strong>${code}</strong>. Il expire dans 15 minutes.</p><p><a href="${link}">Ouvrir l’espace parent</a></p><p>Si vous n’avez pas demandé ce code, ignorez ce message.</p>` });
            } catch (mailError) {
                await supabase.from('student_parent_access').update({ code_hash: null, code_expires_at: null })
                    .eq('id', access.id).eq('code_hash', codeHash);
                throw mailError;
            }
        }
    } catch (error) {
        console.error('parent-request-code:', error.message);
    }
    return response(200, { ok: true });
};

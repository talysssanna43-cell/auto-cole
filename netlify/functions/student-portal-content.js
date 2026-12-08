const { getBearerToken, getSupabaseAdmin } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { missingStorage, verifyPortalSession } = require('./_lib/parent-access');

function safeItem(row) {
    let url = '';
    try { const parsed = new URL(row.url || ''); if (parsed.protocol === 'https:') url = parsed.href; } catch {}
    return { id: row.id, type: row.type, title: row.title, description: row.description || '', url, published_at: row.published_at };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        await verifyPortalSession(getBearerToken(event), supabase);
        const { data, error } = await supabase.from('student_portal_content').select('id,type,title,description,url,published_at').eq('is_published', true).not('approved_at', 'is', null).order('sort_order', { ascending: true });
        if (error && missingStorage(error)) return response(200, { ok: true, storage_ready: false, guarantees: [], videos: [] });
        if (error) throw error;
        const items = (data || []).map(safeItem);
        return response(200, { ok: true, storage_ready: true, guarantees: items.filter((item) => item.type === 'guarantee'), videos: items.filter((item) => item.type === 'video') });
    } catch (error) {
        const status = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'PARENT_ACCESS_REVOKED'].includes(error.message) ? 401 : 500;
        console.error('student-portal-content:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'PORTAL_CONTENT_FAILED' });
    }
};

exports._test = { safeItem };

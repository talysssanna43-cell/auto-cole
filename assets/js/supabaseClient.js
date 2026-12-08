const SUPABASE_URL = 'https://pcdkaqndfjysalyrbwuo.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBjZGthcW5kZmp5c2FseXJid3VvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY4MTI3OTIsImV4cCI6MjA4MjM4ODc5Mn0.M0gy-iR0iE8tIUF-1kGLZvhHowq29RVpMG7QPbJgo4Q';
const AUTH_TOKEN_KEY = 'ae_access_token';
const AUTH_USER_KEY = 'ae_user';

if (typeof supabase === 'undefined') {
    throw new Error('Supabase JS library must be loaded before supabaseClient.js');
}

function readStoredValue(key) {
    try {
        return localStorage.getItem(key) || sessionStorage.getItem(key) || '';
    } catch (error) {
        return '';
    }
}

function clearStoredAuth() {
    for (const storage of [localStorage, sessionStorage]) {
        try {
            storage.removeItem(AUTH_TOKEN_KEY);
            storage.removeItem(AUTH_USER_KEY);
            storage.removeItem('instructorSession');
        } catch (error) {
            // Storage can be disabled by browser privacy settings.
        }
    }
}

function createSupabaseClient() {
    const client = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    const privateTables = new Set(['users', 'instructors', 'slots', 'reservations', 'driving_exam_dates',
        'exam_results', 'inscription_notifications', 'referrals', 'instructor_bonuses', 'payments', 'invoices']);
    const publicFrom = client.from.bind(client);
    client.from = table => {
        if (!privateTables.has(table)) return publicFrom(table);
        const payload = { table, action: 'select', filters: [], order: [] };
        let pending;
        const query = {};
        query.select = value => { payload.select = value || '*'; return query; };
        for (const action of ['update', 'insert', 'delete']) query[action] = values => {
            payload.action = action;
            if (values !== undefined) payload.values = values;
            return query;
        };
        for (const method of ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'is', 'in', 'like', 'ilike', 'or'])
            query[method] = (...args) => { payload.filters.push([method, ...args]); return query; };
        query.order = (column, options = {}) => { payload.order.push({ column, ascending: options.ascending !== false }); return query; };
        query.limit = count => { payload.limit = count; return query; };
        query.range = (from, to) => { payload.range = [from, to]; return query; };
        query.single = () => { payload.single = 'one'; return query; };
        query.maybeSingle = () => { payload.single = 'maybe'; return query; };
        query.then = (resolve, reject) => {
            if (!pending) pending = (async () => {
                const token = readStoredValue(AUTH_TOKEN_KEY);
                if (!token) return { data: null, error: { code: 'AUTH_REQUIRED' } };
                try {
                    const result = await fetch('/.netlify/functions/private-data', {
                        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                        body: JSON.stringify(payload), cache: 'no-store'
                    });
                    const value = await result.json();
                    return result.ok ? value : { data: null, error: value.error || { code: 'PRIVATE_QUERY_FAILED' } };
                } catch { return { data: null, error: { code: 'PRIVATE_QUERY_UNAVAILABLE' } }; }
            })();
            return pending.then(resolve, reject);
        };
        return query;
    };
    return client;
}

window.setSupabaseAccessToken = function setSupabaseAccessToken(token) {
    // The app session token is signed for Netlify Functions only.
    // Direct Supabase REST calls must keep Supabase's own anon JWT, otherwise
    // PostgREST rejects the request with PGRST301 when local JWT secrets differ.
    window.supabaseClient = createSupabaseClient();
    return window.supabaseClient;
};

window.supabaseClient = createSupabaseClient();

// Compatibility for administration pages not yet routed through a server
// endpoint. Legacy hashes are migrated to scrypt after a successful login.
window.hashPassword = async function hashPassword(password) {
    if (!password) return '';
    const data = new TextEncoder().encode(password);
    const hash = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

// Share simultaneous checks, without caching an authorization decision.
let pendingSessionVerification = null;
let pendingSessionToken = '';

window.authSession = {
    getToken() {
        return readStoredValue(AUTH_TOKEN_KEY);
    },

    getCachedUser() {
        const raw = readStoredValue(AUTH_USER_KEY);
        if (!raw) return null;
        try {
            return JSON.parse(raw);
        } catch (error) {
            clearStoredAuth();
            return null;
        }
    },

    async login(email, password, remember = false) {
        const response = await fetch('/.netlify/functions/auth-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password, remember })
        });
        const result = await response.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
        if (!response.ok || !result.ok || !result.token || !result.user) {
            const error = new Error(result.error || 'LOGIN_FAILED');
            error.status = response.status;
            throw error;
        }

        clearStoredAuth();
        const storage = remember ? localStorage : sessionStorage;
        storage.setItem(AUTH_TOKEN_KEY, result.token);
        storage.setItem(AUTH_USER_KEY, JSON.stringify(result.user));
        window.setSupabaseAccessToken(result.token);
        return result.user;
    },

    async verify() {
        const token = this.getToken();
        if (!token) return null;
        if (pendingSessionVerification && pendingSessionToken === token) return pendingSessionVerification;
        pendingSessionToken = token;
        const verification = (async () => {
            const response = await fetch('/.netlify/functions/auth-session', {
                headers: { Authorization: `Bearer ${token}` },
                cache: 'no-store'
            });
            // A response for a previous account must never restore a logged-out session.
            if (this.getToken() !== token) return null;
            if (!response.ok) {
                clearStoredAuth();
                window.setSupabaseAccessToken('');
                return null;
            }
            const result = await response.json();
            if (this.getToken() !== token || !result.ok || !result.user) return null;
            const storage = localStorage.getItem(AUTH_TOKEN_KEY) ? localStorage : sessionStorage;
            storage.setItem(AUTH_USER_KEY, JSON.stringify(result.user));
            return result.user;
        })();
        pendingSessionVerification = verification;
        try {
            return await verification;
        } finally {
            if (pendingSessionVerification === verification) {
                pendingSessionVerification = null;
                pendingSessionToken = '';
            }
        }
    },

    async requireRole(roles) {
        const allowed = Array.isArray(roles) ? roles : [roles];
        const user = await this.verify();
        return user && allowed.includes(user.role) ? user : null;
    },

    // Only page startup may reuse the guard's verification for this document.
    // Subsequent authorization checks continue to call verify() above.
    async requirePageRole(roles) {
        if (window.pageAuthGuard?.requireInitialRole) {
            return window.pageAuthGuard.requireInitialRole(roles);
        }
        return this.requireRole(roles);
    },

    logout() {
        clearStoredAuth();
        window.setSupabaseAccessToken('');
    }
};

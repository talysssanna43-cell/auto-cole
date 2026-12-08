const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { isRetiredInstructor } = require('./instructor-visibility');

const TOKEN_ISSUER = 'auto-ecole-breteuil';

function getEnv(name, aliases = []) {
    for (const key of [name, ...aliases]) {
        if (process.env[key]) return process.env[key];
    }
    return '';
}

function getSupabaseAdmin() {
    const url = getEnv('SUPABASE_URL');
    const serviceKey = getEnv('SUPABASE_SERVICE_ROLE_KEY', ['SUPABASE_SERVICE_KEY']);
    if (!url || !serviceKey) {
        throw new Error('SUPABASE_SERVER_NOT_CONFIGURED');
    }
    return createClient(url, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false }
    });
}

function getJwtSecret() {
    const secret = getEnv('APP_SESSION_SECRET');
    if (!secret || secret.length < 32) {
        throw new Error('SESSION_SECRET_NOT_CONFIGURED');
    }
    if (secret === getEnv('SUPABASE_JWT_SECRET')) throw new Error('SESSION_SECRET_MUST_BE_INDEPENDENT');
    const serviceKey = getEnv('SUPABASE_SERVICE_ROLE_KEY', ['SUPABASE_SERVICE_KEY']);
    const parts = serviceKey.split('.');
    if (parts.length === 3 && crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest('base64url') === parts[2])
        throw new Error('SESSION_SECRET_MUST_BE_INDEPENDENT');
    return secret;
}

function encodeBase64Url(value) {
    return Buffer.from(value).toString('base64url');
}

function decodeBase64Url(value) {
    return Buffer.from(value, 'base64url').toString('utf8');
}

function credentialStamp(email, role, hash) {
    return crypto.createHmac('sha256', getJwtSecret()).update(JSON.stringify(['credential-revision',
        normalizeAccountEmail(email), role, String(hash || '')])).digest('hex');
}
function assertCredentialCurrent(payload, hash) {
    if (!safeEqualText(payload.credential_stamp, credentialStamp(payload.email, payload.app_role, hash)))
        throw new Error('SESSION_EXPIRED');
    if (payload.credential_config_stamp && (payload.app_role !== 'admin'
        || normalizeAccountEmail(payload.email) !== normalizeAccountEmail(getEnv('ADMIN_EMAIL'))
        || !safeEqualText(payload.credential_config_stamp, credentialStamp(payload.email, 'admin', getEnv('ADMIN_PASSWORD_HASH')))))
        throw new Error('SESSION_EXPIRED');
}

function signSession(profile, remember = false) {
    const now = Math.floor(Date.now() / 1000);
    const expiresIn = remember ? 60 * 60 * 24 * 30 : 60 * 60 * 12;
    const header = { alg: 'HS256', typ: 'JWT' };
    const payload = {
        aud: 'breteuil-app',
        iss: TOKEN_ISSUER,
        iat: now,
        exp: now + expiresIn,
        sub: deterministicUuid(profile.email),
        email: profile.email,
        app_role: profile.role,
        credential_stamp: credentialStamp(profile.email, profile.role,
            Object.hasOwn(profile, 'session_password_hash') ? profile.session_password_hash : profile.password_hash),
        ...(profile.emergency_auth ? { credential_config_stamp: credentialStamp(profile.email, profile.role, profile.password_hash) } : {}),
        profile: {
            id: profile.id,
            prenom: profile.prenom || '',
            nom: profile.nom || '',
            telephone: profile.telephone || '',
            instructor_name: profile.instructor_name || null,
            ...(profile.role === 'partner' ? partnerSessionFields(profile) : {})
        }
    };
    const encodedHeader = encodeBase64Url(JSON.stringify(header));
    const encodedPayload = encodeBase64Url(JSON.stringify(payload));
    const unsigned = `${encodedHeader}.${encodedPayload}`;
    const signature = crypto.createHmac('sha256', getJwtSecret()).update(unsigned).digest('base64url');
    return `${unsigned}.${signature}`;
}

function verifySession(token, allowedRoles = []) {
    if (!token || typeof token !== 'string') throw new Error('AUTH_REQUIRED');
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('INVALID_SESSION');

    const unsigned = `${parts[0]}.${parts[1]}`;
    const expected = crypto.createHmac('sha256', getJwtSecret()).update(unsigned).digest();
    const actual = Buffer.from(parts[2], 'base64url');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
        throw new Error('INVALID_SESSION');
    }

    const payload = JSON.parse(decodeBase64Url(parts[1]));
    const now = Math.floor(Date.now() / 1000);
    if (payload.iss !== TOKEN_ISSUER || payload.aud !== 'breteuil-app' || payload.exp <= now) throw new Error('SESSION_EXPIRED');
    if (allowedRoles.length && !allowedRoles.includes(payload.app_role)) throw new Error('FORBIDDEN');
    return payload;
}

function getBearerToken(event) {
    const header = event.headers.authorization || event.headers.Authorization || '';
    const match = header.match(/^Bearer\s+(.+)$/i);
    return match ? match[1] : '';
}

function sha256(value) {
    return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function safeEqualText(left, right) {
    const a = Buffer.from(String(left || ''));
    const b = Buffer.from(String(right || ''));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('base64url');
    const hash = crypto.scryptSync(String(password), salt, 64).toString('base64url');
    return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, storedHash) {
    if (!storedHash) return false;
    if (storedHash.startsWith('scrypt$')) {
        const [, salt, expectedHash] = storedHash.split('$');
        if (!salt || !expectedHash) return false;
        const actualHash = crypto.scryptSync(String(password), salt, 64).toString('base64url');
        return safeEqualText(actualHash, expectedHash);
    }
    return safeEqualText(sha256(password), storedHash);
}

function deterministicUuid(value) {
    const hex = sha256(String(value).toLowerCase()).slice(0, 32).split('');
    hex[12] = '4';
    hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
    const joined = hex.join('');
    return `${joined.slice(0, 8)}-${joined.slice(8, 12)}-${joined.slice(12, 16)}-${joined.slice(16, 20)}-${joined.slice(20)}`;
}

function normalizeAccountEmail(value) {
    return String(value || '').trim().toLowerCase();
}

async function hasCompletedPaymentForNotification(supabase, email, notification) {
    const reference = String(notification?.stripe_payment_intent_id || '').trim();
    const method = String(notification?.payment_method || '').toLowerCase();
    if (!reference || !(method.startsWith('stripe') || method === 'paypal')) return false;
    const { data, error } = await supabase.from('payments')
        .select('user_email,customer_email')
        .eq('stripe_payment_intent_id', reference)
        .eq('payment_status', 'completed')
        .limit(10);
    if (error) throw error;
    const normalizedEmail = normalizeAccountEmail(email);
    return (data || []).some((row) => {
        return normalizeAccountEmail(row.user_email) === normalizedEmail
            || normalizeAccountEmail(row.customer_email) === normalizedEmail;
    });
}

async function activatePaidPendingRegistration(supabase, email, notification) {
    const paid = await hasCompletedPaymentForNotification(supabase, email, notification);
    if (!paid) return false;

    const pending = String(notification?.status || '').toLowerCase() === 'pending';
    const notificationUpdate = pending ? { status: 'approved' } : {};
    const pack = String(notification?.pack || '').trim();
    const isNewCoursePack = pack.startsWith('tarif-');
    if (isNewCoursePack && Number(notification?.lesson_unit_minutes) !== 45) {
        notificationUpdate.lesson_unit_minutes = 45;
    }

    if (Object.keys(notificationUpdate).length) {
        let notificationQuery = supabase
            .from('inscription_notifications')
            .update(notificationUpdate)
            .eq('stripe_payment_intent_id', String(notification.stripe_payment_intent_id || '').trim());
        if (pending) notificationQuery = notificationQuery.eq('status', 'pending');
        if (notification.id) notificationQuery = notificationQuery.eq('id', notification.id);
        const { error: notificationError } = await notificationQuery;
        if (notificationError) throw notificationError;
    }

    if (isNewCoursePack) {
        // A fresh paid registration has no lesson history. It is safe to repair
        // the former 120-minute/null placeholder there, while old packs with
        // historical lessons retain their recorded format.
        const { data: history, error: historyError } = await supabase
            .from('reservations')
            .select('id')
            .ilike('email', normalizeAccountEmail(email).replace(/[\\%_]/g, '\\$&'))
            .limit(1);
        if (historyError) throw historyError;
        if (!(history || []).length) {
            const userUpdate = { lesson_unit_minutes: 45 };
            if (notification.transmission_type) userUpdate.transmission_type = notification.transmission_type;
            const { error: userError } = await supabase
                .from('users')
                .update(userUpdate)
                .ilike('email', normalizeAccountEmail(email).replace(/[\\%_]/g, '\\$&'))
                .eq('forfait', pack)
                .or('lesson_unit_minutes.is.null,lesson_unit_minutes.eq.120')
                .is('active_lesson_contract_id', null);
            if (userError) throw userError;
        }
    }
    return true;
}

async function assertStudentEnrollmentAccess(supabase, email, notification) {
    if (!notification) return true;
    const status = String(notification.status || '').trim().toLowerCase();
    const paymentMethod = String(notification.payment_method || '').trim().toLowerCase();
    if (['approved', 'accepted'].includes(status) || ['admin', 'cash'].includes(paymentMethod)
        || (status === 'pending' && paymentMethod === 'contract_review')) return true;
    if (await activatePaidPendingRegistration(supabase, email, notification)) return true;
    throw new Error(status === 'rejected' ? 'INSCRIPTION_REJECTED' : 'INSCRIPTION_PENDING');
}

function publicProfile(payload) {
    return {
        id: payload.profile?.id || null,
        prenom: payload.profile?.prenom || '',
        nom: payload.profile?.nom || '',
        telephone: payload.profile?.telephone || '',
        email: payload.email,
        role: payload.app_role,
        is_admin: payload.app_role === 'admin',
        is_moniteur: payload.app_role === 'instructor',
        instructor_name: payload.profile?.instructor_name || null,
        expires_at: payload.exp,
        ...(payload.app_role === 'partner' ? partnerSessionFields(payload.profile) : {})
    };
}

function partnerSessionFields(profile) {
    const memberId = profile?.partner_member_id;
    return memberId ? { partner_member_id: memberId, can_manage_partner_access: false }
        : { can_manage_partner_access: true };
}

async function assertSessionActive(payload, supabase = getSupabaseAdmin()) {
    const email = normalizeAccountEmail(payload.email);
    if (payload.app_role === 'student') {
        const [{ data: user, error: userError }, { data: notification, error: notificationError }] = await Promise.all([
            supabase.from('users').select('id,prenom,nom,telephone,account_deleted_at,password_hash').ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle(),
            supabase.from('inscription_notifications')
                .select('id,status,payment_method,stripe_payment_intent_id,pack,transmission_type,lesson_unit_minutes')
                .ilike('user_email', email.replace(/[\\%_]/g, '\\$&'))
                .neq('pack', 'Paiement cash')
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle()
        ]);
        if (userError) throw userError;
        if (notificationError) throw notificationError;
        if (!user || user.account_deleted_at || (payload.profile?.id != null && String(user.id) !== String(payload.profile.id))) throw new Error('ACCOUNT_DISABLED');
        assertCredentialCurrent(payload, user.password_hash);
        if (payload.profile) for (const field of ['prenom','nom','telephone']) {
            if (Object.hasOwn(user,field)) payload.profile[field] = user[field] || '';
        }
        await assertStudentEnrollmentAccess(supabase, email, notification);
        const needsNewPackRepair = String(notification?.pack || '').startsWith('tarif-')
            && Number(notification?.lesson_unit_minutes) !== 45;
        if (needsNewPackRepair) await activatePaidPendingRegistration(supabase, email, notification);
    } else if (payload.app_role === 'instructor') {
        const { data: instructor, error } = await supabase
            .from('instructors')
            .select('id,is_active,prenom,password_hash')
            .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
            .maybeSingle();
        if (error) throw error;
        if (!instructor || instructor.is_active === false || isRetiredInstructor(instructor.prenom)
            || (payload.profile?.id != null && String(instructor.id) !== String(payload.profile.id))) throw new Error('ACCOUNT_DISABLED');
        assertCredentialCurrent(payload, instructor.password_hash);
    } else if (payload.app_role === 'partner') {
        const {data: partner,error}=await supabase.from('partner_organizations')
            .select('id,email,prenom,nom,is_active,password_hash').eq('id',payload.profile?.id).maybeSingle();
        if(error)throw error;
        if (!partner || partner.is_active !== true) throw new Error('ACCOUNT_DISABLED');
        if (payload.profile.partner_member_id) {
            const { data: member, error: memberError } = await supabase.from('partner_organization_members')
                .select('id,organization_id,email,prenom,nom,telephone,status,password_hash')
                .eq('id', payload.profile.partner_member_id).eq('organization_id', partner.id).maybeSingle();
            if (memberError) throw memberError;
            if (!member || member.status !== 'active' || normalizeAccountEmail(member.email) !== email) {
                throw new Error('ACCOUNT_DISABLED');
            }
            Object.assign(payload.profile, { prenom: member.prenom, nom: member.nom, telephone: member.telephone });
            assertCredentialCurrent(payload, member.password_hash);
        } else {
            if (normalizeAccountEmail(partner.email) !== email) throw new Error('ACCOUNT_DISABLED');
            Object.assign(payload.profile, { prenom: partner.prenom, nom: partner.nom });
            assertCredentialCurrent(payload, partner.password_hash);
        }
        Object.assign(payload.profile, partnerSessionFields(payload.profile));
    } else if (['secretary','marketing'].includes(payload.app_role)) {
        const {data: staff,error} = await supabase.from('staff_accounts')
            .select('id,prenom,nom,email,role,is_active,password_hash').ilike('email',email.replace(/[\\%_]/g,'\\$&')).maybeSingle();
        if (error) throw error;
        if (!staff || staff.is_active !== true || staff.role !== payload.app_role
            || String(staff.id) !== String(payload.profile?.id)) throw new Error('ACCOUNT_DISABLED');
        payload.profile.prenom=staff.prenom || '';payload.profile.nom=staff.nom || '';
        assertCredentialCurrent(payload, staff.password_hash);
    } else if (payload.app_role === 'admin') {
        const { data: admin, error } = await supabase
            .from('users')
            .select('id,is_admin,password_hash')
            .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
            .maybeSingle();
        if (error) throw error;
        const configuredAdmin = String(getEnv('ADMIN_EMAIL') || '').trim().toLowerCase();
        if (!admin?.is_admin && configuredAdmin !== email) throw new Error('ACCOUNT_DISABLED');
        assertCredentialCurrent(payload, admin?.password_hash);
    } else {
        throw new Error('FORBIDDEN');
    }
    return payload;
}

module.exports = {
    activatePaidPendingRegistration,
    assertStudentEnrollmentAccess,
    assertSessionActive,
    getBearerToken,
    getEnv,
    getSupabaseAdmin,
    hashPassword,
    publicProfile,
    safeEqualText,
    sha256,
    signSession,
    verifyPassword,
    verifySession
};

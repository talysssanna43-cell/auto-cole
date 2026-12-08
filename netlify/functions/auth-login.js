const {
    getEnv,
    getSupabaseAdmin,
    hashPassword,
    assertStudentEnrollmentAccess,
    publicProfile,
    signSession,
    verifyPassword
} = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { isRetiredInstructor } = require('./_lib/instructor-visibility');
const { staffTableMissing } = require('./_lib/staff-access');

function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

async function findAccount(supabase, email) {
    const { data: user, error: userError } = await supabase
        .from('users')
        .select('id, prenom, nom, email, telephone, password_hash, is_admin, account_deleted_at')
        .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
        .maybeSingle();
    if (userError) throw userError;
    if (user?.account_deleted_at) return null;
    if (user?.is_admin === true) {
        return {
            id: user.id,
            prenom: user.prenom,
            nom: user.nom,
            email: normalizeEmail(user.email),
            telephone: user.telephone,
            role: 'admin',
            password_hash: user.password_hash,
            account_table: 'users',
            disabled: false
        };
    }

    const staffResult = await supabase.from('staff_accounts')
        .select('id,prenom,nom,email,telephone,role,password_hash,is_active')
        .ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (staffResult.error && !staffTableMissing(staffResult.error)) throw staffResult.error;
    if (staffResult.data) {
        const staff=staffResult.data;
        return {id:staff.id,prenom:staff.prenom,nom:staff.nom,email:normalizeEmail(staff.email),
            telephone:staff.telephone,role:staff.role,password_hash:staff.password_hash,
            account_table:'staff_accounts',disabled:staff.is_active !== true || !['secretary','marketing'].includes(staff.role)};
    }

    const { data: instructor, error: instructorError } = await supabase
        .from('instructors')
        .select('id, prenom, nom, email, telephone, password_hash, is_active')
        .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
        .maybeSingle();
    if (instructorError) throw instructorError;
    if (instructor) {
        return {
            id: instructor.id,
            prenom: instructor.prenom,
            nom: instructor.nom,
            email: normalizeEmail(instructor.email),
            telephone: instructor.telephone,
            role: 'instructor',
            instructor_name: instructor.prenom,
            password_hash: instructor.password_hash,
            account_table: 'instructors',
            disabled: instructor.is_active === false || isRetiredInstructor(instructor.prenom)
        };
    }

    {
        const partnerResult=await supabase.from('partner_organizations')
            .select('id,prenom,nom,email,telephone,password_hash,is_active')
            .ilike('email',email.replace(/[\\%_]/g,'\\$&')).maybeSingle();
        if(partnerResult.error&&!['42P01','PGRST205'].includes(partnerResult.error.code))throw partnerResult.error;
        const partner=partnerResult.data;
        if (partner) {
            return { ...partner, email: normalizeEmail(partner.email), role: 'partner',
                account_table: 'partner_organizations', disabled: partner.is_active !== true };
        }
        if (partnerResult.error && !user) return null;
        const { data: member, error: memberError } = await supabase.from('partner_organization_members')
            .select('id,organization_id,prenom,nom,email,telephone,status,password_hash,partner_organizations!inner(is_active)')
            .eq('email', email).in('status', ['pending', 'active']).maybeSingle();
        if (memberError && !['42P01', 'PGRST205'].includes(memberError.code)) throw memberError;
        if (member) return {
            id: member.organization_id,
            partner_member_id: member.id,
            prenom: member.prenom,
            nom: member.nom,
            email: member.email,
            telephone: member.telephone,
            role: 'partner',
            password_hash: member.password_hash,
            disabled: member.status !== 'active' || member.partner_organizations?.is_active !== true
        };
    }

    if (!user) return null;
    return {
        id: user.id,
        prenom: user.prenom,
        nom: user.nom,
        email: normalizeEmail(user.email),
        telephone: user.telephone,
        role: user.is_admin === true ? 'admin' : 'student',
        password_hash: user.password_hash,
        account_table: 'users',
        disabled: false
    };
}

async function getLatestInscriptionStatus(supabase, email) {
    const { data, error } = await supabase
        .from('inscription_notifications')
        .select('id,status,payment_method,stripe_payment_intent_id,pack,transmission_type,lesson_unit_minutes')
        .ilike('user_email', email.replace(/[\\%_]/g, '\\$&'))
        .neq('pack', 'Paiement cash')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
    if (error) throw error;
    return data || null;
}

async function getApprovedLegacyPassword(supabase, email) {
    const { data, error } = await supabase
        .from('inscription_notifications')
        .select('legacy_password_hash,status,payment_method')
        .ilike('user_email', email.replace(/[\\%_]/g, '\\$&'))
        .not('legacy_password_hash', 'is', null)
        .order('created_at', { ascending: false })
        .limit(5);
    if (error) throw error;
    const row = (data || []).find((item) => {
        const status = String(item.status || '').toLowerCase();
        const paymentMethod = String(item.payment_method || '').toLowerCase();
        return status === 'approved' || ['admin', 'cash'].includes(paymentMethod);
    });
    return row?.legacy_password_hash ? String(row.legacy_password_hash) : '';
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    const body = parseJsonBody(event);
    const email = normalizeEmail(body?.email);
    const password = String(body?.password || '').trim();
    if (!email || !password || password.length > 256) {
        return response(400, { ok: false, error: 'INVALID_CREDENTIALS' });
    }
    const failedLoginRateOptions = { scope: 'login', identifier: email, limit: 8, windowMs: 15 * 60 * 1000 };

    try {
        const attemptRate = await consumeRateLimit(event, { scope: 'login-attempt', identifier: email, limit: 30, windowMs: 15 * 60 * 1000 });
        if (!attemptRate.allowed) return response(429, { ok: false, error: 'TOO_MANY_ATTEMPTS' }, { 'Retry-After': String(attemptRate.retryAfter) });
        const supabase = getSupabaseAdmin();
        const adminEmail = normalizeEmail(getEnv('ADMIN_EMAIL'));
        const adminHash = getEnv('ADMIN_PASSWORD_HASH');
        const configuredAdmin = adminEmail && adminHash && email === adminEmail
            ? {
                id: 'admin',
                prenom: 'Auto-Ecole',
                nom: 'Breteuil',
                email,
                role: 'admin',
                password_hash: adminHash,
                disabled: false
            }
            : null;
        let account = await findAccount(supabase, email);
        if (configuredAdmin) {
            configuredAdmin.session_password_hash = account?.password_hash || '';
            configuredAdmin.emergency_auth = true;
        }

        if (!account && configuredAdmin) {
            account = configuredAdmin;
        }

        let passwordVerified = account && !account.disabled && verifyPassword(password, account.password_hash);
        let shouldMigratePassword = passwordVerified && account.account_table && !String(account.password_hash).startsWith('scrypt$');

        // A stored credential is authoritative, including malformed hashes:
        // registration history must never resurrect a password after a reset.
        if (!passwordVerified && account?.account_table === 'users' && !account.disabled && !account.password_hash) {
            const legacyPassword = await getApprovedLegacyPassword(supabase, email);
            if (legacyPassword && verifyPassword(password, legacyPassword)) {
                passwordVerified = true;
                shouldMigratePassword = true;
            }
        }

        if (!account || account.disabled || !passwordVerified) {
            if (!configuredAdmin || !verifyPassword(password, configuredAdmin.password_hash)) {
                const rate = await consumeRateLimit(event, failedLoginRateOptions);
                if (!rate.allowed) {
                    return response(429, { ok: false, error: 'TOO_MANY_ATTEMPTS', retryAfter: rate.retryAfter }, { 'Retry-After': String(rate.retryAfter) });
                }
                return response(401, { ok: false, error: 'INVALID_CREDENTIALS' });
            }
            account = configuredAdmin;
            shouldMigratePassword = false;
        }

        if (shouldMigratePassword) {
            const migratedPasswordHash = hashPassword(password);
            let migration = supabase
                .from(account.account_table)
                .update({ password_hash: migratedPasswordHash })
                .eq('id', account.id);
            migration = account.password_hash == null
                ? migration.is('password_hash', null)
                : migration.eq('password_hash', account.password_hash);
            const migrated = await migration.select('id').maybeSingle();
            if (migrated.error) throw migrated.error;
            if (!migrated.data) return response(401, { ok: false, error: 'INVALID_CREDENTIALS' });
            account.password_hash = migratedPasswordHash;
        }

        if (account.role === 'student') {
            const inscription = await getLatestInscriptionStatus(supabase, email);
            try {
                await assertStudentEnrollmentAccess(supabase, email, inscription);
            } catch (accessError) {
                if (['INSCRIPTION_PENDING', 'INSCRIPTION_REJECTED'].includes(accessError.message)) {
                    return response(403, { ok: false, error: accessError.message });
                }
                throw accessError;
            }
        }

        const token = signSession(account, body?.remember === true);
        return response(200, {
            ok: true,
            token,
            user: publicProfile({
                profile: account,
                email: account.email,
                app_role: account.role
            })
        });
    } catch (error) {
        console.error('auth-login:', error.message);
        const configurationError = ['SUPABASE_SERVER_NOT_CONFIGURED', 'SESSION_SECRET_NOT_CONFIGURED'].includes(error.message);
        return response(configurationError ? 503 : 500, {
            ok: false,
            error: configurationError ? error.message : 'LOGIN_FAILED'
        });
    }
};
exports._test={findAccount};

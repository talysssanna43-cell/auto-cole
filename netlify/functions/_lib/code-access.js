const CODE_PLATFORM_URL = 'https://eleve.codesrousseau.fr/';
const CODE_ACCESS_DURATION_YEARS = 1;

const DIRECT_CODE_PACKS = new Set([
    'code',
    'code-etudiant',
    'code-classique',
    'boite-auto',
    '20h',
    'chill',
    'zen',
    'premium',
    'accelere',
    'aac',
    'supervisee',
    'aac-accelere',
    'aac-auto',
    'supervisee-auto',
    'aac-auto-accelere',
    'supervisee-auto-accelere'
]);

const TARIF_CODE_PACKS = new Set([
    'chill',
    'zen',
    'premium',
    'accelere',
    'chill-auto',
    'zen-auto',
    'premium-auto',
    'accelere-auto',
    'aac',
    'supervisee',
    'aac-accelere',
    'supervisee-accelere',
    'aac-auto',
    'supervisee-auto',
    'aac-auto-accelere',
    'supervisee-auto-accelere'
]);

function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function oneYearAfter(value) {
    const start = new Date(value || '');
    if (Number.isNaN(start.getTime())) return null;

    const expiry = new Date(start.getTime());
    const targetYear = start.getUTCFullYear() + CODE_ACCESS_DURATION_YEARS;
    const targetMonth = start.getUTCMonth();
    const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    expiry.setUTCFullYear(targetYear, targetMonth, Math.min(start.getUTCDate(), lastDay));
    return expiry.toISOString();
}

function includesCodeAccess(packValue) {
    const pack = String(packValue || '').trim().toLowerCase();
    if (DIRECT_CODE_PACKS.has(pack)) return true;
    if (!pack.startsWith('tarif-')) return false;
    const withoutPrefix = pack.slice('tarif-'.length);
    const lastDash = withoutPrefix.lastIndexOf('-');
    if (lastDash === -1) return false;
    return TARIF_CODE_PACKS.has(withoutPrefix.slice(0, lastDash));
}

function isVerifiedOnlinePayment(row) {
    const method = String(row?.payment_method || '').trim().toLowerCase();
    const reference = String(row?.stripe_payment_intent_id || '').trim();
    const paidAmount = Number(row?.amount_paid || 0);
    const registrationStatus = String(row?.status || '').trim().toLowerCase();
    const verifiedStripePayment = method.startsWith('stripe') && /^(pi|cs)_[a-z0-9_]+$/i.test(reference);
    const verifiedPayPalPayment = method === 'paypal' && /^[A-Z0-9]{10,25}$/.test(reference);
    return row?.code_obtained !== true
        && paidAmount > 0
        && includesCodeAccess(row?.pack)
        && (verifiedStripePayment || verifiedPayPalPayment)
        && !['rejected', 'cancelled'].includes(registrationStatus);
}

function isEligibleEnrollment(row) {
    const status = String(row?.status || '').trim().toLowerCase();
    return row?.code_obtained !== true
        && Number(row?.amount_paid || 0) > 0
        && includesCodeAccess(row?.pack)
        && !['rejected', 'cancelled'].includes(status);
}

function isMissingCodeAccessStorage(error) {
    return /student_code_access|schema cache|relation .* does not exist|table .* does not exist/i.test(String(error?.message || error?.details || ''));
}

function pendingRow(notification) {
    const enrollmentAt = notification.created_at || new Date().toISOString();
    return {
        student_email: normalizeEmail(notification.user_email),
        student_name: String(notification.user_name || `${notification.user_prenom || ''} ${notification.user_nom || ''}`).trim(),
        status: 'pending',
        source: 'online_payment',
        source_notification_id: String(notification.id || '') || null,
        source_pack: String(notification.pack || ''),
        amount_paid: Number(notification.amount_paid || 0),
        payment_verified_at: enrollmentAt,
        expires_at: oneYearAfter(enrollmentAt),
        updated_at: new Date().toISOString()
    };
}

async function findEnrollment(supabase, access) {
    const email = normalizeEmail(access?.student_email);
    const sourceId = String(access?.source_notification_id || '').trim();

    if (sourceId) {
        const result = await supabase
            .from('inscription_notifications')
            .select('id,created_at,pack,amount_paid,user_name,user_prenom,user_nom')
            .eq('id', sourceId)
            .maybeSingle();
        if (result.error) throw result.error;
        if (result.data) return result.data;
    }

    if (email) {
        const registrations = await supabase
            .from('inscription_notifications')
            .select('id,created_at,pack,amount_paid,status,user_name,user_prenom,user_nom')
            .ilike('user_email', email.replace(/[\\%_]/g, '\\$&'))
            .order('created_at', { ascending: true })
            .limit(100);
        if (registrations.error) throw registrations.error;
        const eligible = (registrations.data || []).find(isEligibleEnrollment);
        if (eligible) return eligible;

        const user = await supabase
            .from('users')
            .select('created_at,prenom,nom')
            .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
            .maybeSingle();
        if (user.error) throw user.error;
        if (user.data) {
            return {
                id: null,
                created_at: user.data.created_at,
                pack: access?.source_pack || '',
                amount_paid: access?.amount_paid || null,
                user_name: `${user.data.prenom || ''} ${user.data.nom || ''}`.trim()
            };
        }
    }

    return null;
}

async function resolveCodeAccessWindow(supabase, access, fallbackDate = new Date().toISOString()) {
    const enrollment = await findEnrollment(supabase, access);
    const enrollmentAt = enrollment?.created_at
        || access?.payment_verified_at
        || access?.created_at
        || fallbackDate;
    const expiresAt = oneYearAfter(enrollmentAt);
    if (!expiresAt) throw new Error('INVALID_ENROLLMENT_DATE');
    return {
        enrollmentAt,
        expiresAt,
        sourceNotificationId: enrollment?.id ? String(enrollment.id) : null,
        sourcePack: String(enrollment?.pack || access?.source_pack || ''),
        amountPaid: Number(enrollment?.amount_paid ?? access?.amount_paid ?? 0) || null,
        studentName: String(enrollment?.user_name || `${enrollment?.user_prenom || ''} ${enrollment?.user_nom || ''}`).trim()
    };
}

async function enforceCodeAccessExpiry(supabase, access, now = Date.now()) {
    if (!access) return access;
    const window = await resolveCodeAccessWindow(supabase, access);
    const expired = new Date(window.expiresAt).getTime() <= Number(now);
    const nextStatus = expired && access.status === 'active' ? 'expired' : access.status;
    const update = {};

    if (access.expires_at !== window.expiresAt) update.expires_at = window.expiresAt;
    if (!access.source_notification_id && window.sourceNotificationId) update.source_notification_id = window.sourceNotificationId;
    if (access.status !== nextStatus) update.status = nextStatus;
    if (!Object.keys(update).length) return access;

    update.updated_at = new Date().toISOString();
    const result = await supabase
        .from('student_code_access')
        .update(update)
        .eq('id', access.id)
        .select('*')
        .maybeSingle();
    if (result.error) throw result.error;
    return result.data || { ...access, ...update };
}

async function queueVerifiedPaymentAccesses(supabase, notifications) {
    const latestByEmail = new Map();
    for (const notification of notifications || []) {
        const email = normalizeEmail(notification.user_email);
        if (!email || !isVerifiedOnlinePayment(notification) || latestByEmail.has(email)) continue;
        latestByEmail.set(email, notification);
    }
    const candidates = [...latestByEmail.values()].map(pendingRow);
    if (!candidates.length) return [];

    const emails = candidates.map((item) => item.student_email);
    const existingResult = await supabase.from('student_code_access').select('student_email').in('student_email', emails);
    if (existingResult.error) throw existingResult.error;
    const existing = new Set((existingResult.data || []).map((item) => normalizeEmail(item.student_email)));
    const missing = candidates.filter((item) => !existing.has(item.student_email));
    if (!missing.length) return [];

    const insertResult = await supabase.from('student_code_access').insert(missing).select('*');
    if (insertResult.error && insertResult.error.code !== '23505') throw insertResult.error;
    return insertResult.data || [];
}

module.exports = {
    CODE_ACCESS_DURATION_YEARS,
    CODE_PLATFORM_URL,
    enforceCodeAccessExpiry,
    includesCodeAccess,
    isMissingCodeAccessStorage,
    isVerifiedOnlinePayment,
    normalizeEmail,
    oneYearAfter,
    pendingRow,
    queueVerifiedPaymentAccesses,
    resolveCodeAccessWindow
};

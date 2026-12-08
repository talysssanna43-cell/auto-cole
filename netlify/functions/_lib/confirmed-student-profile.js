'use strict';

const ACCEPTED_STATUSES = new Set(['approved', 'accepted', 'confirmed']);
const normalizeEmail = value => String(value || '').trim().toLowerCase();
const clean = value => typeof value === 'string' ? value.trim() : '';
const ID_FIELDS = ['student_id', 'user_id'];

function belongsToStudent(row, email, user) {
    if (normalizeEmail(row.user_email) !== email || !ACCEPTED_STATUSES.has(row.status)) return false;
    return !user?.id || ID_FIELDS.every(key => row[key] == null || String(row[key]) === String(user.id));
}

function confirmedStudentProfile(user, notifications = [], requestedEmail) {
    const email = normalizeEmail(user?.email || requestedEmail);
    if (!email || (user && normalizeEmail(user.email) !== normalizeEmail(requestedEmail))) throw new Error('STUDENT_IDENTITY_MISMATCH');
    const accepted = notifications.filter(row => belongsToStudent(row, email, user))
        .sort((left, right) => (Date.parse(right.created_at) || 0) - (Date.parse(left.created_at) || 0));
    if (!user && !accepted.length) return null;
    const sourceFields = {};
    function field(key, notificationKey = key) {
        const saved = clean(user?.[key]);
        if (saved) {
            sourceFields[key] = { table: 'users', id: user.id ?? null };
            return saved;
        }
        const row = accepted.find(item => clean(item[notificationKey]));
        if (!row) return '';
        sourceFields[key] = { table: 'inscription_notifications', id: row.id ?? null };
        return clean(row[notificationKey]);
    }
    const pack = clean(user?.forfait);
    let forfait = pack;
    if (pack) sourceFields.forfait = { table: 'users', id: user.id ?? null };
    // A contract pointer without a recorded pack requires review. Never reuse an
    // older purchased pack as though it were the current contract.
    else if (!user?.active_lesson_contract_id) {
        const registration = accepted.find(row => clean(row.pack));
        if (registration) {
            forfait = clean(registration.pack);
            sourceFields.forfait = { table: 'inscription_notifications', id: registration.id ?? null };
        }
    }
    const createdAt = field('created_at');
    return {
        id: user?.id ?? null,
        email,
        prenom: field('prenom', 'user_prenom'),
        nom: field('nom', 'user_nom'),
        telephone: field('telephone', 'user_telephone'),
        numero_neph: field('numero_neph'),
        forfait,
        created_at: Number.isFinite(Date.parse(createdAt)) ? createdAt : null,
        source_fields: sourceFields
    };
}

async function loadConfirmedStudentProfile(db, { id, email: requestedEmail } = {}) {
    const address = normalizeEmail(requestedEmail);
    const stableId = id == null ? '' : String(id);
    if (stableId && !/^[1-9][0-9]*$/.test(stableId)) throw new Error('INVALID_STUDENT_ID');
    if (!stableId && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error('INVALID_STUDENT_EMAIL');
    let query = db.from('users').select('id,email,prenom,nom,telephone,numero_neph,forfait,created_at,active_lesson_contract_id,account_deleted_at');
    query = stableId ? query.eq('id', stableId) : query.ilike('email', address.replace(/[\\%_]/g, '\\$&'));
    const result = await query.maybeSingle();
    if (result.error) throw result.error;
    const user = result.data;
    if ((stableId && !user) || user?.account_deleted_at) throw new Error('STUDENT_NOT_FOUND');
    const email = normalizeEmail(user?.email || address);
    const registrations = await db.from('inscription_notifications')
        .select('id,user_email,user_prenom,user_nom,user_telephone,numero_neph,pack,status,created_at')
        .ilike('user_email', email.replace(/[\\%_]/g, '\\$&')).order('created_at', { ascending: false }).limit(50);
    if (registrations.error) throw registrations.error;
    const profile = confirmedStudentProfile(user, registrations.data || [], email);
    if (!profile) throw new Error('STUDENT_NOT_FOUND');
    return profile;
}

module.exports = { confirmedStudentProfile, loadConfirmedStudentProfile };

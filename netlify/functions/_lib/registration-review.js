const { NOTIFICATION_START } = require('./notification-start');

const notificationFields = 'id,created_at,user_email,user_name,user_prenom,user_nom,user_telephone,user_date_naissance,user_adresse,user_code_postal,user_ville,numero_neph,pack,pack_label,hours_purchased,transmission_type,payment_method,amount_paid,documents_count,parent_prenom,parent_nom,permis_invalide,is_heberge,notes_admin,code_obtained,status,admin_reviewed_at';
const profileFields = { user_prenom: 'prenom', user_nom: 'nom', user_telephone: 'telephone',
    user_date_naissance: 'date_nais', user_adresse: 'adresse', user_code_postal: 'code_postal',
    user_ville: 'ville', numero_neph: 'numero_neph' };
const hasValue = value => value !== null && value !== undefined && String(value).trim() !== '';

function isAdministrativeBalanceAdjustment(row) {
    return String(row.pack || '').trim().toLowerCase() === 'ajout de solde admin';
}

function withStudentInfo(notification, student = {}) {
    const merged = { ...notification };
    for (const [target, source] of Object.entries(profileFields)) {
        if (!hasValue(merged[target]) && hasValue(student[source])) merged[target] = student[source];
    }
    if (!hasValue(merged.user_name)) merged.user_name = [merged.user_prenom, merged.user_nom].filter(hasValue).join(' ');
    return merged;
}

async function listRegistrationReviews(supabase) {
    const query = fields => supabase.from('inscription_notifications').select(fields)
        .is('admin_reviewed_at', null).neq('payment_method', 'admin')
        .or('pack.is.null,pack.neq."Ajout de solde admin"')
        .not('status', 'in', '(rejected,cancelled)').gte('created_at', NOTIFICATION_START)
        .order('created_at', { ascending: false });
    let result = await query(`${notificationFields},discovery_source,discovery_source_detail`);
    // Keep the existing queue available while the additive migration is awaiting installation.
    if (['42703', 'PGRST204'].includes(result.error?.code) && /discovery_source/i.test(result.error.message || '')) {
        result = await query(notificationFields);
    }
    if (result.error) return result;
    const items = (result.data || []).filter(row => !isAdministrativeBalanceAdjustment(row));
    const incomplete = items.filter(item => Object.keys(profileFields).some(key => !hasValue(item[key])));
    const emails = [...new Set(incomplete.map(item => String(item.user_email || '').trim().toLowerCase()).filter(Boolean))];
    const byEmail = new Map();
    for (let index = 0; index < emails.length; index += 100) {
        const profiles = await supabase.from('users')
            .select('email,prenom,nom,telephone,date_nais,adresse,code_postal,ville,numero_neph')
            .in('email', emails.slice(index, index + 100));
        if (profiles.error) return { data: null, error: profiles.error };
        for (const user of profiles.data || []) byEmail.set(String(user.email).toLowerCase(), user);
    }
    return { data: items.map(item => withStudentInfo(item, byEmail.get(String(item.user_email || '').toLowerCase()))), error: null };
}

module.exports = { listRegistrationReviews, withStudentInfo, isAdministrativeBalanceAdjustment };

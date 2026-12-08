async function hasPartnerMemberEmail(db, email) {
    const pattern = String(email || '').trim().toLowerCase().replace(/[\\%_]/g, '\\$&');
    for (const table of ['partner_organization_members', 'partner_organizations']) {
        const { data, error } = await db.from(table).select(table === 'partner_organizations' ? 'email,is_active' : 'email,status')
            .ilike('email', pattern);
        if (error && ['42P01', 'PGRST205'].includes(error.code)) continue;
        if (error) throw error;
        if ((data || []).some(row => table === 'partner_organizations' || ['pending', 'active'].includes(row.status))) return true;
    }
    return false;
}
module.exports = { hasPartnerMemberEmail };

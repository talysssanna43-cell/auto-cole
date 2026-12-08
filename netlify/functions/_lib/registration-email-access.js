async function hasPartnerMemberEmail(db, email) {
    const { data, error } = await db.from('partner_organization_members').select('status').eq('email', email);
    if (error && ['42P01', 'PGRST205'].includes(error.code)) return false;
    if (error) throw error;
    return (data || []).some(row => ['pending', 'active'].includes(row.status));
}

module.exports = { hasPartnerMemberEmail };

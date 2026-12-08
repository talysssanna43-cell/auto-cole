async function getPaymentContract(supabase, email, transmission) {
    const { data: user, error } = await supabase.from('users')
        .select('forfait,lesson_unit_minutes,transmission_type,active_lesson_contract_id,contract_student_details')
        .ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (error) throw error;
    if (!user) throw new Error('STUDENT_NOT_FOUND');
    await require('./professional-training-contract').assertStudentStandardCheckoutAllowed(supabase, email, user);
    const minutes = Number(user.lesson_unit_minutes || (String(user.forfait || '').startsWith('tarif-') ? 0 : 120));
    if (![45,120].includes(minutes) || user.transmission_type !== transmission) throw new Error('CONTRACT_RECONCILIATION_REQUIRED');
    return { lesson_contract_id: user.active_lesson_contract_id || 'legacy', lesson_unit_minutes: String(minutes) };
}
module.exports = { getPaymentContract };

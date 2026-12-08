const { SCHOOL_STAMP } = require('./contract-model-pdf');

const METHOD = 'automatic_school_stamp';
const AUTOMATIC_APPROVAL = 'Tampon de l’auto-école apposé automatiquement après la signature de l’élève';
function normalizeSchoolStampPolicy(value, now = new Date()) {
    if (!value || value.enabled !== true || value.mode !== METHOD || !SCHOOL_STAMP
        || value.stamp_id !== SCHOOL_STAMP.id || value.stamp_sha256 !== SCHOOL_STAMP.sha256
        || !value.authorization_reference || !Number.isFinite(new Date(value.authorized_at).getTime())
        || new Date(value.authorized_at).getTime() > new Date(now).getTime()) return null;
    return { mode: METHOD, stamp_id: value.stamp_id, stamp_sha256: value.stamp_sha256,
        authorized_at: value.authorized_at, authorization_reference: value.authorization_reference };
}
function missingPolicySchema(error) {
    return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error?.code);
}
function missingAutomaticStampRpc(error) {
    return error?.code === 'PGRST202' || (error?.code === '42883'
        && /record_student_contract_signature_with_school_stamp/.test(String(error?.message || '')));
}
async function loadSchoolStampPolicy(db, now = new Date()) {
    const result = await db.from('school_contract_settings').select('settings').eq('id', 'main').maybeSingle();
    if (result.error) { if (missingPolicySchema(result.error)) return null; throw result.error; }
    const value=result.data?.settings?.automatic_school_stamp;
    const normalized=normalizeSchoolStampPolicy(value,now);
    if(value?.enabled===true&&!normalized)throw Error('SCHOOL_STAMP_POLICY_CHANGED');
    return normalized;
}
module.exports = { METHOD, AUTOMATIC_APPROVAL, normalizeSchoolStampPolicy, loadSchoolStampPolicy, missingAutomaticStampRpc };

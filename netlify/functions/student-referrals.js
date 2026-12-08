const crypto = require('crypto');
const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');

function normalizeEmail(value) { return String(value || '').trim().toLowerCase(); }
function publicReferral(row) {
    return {
        id: row.id,
        referee_name: row.referee_name || '',
        status: row.status || 'pending',
        payment_verified: row.payment_verified === true,
        reward_credited: row.reward_credited === true,
        created_at: row.created_at || null
    };
}
function createCode() { return `BRET-${crypto.randomBytes(4).toString('hex').toUpperCase()}`; }
function rewardMinutes(user) {
    const lessonUnit = Number(user?.lesson_unit_minutes);
    return lessonUnit === 45 ? 45 : lessonUnit === 120 ? 60 : null;
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student']), supabase);
        const studentEmail = normalizeEmail(session.email);
        const [referralResult, userResult] = await Promise.all([
            supabase.from('referrals').select('id,referral_code,referee_name,status,payment_verified,reward_credited,created_at,referee_email').ilike('referrer_email', studentEmail.replace(/[\\%_]/g, '\\$&')).order('created_at', { ascending: false }),
            supabase.from('users').select('lesson_unit_minutes').ilike('email', studentEmail.replace(/[\\%_]/g, '\\$&')).maybeSingle()
        ]);
        let { data: rows, error } = referralResult;
        if (error) throw error;
        if (userResult.error) throw userResult.error;
        let source = (rows || []).find((row) => !row.referee_email);

        if (event.httpMethod === 'POST' && !source) {
            for (let attempt = 0; attempt < 5 && !source; attempt += 1) {
                const code = createCode();
                const result = await supabase.from('referrals').insert({
                    referrer_email: studentEmail,
                    referrer_name: `${session.profile?.prenom || ''} ${session.profile?.nom || ''}`.trim(),
                    referral_code: code,
                    status: 'pending'
                }).select('id,referral_code,referee_name,status,payment_verified,reward_credited,created_at,referee_email').single();
                if (!result.error) source = result.data;
                else if (!/duplicate|unique/i.test(String(result.error.message || result.error.details || ''))) throw result.error;
            }
            if (!source) throw new Error('REFERRAL_CODE_FAILED');
            rows = [source, ...(rows || [])];
        }

        const referrals = (rows || []).filter((row) => row.referee_email).map(publicReferral);
        return response(200, {
            ok: true,
            code: source?.referral_code || '',
            reward_minutes: rewardMinutes(userResult.data),
            referrals,
            totals: {
                referrals: referrals.length,
                validated: referrals.filter((row) => row.status === 'completed').length,
                rewards: referrals.filter((row) => row.reward_credited).length
            }
        });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'INSCRIPTION_PENDING', 'INSCRIPTION_REJECTED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('student-referrals:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'STUDENT_REFERRALS_FAILED' });
    }
};

exports._test = { createCode, publicReferral, rewardMinutes };

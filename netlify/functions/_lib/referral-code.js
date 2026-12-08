function normalizeReferralCode(value) {
    const text = String(value || '').trim().toUpperCase();
    const modern = /^BRET\s*-?\s*([A-F0-9]{8})$/.exec(text);
    if (modern) return `BRET-${modern[1]}`;
    // Historical generated codes were plain alphanumeric strings. Do not turn
    // malformed input into a different person's valid code by removing symbols.
    return /^[A-Z0-9]{1,16}$/.test(text) ? text : null;
}

function referralLookupCodes(value) {
    const normalized = normalizeReferralCode(value);
    if (!normalized) return [];
    return normalized.startsWith('BRET-')
        ? [normalized, normalized.replace('-', '')]
        : [normalized];
}

async function claimPaidReferral(db, { code, email, name }) {
    const refereeEmail = String(email || '').trim().toLowerCase();
    if (!refereeEmail) return null;
    let referral;
    for (const candidate of referralLookupCodes(code)) {
        const lookup = await db.from('referrals')
            .select('id,referral_code,referrer_email,referee_email,reward_credited,status')
            .eq('referral_code', candidate).maybeSingle();
        if (lookup.error) throw lookup.error;
        if (lookup.data) { referral = lookup.data; break; }
    }
    if (!referral || referral.status === 'cancelled' || String(referral.referrer_email || '').trim().toLowerCase() === refereeEmail
        || (referral.referee_email && String(referral.referee_email).trim().toLowerCase() !== refereeEmail)) return null;
    // A repeated paid webhook must preserve the completed reward. A first claim
    // compares the old owner atomically, so two paid students cannot overwrite it.
    if (referral.reward_credited) return referral.referee_email ? referral.referral_code : null;
    let update = db.from('referrals').update({
        referee_email: refereeEmail,
        referee_name: String(name || '').trim().slice(0, 220),
        payment_verified: true,
        status: 'pending'
    }).eq('id', referral.id).eq('reward_credited', false).eq('status', referral.status || 'pending');
    update = referral.referee_email
        ? update.eq('referee_email', referral.referee_email)
        : update.is('referee_email', null);
    const claimed = await update.select('id,referral_code').maybeSingle();
    if (claimed.error) throw claimed.error;
    return claimed.data?.referral_code || null;
}

module.exports = { normalizeReferralCode, referralLookupCodes, claimPaidReferral };

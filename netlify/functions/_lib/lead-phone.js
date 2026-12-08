function normalizeLeadPhone(value) {
    const raw = String(value ?? '').trim();
    if (!/^(?:\+|00)?[\d .()-]+$/.test(raw)) return '';
    const digits = raw.replace(/\D/g, '');
    if (/^(?:0033|33)[1-9]\d{8}$/.test(digits)) return '0' + digits.slice(-9);
    if (/^0[1-9]\d{8}$/.test(digits)) return digits;
    const international = raw.startsWith('+') ? digits
        : raw.startsWith('00') ? digits.slice(2) : '';
    return /^[1-9]\d{7,14}$/.test(international) ? '+' + international : '';
}

module.exports = { normalizeLeadPhone };

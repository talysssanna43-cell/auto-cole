function checkoutEmail(value) {
    if (typeof value !== 'string') return null;
    const email = value.trim().toLowerCase();
    if (email.length > 254 || email.split('@').length !== 2) return null;
    const [local, domain] = email.split('@');
    // Dot-atom addresses retain ordinary aliases and apostrophes. Never accept
    // HTML, whitespace, quoted display names or multiple mailbox recipients.
    if (!local || local.length > 64 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)
        || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
    const labels = domain.split('.');
    if (labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return null;
    return email;
}
module.exports = { checkoutEmail };

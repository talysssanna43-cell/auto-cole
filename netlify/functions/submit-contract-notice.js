const { randomUUID } = require('node:crypto');
const { getEnv, getSupabaseAdmin } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { sendResendEmail } = require('./_lib/exam-email');

const TYPES = { withdrawal: 'Rétractation', termination: 'Résiliation' };
const LIMITS = { firstName: 100, lastName: 100, email: 254, contract: 1800, effectiveDate: 10 };
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    const body = parseJsonBody(event);
    if (!body || !Object.hasOwn(TYPES, body.type) || body.confirmed !== true) {
        return response(400, { ok: false, error: 'INVALID_NOTICE' });
    }
    const fields = {};
    for (const [key, limit] of Object.entries(LIMITS)) {
        if (body[key] != null && typeof body[key] !== 'string') return response(400, { ok: false, error: 'INVALID_NOTICE' });
        fields[key] = (body[key] || '').trim();
        if (fields[key].length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(fields[key])) {
            return response(400, { ok: false, error: 'INVALID_NOTICE' });
        }
    }
    if (!fields.firstName || !fields.lastName || !fields.contract || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(fields.email)
        || /[\r\n]/.test(fields.firstName + fields.lastName)
        || (fields.effectiveDate && !/^\d{4}-\d{2}-\d{2}$/.test(fields.effectiveDate))) {
        return response(400, { ok: false, error: 'INVALID_NOTICE' });
    }
    const limited = await consumeRateLimit({ ...event, headers: event.headers || {} }, { scope: 'contract-notice', limit: 10, windowMs: 3600000 });
    if (!limited.allowed) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS' }, { 'Retry-After': String(limited.retryAfter) });

    const reference = 'BRETEUIL-' + randomUUID();
    const receivedAt = new Date().toISOString();
    const title = TYPES[body.type];
    const declaration = body.type === 'withdrawal'
        ? 'Je vous notifie ma rétractation du contrat identifié ci-dessous.'
        : 'Je vous notifie ma demande de résiliation du contrat identifié ci-dessous.';
    const receipt = [
        'AUTO ECOLE BRETEUIL - Accusé de réception',
        '1A rue Édouard Delanglade, 13006 Marseille',
        'breteuilautoecole@gmail.com - 04 91 53 36 98',
        'Référence : ' + reference, 'Date et heure de réception (UTC) : ' + receivedAt,
        'Objet : ' + title, '', declaration,
        'Prénom : ' + fields.firstName, 'Nom : ' + fields.lastName,
        'Adresse électronique choisie pour cet accusé : ' + fields.email,
        'Contrat concerné : ' + fields.contract,
        ...(body.type === 'termination' ? ['Date d’effet souhaitée : ' + (fields.effectiveDate || 'Selon les conditions du contrat')] : []),
        '', 'Votre notification est enregistrée. Cet accusé constate sa réception, sans préjuger de ses suites financières.',
        'L’école examine la demande et vous communique ses suites, notamment la date d’effet et le remboursement applicable, sur support durable.'
    ].join('\n');

    try {
        // This inbox is admin-only. A public notice must never mutate a student's contract or balance.
        const { error } = await getSupabaseAdmin().from('contact_requests').insert({
            prenom: fields.firstName, nom: fields.lastName, email: fields.email.toLowerCase(),
            telephone: null, sujet: 'reclamation', message: receipt, newsletter: false, status: 'nouveau'
        });
        if (error) throw new Error('NOTICE_STORAGE_FAILED');
    } catch (_) {
        console.error('submit-contract-notice: NOTICE_STORAGE_FAILED');
        return response(503, { ok: false, error: 'NOTICE_STORAGE_FAILED' });
    }

    const adminContactUrl = String(getEnv('URL', ['SITE_URL']) || 'https://autoecolebreteuil.com').replace(/\/$/, '') + '/admin-contact.html';
    // Both deliveries follow the durable save and are independent: a failed acknowledgment
    // must not suppress the agency alert, or encourage the student to submit again.
    const [receiptDelivery, adminDelivery] = await Promise.allSettled([
        sendResendEmail({
            to: fields.email, subject: `Auto-Ecole Breteuil : accusé de ${title.toLowerCase()} ${reference}`,
            html: `<div style="font-family:Arial,sans-serif;white-space:pre-wrap">${escapeHtml(receipt)}</div>`,
            attachments: [{ filename: reference + '.txt', content: Buffer.from(receipt, 'utf8').toString('base64') }],
            replyTo: 'breteuilautoecole@gmail.com',
            timeoutMs: 5000
        }),
        sendResendEmail({
            to: getEnv('ADMIN_EMAIL') || 'breteuilautoecole@gmail.com',
            subject: `Auto-Ecole Breteuil : ${title.toLowerCase()} reçue — ${reference}`,
            html: `<div style="font-family:Arial,sans-serif;line-height:1.6"><h1>Notification de ${escapeHtml(title.toLowerCase())}</h1><p>Une notification a été enregistrée dans l’espace admin.</p><p><strong>Type :</strong> ${escapeHtml(title)}<br><strong>Référence :</strong> ${escapeHtml(reference)}<br><strong>Réception (UTC) :</strong> ${escapeHtml(receivedAt)}</p><p><a href="${escapeHtml(adminContactUrl)}">Consulter la demande dans Contact</a></p><p>Connectez-vous à l’espace admin pour consulter le dossier et donner suite à la demande.</p></div>`,
            idempotencyKey: `contract-notice/admin/${reference}`,
            timeoutMs: 5000
        })
    ]);
    const emailSent = receiptDelivery.status === 'fulfilled';
    if (!emailSent) {
        // Registration has succeeded. Never encourage resubmission after an email delivery failure.
        console.error('submit-contract-notice: NOTICE_EMAIL_FAILED');
    }
    if (adminDelivery.status === 'rejected') console.error('submit-contract-notice: NOTICE_ADMIN_EMAIL_FAILED');
    return response(201, { ok: true, reference, receivedAt, receipt, emailSent });
};

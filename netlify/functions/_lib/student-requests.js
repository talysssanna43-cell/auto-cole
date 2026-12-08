const { getEnv } = require('./auth');
const { sendResendEmail } = require('./exam-email');

const ADMIN_EMAIL_FALLBACK = 'breteuilautoecole@gmail.com';

const CATEGORIES = Object.freeze({
    planning: 'Planning et cours',
    availability: 'Disponibilites',
    pack_change: 'Changement de forfait',
    payment: 'Paiement et facture',
    documents: 'Dossier et documents',
    contract: 'Contrat',
    exam: 'Examen',
    code: 'Code et acces numeriques',
    other: 'Autre demande'
});

function clean(value, max = 4000) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
}

function safeMetadata(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    try {
        const serialized = JSON.stringify(value);
        if (serialized.length > 12000) return {};
        return JSON.parse(serialized);
    } catch {
        return {};
    }
}

function studentIdentity(session, overrideName = '') {
    const email = String(session?.email || '').trim().toLowerCase();
    const profileName = `${session?.profile?.prenom || ''} ${session?.profile?.nom || ''}`.trim();
    return { email, name: clean(overrideName || profileName || email, 200) };
}

async function findExistingRequest(supabase, { email, category, subject, sourceReference, dedupePending }) {
    let query = supabase.from('support_tickets')
        .select('id,status,created_at,updated_at,responded_at,source_reference')
        .ilike('user_email', email.replace(/[\\%_]/g, '\\$&'))
        .order('created_at', { ascending: false })
        .limit(1);

    if (sourceReference) query = query.eq('source_reference', sourceReference);
    else {
        if (!dedupePending) return null;
        query = query.eq('category', category).eq('subject', subject).eq('status', 'pending').is('responded_at', null);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data?.[0] || null;
}

async function notifyAdmin({ categoryLabel, identity, subject, message }) {
    const adminEmail = getEnv('ADMIN_EMAIL') || ADMIN_EMAIL_FALLBACK;
    const siteUrl = String(getEnv('URL') || getEnv('SITE_URL') || 'https://autoecolebreteuil.com').replace(/\/$/, '');
    await sendResendEmail({
        to: adminEmail,
        replyTo: identity.email,
        subject: `${categoryLabel} - ${identity.name}`,
        html: `<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#17172d;line-height:1.6"><h1 style="font-size:24px">Nouvelle demande eleve</h1><p><strong>Type :</strong> ${escapeHtml(categoryLabel)}<br><strong>Eleve :</strong> ${escapeHtml(identity.name)}<br><strong>E-mail :</strong> ${escapeHtml(identity.email)}</p><p><strong>${escapeHtml(subject)}</strong></p><p style="white-space:pre-wrap">${escapeHtml(message)}</p><p><a href="${escapeHtml(siteUrl)}/admin-support.html" style="display:inline-block;background:#ed267d;color:#fff;text-decoration:none;padding:12px 18px;font-weight:700">Ouvrir la boite de reception</a></p></div>`
    });
}

async function createStudentRequest({
    supabase,
    session,
    category = 'other',
    subject,
    message,
    metadata = {},
    sourceReference = '',
    dedupePending = false,
    notifyOnRefresh = false,
    sendAdminEmail = true,
    userName = ''
}) {
    const normalizedCategory = CATEGORIES[category] ? category : 'other';
    const normalizedSubject = clean(subject, 120);
    const normalizedMessage = clean(message, 4000);
    const normalizedReference = clean(sourceReference, 220) || null;
    const identity = studentIdentity(session, userName);
    if (!identity.email || !normalizedSubject || !normalizedMessage) throw new Error('INVALID_TICKET');

    const existing = await findExistingRequest(supabase, {
        email: identity.email,
        category: normalizedCategory,
        subject: normalizedSubject,
        sourceReference: normalizedReference,
        dedupePending
    });

    const now = new Date().toISOString();
    const categoryLabel = CATEGORIES[normalizedCategory];
    const storedMessage = `[${categoryLabel}] ${normalizedSubject}\n${normalizedMessage}`;
    const payload = {
        user_email: identity.email,
        user_name: identity.name,
        category: normalizedCategory,
        subject: normalizedSubject,
        message: storedMessage,
        metadata: safeMetadata(metadata),
        source_reference: normalizedReference,
        status: 'pending',
        updated_at: now
    };

    let ticket;
    let duplicate = false;
    if (existing) {
        // A retried payment notification must not reopen an answered request.
        if (normalizedReference && !notifyOnRefresh) {
            return { ticket: existing, duplicate: true, emailSent: false };
        }
        duplicate = true;
        const result = await supabase.from('support_tickets')
            .update(payload)
            .eq('id', existing.id)
            .select('*')
            .single();
        if (result.error) throw result.error;
        ticket = result.data;
    } else {
        const result = await supabase.from('support_tickets').insert(payload).select('*').single();
        if (result.error) {
            if (normalizedReference && result.error.code === '23505') {
                const current = await supabase.from('support_tickets')
                    .select('*').eq('source_reference', normalizedReference).maybeSingle();
                if (current.error) throw current.error;
                ticket = current.data;
                duplicate = true;
            } else throw result.error;
        } else ticket = result.data;
    }

    let emailSent = false;
    if (sendAdminEmail && (!duplicate || notifyOnRefresh)) {
        emailSent = await notifyAdmin({
            categoryLabel,
            identity,
            subject: normalizedSubject,
            message: normalizedMessage
        }).then(() => true).catch((error) => {
            console.error('student request admin email:', error.message);
            return false;
        });
    }

    return { ticket, duplicate, emailSent };
}

module.exports = {
    CATEGORIES,
    clean,
    createStudentRequest,
    escapeHtml,
    safeMetadata,
    studentIdentity
};

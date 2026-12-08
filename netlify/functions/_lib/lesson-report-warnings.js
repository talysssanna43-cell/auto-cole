const { randomUUID, createHash } = require('node:crypto');
const { getEnv } = require('./auth');
const { loadPendingReports } = require('./pending-lesson-reports');
const { sendResendEmail, escapeHtml, siteUrl } = require('./exam-email');

const WARNING_THRESHOLD = 16;
const TABLE = 'lesson_report_warning_deliveries';
const normalized = value => String(value || '').trim().toLowerCase();
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

function warningDay(now) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const value = type => parts.find(part => part.type === type).value;
    return `${value('year')}-${value('month')}-${value('day')}`;
}

function warningRecipients(pending, instructors, admins, configuredAdmin = '') {
    const people = new Map();
    const adminEmails = new Set((admins || []).map(row => normalized(row.email)));
    const configured = normalized(configuredAdmin) || ((admins || []).length === 1 ? normalized(admins[0].email) : '');
    if (validEmail(configured)) adminEmails.add(configured);
    const add = (row, role, instructorId) => {
        const email = normalized(row.email);
        if (!validEmail(email)) return;
        const name = [row.prenom, row.nom].filter(Boolean).join(' ').trim();
        if (!people.has(email)) people.set(email, { email, name, role, ids: new Set(), names: new Set(), lessons: new Set() });
        const person = people.get(email);
        if (role === 'admin') person.role = 'admin';
        if (instructorId) person.ids.add(String(instructorId));
        for (const label of [row.prenom, name]) if (normalized(label)) person.names.add(normalized(label));
    };
    for (const row of instructors || []) {
        if (row.is_active === false) continue;
        add(row, adminEmails.has(normalized(row.email)) ? 'admin' : 'instructor', row.id);
    }
    for (const row of admins || []) add(row, 'admin');
    if (validEmail(configured)) {
        add({ email: configured }, 'admin');
        const person = people.get(configured);
        person.names.add('admin');
        person.names.add('administration');
    }
    for (const lesson of pending || []) {
        if (!lesson.reservationId) continue;
        const matches = [...people.values()].filter(person => lesson.instructorId
            ? person.ids.has(String(lesson.instructorId))
            : person.names.has(normalized(lesson.instructor)));
        // A namesake or an unknown assignment must never warn the wrong person.
        if (matches.length === 1) matches[0].lessons.add(String(lesson.reservationId));
    }
    return [...people.values()].filter(person => person.lessons.size > WARNING_THRESHOLD)
        .map(person => ({ email: person.email, name: person.name, role: person.role, count: person.lessons.size }))
        .sort((a, b) => a.email.localeCompare(b.email));
}

async function pages(query) {
    const rows = [];
    for (let offset = 0; ; offset += 200) {
        const result = await query().range(offset, offset + 199);
        if (result.error) throw result.error;
        rows.push(...(result.data || []));
        if ((result.data || []).length < 200) return rows;
    }
}

function warningMessage(recipient) {
    const url = `${siteUrl()}/${recipient.role === 'admin' ? 'admin-planning.html' : 'espace-moniteur.html'}`;
    return {
        subject: `Avertissement : ${recipient.count} bilans de cours à compléter`,
        html: `<p>Bonjour${recipient.name ? ` ${escapeHtml(recipient.name)}` : ''},</p><p><strong>Lors du contrôle, ${recipient.count} bilans de tes cours terminés étaient encore à compléter.</strong> Le seuil de ${WARNING_THRESHOLD} bilans est dépassé.</p><p>Merci de renseigner les thèmes évalués et les commentaires de chaque cours. Les élèves ont besoin de ces bilans pour suivre leurs acquis et consulter leur bilan final.</p><p><a href="${escapeHtml(url)}">Ouvrir les bilans à compléter</a></p><p>Un seul avertissement est envoyé par jour tant que ce seuil reste dépassé. Il cesse dès que tu as ${WARNING_THRESHOLD} bilans en attente ou moins.</p>`
    };
}

async function claimWarning(db, recipient, day, now) {
    const message = warningMessage(recipient);
    const lease = randomUUID();
    const payload = { recipient_email: recipient.email, warning_day: day, pending_count: recipient.count,
        subject: message.subject, html: message.html, status: 'sending', lease_id: lease, attempted_at: now.toISOString() };
    const inserted = await db.from(TABLE).insert(payload).select('*').maybeSingle();
    if (!inserted.error) return inserted.data;
    if (inserted.error.code !== '23505') throw inserted.error;
    const existing = await db.from(TABLE).select('*').eq('recipient_email', recipient.email).eq('warning_day', day).maybeSingle();
    if (existing.error) throw existing.error;
    const row = existing.data;
    if (!row || row.status === 'sent') return null;
    if (row.status === 'sending' && new Date(row.attempted_at).getTime() > now.getTime() - 15 * 60000) return null;
    if (row.status === 'pending' && new Date(row.attempted_at).getTime() > now.getTime() - 5 * 60000) return null;
    // Compare-and-swap the lease; retain the original message for provider idempotency.
    const reclaimed = await db.from(TABLE).update({ status: 'sending', lease_id: lease, attempted_at: now.toISOString() })
        .eq('recipient_email', recipient.email).eq('warning_day', day).eq('lease_id', row.lease_id).eq('status', row.status)
        .select('*').maybeSingle();
    if (reclaimed.error) throw reclaimed.error;
    return reclaimed.data;
}

async function notifyLessonReportWarnings(db, { send = sendResendEmail, now = new Date(), limit = 10, deadline = Date.now() + 18000,
    pending, instructors, admins, configuredAdmin = getEnv('ADMIN_EMAIL') } = {}) {
    if (!pending || !instructors || !admins) {
        [pending, instructors, admins] = await Promise.all([
            loadPendingReports(db),
            pages(() => db.from('instructors').select('id,prenom,nom,email,is_active').order('id')),
            pages(() => db.from('users').select('id,prenom,nom,email').eq('is_admin', true).order('id'))
        ]);
    }
    const recipients = warningRecipients(pending, instructors, admins, configuredAdmin);
    const day = warningDay(now);
    let sent = 0, failed = 0;
    for (const recipient of recipients) {
        if (sent >= limit || Date.now() >= deadline) break;
        let claim;
        try {
            claim = await claimWarning(db, recipient, day, now);
            if (!claim) continue;
            await send({ to: recipient.email, subject: claim.subject, html: claim.html,
                idempotencyKey: `lesson-report-warning-${createHash('sha256').update(recipient.email).digest('hex').slice(0, 24)}-${day}`, timeoutMs: 10000 });
            const result = await db.from(TABLE).update({ status: 'sent', sent_at: now.toISOString() })
                .eq('recipient_email', recipient.email).eq('warning_day', day).eq('lease_id', claim.lease_id).eq('status', 'sending');
            if (result.error) throw result.error;
            sent++;
        } catch (error) {
            failed++;
            if (claim) {
                const released = await db.from(TABLE).update({ status: 'pending' })
                    .eq('recipient_email', recipient.email).eq('warning_day', day).eq('lease_id', claim.lease_id).eq('status', 'sending');
                if (released.error) console.error('lesson-report-warning-state:', released.error.code || 'STORAGE_FAILED');
            }
            console.error('lesson-report-warning:', error.code || 'DELIVERY_FAILED');
        }
    }
    return { eligible: recipients.length, sent, failed };
}

module.exports = { WARNING_THRESHOLD, warningDay, warningRecipients, notifyLessonReportWarnings };

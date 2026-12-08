const { getSupabaseAdmin } = require('./_lib/auth');
const { sendResendEmail } = require('./_lib/exam-email');
const { requireScheduledInvocation } = require('./_lib/scheduled');
const { loadLessonPreparation } = require('./_lib/lesson-preparation');
const { drivingLessonUnits } = require('./_lib/lesson-contracts');
const { curriculumLessonFor } = require('./_lib/student-journey');
const { createHash } = require('node:crypto');
const { firstLessonEligibility, loadFirstLessonHistory, loadKnownDrivingEmails, reloadReminderCandidate, isTomorrowInParis, welcomeCalendarWindow } = require('./_lib/first-lesson-reminder');
const { getMilestoneActivation, deliverMilestoneEmail, listPendingMilestoneEmails } = require('./_lib/student-milestone-email');
const { runMidpackReferralReminders } = require('./_lib/midpack-referral');

const SENT_MARKER = '[PREP_REMINDER_SENT_AT:';
const WELCOME_MARKER = '[FIRST_LESSON_REMINDER_EVENT:';
const TOTAL_SESSIONS = 7;
const USER_FIELDS = 'id,email,prenom,nom,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,transmission_type,active_lesson_contract_id';
const PREP_SESSIONS = [
    { id: 1, title: 'Documents et installation' },
    { id: 2, title: 'Voyants du tableau de bord' },
    { id: 3, title: 'Commandes et securite' },
    { id: 4, title: 'Pneus, niveaux et entretien' },
    { id: 5, title: 'Chargement et passagers' },
    { id: 6, title: 'Eco-conduite et risques' },
    { id: 7, title: 'Premiers secours' }
];

function siteUrl() {
    return String(process.env.URL || process.env.SITE_URL || 'https://autoecolebreteuil.com').replace(/\/$/, '');
}

function escapeHtml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function cleanEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function hasReminderBeenSent(notes) {
    return String(notes || '').includes(SENT_MARKER);
}

function formatDateTime(startAt, endAt) {
    const start = new Date(startAt);
    const end = new Date(endAt);
    if (Number.isNaN(start.getTime())) return { date: '', start: '', end: '' };
    return {
        date: start.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }),
        start: start.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).replace(':', 'h'),
        end: Number.isNaN(end.getTime()) ? '' : end.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).replace(':', 'h')
    };
}

function isDrivingPack(user) {
    const pack = String(user?.forfait || user?.pack || '').toLowerCase();
    const goal = Number(user?.hours_goal || user?.hours_purchased || 0);
    if (goal > 0) return true;
    if (!pack || pack.includes('code') || pack.includes('carte-rdv') || pack.includes('carte-evaluation') || pack.includes('accompagnement')) return false;
    return [
        'tarif-',
        'chill',
        'zen',
        'premium',
        'accelere',
        'boite-auto',
        'aac',
        'supervisee',
        'second-chance',
        'am',
        'heure-conduite',
        'heures-conduite'
    ].some((prefix) => pack.startsWith(prefix) || pack === prefix);
}

function missingTable(error) {
    const message = String(error?.message || error?.details || '');
    return error?.code === '42P01' || error?.code === 'PGRST205' || /schema cache|does not exist|driving_prep_progress/i.test(message);
}

async function loadProgress(supabase, email) {
    const { data, error } = await supabase
        .from('driving_prep_progress')
        .select('session_id,session_title,best_percent,last_reviewed_at')
        .ilike('student_email', email.replace(/[\\%_]/g, '\\$&'))
        .order('session_id', { ascending: true });
    if (error) {
        if (missingTable(error)) return [];
        throw error;
    }
    return data || [];
}

function progressSummary(items) {
    const bySession = new Map((items || []).map((item) => [Number(item.session_id), item]));
    const todo = PREP_SESSIONS
        .filter((session) => Number(bySession.get(session.id)?.best_percent || 0) < 70)
        .slice(0, 4);
    const validated = PREP_SESSIONS.length - PREP_SESSIONS.filter((session) => Number(bySession.get(session.id)?.best_percent || 0) < 70).length;
    return { todo, validated };
}

function onlinePreparationHtml(next) {
    const objectives = (next?.onlineObjectives || []).filter(objective => /^c4_[1-7]$/.test(objective?.id));
    if (!objectives.length) return '';
    return `<p style="margin:16px 0 0;font-weight:700;color:#be185d;">À préparer en ligne</p>
        <ul style="margin:8px 0;padding-left:20px;color:#b90c62;">${objectives.map(objective =>
            `<li style="margin:8px 0;"><a style="color:#b90c62;" href="${siteUrl()}/livret-apprentissage.html?competence=c4&amp;objectif=${objective.id}">${escapeHtml(objective.title)}</a></li>`).join('')}</ul>`;
}

function firstLessonReminderHtml({ reservation, slot, user, firstLesson, pedagogical }) {
    const name = escapeHtml(user?.prenom || reservation.first_name || '');
    const instructor = escapeHtml(slot.instructor || 'ton moniteur');
    const when = formatDateTime(slot.start_at, firstLesson.blockEndAt || slot.end_at);
    const courseUrl = siteUrl() + '/espace-eleve.html#tab-sessions';
    const lessonUrl = siteUrl() + '/espace-eleve.html#mon-parcours-skills';
    const units = (firstLesson.blockLessons || []).reduce((sum, lesson) => sum + drivingLessonUnits({
        start_at: lesson.startAt, end_at: lesson.endAt
    }, user?.lesson_unit_minutes), 0);
    const lessonCount = units || drivingLessonUnits(slot, user?.lesson_unit_minutes) || 1;
    const next = pedagogical?.next || curriculumLessonFor(user, 1, lessonCount);
    return `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#17172a;line-height:1.6;">
        <div style="background:#17172a;padding:24px;border-radius:18px 18px 0 0;">
            <p style="margin:0;color:#ec4899;font-weight:700;">Auto-École Breteuil</p>
            <h1 style="margin:8px 0 0;color:#fff;font-size:24px;">Ton premier cours, c'est demain !</h1>
        </div>
        <div style="border:1px solid #eee;border-top:0;padding:24px;border-radius:0 0 18px 18px;">
            <p style="margin:0 0 14px;">Hey ${name ? '<strong>' + name + '</strong>' : ''} 👋,</p>
            <p>Demain, on commence ensemble ! <strong>${instructor}</strong> te guidera pas à pas, à ton rythme.</p>
            <div style="background:#fdf2f8;border-left:4px solid #ec197d;padding:16px;border-radius:10px;margin:20px 0;">
                <p style="margin:0;font-weight:700;">${escapeHtml(when.date)}</p>
                <p style="margin:4px 0;">${escapeHtml(when.start)}${when.end ? ' – ' + escapeHtml(when.end) : ''}</p>
                <p style="margin:8px 0 0;"><strong>Rendez-vous : métro Saint-Barnabé</strong></p>
            </div>
            <p>Retrouve le lieu dans ton espace élève → <a href="${courseUrl}" style="color:#b90c62;font-weight:700;">Mes cours</a>.</p>
            <p>Relis ta leçon et note tes questions pour ton moniteur.</p>
            ${onlinePreparationHtml(next)}
            <p style="margin:22px 0 14px;"><a href="${courseUrl}" style="display:inline-block;background:#ec197d;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:24px;">Voir mon cours</a></p>
            <a href="${lessonUrl}" style="color:#b90c62;font-weight:700;">Relire ma leçon</a>
        </div>
    </div>`;
}

function reminderHtml({ reservation, slot, user, progress, pedagogical, firstLesson }) {
    if (firstLesson) return firstLessonReminderHtml({ reservation, slot, user, firstLesson, pedagogical });
    const studentName = escapeHtml(`${user?.prenom || reservation.first_name || ''} ${user?.nom || reservation.last_name || ''}`.trim() || 'Bonjour');
    const instructor = escapeHtml(slot.instructor || 'ton moniteur');
    const when = formatDateTime(slot.start_at, slot.end_at);
    const prepUrl = `${siteUrl()}/espace-eleve.html#mon-parcours-skills`;
    const { todo, validated } = progressSummary(progress);
    const next = pedagogical?.next;
    const objectives = next?.objectives || [];
    const attribution = next?.includedObjectives?.length && !next.assignedInAdvance ? 'Thèmes du programme. Le thème du cours supplémentaire reste à confirmer.'
        : next?.assignedInAdvance ? 'Thèmes attribués à cette séance à l’avance.'
        : next?.isSupplemental ? 'Le thème de ce cours supplémentaire sera confirmé par ton moniteur.'
        : next?.choiceRequired ? 'Choisis la formule de fin de forfait dans ton espace élève.'
        : next?.packFinishChoice === 'mock_exam' ? 'Cette séance est consacrée à l’examen blanc.'
        : next?.preparedByInstructor ? 'Thèmes préparés par ton moniteur.'
        : next?.packFinishChoice === 'refinement' ? 'Thèmes à retravailler lors du perfectionnement.'
        : objectives.length ? 'Thèmes du programme pour cette séance.'
        : 'Ton moniteur précisera le contenu de cette séance.';
    const todoHtml = next ? (objectives.length
        ? `<ul style="margin:12px 0;padding-left:20px;color:#b90c62;">${objectives.map((objective) =>
            `<li style="margin:10px 0;"><a style="color:#b90c62;" href="${siteUrl()}/livret-apprentissage.html?competence=${objective.competency}&objectif=${objective.id}">${escapeHtml(objective.title)}</a></li>`).join('')}</ul>`
        : '') : todo.length
        ? `<ul style="margin:12px 0 0;padding-left:20px;color:#334155;">
                ${todo.map((item) => `<li>${escapeHtml(item.title)}</li>`).join('')}
           </ul>`
        : '<p style="margin:12px 0 0;color:#15803d;font-weight:700;">Toutes les séances de préparation sont validées. Une relecture rapide suffit.</p>';

    return `
        <div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;color:#17172a;line-height:1.65;background:#ffffff;">
            <div style="background:#17172a;border-radius:22px 22px 0 0;padding:28px 30px;">
                <h1 style="margin:0;color:#ec4899;font-size:26px;">Prépare ton cours de demain</h1>
                <p style="margin:8px 0 0;color:#fff;font-size:16px;">15 minutes pour arriver plus à l'aise au volant.</p>
            </div>
            <div style="border:1px solid #eef2f7;border-top:0;border-radius:0 0 22px 22px;padding:30px;background:#fff;">
                <p>Bonjour <strong>${studentName}</strong>,</p>
                <p>Ton cours de conduite est prévu demain avec <strong>${instructor}</strong>.</p>
                <div style="background:#f8fbff;border:1px solid #dbeafe;border-radius:16px;padding:18px;margin:20px 0;">
                    <p style="margin:0;"><strong>Date :</strong> ${escapeHtml(when.date)}</p>
                    <p style="margin:6px 0 0;"><strong>Horaire :</strong> ${escapeHtml(when.start)}${when.end ? ` - ${escapeHtml(when.end)}` : ''}</p>
                </div>
                <p>Avant le cours, prends un moment pour réviser la préparation en ligne. Elle est faite pour t'aider à mieux comprendre ce que tu vas travailler en voiture.</p>
                <div style="background:#fdf2f8;border:1px solid #fbcfe8;border-radius:16px;padding:18px;margin:20px 0;">
                    <p style="margin:0;font-weight:700;color:#be185d;">À revoir en priorité</p>
                    <p style="margin:8px 0 0;color:#64748b;">${next ? attribution : `${validated}/${TOTAL_SESSIONS} séances déjà validées.`}</p>
                    ${todoHtml}
                    ${onlinePreparationHtml(next)}
                </div>
                <p style="margin:26px 0;">
                    <a href="${prepUrl}" style="display:inline-block;background:#ec197d;color:#fff;text-decoration:none;font-weight:800;padding:14px 24px;border-radius:999px;">Réviser dans mon espace élève</a>
                </p>
                <p style="color:#64748b;">Ce suivi permet aussi à l'auto-école de voir ce qui est acquis et ce qui mérite d'être repris avec toi.</p>
                <p style="font-weight:700;">Auto-Ecole Breteuil</p>
            </div>
        </div>
    `;
}

async function fetchUpcomingReservations(supabase, fromIso, toIso) {
    const { data, error } = await supabase
        .from('slots')
        .select('id,start_at,end_at,instructor,status,notes,reservations(id,email,first_name,last_name,status,notes)')
        .eq('status', 'booked')
        .gte('start_at', fromIso)
        .lt('start_at', toIso)
        .order('start_at', { ascending: true })
        .limit(80);
    if (error) throw error;

    const rows = [];
    (data || []).forEach((slot) => {
        (slot.reservations || []).forEach((reservation) => {
            const status = String(reservation.status || '').toLowerCase();
            if (!['upcoming', 'booked', 'pending'].includes(status)) return;
            if (!cleanEmail(reservation.email) || hasReminderBeenSent(reservation.notes)) return;
            rows.push({ slot, reservation });
        });
    });
    return rows;
}

async function fetchWelcomeCandidates(supabase, fromIso, toIso, deadlineAt) {
    const rows = [];
    for (let from = 0; ; from += 80) {
        let query = supabase.from('slots')
            .select('id,start_at,end_at,instructor,status,notes,reservations(id,email,first_name,last_name,status,notes)')
            .eq('status', 'booked').gte('start_at', fromIso).lt('start_at', toIso)
            .order('start_at', { ascending: true }).order('id', { ascending: true });
        if (Number.isFinite(deadlineAt)) {
            const remaining = deadlineAt - Date.now();
            if (remaining <= 0) throw new Error('MILESTONE_BUDGET_EXHAUSTED');
            if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.max(1, Math.min(5000, remaining))));
        }
        const { data, error } = await query.range(from, from + 79);
        if (error) throw error;
        for (const slot of data || []) {
            for (const reservation of slot.reservations || []) {
                if (!['upcoming', 'booked', 'pending'].includes(String(reservation.status || '').toLowerCase())
                    || !cleanEmail(reservation.email)
                    || (hasReminderBeenSent(reservation.notes) && !String(reservation.notes || '').includes(WELCOME_MARKER))) continue;
                rows.push({ slot, reservation, welcomeOnly: true });
            }
        }
        if (!data || data.length < 80) return rows;
    }
}

async function loadUsersByEmail(supabase, emails) {
    if (!emails.length) return new Map();
    const uniqueEmails = [...new Set(emails.map(cleanEmail).filter(Boolean))];
    const { data, error } = await supabase
        .from('users')
        .select(USER_FIELDS)
        .in('email', uniqueEmails);
    if (error) throw error;
    return new Map((data || []).map((user) => [cleanEmail(user.email), user]));
}

async function markSent(supabase, reservation, { atomic = false } = {}) {
    const stamp = `${SENT_MARKER}${new Date().toISOString()}]`;
    if (atomic) {
        const { error } = await supabase.rpc('append_student_lesson_mail_marker', {
            p_reservation_ids: [String(reservation.id)], p_marker: stamp
        });
        if (error) throw error;
        return;
    }
    const notes = String(reservation.notes || '').trim();
    const nextNotes = notes ? `${notes} ${stamp}` : stamp;
    const { error } = await supabase
        .from('reservations')
        .update({ notes: nextNotes })
        .eq('id', reservation.id);
    if (error) throw error;
}

function withWelcomeBudget(query, deadlineAt) {
    if (!Number.isFinite(deadlineAt)) return query;
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) throw new Error('MILESTONE_BUDGET_EXHAUSTED');
    return typeof query.abortSignal === 'function'
        ? query.abortSignal(AbortSignal.timeout(Math.max(1, Math.min(5000, remaining)))) : query;
}

async function currentWelcomeUser(db, email, deadlineAt) {
    const emailPattern = cleanEmail(email).replace(/[\\%_]/g, '\\$&');
    const [user, enrollment] = await Promise.all([
        withWelcomeBudget(db.from('users').select(USER_FIELDS).ilike('email', emailPattern), deadlineAt).maybeSingle(),
        withWelcomeBudget(db.from('inscription_notifications').select('status')
            .ilike('user_email', emailPattern).neq('pack', 'Paiement cash')
            .order('created_at', { ascending: false }).limit(1), deadlineAt).maybeSingle()
    ]);
    if (user.error) throw user.error;
    if (enrollment.error) throw enrollment.error;
    if (!user.data || String(enrollment.data?.status || '').toLowerCase() === 'rejected') return null;
    return user.data;
}

function welcomeContext(user, row, eligibility) {
    return {
        userId: user.id, reservationId: row.reservation.id, slotId: row.slot.id,
        blockReservationIds: eligibility.blockReservationIds,
        blockLessons: eligibility.blockLessons,
        startAt: row.slot.start_at, slotEndAt: row.slot.end_at,
        endAt: eligibility.blockEndAt, instructor: row.slot.instructor || ''
    };
}

function welcomeEventKey(context) {
    const generation = createHash('sha256').update(JSON.stringify({
        slotId: context.slotId, instructor: context.instructor, blockReservationIds: context.blockReservationIds
    })).digest('hex').slice(0, 16);
    return String(context.reservationId) + ':' + context.startAt + ':' + context.endAt + ':' + generation;
}

function welcomeMarker(context) {
    return WELCOME_MARKER + createHash('sha256').update(welcomeEventKey(context)).digest('hex').slice(0, 32) + ']';
}

async function validateWelcome(db, email, context, { deadlineAt } = {}) {
    const now = new Date();
    if (!context?.reservationId || !context?.slotId || !isTomorrowInParis(context.startAt, now)
        || !welcomeCalendarWindow(now).canSend) return false;
    const user = await currentWelcomeUser(db, email, deadlineAt);
    if (!user || !isDrivingPack(user) || String(user.id) !== String(context.userId)) return false;
    const [history, current] = await Promise.all([
        loadFirstLessonHistory(db, email, { deadlineAt }),
        reloadReminderCandidate(db, { id: context.reservationId, email }, {
            id: context.slotId, start_at: context.startAt, end_at: context.slotEndAt, instructor: context.instructor
        }, { deadlineAt })
    ]);
    if (!current) return false;
    const eligibility = firstLessonEligibility({ user, ...current, ...history, now });
    return eligibility.isFirstLesson && eligibility.blockEndAt === context.endAt
        && JSON.stringify(eligibility.blockReservationIds.map(String)) === JSON.stringify((context.blockReservationIds || []).map(String))
        && JSON.stringify(eligibility.blockLessons) === JSON.stringify(context.blockLessons);
}

async function markWelcomeBlockSent(db, email, context) {
    const ids = context.blockReservationIds || [];
    if (!ids.length) return;
    const result = await db.rpc('append_student_lesson_mail_marker', {
        p_reservation_ids: ids.map(String),
        p_marker: SENT_MARKER + new Date().toISOString() + '] ' + welcomeMarker(context)
    });
    if (result.error) throw result.error;
}

exports.handler = async (event) => {
    const blocked = requireScheduledInvocation(event);
    if (blocked) return blocked;

    const now = new Date();
    const deadlineAt = Date.now() + 20000;
    const calendar = welcomeCalendarWindow(now);
    const from = new Date(now.getTime() + ((23 * 60) + 45) * 60 * 1000);
    const to = new Date(now.getTime() + ((24 * 60) + 15) * 60 * 1000);
    const supabase = getSupabaseAdmin();

    const rows = await fetchUpcomingReservations(supabase, from.toISOString(), to.toISOString());
    let enabledAt = null;
    let pending = [];
    let midpackTask = Promise.resolve({ checked: 0, sent: 0, skipped: 0, failed: 0, stopped: false, reason: 'DISABLED' });
    try {
        enabledAt = await getMilestoneActivation(supabase);
        if (enabledAt && Date.now() + 5000 < deadlineAt) {
            // Each kind owns its outbox records and shares the same deadline.
            // Start this bounded branch before welcome work can consume it.
            midpackTask = Promise.resolve().then(() => runMidpackReferralReminders(supabase, {
                enabledAt, deadlineAt, deliver: options => deliverMilestoneEmail(supabase, options),
                listPending: options => listPendingMilestoneEmails(supabase, options)
            })).catch(error => {
                console.error('midpack referral reminders:', error.message);
                return { checked: 0, sent: 0, skipped: 0, failed: 1, stopped: true, reason: 'MIDPACK_DATA_UNAVAILABLE' };
            });
        }
        if (enabledAt && calendar.canSend) {
            pending = await listPendingMilestoneEmails(supabase, { kind: 'first_lesson', limit: 10, deadlineAt });
            const selected = new Set(rows.map(row => String(row.reservation.id)));
            for (const row of await fetchWelcomeCandidates(supabase, calendar.from, calendar.to, deadlineAt)) {
                if (!selected.has(String(row.reservation.id))) {
                    rows.push(row); selected.add(String(row.reservation.id));
                }
            }
        }
    } catch (error) {
        console.error('student milestone activation:', error.message);
    }
    let usersByEmail;
    try { usersByEmail = await loadUsersByEmail(supabase, rows.map((row) => row.reservation.email)); }
    catch (error) { await midpackTask; throw error; }
    const results = [];
    const attemptedWelcomeKeys = new Set();
    const historyByEmail = new Map();
    const historyFor = email => {
        if (!historyByEmail.has(email)) historyByEmail.set(email, loadFirstLessonHistory(supabase, email, { deadlineAt }));
        return historyByEmail.get(email);
    };

    for (const item of pending) {
        if (Date.now() + 5000 >= deadlineAt) break;
        try {
            const result = await deliverMilestoneEmail(supabase, {
                kind: 'first_lesson', eventKey: item.event_key, studentEmail: item.student_email,
                eventAt: item.event_at, context: item.context, deadlineAt,
                subject: '', html: '', validate: () => validateWelcome(supabase, item.student_email, item.context, { deadlineAt })
            });
            attemptedWelcomeKeys.add(item.event_key);
            if (result.sent || result.skipped === 'already_sent') {
                await markWelcomeBlockSent(supabase, item.student_email, item.context);
            }
            results.push({ id: item.context?.reservationId, welcome: true, retry: true, ok: Boolean(result.sent), skipped: result.skipped });
        } catch (error) {
            console.error('first lesson reminder retry:', error.message);
            results.push({ id: item.context?.reservationId, welcome: true, retry: true, ok: false });
        }
    }

    let knownDriving = new Set();
    if (enabledAt && Date.now() + 5000 < deadlineAt) {
        try { knownDriving = await loadKnownDrivingEmails(supabase, rows.map(row => row.reservation.email), { now, deadlineAt }); }
        catch (error) { console.error('first lesson history pre-scan:', error.message); }
    }

    for (const row of rows) {
        const email = cleanEmail(row.reservation.email);
        const user = usersByEmail.get(email);
        if (user && !isDrivingPack(user)) {
            results.push({ id: row.reservation.id, email, skipped: 'NO_DRIVING_PACK' });
            continue;
        }

        try {
            if (!user) throw new Error('STUDENT_NOT_FOUND');
            const priorDriving = knownDriving.has(email) || Number(user.hours_completed_initial || 0) > 0;
            if (enabledAt && !priorDriving && Date.now() + 5000 >= deadlineAt) {
                results.push({ id: row.reservation.id, skipped: 'MILESTONE_BUDGET' });
                continue;
            }
            const history = enabledAt && !priorDriving ? await historyFor(email) : null;
            const eligibility = priorDriving && enabledAt
                ? { isFirstLesson: false, reason: 'PREVIOUS_DRIVING_HISTORY' }
                : history ? firstLessonEligibility({ user, ...row, ...history, now: new Date() }) : null;
            if (eligibility?.coveredByFirstLesson) {
                results.push({ id: row.reservation.id, skipped: 'COVERED_BY_FIRST_LESSON' });
                continue;
            }
            if (row.welcomeOnly && !eligibility?.isFirstLesson) continue;
            if (eligibility?.isFirstLesson && !calendar.canSend) {
                results.push({ id: row.reservation.id, skipped: 'WELCOME_SEND_WINDOW' });
                continue;
            }
            if (eligibility?.isFirstLesson) {
                const context = welcomeContext(user, row, eligibility);
                const eventKey = welcomeEventKey(context);
                if (String(row.reservation.notes || '').includes(welcomeMarker(context))) {
                    results.push({ id: row.reservation.id, skipped: 'WELCOME_ALREADY_SENT' });
                    continue;
                }
                if (attemptedWelcomeKeys.has(eventKey)) continue;
                attemptedWelcomeKeys.add(eventKey);
                const result = await deliverMilestoneEmail(supabase, {
                    kind: 'first_lesson', eventKey, studentEmail: email, eventAt: row.slot.start_at, context, deadlineAt,
                    subject: (String(user.prenom || '').replace(/[\r\n]/g, ' ').trim() ? String(user.prenom).replace(/[\r\n]/g, ' ').trim().slice(0, 80) + ', ' : '') + 'ton premier cours de conduite est demain',
                    html: reminderHtml({ reservation: row.reservation, slot: row.slot, user, firstLesson: eligibility }),
                    validate: () => validateWelcome(supabase, email, context, { deadlineAt })
                });
                if (result.sent || result.skipped === 'already_sent') await markWelcomeBlockSent(supabase, email, context);
                results.push({ id: row.reservation.id, welcome: true, ok: Boolean(result.sent), skipped: result.skipped });
                continue;
            }
            const pedagogical = await loadLessonPreparation(supabase, user, row.reservation, row.slot);
            const current = await reloadReminderCandidate(supabase, row.reservation, row.slot);
            if (!current || hasReminderBeenSent(current.reservation.notes)) {
                results.push({ id: row.reservation.id, skipped: 'LESSON_CHANGED' });
                continue;
            }
            await sendResendEmail({
                to: email,
                subject: 'Ta préparation avant ton cours de conduite de demain',
                html: reminderHtml({ reservation: row.reservation, slot: row.slot, user, pedagogical }),
                idempotencyKey: `lesson-preparation-${row.reservation.id}-${row.slot.start_at}`
            });
            await markSent(supabase, current.reservation, { atomic: Boolean(enabledAt) });
            results.push({ id: row.reservation.id, email, ok: true });
        } catch (error) {
            console.error('driving prep reminder:', row.reservation.id, error.message);
            results.push({ id: row.reservation.id, email, ok: false });
        }
    }

    const midpack = await midpackTask;

    return {
        statusCode: 200,
        body: JSON.stringify({ ok: true, checked: rows.length, sent: results.filter((item) => item.ok).length, results, midpack })
    };
};

exports._test = { reminderHtml, hasReminderBeenSent, fetchUpcomingReservations, fetchWelcomeCandidates, validateWelcome, welcomeContext, welcomeEventKey, welcomeMarker, markWelcomeBlockSent };

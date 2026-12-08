const { PACKS } = require('./pack-change');
const { getPackDefinition } = require('./catalog');
const { listPendingMilestoneEmails, cancelMilestoneEmail } = require('./student-milestone-email');

const KIND = 'midpack_referral';
const RESERVATION_STATUSES = new Set(['upcoming', 'booked', 'pending', 'done', 'completed']);
const LESSON_STATUSES = new Set(['booked', 'done', 'completed']);
const normEmail = value => String(value || '').trim().toLowerCase();
const skipped = reason => ({ eligible: false, reason });
const time = value => value == null || value === '' ? NaN : new Date(value).getTime();

// Base-pack volume is separate from the balance, which may include purchased extras
// or referral rewards. Known historical 30-course packs remain readable here.
function packCourseVolume(id) {
    const key = String(id || '').trim();
    const volume = PACKS[key]?.courses ?? getPackDefinition(key)?.hours;
    return Number.isSafeInteger(volume) && volume > 0 ? volume : null;
}

function deriveMidpackReferral(user, contract, reservations, { now = new Date(), activationAt } = {}) {
    const nowMs = time(now);
    const activationMs = time(activationAt);
    if (!Number.isFinite(nowMs) || !Number.isFinite(activationMs) || activationMs > nowMs) return skipped('ACTIVATION_NOT_CONFIGURED');
    if (!user || user.is_admin === true || user.is_active === false || !normEmail(user.email)) return skipped('STUDENT_NOT_ELIGIBLE');
    if (!contract?.id || !user.active_lesson_contract_id || Number(user.lesson_unit_minutes) !== 45 || Number(contract.lesson_unit_minutes) !== 45) {
        return skipped('LEGACY_CONTRACT_REQUIRES_REVIEW');
    }
    if (contract.id !== user.active_lesson_contract_id || contract.status !== 'active'
        || normEmail(contract.user_email) !== normEmail(user.email)) return skipped('CURRENT_CONTRACT_REQUIRED');
    if (contract.forfait !== user.forfait) return skipped('CONTRACT_PACK_MISMATCH');
    const volume = packCourseVolume(contract.forfait);
    if (!volume) return skipped('DRIVING_PACK_VOLUME_UNKNOWN');
    const initial = Number(contract.hours_completed_initial ?? user.hours_completed_initial ?? 0);
    if (!Number.isSafeInteger(initial) || initial < 0) return skipped('INITIAL_COMPLETED_VOLUME_INVALID');
    if (user.hours_completed_initial != null && Number(user.hours_completed_initial) !== initial) return skipped('CONTRACT_INITIAL_BALANCE_MISMATCH');
    const threshold = Math.ceil(volume / 2);
    if (initial >= threshold) return skipped('MILESTONE_ALREADY_IN_INITIAL_BALANCE');

    // Pagination/retries can repeat a reservation. Use its latest snapshot, then
    // count the student's physical slot only once, including a 90/135-minute lesson.
    const uniqueReservations = new Map();
    for (const row of reservations || []) {
        if (!row?.id || row.lesson_contract_id !== contract.id || normEmail(row.email) !== normEmail(user.email)) continue;
        const previous = uniqueReservations.get(row.id);
        const currentStamp = time(row.updated_at || row.created_at);
        const previousStamp = time(previous?.updated_at || previous?.created_at);
        if (!previous || (Number.isFinite(currentStamp) && (!Number.isFinite(previousStamp) || currentStamp > previousStamp))) uniqueReservations.set(row.id, row);
    }
    const completed = [];
    const slots = new Set();
    for (const row of uniqueReservations.values()) {
        const slot = Array.isArray(row.slots) ? row.slots[0] : row.slots;
        if (!RESERVATION_STATUSES.has(String(row.status || '').toLowerCase())
            || !LESSON_STATUSES.has(String(slot?.status || '').toLowerCase())) continue;
        const endMs = time(slot.end_at);
        const startMs = time(slot.start_at);
        if (!Number.isFinite(endMs) || endMs > nowMs) continue;
        const units = (endMs - startMs) / (45 * 60 * 1000);
        if (!Number.isSafeInteger(units) || units <= 0 || (row.lesson_unit_minutes != null && Number(row.lesson_unit_minutes) !== 45)) {
            return skipped('COMPLETED_LESSON_DURATION_INVALID');
        }
        const slotId = slot.id || row.slot_id || row.id;
        if (slots.has(slotId)) continue;
        slots.add(slotId);
        completed.push({ id: row.id, endMs, startMs, units });
    }
    completed.sort((a, b) => a.endMs - b.endMs || a.startMs - b.startMs || String(a.id).localeCompare(String(b.id)));
    let total = initial;
    let crossed = null;
    for (const lesson of completed) {
        total += lesson.units;
        if (!crossed && total >= threshold) crossed = { ...lesson, completedCourses: total };
    }
    if (!crossed) return skipped('MIDPACK_NOT_REACHED');
    if (total >= volume) return skipped('PACK_ALREADY_COMPLETED');
    if (crossed.endMs < activationMs) return skipped('MIDPACK_REACHED_BEFORE_ACTIVATION');
    return {
        eligible: true,
        kind: KIND,
        milestone_key: `${KIND}:${contract.id}`,
        contract_id: contract.id,
        student_email: normEmail(user.email),
        student_first_name: String(user.prenom || '').trim(),
        forfait: contract.forfait,
        pack_courses: volume,
        threshold_courses: threshold,
        completed_courses: crossed.completedCourses,
        crossing_reservation_id: crossed.id,
        crossing_at: new Date(crossed.endMs).toISOString()
    };
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function midpackReferralEmail(candidate, { siteUrl = 'https://autoecolebreteuil.com' } = {}) {
    if (!candidate?.eligible || candidate.kind !== KIND) throw new Error('MIDPACK_CANDIDATE_REQUIRED');
    const base = new URL(siteUrl);
    if (!['https:', 'http:'].includes(base.protocol)) throw new Error('INVALID_SITE_URL');
    const referralUrl = `${base.origin}/espace-eleve.html#mon-parcours-referral`;
    const name = escapeHtml(candidate.student_first_name);
    return {
        to: candidate.student_email,
        subject: 'Tu avances ! Un cours offert grâce au parrainage',
        html: `
<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;background:#fff;color:#17172a;line-height:1.6;">
  <div style="padding:22px 26px;background:#17172a;border-radius:18px 18px 0 0;">
    <span style="font-weight:800;color:#fff;font-size:15px;">Auto-École <span style="color:#ff4098;">Breteuil</span></span>
  </div>
  <div style="padding:28px 26px;border:1px solid #e5e7eb;border-top:0;border-radius:0 0 18px 18px;">
    <p style="margin:0 0 12px;">Bonjour${name ? ` ${name}` : ''},</p>
    <h1 style="font-size:26px;line-height:1.2;margin:0 0 12px;">Félicitations, tu as franchi la moitié de ton pack !</h1>
    <p style="margin:0 0 22px;">Sache que tu bénéficies d’un cours offert en parrainant une personne de ton entourage. Une belle façon de continuer à progresser et de partager ton expérience !</p>
    <div style="padding:20px;background:#ed1675;border-radius:14px;color:#fff;">
      <strong style="display:block;font-size:24px;">1 cours de conduite offert</strong>
      <p style="margin:8px 0 0;">Un proche veut passer son permis ? Partage ton lien de parrainage.</p>
    </div>
    <p style="margin:18px 0;">Ton cours est offert dès que <strong>l’inscription à un forfait de conduite et le paiement de ton filleul sont validés</strong>. Le forfait code seul est exclu.</p>
    <p style="margin:22px 0;"><a href="${escapeHtml(referralUrl)}" style="display:inline-block;background:#ed1675;color:#fff;text-decoration:none;font-size:16px;font-weight:800;padding:14px 20px;border-radius:10px;">Partager mon lien de parrainage</a></p>
    <p style="margin:0;font-size:14px;color:#475569;">Retrouve ton lien dans <strong>ton espace élève → Parrainage</strong>.</p>
    <p style="margin:22px 0 0;font-weight:700;">À bientôt au volant,<br>L’équipe de l’Auto-École Breteuil</p>
  </div>
</div>`
    };
}

const USER_FIELDS = 'id,email,prenom,forfait,hours_completed_initial,lesson_unit_minutes,active_lesson_contract_id,is_admin';
const CONTRACT_FIELDS = 'id,user_email,forfait,lesson_unit_minutes,hours_completed_initial,status,started_at';
const RESERVATION_FIELDS = 'id,email,status,slot_id,lesson_contract_id,lesson_unit_minutes,created_at,slots(id,start_at,end_at,status)';

function remainingBudget(deadlineAt) { return deadlineAt - Date.now(); }
async function readBounded(query, deadlineAt) {
    const left = remainingBudget(deadlineAt);
    if (left <= 0) throw new Error('MIDPACK_BUDGET_EXHAUSTED');
    if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(Math.max(1, Math.min(5000, left))));
    const result = await query;
    if (result.error) throw result.error;
    return result.data;
}
async function readHistory(db, contractIds, deadlineAt) {
    const rows = [];
    for (let offset = 0; offset < 6000; offset += 500) {
        const page = await readBounded(db.from('reservations').select(RESERVATION_FIELDS)
            .in('lesson_contract_id', contractIds).order('id').range(offset, offset + 499), deadlineAt);
        rows.push(...(page || []));
        if (!page || page.length < 500) return rows;
    }
    throw new Error('MIDPACK_HISTORY_LIMIT');
}

async function validateCurrentMidpack(db, candidate, userId, enabledAt, deadlineAt, now) {
    if (remainingBudget(deadlineAt) < 5000) throw new Error('MIDPACK_BUDGET_EXHAUSTED');
    const [user, contract, reservations] = await Promise.all([
        readBounded(db.from('users').select(USER_FIELDS).eq('id', userId).maybeSingle(), deadlineAt),
        readBounded(db.from('lesson_contracts').select(CONTRACT_FIELDS).eq('id', candidate.contract_id).maybeSingle(), deadlineAt),
        readHistory(db, [candidate.contract_id], deadlineAt)
    ]);
    if (remainingBudget(deadlineAt) < 5000) throw new Error('MIDPACK_BUDGET_EXHAUSTED');
    const current = deriveMidpackReferral(user, contract, reservations, { now, activationAt: enabledAt });
    return current.eligible && current.milestone_key === candidate.milestone_key
        && current.student_email === candidate.student_email && current.crossing_at === candidate.crossing_at;
}

async function runMidpackReferralReminders(db, options = {}) {
    const { enabledAt, deadlineAt, deliver, now: fixedNow, siteUrl } = options;
    const now = fixedNow ?? new Date();
    const summary = { checked: 0, sent: 0, skipped: 0, failed: 0, stopped: false };
    const enabledMs = time(enabledAt);
    const nowMs = time(now);
    if (!Number.isFinite(enabledMs) || !Number.isFinite(nowMs) || enabledMs > nowMs) return { ...summary, reason: 'ACTIVATION_NOT_CONFIGURED' };
    if (typeof deliver !== 'function') return { ...summary, reason: 'DELIVERY_NOT_CONFIGURED' };
    const requestedDeadline = time(deadlineAt);
    const deadlineMs = Math.min(Date.now() + 20000, Number.isFinite(requestedDeadline) ? requestedDeadline : Infinity);
    if (remainingBudget(deadlineMs) < 5000) return { ...summary, stopped: true, reason: 'MIDPACK_BUDGET_EXHAUSTED' };

    try {
        // The activation timestamp prevents a catch-up campaign for older packs.
        // At most 200 recently finished slots seed this bounded scheduled pass.
        const [recentSlots, pendingEmails] = await Promise.all([readBounded(db.from('slots')
            .select('id,start_at,end_at,status,reservations(id,email,status,lesson_contract_id,lesson_unit_minutes)')
            .in('status', [...LESSON_STATUSES]).gte('end_at', new Date(enabledMs).toISOString())
            .lte('end_at', new Date(nowMs).toISOString()).order('end_at', { ascending: false }).limit(200), deadlineMs),
            listPendingMilestoneEmails(db, { kind: KIND, limit: 10, deadlineAt: deadlineMs })]);
        const identities = (recentSlots || []).flatMap(slot => (slot.reservations || []))
            .filter(row => row.lesson_contract_id && (row.lesson_unit_minutes == null || Number(row.lesson_unit_minutes) === 45)
                && RESERVATION_STATUSES.has(String(row.status || '').toLowerCase()) && normEmail(row.email));
        const contractIds = [...new Set([...identities.map(row => row.lesson_contract_id),
            ...(pendingEmails || []).map(row => row.event_key).filter(Boolean)])];
        if (!contractIds.length) return summary;

        const [users, contracts, reservations] = await Promise.all([
            readBounded(db.from('users').select(USER_FIELDS).in('active_lesson_contract_id', contractIds).eq('lesson_unit_minutes', 45), deadlineMs),
            readBounded(db.from('lesson_contracts').select(CONTRACT_FIELDS).in('id', contractIds).eq('status', 'active'), deadlineMs),
            readHistory(db, contractIds, deadlineMs)
        ]);
        const contractsById = new Map((contracts || []).map(contract => [contract.id, contract]));
        const candidates = [];
        for (const user of users || []) {
            const candidate = deriveMidpackReferral(user, contractsById.get(user.active_lesson_contract_id), reservations,
                { now, activationAt: enabledAt });
            if (candidate.eligible) candidates.push({ candidate, userId: user.id });
            else summary.skipped++;
        }
        const pendingKeys = new Set();
        const invalidPendingKeys = new Set();
        for (const pending of pendingEmails || []) {
            const current = candidates.find(row => row.candidate.contract_id === pending.event_key)?.candidate;
            const valid = current && pending.context?.contractId === pending.event_key
                && normEmail(pending.student_email) === current.student_email
                && time(pending.context?.crossingAt) === time(pending.event_at)
                && time(pending.event_at) === time(current.crossing_at);
            if (valid) { pendingKeys.add(pending.event_key); continue; }
            if (remainingBudget(deadlineMs) < 5000) return { ...summary, stopped: true, reason: 'MIDPACK_BUDGET_EXHAUSTED' };
            await cancelMilestoneEmail(db, { kind: KIND, eventKey: pending.event_key, studentEmail: pending.student_email, deadlineAt: deadlineMs });
            invalidPendingKeys.add(pending.event_key);
            summary.skipped++;
        }
        candidates.sort((a, b) => Number(pendingKeys.has(b.candidate.contract_id)) - Number(pendingKeys.has(a.candidate.contract_id))
            || time(b.candidate.crossing_at) - time(a.candidate.crossing_at));
        for (const { candidate, userId } of candidates) {
            if (invalidPendingKeys.has(candidate.contract_id)) continue;
            if (remainingBudget(deadlineMs) < 5000 || summary.sent >= 10) {
                summary.stopped = true;
                summary.reason = summary.sent >= 10 ? 'MIDPACK_SEND_LIMIT' : 'MIDPACK_BUDGET_EXHAUSTED';
                break;
            }
            summary.checked++;
            try {
                const email = midpackReferralEmail(candidate, { siteUrl });
                const result = await deliver({ kind: KIND, eventKey: candidate.contract_id, studentEmail: candidate.student_email,
                    eventAt: candidate.crossing_at, subject: email.subject, html: email.html,
                    context: { contractId: candidate.contract_id, crossingAt: candidate.crossing_at },
                    deadlineAt: deadlineMs,
                    validate: () => validateCurrentMidpack(db, candidate, userId, enabledAt, deadlineMs, fixedNow ?? new Date()) });
                if (result?.sent === true) summary.sent++;
                else summary.skipped++;
            } catch (error) { summary.failed++; }
        }
    } catch (error) {
        summary.stopped = true;
        summary.reason = error.message === 'MIDPACK_BUDGET_EXHAUSTED' ? error.message : 'MIDPACK_DATA_UNAVAILABLE';
        if (summary.reason === 'MIDPACK_DATA_UNAVAILABLE') summary.failed++;
    }
    return summary;
}

module.exports = { KIND, packCourseVolume, deriveMidpackReferral, midpackReferralEmail, runMidpackReferralReminders };

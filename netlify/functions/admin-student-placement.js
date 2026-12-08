const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { isCurrentContract } = require('./_lib/lesson-contracts');
const { resolveLegacyLessonProfile } = require('./_lib/legacy-lesson-profile');
const { getCurrentPack } = require('./_lib/pack-change');
const { buildPackDetail } = require('./_lib/analytics-pack-details');

const PAGE_SIZE = 1000;
const MAX_ROWS = 50000;
const COUNTED_STATUSES = new Set(['upcoming', 'booked', 'pending', 'done', 'completed']);
const DRIVING_PACK_FAMILIES = new Set(['chill', 'premium', 'accelere', 'express', 'aac', 'supervisee', 'aac-accelere', 'supervisee-accelere', 'second-chance']);
// 1 October 2026, midnight in Europe/Paris. This is a purchase/enrollment
// cutoff, never an account creation date or a contract backfill timestamp.
const COHORT_START = '2026-09-30T22:00:00.000Z';
const USER_FIELDS = 'id,email,prenom,nom,telephone,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,active_lesson_contract_id,transmission_type,is_admin,is_active';
const normalizeEmail = value => String(value || '').trim().toLowerCase();
const timestamp = value => value == null || value === '' ? NaN : new Date(value).getTime();
const round = value => Math.round(value * 1000000) / 1000000;

async function fetchAll(buildQuery) {
    const rows = [];
    for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
        const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if ((data || []).length < PAGE_SIZE) return rows;
    }
    // Never display a partial history as the student's complete balance.
    throw new Error('PLACEMENT_DATA_LIMIT');
}

function missingColumn(error, column) {
    return ['42703', 'PGRST204'].includes(error?.code)
        && String(error.message || error.details || '').includes(column);
}

async function loadUsers(db) {
    try {
        return await fetchAll(() => db.from('users').select(USER_FIELDS).order('id'));
    } catch (error) {
        // Historical schemas have no account-active flag. Keep all the other
        // balance columns required: their absence must not fabricate a balance.
        if (!missingColumn(error, 'is_active')) throw error;
        return fetchAll(() => db.from('users').select(USER_FIELDS.replace(',is_active', '')).order('id'));
    }
}

function uniqueReservations(reservations) {
    const rows = new Map();
    for (const row of reservations || []) {
        if (!row?.id) continue;
        const previous = rows.get(row.id);
        const currentTime = timestamp(row.updated_at || row.created_at);
        const previousTime = timestamp(previous?.updated_at || previous?.created_at);
        if (!previous || (Number.isFinite(currentTime) && (!Number.isFinite(previousTime) || currentTime > previousTime))) {
            rows.set(row.id, row);
        }
    }
    return [...rows.values()];
}

function isDrivingPack(record) {
    const detail = buildPackDetail(record);
    return DRIVING_PACK_FAMILIES.has(detail.family) && ['auto', 'manual'].includes(detail.category);
}

function currentPackPurchase(user, { notifications, contractsById, ordersById, agencyRenewalsByContract = new Map(), nowMs }) {
    const email = normalizeEmail(user.email);
    const since = timestamp(COHORT_START);
    const validDate = value => Number.isFinite(timestamp(value)) && timestamp(value) >= since && timestamp(value) <= nowMs;
    if (user.active_lesson_contract_id) {
        const contract = contractsById.get(user.active_lesson_contract_id);
        if (!contract || contract.status !== 'active' || normalizeEmail(contract.user_email) !== email || contract.forfait !== user.forfait) return null;
        if (!contract.pack_order_id) {
            const renewal = agencyRenewalsByContract.get(contract.id);
            if (!renewal || normalizeEmail(renewal.user_email) !== email || !validDate(renewal.created_at)) return null;
            return { purchased_at: new Date(renewal.created_at).toISOString(), evidence: 'applied_agency_renewal' };
        }
        const order = ordersById.get(contract?.pack_order_id);
        if (!order || order.status !== 'active'
            || normalizeEmail(order.user_email) !== email || order.lesson_contract_id !== contract.id
            || !String(order.payment_reference || '').trim() || !validDate(order.paid_at) || !isDrivingPack(order)) return null;
        // Amendments change the current pack's rhythm/volume, not the original
        // purchase date. The linked original pack order may therefore differ.
        return { purchased_at: new Date(order.paid_at).toISOString(), evidence: 'active_pack_order' };
    }
    const candidates = notifications.filter(row => normalizeEmail(row.user_email) === email
        && row.pack === user.forfait && isDrivingPack(row) && validDate(row.created_at)
        && (['approved', 'accepted', 'confirmed'].includes(String(row.status || '').toLowerCase())
            || (row.status === 'pending' && ['admin', 'cash'].includes(String(row.payment_method || '').toLowerCase()))));
    candidates.sort((a, b) => timestamp(b.created_at) - timestamp(a.created_at));
    const notification = candidates[0];
    return notification ? { purchased_at: new Date(notification.created_at).toISOString(), evidence: 'current_pack_enrollment' } : null;
}

function derivePlacement({ users = [], reservations = [], notifications = [], contracts = [], orders = [], agencyRenewals = [], passedExams = [], now = new Date() } = {}) {
    const nowMs = timestamp(now);
    if (!Number.isFinite(nowMs)) throw new Error('PLACEMENT_TIME_INVALID');
    const reservationsByEmail = new Map();
    for (const row of uniqueReservations(reservations)) {
        const email = normalizeEmail(row.email);
        if (!reservationsByEmail.has(email)) reservationsByEmail.set(email, []);
        reservationsByEmail.get(email).push(row);
    }
    const passedByEmail = new Map();
    for (const exam of passedExams) {
        const email = normalizeEmail(exam.student_email);
        if (exam.result !== 'passed' || !email) continue;
        const examTime = timestamp(exam.exam_date);
        const previous = passedByEmail.get(email);
        if (previous == null || !Number.isFinite(examTime) || examTime > previous) passedByEmail.set(email, Number.isFinite(examTime) ? examTime : Infinity);
    }
    const contractsById = new Map(contracts.map(contract => [contract.id, contract]));
    const ordersById = new Map(orders.map(order => [order.id, order]));
    const agencyRenewalsByContract = new Map(agencyRenewals.filter(row =>
        row.applied === true && row.mode === 'renewal' && ['cash_installment', 'pending'].includes(row.kind))
        .map(row => [row.contract_id, row]));
    const studentsByEmail = new Map();
    for (const user of users) {
        const email = normalizeEmail(user.email);
        if (email && !studentsByEmail.has(email)) studentsByEmail.set(email, user);
    }
    const items = [];
    let reviewCount = 0;
    for (const [email, storedUser] of studentsByEmail) {
        if (storedUser.is_admin === true || storedUser.is_active === false) continue;
        const user = resolveLegacyLessonProfile(storedUser).profile;
        const forfait = String(user.forfait || '').trim();
        if (!forfait || !isDrivingPack(user)) continue;
        const total = Number(user.hours_goal);
        if (!Number.isFinite(total) || total <= 0) continue;
        const purchase = currentPackPurchase(user, { notifications, contractsById, ordersById, agencyRenewalsByContract, nowMs });
        if (!purchase) continue;
        const currentRows = (reservationsByEmail.get(email) || []).filter(row => isCurrentContract(user, row));
        const contract = contractsById.get(user.active_lesson_contract_id);
        const passedAt = passedByEmail.get(email);
        // A former licence holder is not a scheduling prospect. A verified new
        // active contract begun after that exam remains eligible for follow-up.
        if (passedAt != null && !(contract?.status === 'active' && normalizeEmail(contract.user_email) === email
            && timestamp(purchase.purchased_at) > passedAt)) continue;

        const explicitUnit = Number(user.lesson_unit_minutes);
        const unitMinutes = [45, 120].includes(explicitUnit) ? explicitUnit
            : user.lesson_unit_minutes == null && !forfait.toLowerCase().startsWith('tarif-') ? 120 : null;
        const initial = Number(user.hours_completed_initial ?? 0);
        if (!unitMinutes || !Number.isFinite(initial) || initial < 0
            || (unitMinutes === 45 && (!Number.isSafeInteger(initial) || !Number.isSafeInteger(total)))) {
            reviewCount++;
            continue;
        }
        // A fully consumed historical allowance needs no new placement, even
        // where past authorized extras exceeded that original allowance.
        if (initial >= total) continue;
        let completed = initial;
        let booked = 0;
        let invalid = false;
        const seenSlots = new Set();
        for (const row of currentRows) {
            const status = String(row.status || 'upcoming').toLowerCase();
            if (!COUNTED_STATUSES.has(status)) continue;
            const slot = Array.isArray(row.slots) ? row.slots[0] : row.slots;
            const slotId = slot?.id || row.slot_id;
            if (slotId && seenSlots.has(slotId)) continue;
            if (slotId) seenSlots.add(slotId);
            const startMs = timestamp(slot?.start_at), endMs = timestamp(slot?.end_at);
            const units = (endMs - startMs) / (unitMinutes === 45 ? 2700000 : 3600000);
            if (!Number.isFinite(units) || units <= 0 || (unitMinutes === 45 && !Number.isSafeInteger(units))
                || (row.lesson_unit_minutes != null && Number(row.lesson_unit_minutes) !== unitMinutes)) {
                invalid = true;
                break;
            }
            if (status === 'done' || status === 'completed' || endMs <= nowMs) completed += units;
            else booked += units;
        }
        const placed = round(completed + booked);
        if (invalid) {
            reviewCount++;
            continue;
        }
        const unplaced = round(Math.max(total - placed, 0));
        if (!unplaced) continue;
        const packLabel = getCurrentPack(user).label;
        items.push({
            email, prenom: String(user.prenom || ''), nom: String(user.nom || ''), telephone: String(user.telephone || ''),
            forfait, pack_label: unitMinutes === 45 ? packLabel : packLabel.replace(/ - \d+ cours$/, ''), unit: unitMinutes === 45 ? 'courses' : 'hours',
            lesson_unit_minutes: unitMinutes, total_units: total, completed_units: round(completed), booked_units: round(booked),
            placed_units: placed, unplaced_units: unplaced, group: Math.min(3, Math.floor(placed / total * 4)),
            pack_purchased_at: purchase.purchased_at
        });
    }
    items.sort((a, b) => a.group - b.group || a.placed_units / a.total_units - b.placed_units / b.total_units
        || `${a.nom} ${a.prenom}`.localeCompare(`${b.nom} ${b.prenom}`, 'fr') || a.email.localeCompare(b.email));
    return { items, review_count: reviewCount };
}

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const [users, reservations, notifications, contracts, orders, agencyRenewals, examResults, examDates] = await Promise.all([
            loadUsers(db),
            fetchAll(() => db.from('reservations').select('id,email,status,slot_id,lesson_contract_id,lesson_unit_minutes,created_at,slots(id,start_at,end_at)').order('id')),
            fetchAll(() => db.from('inscription_notifications').select('id,user_email,pack,status,payment_method,created_at,transmission_type').gte('created_at', COHORT_START).order('id')),
            fetchAll(() => db.from('lesson_contracts').select('id,user_email,forfait,pack_order_id,status,started_at').eq('status', 'active').order('id')),
            fetchAll(() => db.from('pack_purchase_orders').select('id,user_email,pack_id,status,payment_reference,paid_at,lesson_contract_id,transmission').eq('status', 'active').gte('paid_at', COHORT_START).order('id')),
            fetchAll(() => db.from('admin_pack_change_operations').select('id,user_email,contract_id,created_at,applied,mode:quote->>mode,kind:quote->agency_payment->>kind')
                .eq('applied', true).eq('quote->>mode', 'renewal').gte('created_at', COHORT_START).order('id')),
            fetchAll(() => db.from('exam_results').select('id,student_email,result,exam_date').eq('result', 'passed').order('id')),
            fetchAll(() => db.from('driving_exam_dates').select('id,student_email,result,exam_date').eq('result', 'passed').order('id'))
        ]);
        const now = new Date();
        return response(200, { ok: true, ...derivePlacement({ users, reservations, notifications, contracts, orders, agencyRenewals,
            passedExams: [...examResults, ...examDates], now }), generated_at: now.toISOString() });
    } catch (error) {
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message);
        console.error('admin-student-placement:', error.message);
        return response(auth ? 401 : 500, { ok: false, error: auth ? 'AUTH_REQUIRED' : 'STUDENT_PLACEMENT_FAILED' });
    }
};

exports._test = { COHORT_START, derivePlacement, fetchAll, loadUsers, uniqueReservations, isDrivingPack, currentPackPurchase };

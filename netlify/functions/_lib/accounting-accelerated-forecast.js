const { buildPackPurchases } = require('./analytics-pack-purchases');
const { buildPackDetail } = require('./analytics-pack-details');
const { RECEIPT_FIELDS, INVOICE_FIELDS, completePackPurchaseContext } = require('./analytics-pack-purchase-data');
const { amountBeforeVat } = require('./accounting-pack-revenue');
const { getBaseAmount } = require('./catalog');
const { annotateLessonAttendance, isAbsent } = require('./lesson-attendance');
const { isComplete } = require('./pending-lesson-reports');
const { parisDate } = require('./vehicle-registry');

const validReservation = new Set(['upcoming', 'pending', 'booked', 'done', 'completed']);
const completed = new Set(['done', 'completed']);
const excludedSlots = new Set(['permis', 'indisponible', 'cancelled', 'canceled']);
const accelerated = new Set(['accelere', 'aac-accelere', 'supervisee-accelere']);
const drivingFamilies = new Set(['chill', 'premium', 'accelere', 'express', 'aac', 'supervisee', 'aac-accelere', 'supervisee-accelere']);
const optionalFamilies = new Set(['am', 'second-chance']);
const normalizeEmail = value => String(value || '').trim().toLowerCase();
const duration = row => (Date.parse(row.slots?.end_at) - Date.parse(row.slots?.start_at)) / 3600000;
const dateAfterDays = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const slotFields = 'id,email,status,lesson_contract_id,lesson_unit_minutes,slots!inner(start_at,end_at,status)';

async function batches(keys, load) {
    const distinct = [...new Set(keys.filter(Boolean))];
    const result = [];
    for (let i = 0; i < distinct.length; i += 75) result.push(...await load(distinct.slice(i, i + 75)));
    return result;
}

function isDrivingReservation(row) {
    return validReservation.has(row.status || 'upcoming') && !excludedSlots.has(row.slots?.status) && !isAbsent(row) && duration(row) > 0;
}

async function completedReservations(db, fetchAll, rows, now) {
    const past = rows.filter(row => isDrivingReservation(row) && Date.parse(row.slots.end_at) <= now);
    const ids = await batches(past.map(row => row.id), values => fetchAll(() => db.from('lesson_reports')
        .select('reservation_id,published,summary,next_objective,target_objective_ids,competencies,supplemental_unit_count,supplemental_unit_assessments')
        .eq('published', true).in('reservation_id', values).order('reservation_id')));
    const reports = new Set(ids.filter(isComplete).map(row => row.reservation_id));
    return new Set(past.filter(row => reports.has(row.id) || row.attendance_status === 'present'
        || completed.has(row.status) || completed.has(row.slots.status)).map(row => row.id));
}

function activeDossiers(users, contracts) {
    const userByEmail = new Map(users.map(row => [normalizeEmail(row.email), row]));
    const contractOwners = new Set(contracts.map(contract => normalizeEmail(contract.user_email)));
    const dossier = (email, user, contract = null) => {
        const profile = contract || user;
        const pack = buildPackDetail({
            ...profile, hours_purchased: profile.hours_goal, transmission_type: user?.transmission_type
        });
        return { id: profile.id, email, user, contract, profile, pack };
    };
    const modern = contracts.filter(contract => userByEmail.has(normalizeEmail(contract.user_email))).map(contract => {
        const email = normalizeEmail(contract.user_email);
        return dossier(email, userByEmail.get(email), contract);
    });
    const legacy = users.filter(user => !user.active_lesson_contract_id
        && !contractOwners.has(normalizeEmail(user.email)))
        .map(user => dossier(normalizeEmail(user.email), user));
    return [...modern, ...legacy].filter(({ email, pack, profile }) => email
        && Number(profile.lesson_unit_minutes) === 45 && pack.unit === 'courses' && (
        drivingFamilies.has(pack.family) && ['auto', 'manual'].includes(pack.category)
        || optionalFamilies.has(pack.family) && pack.volume > 0
    ));
}

function matchPurchases(dossiers, purchases) {
    const byEmail = new Map();
    for (const purchase of purchases) {
        const { email } = purchase.fulfillment;
        if (!byEmail.has(email)) byEmail.set(email, []);
        byEmail.get(email).push(purchase);
    }
    return dossiers.map(dossier => {
        const candidates = (byEmail.get(dossier.email) || []).filter(purchase =>
            drivingFamilies.has(purchase.pack_detail.family) || optionalFamilies.has(purchase.pack_detail.family));
        const sameContract = candidates.filter(purchase => (purchase.fulfillment.contractId || null) === (dossier.contract?.id || null));
        const matches = sameContract.filter(purchase =>
            !purchase.fulfillment.conflictingContracts && purchase.pack_detail.key === dossier.pack.key);
        const conflicting = candidates.some(purchase =>
            purchase.fulfillment.conflictingContracts && purchase.pack_detail.key === dossier.pack.key);
        const purchase = !conflicting && matches.length === 1 ? matches[0] : null;
        const useProfile = !conflicting && !sameContract.length && !optionalFamilies.has(dossier.pack.family);
        const usageStart = purchase?.purchased_at || dossier.contract?.started_at || null;
        return { ...dossier, purchase, useProfile, usageStart };
    });
}

function forecastRows({ dossiers, reservations, confirmed, now }) {
    const reservationsByEmail = new Map();
    for (const lesson of reservations) {
        const email = normalizeEmail(lesson.email);
        if (!reservationsByEmail.has(email)) reservationsByEmail.set(email, []);
        reservationsByEmail.get(email).push(lesson);
    }
    const rows = [];
    for (const { id, email, user, contract, profile, pack, purchase, useProfile, usageStart } of dossiers) {
        const purchaseDate = Date.parse(purchase?.purchased_at);
        const boughtOn = Number.isFinite(purchaseDate) ? parisDate(purchaseDate) : null;
        const dueOn = boughtOn && accelerated.has(pack.family) ? dateAfterDays(boughtOn, 30) : null;
        const unit = ['courses', 'hours'].includes(pack.unit) ? pack.unit : null;
        const credited = Number(profile.hours_goal);
        const volume = useProfile ? credited : pack.volume;
        const sold = unit && Number.isFinite(volume) && volume > 0 && (unit === 'hours' || Number.isSafeInteger(volume))
            ? volume : null;
        if (optionalFamilies.has(pack.family) && (!boughtOn || sold === null)) continue;
        const sale = Number.isSafeInteger(purchase?.sale_amount_cents) && purchase.sale_amount_cents > 0
            ? purchase.sale_amount_cents : null;
        const profilePack = String(profile.forfait || '').trim().toLowerCase();
        const exactCatalogId = purchase?.pack === pack.key
            || (useProfile && profilePack === pack.key && credited === pack.volume && Number(profile.lesson_unit_minutes) === 45);
        const catalog = sale === null && unit === 'courses' && sold !== null && exactCatalogId
            ? getBaseAmount({}, pack.key) : null;
        const gross = sale ?? catalog;
        const coursePriceSource = sold === null || gross === null ? null : sale === null ? 'catalog' : 'sale';
        const row = { id: purchase?.id || id, student: [user?.prenom, user?.nom].filter(Boolean).join(' ') || email,
            pack: pack.label, family: pack.family, gearbox: pack.category, unit, boughtOn, dueOn, sold,
            coursePriceSource, unitPriceHtCents: coursePriceSource ? Math.round(amountBeforeVat(gross) / sold) : null,
            unitPriceTtcCents: coursePriceSource ? Math.round(gross / sold) : null,
            reserveHtCents: null, reserveTtcCents: null };
        if ((!boughtOn && !useProfile) || sold === null) {
            rows.push({ ...row, issue: 'Rapprochement du forfait à vérifier' });
            continue;
        }
        if (purchase && Number.isFinite(credited) && credited > 0 && credited !== sold) {
            row.balanceIssue = 'Le solde crédité diffère du volume vendu';
        }
        const usageDate = Date.parse(usageStart);
        const lessons = (reservationsByEmail.get(email) || []).filter(lesson =>
            (lesson.lesson_contract_id || null) === (contract?.id || null)
            && (!Number.isFinite(usageDate) || Date.parse(lesson.slots?.start_at) >= usageDate)
            && isDrivingReservation(lesson));
        const unitHours = unit === 'courses' ? 0.75 : 1;
        const compatible = lessons.filter(lesson => {
            const minutes = Number(lesson.lesson_unit_minutes ?? profile.lesson_unit_minutes ?? (unit === 'courses' ? 45 : 60));
            return unit === 'courses' ? minutes === 45 && duration(lesson) % unitHours === 0 : [60, 120].includes(minutes);
        });
        if (compatible.length !== lessons.length) {
            rows.push({ ...row, issue: 'Format des créneaux à vérifier' });
            continue;
        }
        const units = items => items.reduce((sum, item) => sum + duration(item) / unitHours, 0);
        const initial = Math.max(0, Number(profile.hours_completed_initial) || 0);
        const done = Math.min(sold, initial + units(compatible.filter(lesson => confirmed.has(lesson.id))));
        const remaining = sold - done;
        if (!remaining) {
            if (row.balanceIssue) rows.push({ ...row, done, remaining, issue: row.balanceIssue });
            continue;
        }
        const future = compatible.filter(lesson => Date.parse(lesson.slots.end_at) > now);
        const booked = Math.min(remaining, units(future));
        const bookedInTime = dueOn ? Math.min(remaining, units(future.filter(lesson => parisDate(lesson.slots.end_at) <= dueOn))) : null;
        const pastUnconfirmed = units(compatible.filter(lesson => Date.parse(lesson.slots.end_at) <= now && !confirmed.has(lesson.id)));
        const reserveHtCents = gross === null ? null : Math.round(amountBeforeVat(gross * remaining) / sold);
        const reserveTtcCents = gross === null ? null : Math.round(gross * remaining / sold);
        rows.push({ ...row, done, remaining, booked, bookedInTime, pastUnconfirmed, reserveHtCents, reserveTtcCents });
    }
    return rows.sort((a, b) => (a.dueOn || '9999').localeCompare(b.dueOn || '9999') || a.student.localeCompare(b.student, 'fr'));
}

async function purchasesForEmails(db, fetchAll, ids, end) {
    const [orders, ledger, invoices, receipts, customerReceipts, notifications] = await Promise.all([
        fetchAll(() => db.from('pack_purchase_orders')
            .select('id,user_email,pack_id,amount_cents,courses,lesson_unit_minutes,transmission,status,payment_reference,created_at,paid_at,lesson_contract_id')
            .in('user_email', ids).in('status', ['paid_pending_review', 'active']).lt('paid_at', end).order('id')),
        fetchAll(() => db.from('stripe_payment_ledger')
            .select('id,user_email,payment_reference,amount,source,created_at,hours_credited').in('user_email', ids).lt('created_at', end).order('id')),
        fetchAll(() => db.from('invoices').select(INVOICE_FIELDS).in('user_email', ids).order('id')),
        fetchAll(() => db.from('payments').select(RECEIPT_FIELDS).in('user_email', ids).lt('created_at', end).order('id')),
        fetchAll(() => db.from('payments').select(RECEIPT_FIELDS).is('user_email', null)
            .in('customer_email', ids).lt('created_at', end).order('id')),
        fetchAll(() => db.from('inscription_notifications')
            .select('id,created_at,user_email,pack,hours_purchased,amount_paid,payment_method,stripe_payment_intent_id,status,lesson_unit_minutes')
            .in('user_email', ids).lt('created_at', end).order('id'))
    ]);
    const context = { invoices, receipts: [...receipts, ...customerReceipts], notifications };
    const linked = await completePackPurchaseContext(db, fetchAll, { orders, ledger }, context);
    return buildPackPurchases({ ...context, ...linked, end, includeRevenue: true, includeFulfillment: true, includeDrivingAm: true }).purchases;
}

async function loadDrivingPackForecast(db, fetchAll, now) {
    const end = now.toISOString();
    const [users, contracts] = await Promise.all([
        fetchAll(() => db.from('users')
            .select('id,email,prenom,nom,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,active_lesson_contract_id,transmission_type')
            .is('account_deleted_at', null).order('id')),
        fetchAll(() => db.from('lesson_contracts')
            .select('id,status,user_email,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,started_at').eq('status', 'active').order('id'))
    ]);
    const dossiers = activeDossiers(users, contracts);
    const purchases = await batches(dossiers.map(dossier => dossier.email), ids => purchasesForEmails(db, fetchAll, ids, end));
    const matched = matchPurchases(dossiers, purchases);
    const starts = new Map(matched.filter(dossier => dossier.purchase || dossier.useProfile)
        .map(dossier => [dossier.email, dossier.usageStart]));
    const studentSlots = await batches([...starts.keys()], ids => {
        const dates = ids.map(email => starts.get(email));
        const start = dates.every(Boolean) ? dates.sort()[0] : null;
        return fetchAll(() => {
            const query = db.from('reservations').select(slotFields).in('email', ids);
            return (start ? query.gte('slots.start_at', start) : query).order('id');
        });
    });
    const reservations = await annotateLessonAttendance(db, studentSlots.filter(isDrivingReservation));
    const confirmed = await completedReservations(db, fetchAll, reservations, now.getTime());
    return { asOf: end, rows: forecastRows({ dossiers: matched, reservations, confirmed, now: now.getTime() }) };
}

module.exports = { loadDrivingPackForecast };

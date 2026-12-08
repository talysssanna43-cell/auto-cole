const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { getHourlyPriceCents, getPackDefinition } = require('./_lib/catalog');
const { buildPackPurchases } = require('./_lib/analytics-pack-purchases');
const { loadPackPurchaseBase, completePackPurchaseContext } = require('./_lib/analytics-pack-purchase-data');
const { groupPackRevenue } = require('./_lib/accounting-pack-revenue');
const { loadPlannedLessonGain } = require('./_lib/accounting-weekly-lessons');
const { loadDrivingPackForecast } = require('./_lib/accounting-accelerated-forecast');
const { loadStripeInstallmentTracking } = require('./_lib/accounting-stripe-installments');
const { loadFixedExpenseVersions, fixedChargesForMonth, validFixedExpenseMonth } = require('./_lib/accounting-fixed-expenses');
const { isRetiredInstructor, normalizeInstructorName } = require('./_lib/instructor-visibility');
const { parisDate } = require('./_lib/vehicle-registry');
const { parseParisLocal } = require('./_lib/booking-date');

const SIG_2025 = Object.freeze({
    ca: 127659,
    valeurAjoutee: 84919,
    ebe: 12029,
    resultatExploitation: 2508,
    resultatNet: 1937,
    ratios: {
        valeurAjoutee: 0.6652018267415537,
        ebe: 0.09422759069082477,
        resultatExploitation: 0.019646088407397833,
        resultatNet: 0.015173234946223925
    }
});

const OTHER_MONTHLY_ASSUMPTIONS = Object.freeze({
    taxes: 0,
    depreciation: 0,
    exceptionalCharges: 0
});

const COURSE_UNIT_MINUTES = 45;
const OLD_HOUR_UNIT_MINUTES = 60;

function staffSalaryCosts(profiles, start) {
    const month = parisDate(start).slice(0, 7);
    // Talyss, 29/11/2026: replace November's Postes forfaits with EUR 1,500
    // for Said, including social charges. This override applies only to that month.
    if (month === '2026-11') {
        const said = profiles.find(profile => profile.is_active === true
            && normalizeInstructorName(profile.prenom || profile.nom).split(' ')[0] === 'said');
        return {
            rows: said ? [{ type: 'Personnel', label: 'Salaire et charges — Saïd', amount: 1500,
                source: 'Montant validé pour novembre 2026' }] : [],
            missing: 0, total: said ? 1500 : 0
        };
    }
    const instructors = profiles.filter(profile => {
        const name = profile.prenom || profile.nom;
        if (profile.is_active !== true || isRetiredInstructor(name)) return false;
        if (normalizeInstructorName(name).split(' ')[0] === 'elodie' && month < '2027-01') return false;
        // Profile creation is only a lower bound for using the current monthly configuration.
        const created = Date.parse(profile.created_at);
        return !Number.isFinite(created) || parisDate(created).slice(0, 7) <= month;
    });
    const rows = [];
    let missing = 0;
    for (const instructor of instructors) {
        const value = instructor.monthly_salary_charges;
        const amount = value == null || value === '' ? NaN : Number(value);
        if (!Number.isFinite(amount) || amount < 0) {
            missing++;
            continue;
        }
        const name = [instructor.prenom, instructor.nom].filter(Boolean).join(' ');
        rows.push({ type: 'Personnel', label: `Salaire et charges — ${name || 'Moniteur'}`, amount, source: 'Postes moniteurs' });
    }
    return { rows, missing, total: sum(rows, row => row.amount) };
}

function parseDate(value, fallback) {
    const date = new Date(value || fallback);
    return Number.isNaN(date.getTime()) ? new Date(fallback) : date;
}

function monthBounds(params = {}) {
    const now = new Date();
    const fallbackStart = addMonths(now, 0);
    const fallbackEnd = addMonths(now, 1);
    const start = parseDate(params.start, fallbackStart.toISOString());
    const end = parseDate(params.end, fallbackEnd.toISOString());
    if (end <= start) return { start: fallbackStart, end: fallbackEnd };
    return { start, end };
}

function previousMonthBounds(start) {
    return { start: addMonths(start, -1), end: addMonths(start, 0) };
}

function addMonths(date, delta) {
    const next = new Date(parisDate(date).slice(0, 7) + '-01T12:00:00Z');
    next.setUTCMonth(next.getUTCMonth() + delta);
    return parseParisLocal(next.toISOString().slice(0, 10), '00:00');
}

function monthLabel(date) {
    return date.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit', timeZone: 'Europe/Paris' });
}

async function fetchAll(buildQuery) {
    const pageSize = 1000;
    const rows = [];
    for (let from = 0; from < 10000; from += pageSize) {
        const { data, error } = await buildQuery().range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < pageSize) break;
    }
    return rows;
}

async function safeFetchAll(buildQuery, fallback = []) {
    try {
        return await fetchAll(buildQuery);
    } catch (error) {
        const code = String(error?.code || '');
        const message = String(error?.message || '').toLowerCase();
        if (['42P01', 'PGRST205', 'PGRST204'].includes(code) || message.includes('schema cache')) {
            return fallback;
        }
        throw error;
    }
}

async function fetchFirst(candidates, fallback = []) {
    let lastSchemaError = null;
    for (const buildQuery of candidates) {
        try {
            return await fetchAll(buildQuery);
        } catch (error) {
            const code = String(error?.code || '');
            const message = String(error?.message || '').toLowerCase();
            if (['42P01', 'PGRST205', 'PGRST204', '42703'].includes(code) || message.includes('schema cache') || message.includes('column')) {
                lastSchemaError = error;
                continue;
            }
            throw error;
        }
    }
    if (lastSchemaError) return fallback;
    return fallback;
}

async function loadAccountingInstructors(supabase) {
    const base = 'id,prenom,nom,is_active';
    const variants = [base + ',monthly_salary_charges,created_at', base + ',monthly_salary_charges', base + ',created_at', base];
    return fetchFirst(variants.map(fields => () => supabase.from('instructors')
        .select(fields).eq('is_active', true).order('id')));
}

function amountValue(row, fields) {
    for (const field of fields) {
        const value = row?.[field];
        const number = Number(value);
        if (Number.isFinite(number) && number > 0) {
            return number > 20000 && !String(value).includes('.') ? number / 100 : number;
        }
    }
    return 0;
}

function positiveEuroAmount(value) {
    const euros = Number(value);
    return Number.isFinite(euros) && euros > 0 ? euros : 0;
}

function textValue(...values) {
    return values.find((value) => String(value || '').trim()) || '';
}

function isOnlinePayment(method) {
    const value = String(method || '').toLowerCase();
    return ['card', 'stripe', 'paypal', 'oney', 'alma'].some((key) => value.includes(key));
}

function isCashPayment(method) {
    const value = String(method || '').toLowerCase();
    return ['cash', 'admin', 'espece', 'espèce', 'cheque', 'chèque', 'virement'].some((key) => value.includes(key));
}

function normaliseInvoice(row, source) {
    const amount = amountValue(row, ['amount', 'amount_eur', 'amount_paid', 'total_amount', 'price']);
    const paymentDate = textValue(row.payment_date, row.created_at, row.updated_at);
    const paymentMethod = textValue(row.payment_method, row.method, row.source, source);
    const customer = textValue(row.student_name, row.user_name, row.customer_name, `${row.user_prenom || ''} ${row.user_nom || ''}`.trim(), row.name);
    const pack = textValue(row.forfait, row.pack_label, row.pack, row.pack_id, row.description);
    return {
        id: row.id || `${source}-${paymentDate}-${row.user_email || row.customer_email || Math.random()}`,
        source,
        invoice_kind: row.invoice_kind || (row.metadata?.source === 'admin_pack_amendment' ? 'pack_amendment' : null),
        invoice_number: textValue(row.invoice_number, row.metadata?.invoice_number, row.number, `AUTO-${String(row.id || '').slice(0, 8)}`),
        payment_date: paymentDate,
        customer,
        email: textValue(row.user_email, row.customer_email, row.email),
        pack,
        amount,
        payment_method: paymentMethod,
        payment_channel: isOnlinePayment(paymentMethod) ? 'En ligne' : isCashPayment(paymentMethod) ? 'Bureau / cash' : 'Autre',
        hours_purchased: Number(row.hours_purchased || row.courses_purchased || 0),
        lesson_unit_minutes: Number(row.lesson_unit_minutes || 0),
        stripe_payment_intent_id: row.stripe_payment_intent_id || row.payment_intent_id || null
    };
}

function inDateRange(row, start, end, fields) {
    return fields.some((field) => {
        const date = new Date(row?.[field] || '');
        return !Number.isNaN(date.getTime()) && date >= start && date < end;
    });
}

function dedupeInvoices(rows) {
    const seen = new Set();
    const result = [];
    rows.forEach((row) => {
        const paymentIntent = String(row.stripe_payment_intent_id || '').trim().toLowerCase();
        const invoiceNumber = String(row.invoice_number || '').trim().toLowerCase();
        const hasRealInvoiceNumber = invoiceNumber && !invoiceNumber.startsWith('auto-');
        const fallbackFingerprint = [
            String(row.email || '').trim().toLowerCase(),
            String(row.payment_date || '').slice(0, 10),
            Number(row.amount || 0).toFixed(2),
            String(row.pack || '').trim().toLowerCase(),
            Number(row.hours_purchased || 0)
        ].join('|');
        const key = paymentIntent
            ? `stripe:${paymentIntent}`
            : hasRealInvoiceNumber
                ? `invoice:${invoiceNumber}`
                : `fallback:${fallbackFingerprint}`;
        if (seen.has(key)) return;
        seen.add(key);
        result.push(row);
    });
    return result.sort((a, b) => new Date(b.payment_date || 0) - new Date(a.payment_date || 0));
}

function reconciledCollections({ invoices, notifications, payments, ledger }) {
    const reference = row => String(row.stripe_payment_intent_id || row.payment_id || '').trim();
    const isStripe = row => /^pi_[a-z0-9_]+$/i.test(reference(row)) || /stripe/i.test(row.payment_method || '');
    const installment = row => Number(row.installments_count || row.metadata?.installments_count) > 1
        || row.metadata?.source === 'installment_payment'
        || /installment|[ée]ch[ée]ance/i.test(row.payment_method || '');
    const unsuccessful = row => /^(failed|refunded|cancelled|canceled|refused|rejected|pending|requires_action)$/i
        .test(String(row.payment_status || '').trim());
    const byReference = rows => new Map(rows.filter(row => reference(row)).map(row => [reference(row), row]));
    const invoiceByReference = byReference(invoices);
    const paymentByReference = byReference(payments);
    const signupByReference = byReference(notifications);
    const verified = new Map();
    for (const row of ledger) {
        const amount = Number(row.amount);
        const ref = row.payment_reference;
        if (!/^pi_[a-z0-9_]+$/i.test(ref) || !Number.isFinite(amount) || amount <= 0) continue;
        const invoice = invoiceByReference.get(ref);
        const receipt = paymentByReference.get(ref);
        const signup = signupByReference.get(ref);
        const cash = normaliseInvoice(invoice || receipt || signup || { ...row, id: ref }, invoice ? 'invoices' : 'payments');
        verified.set(ref, {
            ...cash,
            stripe_payment_intent_id: ref,
            payment_method: isOnlinePayment(cash.payment_method) ? cash.payment_method : 'stripe',
            payment_channel: 'En ligne',
            payment_date: row.created_at,
            amount
        });
    }

    const superseded = row => verified.has(reference(row));
    const invoiceFallback = invoices.filter(row => !superseded(row)
        && (!isStripe(row) || (!installment(row) && !installment(paymentByReference.get(reference(row)) || {})
            && !installment(signupByReference.get(reference(row)) || {})
            && !unsuccessful(paymentByReference.get(reference(row)) || {}))));
    const signupFallback = notifications.filter(row => String(row.status || '').toLowerCase() !== 'rejected'
        && !superseded(row) && !isStripe(row) && !installment(row));
    const paymentFallback = payments.filter(row => !superseded(row) && !unsuccessful(row)
        && (!isStripe(row) || !installment(row)));
    return dedupeInvoices([
        ...verified.values(),
        ...invoiceFallback.map(row => normaliseInvoice(row, 'invoices')),
        ...signupFallback.map(row => normaliseInvoice(row, 'inscriptions')),
        ...paymentFallback.map(row => normaliseInvoice(row, 'payments'))
    ].filter(row => row.amount > 0));
}

function sum(rows, mapper) {
    return rows.reduce((total, row) => total + Number(mapper(row) || 0), 0);
}

function round(value) {
    return Number((Number(value) || 0).toFixed(2));
}

function indicator(label, value, ratio, target, kind = 'ratio') {
    let status = 'ok';
    if (kind === 'positive' && value < 0) status = 'danger';
    if (kind === 'ratio') {
        if (ratio < target.danger) status = 'danger';
        else if (ratio < target.warning) status = 'warning';
    }
    return {
        label,
        value: round(value),
        ratio: Number((ratio * 100).toFixed(1)),
        target,
        status
    };
}

function parseExpenseMeta(expense) {
    const motif = String(expense.motif || 'Frais');
    const categoryMatch = motif.match(/Categorie:\s*([^|]+)/i);
    const labelMatch = motif.match(/Libelle:\s*([^|]+)/i);
    return {
        category: categoryMatch ? categoryMatch[1].trim() : 'Frais saisis',
        label: labelMatch ? labelMatch[1].trim() : motif
    };
}

function isVatDeductibleExpense(expense) {
    const { category, label } = parseExpenseMeta(expense);
    const c = category.toLowerCase();
    const l = label.toLowerCase();
    if (['personnel', 'assurances', 'fiscalite & taxes', 'amortissements hors vehicules', 'dirigeant'].includes(c)) return false;
    if (c === 'vehicules') {
        return ['carburant', 'essence', 'gazole', 'diesel', 'entretien', 'reparation', 'garage', 'pneu', 'controle'].some((word) => l.includes(word));
    }
    return [
        'informatique & logiciels',
        'comptabilite & administratif',
        'marketing & commercial',
        'pedagogie & reglementation',
        'entretien general & fournitures',
        'telecommunications',
        'imprevus & pertes'
    ].includes(c);
}

function lower(value) {
    return String(value || '').trim().toLowerCase();
}

function isCancelledStatus(status) {
    return ['cancelled', 'canceled', 'annule', 'annulée', 'annulee', 'refunded', 'rejected'].some((word) => lower(status).includes(word));
}

function isCourseBasedPack(pack, lessonUnitMinutes = 0) {
    const id = lower(pack);
    if ([43, 45].includes(Number(lessonUnitMinutes))) return true;
    if (Number(lessonUnitMinutes) === 120) return false;
    return id.startsWith('tarif-') || id.includes('chill') || id.includes('premium') || id.includes('accelere');
}

function lessonUnitsFromDuration(startAt, endAt, lessonUnitMinutes) {
    const start = new Date(startAt || '');
    const end = new Date(endAt || '');
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return 0;
    const minutes = (end.getTime() - start.getTime()) / 60000;
    const unit = [43, 45].includes(Number(lessonUnitMinutes)) ? COURSE_UNIT_MINUTES : OLD_HOUR_UNIT_MINUTES;
    return Math.max(0, Math.round(minutes / unit));
}

function transmissionFromPack(pack) {
    const id = lower(pack);
    return id.includes('auto') || id.includes('ba') || id.includes('automatique') ? 'auto' : 'manual';
}

function estimatedSaleValue(sale, courseBased) {
    const amount = Number(sale.amount || 0);
    const units = Number(sale.hours_purchased || 0);
    if (amount > 0) return amount;
    if (sale.invoice_kind === 'pack_amendment') return 0;

    const definition = getPackDefinition(sale.pack);
    const definitionAmount = Number(definition?.amounts?.[0] || 0);
    if (definitionAmount > 0 && Number(definition?.hours || 0) === units) return definitionAmount / 100;

    const cents = getHourlyPriceCents(transmissionFromPack(sale.pack));
    return units > 0 ? (units * cents) / 100 : 0;
}

function debtUnitValue(totalValue, soldUnits, saleFallback) {
    const sold = Number(soldUnits || 0);
    const value = Number(totalValue || 0);
    if (sold > 0 && value > 0) return value / sold;
    return saleFallback;
}

async function loadDebtData(supabase, cutoff) {
    const cutoffIso = cutoff.toISOString();
    const users = await fetchFirst([
        () => supabase
            .from('users')
            .select('email,prenom,nom,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes'),
        () => supabase
            .from('users')
            .select('email,prenom,nom,forfait,hours_goal,hours_completed_initial')
    ]);

    const [invoicesTable, notifications, payments, reservations] = await Promise.all([
        fetchFirst([
            () => supabase
                .from('invoices')
                .select('id,invoice_number,student_name,invoice_kind,user_email,payment_date,created_at,amount,description,forfait,hours_purchased,payment_method,stripe_payment_intent_id,lesson_unit_minutes')
                .lt('payment_date', cutoffIso),
            () => supabase
                .from('invoices')
                .select('id,invoice_number,student_name,user_email,created_at,amount,description,forfait,hours_purchased,payment_method,stripe_payment_intent_id')
                .lt('created_at', cutoffIso)
        ]),
        fetchFirst([
            () => supabase
                .from('inscription_notifications')
                .select('id,created_at,user_email,user_name,user_prenom,user_nom,pack,hours_purchased,amount_paid,payment_method,stripe_payment_intent_id,status,lesson_unit_minutes')
                .lt('created_at', cutoffIso),
            () => supabase
                .from('inscription_notifications')
                .select('id,created_at,user_email,pack,hours_purchased,amount_paid,payment_method,status')
                .lt('created_at', cutoffIso)
        ]),
        fetchFirst([
            () => supabase
                .from('payments')
                .select('id,created_at,user_email,customer_email,user_name,pack_id,pack_label,amount,amount_eur,hours_purchased,payment_method,stripe_payment_intent_id,lesson_unit_minutes,metadata')
                .lt('created_at', cutoffIso),
            () => supabase
                .from('payments')
                .select('id,created_at,user_email,pack_id,amount,amount_eur,hours_purchased,payment_method,metadata')
                .lt('created_at', cutoffIso)
        ]),
        fetchFirst([
            () => supabase
                .from('reservations')
                .select('id,email,first_name,last_name,status,created_at,lesson_unit_minutes,slots(start_at,end_at,status)'),
            () => supabase
                .from('reservations')
                .select('id,email,status,created_at,slots(start_at,end_at)')
        ])
    ]);

    const userMap = new Map();
    users.forEach((user) => {
        const email = lower(user.email);
        if (!email) return;
        userMap.set(email, {
            email,
            name: `${user.prenom || ''} ${user.nom || ''}`.trim() || user.email,
            pack: user.forfait || '',
            lesson_unit_minutes: Number(user.lesson_unit_minutes || 0),
            initialCompleted: Number(user.hours_completed_initial || 0)
        });
    });

    const archived = await supabase.from('lesson_contracts').select('user_email,forfait,lesson_unit_minutes,hours_completed_initial,started_at,closed_at').eq('status', 'closed');
    if (archived.error && !['42P01','PGRST205'].includes(archived.error.code)) throw archived.error;
    const sales = dedupeInvoices([
        ...invoicesTable.map((row) => normaliseInvoice(row, 'invoices')),
        ...notifications
            .filter((row) => !isCancelledStatus(row.status) && row.payment_method !== 'cash_installment')
            .map((row) => normaliseInvoice(row, 'inscriptions')),
        ...payments.map((row) => normaliseInvoice(row, 'payments'))
    ]).filter((row) => row.hours_purchased > 0);

    const byStudent = new Map();
    function ensureStudent(email, fallback = {}) {
        const key = lower(email);
        if (!key) return null;
        const profile = userMap.get(key) || {};
        if (!byStudent.has(key)) {
            byStudent.set(key, {
                email: key,
                name: profile.name || fallback.name || key,
                pack: profile.pack || fallback.pack || '',
                lesson_unit_minutes: profile.lesson_unit_minutes || Number(fallback.lesson_unit_minutes || 0),
                oldSold: 0,
                oldCompleted: 0,
                oldSalesValue: 0,
                newSold: 0,
                newCompleted: 0,
                newSalesValue: 0
            });
        }
        const item = byStudent.get(key);
        if (!item.pack && fallback.pack) item.pack = fallback.pack;
        if (!item.lesson_unit_minutes && fallback.lesson_unit_minutes) item.lesson_unit_minutes = Number(fallback.lesson_unit_minutes);
        return item;
    }

    sales.forEach((sale) => {
        const item = ensureStudent(sale.email, {
            name: sale.customer,
            pack: sale.pack,
            lesson_unit_minutes: sale.lesson_unit_minutes
        });
        if (!item) return;
        const saleDate = new Date(sale.payment_date);
        const contract = (archived.data || []).find(c => lower(c.user_email) === lower(sale.email) &&
            c.forfait === sale.pack && saleDate <= new Date(c.closed_at) && (!c.started_at || saleDate >= new Date(c.started_at)));
        const minutes = sale.lesson_unit_minutes || contract?.lesson_unit_minutes || (sale.pack === item.pack ? item.lesson_unit_minutes : 0);
        const courses = isCourseBasedPack(sale.pack || item.pack, minutes);
        const units = Number(sale.hours_purchased || 0);
        const saleValue = estimatedSaleValue(sale, courses);
        if (courses) {
            item.newSold += units;
            item.newSalesValue += saleValue;
        } else {
            item.oldSold += units;
            item.oldSalesValue += saleValue;
        }
    });

    userMap.forEach((profile) => {
        const item = ensureStudent(profile.email, profile);
        if (!item || !profile.initialCompleted) return;
        if (isCourseBasedPack(profile.pack, profile.lesson_unit_minutes)) item.newCompleted += profile.initialCompleted;
        else item.oldCompleted += profile.initialCompleted;
    });

    (archived.data || []).forEach(contract => {
        const item = ensureStudent(contract.user_email);
        if (!item) return;
        if (contract.lesson_unit_minutes === 45) item.newCompleted += Number(contract.hours_completed_initial || 0);
        else item.oldCompleted += Number(contract.hours_completed_initial || 0);
    });

    const now = new Date();
    reservations.forEach((reservation) => {
        if (isCancelledStatus(reservation.status) || isCancelledStatus(reservation.slots?.status)) return;
        const slot = reservation.slots || {};
        const endAt = new Date(slot.end_at || slot.start_at || '');
        if (Number.isNaN(endAt.getTime()) || endAt > cutoff || endAt > now) return;
        const item = ensureStudent(reservation.email, {
            name: `${reservation.first_name || ''} ${reservation.last_name || ''}`.trim()
        });
        if (!item) return;
        const courses = isCourseBasedPack(item.pack, reservation.lesson_unit_minutes || item.lesson_unit_minutes);
        const completedUnits = lessonUnitsFromDuration(slot.start_at, slot.end_at, courses ? COURSE_UNIT_MINUTES : OLD_HOUR_UNIT_MINUTES);
        if (courses) item.newCompleted += completedUnits;
        else item.oldCompleted += completedUnits;
    });

    const rows = Array.from(byStudent.values()).map((item) => {
        const oldDebt = Math.max(0, item.oldSold - item.oldCompleted);
        const newDebt = Math.max(0, item.newSold - item.newCompleted);
        const oldUnitValue = debtUnitValue(item.oldSalesValue, item.oldSold, getHourlyPriceCents(transmissionFromPack(item.pack)) / 100);
        const newUnitValue = debtUnitValue(item.newSalesValue, item.newSold, getHourlyPriceCents(transmissionFromPack(item.pack)) / 100);
        const oldDebtValue = oldDebt * oldUnitValue;
        const newDebtValue = newDebt * newUnitValue;
        return {
            email: item.email,
            customer: item.name,
            pack: item.pack || '-',
            oldSold: round(item.oldSold),
            oldCompleted: round(item.oldCompleted),
            oldDebt: round(oldDebt),
            oldDebtValue: round(oldDebtValue),
            newSold: round(item.newSold),
            newCompleted: round(item.newCompleted),
            newDebt: round(newDebt),
            newDebtValue: round(newDebtValue),
            debtValue: round(oldDebtValue + newDebtValue)
        };
    }).filter((row) => row.oldDebt > 0 || row.newDebt > 0)
        .sort((a, b) => b.debtValue - a.debtValue);

    return {
        oldHoursDebt: round(sum(rows, (row) => row.oldDebt)),
        newCoursesDebt: round(sum(rows, (row) => row.newDebt)),
        oldHoursDebtValue: round(sum(rows, (row) => row.oldDebtValue)),
        newCoursesDebtValue: round(sum(rows, (row) => row.newDebtValue)),
        debtValue: round(sum(rows, (row) => row.debtValue)),
        rows
    };
}

async function loadMonthData(supabase, start, end, profilesRequest, includePackContext = false,
    fixedVersionsRequest = loadFixedExpenseVersions(supabase)) {
    const startIso = start.toISOString();
    const endIso = end.toISOString();
    const dateStart = parisDate(start);
    const dateEnd = parisDate(end);

    const [invoicesTable, notifications, payments, recordedExpenses, bonuses, ledger, profiles, fixedHistory] = await Promise.all([
        fetchFirst([
            () => supabase
            .from('invoices')
                .select('id,invoice_number,student_name,invoice_kind,user_email,payment_date,created_at,amount,description,forfait,hours_purchased,payment_method,stripe_payment_intent_id,lesson_unit_minutes')
                .gte('payment_date', startIso)
                .lt('payment_date', endIso)
                .order('payment_date', { ascending: false }),
            () => supabase
                .from('invoices')
                .select('id,invoice_number,student_name,user_email,created_at,amount,description,forfait,hours_purchased,payment_method,stripe_payment_intent_id')
                .gte('created_at', startIso)
                .lt('created_at', endIso)
                .order('created_at', { ascending: false })
        ]),
        fetchFirst([
            () => supabase
            .from('inscription_notifications')
                .select('id,created_at,user_email,user_name,user_prenom,user_nom,pack,hours_purchased,amount_paid,payment_method,stripe_payment_intent_id,status,lesson_unit_minutes')
                .gte('created_at', startIso)
                .lt('created_at', endIso)
                .order('created_at', { ascending: false }),
            () => supabase
                .from('inscription_notifications')
                .select('id,created_at,user_email,pack,hours_purchased,amount_paid,payment_method,status')
                .gte('created_at', startIso)
                .lt('created_at', endIso)
                .order('created_at', { ascending: false })
        ]),
        fetchFirst([
            () => supabase
            .from('payments')
                .select('id,created_at,user_email,customer_email,user_name,pack_id,pack_label,amount,amount_eur,hours_purchased,payment_method,stripe_payment_intent_id,lesson_unit_minutes,metadata,payment_id,payment_status,currency,installments_count,transmission_type')
                .gte('created_at', startIso)
                .lt('created_at', endIso)
                .order('created_at', { ascending: false }),
            () => supabase
                .from('payments')
                .select('id,created_at,user_email,pack_id,amount,amount_eur,hours_purchased,payment_method,metadata')
                .gte('created_at', startIso)
                .lt('created_at', endIso)
                .order('created_at', { ascending: false })
        ]),
        fetchFirst([
            () => supabase
            .from('expenses')
                .select('id,date,created_at,instructor_name,motif,montant,photo_url')
                .gte('date', dateStart)
                .lt('date', dateEnd)
                .order('date', { ascending: false }),
            () => supabase
                .from('expenses')
                .select('id,created_at,instructor_name,motif,montant,photo_url')
                .gte('created_at', startIso)
                .lt('created_at', endIso)
                .order('created_at', { ascending: false })
        ]),
        fetchFirst([
            () => supabase
            .from('instructor_bonuses')
                .select('id,instructor,bonus_amount,status,period_end,updated_at,created_at')
        ]),
        safeFetchAll(() => supabase.from('stripe_payment_ledger')
            .select('payment_reference,user_email,amount,source,created_at')
            .gte('created_at', startIso).lt('created_at', endIso).order('created_at').order('payment_reference')),
        profilesRequest,
        fixedVersionsRequest
    ]);

    const invoiceRows = reconciledCollections({ invoices: invoicesTable, notifications, payments, ledger });

    const bonusRows = bonuses.filter((bonus) => {
        const date = new Date(bonus.period_end || bonus.updated_at || bonus.created_at);
        return !Number.isNaN(date.getTime()) && date >= start && date < end;
    });

    const fixedExpenses = fixedChargesForMonth(fixedHistory.versions, dateStart.slice(0, 7));
    const unmatchedFixedCharges = new Map(fixedExpenses.filter(row => row.amount > 0).map(row => [row.id, row.amount]));
    const expenses = recordedExpenses.filter(row => {
        const fixedId = String(row.motif || '').match(/(?:^|\|)\s*Charge fixe: ([\da-f-]{36})\s*(?=\||$)/i)?.[1]?.toLowerCase();
        if (!fixedId || unmatchedFixedCharges.get(fixedId) !== positiveEuroAmount(row.montant)) return true;
        // The dated debit remains in the expense journal. The matching fixed charge already covers it here.
        unmatchedFixedCharges.delete(fixedId);
        return false;
    });
    const salaries = staffSalaryCosts(profiles, start);
    const salaryCharges = salaries.total;
    const variableExpenses = sum(expenses, (row) => positiveEuroAmount(row.montant));
    const bonusCharges = sum(bonusRows, (row) => positiveEuroAmount(row.bonus_amount));
    const encaissements = sum(invoiceRows, (row) => row.amount);
    const onlineRevenue = sum(invoiceRows.filter((row) => row.payment_channel === 'En ligne'), (row) => row.amount);
    const cashRevenue = sum(invoiceRows.filter((row) => row.payment_channel === 'Bureau / cash'), (row) => row.amount);
    const otherRevenue = encaissements - onlineRevenue - cashRevenue;

    const fixedExternalCharges = sum(fixedExpenses, (row) => row.amount);
    const fixedCosts = fixedExternalCharges + salaryCharges;
    const externalCharges = variableExpenses + fixedExternalCharges;
    const { taxes, depreciation, exceptionalCharges } = OTHER_MONTHLY_ASSUMPTIONS;
    const decaissements = fixedCosts + variableExpenses + bonusCharges;
    const valeurAjoutee = encaissements - externalCharges;
    const ebe = valeurAjoutee - salaryCharges - bonusCharges - taxes;
    const resultatExploitation = ebe - depreciation;
    const resultatNet = resultatExploitation - exceptionalCharges;
    const vatCollected = encaissements * 20 / 120;
    const vatDeductibleBase = sum(expenses.filter(isVatDeductibleExpense), (row) => positiveEuroAmount(row.montant));
    const vatDeductible = vatDeductibleBase * 20 / 120;
    const estimatedVatCredit = round(vatDeductible - vatCollected);

    return {
        invoices: invoiceRows,
        ...(includePackContext ? { packContext: { invoices: invoicesTable, notifications, receipts: payments } } : {}),
        expenses,
        fixedExpenses,
        fixedExpenseSettingsAvailable: fixedHistory.writable === true,
        salaryRows: salaries.rows,
        bonuses: bonusRows,
        summary: {
            encaissements: round(encaissements),
            chiffreAffairesHtEstime: round(encaissements - vatCollected),
            onlineRevenue: round(onlineRevenue),
            cashRevenue: round(cashRevenue),
            otherRevenue: round(otherRevenue),
            decaissements: round(decaissements),
            salaryCharges: round(salaryCharges),
            salaryMissingCount: salaries.missing,
            externalCharges: round(externalCharges),
            variableExpenses: round(variableExpenses),
            bonusCharges: round(bonusCharges),
            fixedCosts: round(fixedCosts),
            vatCollected: round(vatCollected),
            vatDeductibleBase: round(vatDeductibleBase),
            vatDeductible: round(vatDeductible),
            soldeTresorerieDisponible: round(encaissements - decaissements),
            creditTvaEstime: estimatedVatCredit,
            valeurAjoutee: round(valeurAjoutee),
            ebe: round(ebe),
            resultatExploitation: round(resultatExploitation),
            resultatNet: round(resultatNet)
        }
    };
}

function buildMonthlyOperatingReturn(data, period) {
    const basis = 'monthly_recorded_receipts_excluding_estimated_vat';
    if (period === 'future') {
        return { percent: null, result: null, operatingCosts: null, receipts: null,
            basis, incomplete: true, reasons: ['future_month'], period, breakdown: null };
    }

    const { summary } = data;
    const breakdown = {
        staff: summary.salaryCharges,
        fixed: round(sum(data.fixedExpenses, (charge) => charge.amount)),
        oneOff: summary.variableExpenses,
        bonuses: summary.bonusCharges,
        estimatedDeductibleVat: summary.vatDeductible
    };
    const receipts = summary.chiffreAffairesHtEstime;
    const operatingCosts = round(summary.decaissements - breakdown.estimatedDeductibleVat);
    const reasons = [];
    if (!data.fixedExpenseSettingsAvailable) reasons.push('fixed_expenses_unavailable');
    if (summary.salaryMissingCount > 0) reasons.push('staff_costs_missing');
    if (operatingCosts <= 0) reasons.push('no_operating_costs');
    const incomplete = reasons.length > 0;
    const result = incomplete ? null : round(receipts - operatingCosts);

    return {
        percent: incomplete ? null : round(result / operatingCosts * 100),
        result, operatingCosts, receipts, basis, incomplete, reasons, period, breakdown
    };
}

async function loadMonthlyOperatingReturn(supabase, month, now = new Date()) {
    const today = parisDate(now);
    const currentMonth = today.slice(0, 7);
    if (month > currentMonth) return buildMonthlyOperatingReturn(null, 'future');

    const period = month === currentMonth ? 'current' : 'past';
    const start = parseParisLocal(`${month}-01`, '00:00');
    let end = addMonths(start, 1);
    if (period === 'current') {
        const tomorrow = new Date(`${today}T12:00:00Z`);
        tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
        end = parseParisLocal(tomorrow.toISOString().slice(0, 10), '00:00');
    }
    const data = await loadMonthData(supabase, start, end, loadAccountingInstructors(supabase));
    return buildMonthlyOperatingReturn(data, period);
}

async function loadPackRevenue(supabase, rows, start, end) {
    const startIso = start.toISOString();
    const endIso = end.toISOString();
    try {
        const base = await loadPackPurchaseBase(supabase, fetchAll, startIso, endIso);
        const context = await completePackPurchaseContext(supabase, fetchAll, base, rows);
        const { purchases } = buildPackPurchases({ ...rows, ...context, start: startIso, end: endIso, includeRevenue: true });
        return groupPackRevenue(purchases);
    } catch (error) {
        console.error('admin-accounting-pack-revenue:', error.code || error.message);
        return null;
    }
}

function buildDecaissementRows(data) {
    const rows = [
        ...data.fixedExpenses.map(({ category, label, amount }) => ({
            type: category, label, amount, source: 'Charge fixe mensuelle'
        })),
        ...data.salaryRows
    ];

    data.expenses.forEach((expense) => {
        const { category, label } = parseExpenseMeta(expense);
        rows.push({
            type: category,
            label,
            amount: positiveEuroAmount(expense.montant),
            date: expense.date || expense.created_at,
            source: expense.instructor_name || 'Non attribue',
            attachment: expense.photo_url || null
        });
    });

    data.bonuses.forEach((bonus) => {
        rows.push({
            type: 'Personnel',
            label: `Bonus moniteur - ${bonus.instructor || 'Non attribue'}`,
            amount: positiveEuroAmount(bonus.bonus_amount),
            date: bonus.period_end || bonus.updated_at || bonus.created_at,
            source: 'Bonus moniteur'
        });
    });

    return rows
        .filter((row) => Number(row.amount || 0) > 0)
        .map((row) => ({ ...row, amount: round(row.amount) }));
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const params = event.queryStringParameters || {};
        if (params.roiMonth != null) {
            if (!validFixedExpenseMonth(params.roiMonth)) {
                return response(400, { ok: false, error: 'INVALID_ROI_MONTH' });
            }
            const monthlyReturn = await loadMonthlyOperatingReturn(supabase, params.roiMonth);
            return response(200, { ok: true, monthlyReturn });
        }
        if (params.drivingForecast === '1') {
            const drivingPackForecast = await loadDrivingPackForecast(supabase, fetchAll, new Date());
            return response(200, { ok: true, drivingPackForecast });
        }
        if (params.planningMonth != null) {
            if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(params.planningMonth) || params.planningMonth >= '9999-12') {
                return response(400, { ok: false, error: 'INVALID_PLANNING_MONTH' });
            }
            const planning = await loadPlannedLessonGain(supabase, fetchAll, params.planningMonth);
            return response(200, { ok: true, planning });
        }

        const { start, end } = monthBounds(params);
        const previous = previousMonthBounds(start);
        const assumptions = {
            taxesMonthly: OTHER_MONTHLY_ASSUMPTIONS.taxes,
            depreciationMonthly: OTHER_MONTHLY_ASSUMPTIONS.depreciation,
            exceptionalChargesMonthly: OTHER_MONTHLY_ASSUMPTIONS.exceptionalCharges,
            vatNote: 'Estimation technique a verifier par le comptable.'
        };
        const now = new Date();
        const selectedMonth = parisDate(start).slice(0, 7);
        const currentMonth = parisDate(now).slice(0, 7);
        const debtCutoff = start <= now && now < end ? now : end;
        const profilesRequest = loadAccountingInstructors(supabase);
        const fixedVersionsRequest = loadFixedExpenseVersions(supabase);
        const [current, previousData, currentDebt] = await Promise.all([
            loadMonthData(supabase, start, end, profilesRequest, true, fixedVersionsRequest),
            loadMonthData(supabase, previous.start, previous.end, profilesRequest, false, fixedVersionsRequest),
            loadDebtData(supabase, debtCutoff)
        ]);
        const monthlyOperatingReturn = buildMonthlyOperatingReturn(current,
            selectedMonth > currentMonth ? 'future' : selectedMonth === currentMonth ? 'current' : 'past');

        const trendStarts = Array.from({ length: 12 }, (_, index) => addMonths(start, index - 11));
        const [trendData, trendDebtData, packRevenue, plannedLessonGain, stripeInstallmentTracking] = await Promise.all([
            Promise.all(trendStarts.map((month) => loadMonthData(supabase, month, addMonths(month, 1), profilesRequest, false, fixedVersionsRequest))),
            Promise.all(trendStarts.map((month) => loadDebtData(supabase, addMonths(month, 1)))),
            loadPackRevenue(supabase, current.packContext, start, end),
            params.includePlanning === '0' ? null : loadPlannedLessonGain(supabase, fetchAll, start).catch(error => {
                console.error('admin-accounting-planned-lesson-gain:', error.code || error.message);
                return null;
            }),
            loadStripeInstallmentTracking(supabase, fetchAll, start, end, now).catch(error => {
                console.error('admin-accounting-stripe-installments:', error.code || error.message);
                return null;
            })
        ]);
        const trend = trendStarts.map((month, index) => {
            const item = trendData[index];
            const debt = trendDebtData[index];
            const previousItem = index > 0 ? trendData[index - 1] : null;
            return {
                label: monthLabel(month),
                start: month.toISOString(),
                encaissements: item.summary.encaissements,
                decaissements: item.summary.decaissements,
                soldeTresorerieDisponible: item.summary.soldeTresorerieDisponible,
                variationTresorerie: previousItem ? round(item.summary.soldeTresorerieDisponible - previousItem.summary.soldeTresorerieDisponible) : 0,
                creditTvaEstime: item.summary.creditTvaEstime,
                valeurAjoutee: item.summary.valeurAjoutee,
                ebe: item.summary.ebe,
                resultatExploitation: item.summary.resultatExploitation,
                resultatNet: item.summary.resultatNet,
                debtOldHours: debt.oldHoursDebt,
                debtNewCourses: debt.newCoursesDebt,
                debtOldValue: debt.oldHoursDebtValue,
                debtNewValue: debt.newCoursesDebtValue,
                debtValue: debt.debtValue
            };
        });

        const ca = current.summary.encaissements || 1;
        const variationTresorerie = current.summary.soldeTresorerieDisponible - previousData.summary.soldeTresorerieDisponible;
        const indicators = [
            indicator('Valeur ajoutee / CA', current.summary.valeurAjoutee, current.summary.valeurAjoutee / ca, { warning: 0.40, danger: 0.30 }),
            indicator('EBE / CA', current.summary.ebe, current.summary.ebe / ca, { warning: 0.08, danger: 0 }),
            indicator('Solde de tresorerie', current.summary.soldeTresorerieDisponible, 0, { warning: 0, danger: 0 }, 'positive')
        ];

        return response(200, {
            ok: true,
            range: { start: start.toISOString(), end: end.toISOString() },
            previousRange: { start: previous.start.toISOString(), end: previous.end.toISOString() },
            summary: {
                ...current.summary,
                variationTresorerie: round(variationTresorerie),
                debtOldHours: currentDebt.oldHoursDebt,
                debtNewCourses: currentDebt.newCoursesDebt,
                debtOldValue: currentDebt.oldHoursDebtValue,
                debtNewValue: currentDebt.newCoursesDebtValue,
                debtValue: currentDebt.debtValue
            },
            previous: previousData.summary,
            monthlyOperatingReturn,
            packRevenue,
            plannedLessonGain: plannedLessonGain?.weeks ?? null,
            stripeInstallmentTracking,
            indicators,
            sig2025: SIG_2025,
            assumptions,
            trend,
            details: {
                encaissements: current.invoices,
                decaissements: buildDecaissementRows(current),
                soldeTresorerieDisponible: [
                    { label: 'Encaissements', amount: current.summary.encaissements },
                    { label: 'Decaissements', amount: -current.summary.decaissements },
                    { label: 'Solde disponible', amount: current.summary.encaissements - current.summary.decaissements }
                ],
                variationTresorerie: [
                    { label: 'Solde du mois precedent', amount: previousData.summary.soldeTresorerieDisponible },
                    { label: 'Solde du mois courant', amount: current.summary.soldeTresorerieDisponible },
                    { label: 'Variation', amount: variationTresorerie }
                ],
                creditTvaEstime: [
                    { label: 'TVA deductible sur charges eligibles', amount: current.summary.vatDeductible },
                    { label: 'TVA collectee sur ventes', amount: -current.summary.vatCollected },
                    { label: 'Credit TVA estime', amount: current.summary.creditTvaEstime }
                ],
                valeurAjoutee: [
                    { label: 'Encaissements', amount: current.summary.encaissements },
                    { label: 'Charges externes', amount: -current.summary.externalCharges },
                    { label: 'Valeur ajoutee', amount: current.summary.valeurAjoutee }
                ],
                ebe: [
                    { label: 'Valeur ajoutee', amount: current.summary.valeurAjoutee },
                    { label: 'Salaires et charges des moniteurs', amount: -current.summary.salaryCharges },
                    { label: 'Bonus moniteurs', amount: -current.summary.bonusCharges },
                    { label: "EBE (Excedent brut d'exploitation)", amount: current.summary.ebe }
                ],
                dettePedagogique: currentDebt.rows,
                resultatExploitation: [
                    { label: 'EBE', amount: current.summary.ebe },
                    { label: 'Dotations amortissements', amount: -assumptions.depreciationMonthly },
                    { label: 'Resultat exploitation', amount: current.summary.resultatExploitation }
                ],
                resultatNet: [
                    { label: 'Resultat exploitation', amount: current.summary.resultatExploitation },
                    { label: 'Charges exceptionnelles', amount: -assumptions.exceptionalChargesMonthly },
                    { label: 'Resultat net estime', amount: current.summary.resultatNet }
                ]
            },
            invoices: current.invoices,
            expenseCount: current.expenses.length,
            invoiceCount: current.invoices.length
        });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('admin-accounting-data:', error);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'ACCOUNTING_LOAD_FAILED' });
    }
};

exports._test = { dedupeInvoices, normaliseInvoice, estimatedSaleValue, reconciledCollections,
    loadMonthData, buildDecaissementRows, previousMonthBounds, buildMonthlyOperatingReturn, loadMonthlyOperatingReturn };

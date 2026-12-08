const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { buildAnalyticsPayments, paymentChannel } = require('./_lib/analytics-payments');
const { packCategory, isFinishedSlot } = require('./_lib/analytics-metrics');
const { buildPackDetail, buildPackCatalog } = require('./_lib/analytics-pack-details');
const { buildPackPurchases } = require('./_lib/analytics-pack-purchases');
const { buildRegistrationReconciliation, isRegistrationNotification } = require('./_lib/analytics-pack-reconciliation');
const { buildSignupGeography } = require('./_lib/analytics-signup-geography');
const { buildRevenueReconciliation } = require('./_lib/analytics-revenue-reconciliation');
const { RECEIPT_FIELDS, INVOICE_FIELDS, loadPackPurchaseBase, completePackPurchaseContext } = require('./_lib/analytics-pack-purchase-data');

function parseDate(value, fallback) {
    const date = new Date(value || fallback);
    return Number.isNaN(date.getTime()) ? new Date(fallback) : date;
}

function clampRange(start, end) {
    const maxSpanMs = 1000 * 60 * 60 * 24 * 370;
    if (end.getTime() <= start.getTime()) {
        const next = new Date(start);
        next.setFullYear(next.getFullYear() + 1);
        return next;
    }
    if (end.getTime() - start.getTime() > maxSpanMs) {
        const next = new Date(start);
        next.setTime(start.getTime() + maxSpanMs);
        return next;
    }
    return end;
}

async function fetchAll(buildQuery) {
    const pageSize = 1000;
    const rows = [];
    for (let from = 0; from < 10000; from += pageSize) {
        const { data, error } = await buildQuery().range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < pageSize) return rows;
    }
    throw new Error('ANALYTICS_RESULT_LIMIT');
}

async function loadNotifications(supabase, startIso, endIso) {
    const fields = 'id, created_at, user_email, pack, status, hours_purchased, amount_paid, payment_method, stripe_payment_intent_id, transmission_type, lesson_unit_minutes';
    const query = selection => () => supabase.from('inscription_notifications')
        .select(selection)
        .gte('created_at', startIso)
        .lt('created_at', endIso)
        .order('created_at', { ascending: true });
    let optionalFields = ['user_code_postal', 'user_ville', 'user_date_naissance', 'discovery_source', 'discovery_source_detail'];
    let geographyAvailable = true;
    while (true) {
        try {
            const rows = await fetchAll(query([fields, ...optionalFields].join(', ')));
            return { rows, geographyAvailable };
        } catch (error) {
            // Retry only a specifically named absent optional column, never an access or query failure.
            const missing = ['42703', 'PGRST204'].includes(error.code) && optionalFields.find(column =>
                new RegExp(`\\b${column}\\b`, 'i').test(error.message || ''));
            if (!missing) throw error;
            if (missing === 'user_code_postal' || missing === 'user_ville') {
                geographyAvailable = false;
                optionalFields = optionalFields.filter(column => !['user_code_postal', 'user_ville', 'user_date_naissance'].includes(column));
            } else {
                optionalFields = optionalFields.filter(column => column !== missing
                    && !(missing === 'discovery_source' && column === 'discovery_source_detail'));
            }
        }
    }
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const now = new Date();
        const defaultStart = new Date(now.getFullYear(), 0, 1).toISOString();
        const defaultEnd = new Date(now.getFullYear() + 1, 0, 1).toISOString();
        const rangeStart = parseDate(event.queryStringParameters?.start, defaultStart);
        const rangeEnd = clampRange(rangeStart, parseDate(event.queryStringParameters?.end, defaultEnd));

        const startIso = rangeStart.toISOString();
        const endIso = rangeEnd.toISOString();

        const [{ rows: notificationRows, geographyAvailable }, receipts, invoices, slots, purchaseBase] = await Promise.all([
            loadNotifications(supabase, startIso, endIso),
            fetchAll(() => supabase.from('payments')
                .select(RECEIPT_FIELDS)
                .gte('created_at', startIso).lt('created_at', endIso)
                .order('created_at', { ascending: true })),
            fetchAll(() => supabase.from('invoices')
                .select(INVOICE_FIELDS)
                .gte('payment_date', startIso).lt('payment_date', endIso)
                .order('payment_date', { ascending: true })),
            fetchAll(() => supabase
                .from('slots')
                .select('id, start_at, end_at, status, reservations(email,status,lesson_contract_id)')
                .in('status', ['booked', 'done', 'completed'])
                .gte('start_at', startIso)
                .lt('start_at', endIso)
                .order('start_at', { ascending: true })),
            // A purchase-data failure must not hide receipts, sources or driving statistics.
            loadPackPurchaseBase(supabase, fetchAll, startIso, endIso).catch(error => ({ error }))
        ]);
        // Use location and birth dates only for the registration aggregates.
        const notifications = notificationRows.map(({ user_code_postal, user_ville, user_date_naissance, discovery_source_detail, ...row }) => row);

        // A registration or invoice may have been written in a different
        // period from its payment. Agency receipts often link their invoice
        // through metadata instead of a Stripe payment intent.
        const receiptReferences = new Set(receipts.flatMap(row =>
            [row.stripe_payment_intent_id, row.payment_id].filter(Boolean)));
        const missingReferences = [...new Set([...notifications, ...invoices].map((row) => row.stripe_payment_intent_id)
            .filter((id) => id && !receiptReferences.has(id)))];
        const receiptInvoiceIds = new Set(receipts.map(row => String(row.metadata?.invoice_id || '')).filter(Boolean));
        const receiptInvoiceNumbers = new Set(receipts.map(row => String(row.metadata?.invoice_number || '').toLowerCase()).filter(Boolean));
        const receiptOperationIds = new Set(receipts.map(row => String(row.metadata?.operation_id || '')).filter(Boolean));
        const missingAgencyInvoices = invoices.filter(row => paymentChannel(row.payment_method) === 'cash'
            && Number(row.amount) > 0 && !(row.stripe_payment_intent_id && receiptReferences.has(row.stripe_payment_intent_id))
            && !receiptInvoiceIds.has(String(row.id || ''))
            && !(row.invoice_number && receiptInvoiceNumbers.has(String(row.invoice_number).toLowerCase()))
            && !(row.admin_operation_id && receiptOperationIds.has(String(row.admin_operation_id))));
        const unique = values => [...new Set(values.filter(Boolean))];
        const loadReceiptReferences = async (column, values) => {
            const rows = [];
            for (let offset = 0; offset < values.length; offset += 100) {
                rows.push(...await fetchAll(() => supabase.from('payments')
                    .select(RECEIPT_FIELDS)
                    .in(column, values.slice(offset, offset + 100))
                    .order('id', { ascending: true })));
            }
            return rows;
        };
        const loadLinkedReceipts = async () => {
            // These invoice identities are independent. Do not make each
            // missing invoice wait for a separate round trip.
            const groups = await Promise.all([
                loadReceiptReferences('stripe_payment_intent_id', missingReferences),
                loadReceiptReferences('metadata->>invoice_id', unique(missingAgencyInvoices.map(row => row.id))),
                loadReceiptReferences('metadata->>invoice_number', unique(missingAgencyInvoices.map(row => row.invoice_number))),
                loadReceiptReferences('metadata->>operation_id', unique(missingAgencyInvoices.map(row => row.admin_operation_id)))
            ]);
            const seen = new Set(receipts.filter(row => row.id).map(row => String(row.id)));
            const linkedReceipts = [];
            for (const row of groups.flat()) {
                const key = row.id ? String(row.id) : JSON.stringify([
                    row.stripe_payment_intent_id || row.payment_id, row.created_at,
                    row.user_email || row.customer_email, row.amount_eur ?? row.amount
                ]);
                if (seen.has(key)) continue;
                seen.add(key);
                linkedReceipts.push(row);
            }
            return linkedReceipts;
        };

        const nowMs = Date.now();
        const doneSlots = slots
            .filter((slot) => isFinishedSlot(slot, nowMs))
            .map((slot) => {
                const reservations = (Array.isArray(slot.reservations) ? slot.reservations : [])
                    .filter((row) => !/cancel|annul|reject|refus/i.test(row.status || ''));
                return {
                    ...slot,
                    user_email: reservations[0]?.email || null,
                    lesson_contract_id: reservations[0]?.lesson_contract_id || null
                };
            });

        const emails = [...new Set(doneSlots.map((row) => row.user_email).filter(Boolean))];
        const loadHistory = async () => {
            const history = [];
            for (let i = 0; i < emails.length; i += 100) {
                history.push(...await fetchAll(() => supabase.from('inscription_notifications')
                    .select('user_email,pack,created_at,status,transmission_type')
                    .in('user_email', emails.slice(i, i + 100))
                    .in('status', ['approved', 'accepted', 'confirmed'])
                    .lt('created_at', endIso).order('created_at', { ascending: false })));
            }
            return history;
        };
        const contractIds = [...new Set(doneSlots.map((row) => row.lesson_contract_id).filter(Boolean))];
        const loadContracts = async () => {
            const contracts = [];
            for (let i = 0; i < contractIds.length; i += 100) {
                contracts.push(...await fetchAll(() => supabase.from('lesson_contracts')
                    .select('id,forfait').in('id', contractIds.slice(i, i + 100)).order('id')));
            }
            return contracts;
        };
        const [linkedReceipts, history, contracts] = await Promise.all([
            loadLinkedReceipts(), loadHistory(), loadContracts()
        ]);
        const contractById = new Map(contracts.map((row) => [row.id, row]));

        let purchaseData = {};
        try {
            if (purchaseBase.error) throw purchaseBase.error;
            const purchaseReceipts = [...receipts, ...linkedReceipts];
            const context = await completePackPurchaseContext(supabase, fetchAll, purchaseBase,
                { notifications, receipts: purchaseReceipts, invoices });
            const result = buildPackPurchases({ notifications, receipts: purchaseReceipts, invoices,
                ...context, start: startIso, end: endIso });
            const { warnings = [], ...summary } = result.summary;
            purchaseData = { packPurchases: result.purchases, purchaseSummary: summary,
                purchaseReconciliation: buildRegistrationReconciliation(notifications),
                purchaseWarnings: result.warnings || warnings };
        } catch (error) {
            console.error('admin-analytics-pack-purchases:', error.code || error.message);
            purchaseData = { purchaseError: 'PACK_PURCHASES_LOAD_FAILED' };
        }

        const signupRows = notificationRows.filter(isRegistrationNotification);
        const signupGeography = geographyAvailable ? buildSignupGeography(signupRows) : null;
        const signups = signupRows.map(({ user_code_postal, user_ville, user_date_naissance, discovery_source_detail, ...item }) => ({ ...item,
                discovery_source_detail: item.discovery_source === 'other' && typeof discovery_source_detail === 'string'
                    ? discovery_source_detail.trim().slice(0, 200) || null : null,
                category: packCategory(item), pack_detail: buildPackDetail(item) }));
        const payments = buildAnalyticsPayments(notifications, receipts, invoices, linkedReceipts)
            .map((item) => ({ ...item, category: packCategory(item) }));
        const codeRousseauPayments = payments
            .filter((item) => item.pack === 'code')
            .map((item) => ({
                ...item,
                montant: item.amount_eur
            }));

        return response(200, {
            ok: true,
            range: { start: startIso, end: endIso },
            signups,
            signupGeography,
            packCatalog: buildPackCatalog(),
            ...purchaseData,
            payments,
            revenueReconciliation: buildRevenueReconciliation(payments),
            doneSlots: doneSlots.map((slot) => {
                const historical = contractById.get(slot.lesson_contract_id) || history.find((row) =>
                    String(row.user_email).toLowerCase() === String(slot.user_email).toLowerCase()
                    && Date.parse(row.created_at) <= Date.parse(slot.start_at));
                return { ...slot, pack: historical?.pack || historical?.forfait || 'unknown', category: packCategory(historical) };
            }),
            codeRousseauPayments,
            totals: {
                signups: signups.length,
                notifications: notifications.length,
                payments: payments.length,
                doneSlots: doneSlots.length
            }
        });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('admin-analytics-data:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'ANALYTICS_LOAD_FAILED' });
    }
};

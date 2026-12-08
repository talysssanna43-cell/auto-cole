const crypto = require('node:crypto');
const { getEnv } = require('./auth');
const { getPack, PACKS } = require('./pack-change');
const { TARIF_PACK_PRICES_CENTS, isExpressPack, isExpressEligible } = require('./catalog');
const { needsPaymentEvidence } = require('./invoice-access');
const { resolveLegacyLessonProfile } = require('./legacy-lesson-profile');
const { normalizeContractPurchaseSnapshot } = require('./contract-purchase-snapshot');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const norm = value => String(value || '').trim().toLowerCase();
const positiveInteger = value => ['number', 'string'].includes(typeof value) && String(value).trim() !== ''
    && Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= 2147483647;
const CUSTOM_COURSE_PACK = /^tarif-(?:chill|premium|accelere|aac|supervisee)(?:-auto)?(?:-accelere)?-\d+$/;
function fail(code) { throw new Error(code); }
async function all(query) {
    const rows = [];
    for (let offset = 0; ; offset += 200) {
        const result = await query().range(offset, offset + 199);
        if (result.error) throw result.error;
        rows.push(...(result.data || []));
        if ((result.data || []).length < 200) return rows;
    }
}
function snapshot(user, usage) {
    return { forfait: user.forfait, hours_goal: Number(user.hours_goal), hours_completed_initial: Number(user.hours_completed_initial || 0),
        lesson_unit_minutes: user.lesson_unit_minutes == null ? null : Number(user.lesson_unit_minutes), transmission_type: user.transmission_type,
        active_lesson_contract_id: user.active_lesson_contract_id || null,
        used: Number(usage.used || 0), future: Number(usage.future || 0), invalid: Number(usage.invalid || 0) };
}
async function loadContext(db, email) {
    const result = await db.from('users').select('id,email,prenom,nom,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,transmission_type,active_lesson_contract_id,pack_amendment_id,contract_purchase_snapshot,date_nais')
        .ilike('email', norm(email).replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (result.error) throw result.error;
    const storedUser = result.data;
    if (!storedUser) fail('STUDENT_NOT_FOUND');
    const legacyProfile = resolveLegacyLessonProfile(storedUser);
    const { contract_purchase_snapshot: purchaseSnapshot, ...user } = legacyProfile.profile;
    if (![45, 120].includes(Number(user.lesson_unit_minutes))) fail('LESSON_FORMAT_REQUIRED');
    const emailPattern = norm(user.email).replace(/[\\%_]/g, '\\$&');
    const [usageResult, invoices, contractResult, registrationResult, ledger, payments, operations, creditEntries, studentChanges] = await Promise.all([
        db.rpc('contract_usage', { p_email: user.email, p_contract: user.active_lesson_contract_id || null, p_minutes: user.lesson_unit_minutes }),
        all(() => db.from('invoices').select('*').ilike('user_email', norm(user.email).replace(/[\\%_]/g, '\\$&')).order('payment_date', { ascending: false }).order('id')),
        user.active_lesson_contract_id ? db.from('lesson_contracts').select('*').eq('id', user.active_lesson_contract_id).maybeSingle() : Promise.resolve({ data: null }),
        db.from('inscription_notifications').select('code_obtained').ilike('user_email', norm(user.email).replace(/[\\%_]/g, '\\$&'))
            .in('status', ['approved', 'accepted']).order('created_at', { ascending: false }).limit(1).maybeSingle(),
        all(() => db.from('stripe_payment_ledger').select('id,payment_reference,user_email,amount,source,created_at').ilike('user_email', emailPattern).order('created_at').order('id')),
        all(() => db.from('payments').select('id,user_email,amount,amount_eur,currency,payment_status,payment_method,payment_id,stripe_payment_intent_id,pack_id,metadata,created_at').ilike('user_email', emailPattern).order('created_at').order('id')),
        all(() => db.from('admin_pack_change_operations').select('id,user_email,quote,paid_cents,payment_method,payment_reference,invoice_id,payment_id,contract_id,applied,created_at').eq('user_email', norm(user.email)).order('created_at').order('id'))
            .catch(error => { if (['42P01', 'PGRST205'].includes(error.code)) return []; throw error; }),
        all(() => db.from('student_driving_credit_entries').select('id,user_email,amount_cents,entry_kind,source_operation_id').eq('user_email', norm(user.email)).order('created_at').order('id'))
            .catch(error => { if (['42P01', 'PGRST205'].includes(error.code)) return []; throw error; }),
        all(() => db.from('student_pack_change_orders').select('id,user_email,status,payment_reference,amount_cents').eq('user_email',norm(user.email)).order('created_at').order('id'))
            .catch(error => { if (['42P01','PGRST205'].includes(error.code)) return []; throw error; })
    ]);
    if (usageResult.error) throw usageResult.error;
    if (contractResult.error) throw contractResult.error;
    if (registrationResult.error && !['42703', 'PGRST204'].includes(registrationResult.error.code)) throw registrationResult.error;
    user.code_obtained = registrationResult.data?.code_obtained === true;
    let paymentReference = null;
    if (contractResult.data?.pack_order_id) {
        const order = await db.from('pack_purchase_orders').select('payment_reference').eq('id', contractResult.data.pack_order_id).maybeSingle();
        if (order.error) throw order.error;
        paymentReference = order.data?.payment_reference;
    }
    const usage = usageResult.data;
    const nonnegativeNumber = value => ['number', 'string'].includes(typeof value) && String(value).trim() !== ''
        && Number.isFinite(Number(value)) && Number(value) >= 0;
    if (!usage || typeof usage !== 'object' || Array.isArray(usage) || !nonnegativeNumber(user.hours_goal)
        || !nonnegativeNumber(user.hours_completed_initial ?? 0)
        || !['used', 'future', 'invalid'].every(field => nonnegativeNumber(usage[field]))) fail('CONTRACT_BALANCE_MISMATCH');
    const state = snapshot(user, usage);
    const secondsPerUnit = state.lesson_unit_minutes === 45 ? 2700 : 3600;
    const units = [state.hours_goal, state.hours_completed_initial, state.used];
    const seconds = units.map(value => Math.round(value * secondsPerUnit));
    if (!Number.isSafeInteger(state.future) || !Number.isSafeInteger(state.invalid) || state.invalid !== 0
        || (state.lesson_unit_minutes === 45 && !units.every(Number.isSafeInteger))
        || !seconds.every((value, index) => Number.isSafeInteger(value) && Math.abs(units[index] * secondsPerUnit - value) < 0.0001)) fail('CONTRACT_BALANCE_MISMATCH');
    // A larger paid amendment may cover an existing deficit. Keep every debit
    // visible and validate the selected pack against the complete consumption.
    const overdrawnSeconds = Math.max(0, seconds[1] + seconds[2] - seconds[0]);
    const mode = state.future === 0 && seconds[1] + seconds[2] >= seconds[0] ? 'renewal' : 'amendment';
    const currentInvoices = invoices.filter(row => !row.contract_review_required && row.forfait === user.forfait &&
        (user.active_lesson_contract_id ? row.lesson_contract_id === user.active_lesson_contract_id ||
            (!row.lesson_contract_id && paymentReference && row.stripe_payment_intent_id === paymentReference)
            : !row.lesson_contract_id));
    const superseded = new Set(invoices.flatMap(row => row.supersedes_invoice_ids || []));
    const cents = value => {
        if (value == null || String(value).trim() === '') return null;
        const amount = Number(value), result = Math.round(amount * 100);
        return Number.isFinite(amount) && Number.isSafeInteger(result) && result >= 0 && Math.abs(amount * 100 - result) < 0.0001 ? result : null;
    };
    const received = row => ['paid', 'completed', 'succeeded'].includes(row.payment_status) && (!row.currency || row.currency === 'eur');
    const paymentCents = row => cents(row.amount_eur ?? row.amount);
    const topup = source => ['additional_hours', 'student_pack', 'contract_topup_review', 'driving_credit_topup'].includes(source);
    const sourceKeys = new Set(), paymentSourceSnapshot = [];
    const sources = currentInvoices.filter(row => !superseded.has(row.id)).map(row => {
        const amount = cents(row.amount), reference = String(row.stripe_payment_intent_id || '').trim();
        const linkedLedger = reference ? ledger.find(item => item.payment_reference === reference && norm(item.user_email) === norm(user.email)) : null;
        const linkedPayments = payments.filter(item => norm(item.user_email) === norm(user.email) && (reference
            ? item.stripe_payment_intent_id === reference || item.payment_id === reference
            : item.metadata?.invoice_id === row.id));
        const linkedPayment = linkedPayments.find(item => received(item) && paymentCents(item) === amount && item.pack_id === user.forfait);
        const excluded = topup(linkedLedger?.source) || linkedPayments.some(item => topup(item.metadata?.source));
        const operation = row.admin_operation_id ? operations.find(item => item.id === row.admin_operation_id && item.applied && item.invoice_id === row.id && norm(item.user_email) === norm(user.email)) : null;
        let proof = null;
        if (operation) {
            const receipt = payments.find(item => item.id === operation.payment_id && received(item) && norm(item.user_email) === norm(user.email)
                && item.metadata?.operation_id === operation.id && item.metadata?.invoice_id === row.id && item.pack_id === user.forfait
                && item.payment_id === (operation.payment_method==='stripe_checkout'?'stripe:':'cash:') + operation.id && item.payment_method === operation.payment_method
                && row.payment_method === operation.payment_method && (['cash', 'cheque', 'virement'].includes(operation.payment_method)
                    || (operation.payment_method==='stripe_checkout'&&studentChanges.some(change=>change.id===operation.id&&change.user_email===norm(user.email)&&change.status==='active'&&change.payment_reference===operation.payment_reference&&change.amount_cents===operation.paid_cents)))
                && String(operation.payment_reference || '').trim() !== '' && item.metadata?.receipt === operation.payment_reference);
            const total = Number(operation.quote?.total_cents), prior = Number(operation.quote?.prior_paid_cents), paid = Number(operation.paid_cents);
            const credit = Number(operation.quote?.credit_issued_cents || 0);
            const issuedEntry = credit > 0 ? creditEntries.find(item => item.entry_kind === 'issued' && item.source_operation_id === operation.id
                && norm(item.user_email) === norm(user.email) && item.amount_cents === credit) : null;
            if (receipt && Number.isSafeInteger(total) && total > 0 && Number.isSafeInteger(prior) && prior >= 0 && Number.isSafeInteger(paid) && paid >= 0
                && Number.isSafeInteger(credit) && credit >= 0 && (!credit || issuedEntry) && Number(row.credit_issued_cents || 0) === credit
                && total === prior + paid - credit && amount === paid && paymentCents(receipt) === paid && Number(row.pack_total_cents) === total
                && operation.quote?.new_pack === user.forfait) {
                proof = { basis: 'admin_operation', key: 'admin:' + operation.id, invoice_id: row.id, operation_id: operation.id,
                    payment_id: receipt.id, amount_cents: total, receipt_cents: paid, prior_paid_cents: prior,
                    ...(issuedEntry ? { credit_entry_id: issuedEntry.id, credit_issued_cents: credit } : {}) };
            }
        } else if (!excluded && amount != null && (row.pack_total_cents == null || Number(row.pack_total_cents) === amount)) {
            const ledgerMatches = linkedLedger && cents(linkedLedger.amount) === amount;
            const invalidPayment = linkedPayments.some(item => !received(item) || paymentCents(item) !== amount || item.pack_id !== user.forfait);
            if (!invalidPayment && (!linkedLedger || ledgerMatches) && (ledgerMatches || linkedPayment)) {
                const providerReference = reference || String(linkedPayment.payment_id || linkedPayment.id);
                proof = { basis: ledgerMatches ? 'payment_ledger' : 'payment_record', key: 'payment:' + providerReference,
                    invoice_id: row.id, payment_reference: providerReference, amount_cents: amount,
                    invoice_payment_reference: reference || null, payment_link: reference ? 'reference' : 'invoice_metadata',
                    ...(linkedLedger ? { ledger_id: linkedLedger.id, ledger_source: linkedLedger.source } : {}),
                    ...(linkedPayment ? { payment_id: linkedPayment.id, payment_status: linkedPayment.payment_status } : {}) };
            }
        }
        const duplicate = proof ? sourceKeys.has(proof.key) : false;
        if (proof && !duplicate) { sourceKeys.add(proof.key); paymentSourceSnapshot.push(proof); }
        return { ...row, payment_evidence_required: !proof, payment_duplicate: duplicate, excluded_from_prior_payment: excluded,
            payment_source_key: proof?.key || null, verified_paid_cents: proof?.amount_cents ?? null,
            // An uncorroborated document never establishes an old receipt, even when its label says "paid".
            catalog_generated_document: needsPaymentEvidence(row) };
    });
    const invoiceBase = sources.find(row => !superseded.has(row.id) && !row.excluded_from_prior_payment && positiveInteger(row.pack_total_courses));
    const currentOperation = operations.findLast(operation => operation.applied && operation.quote?.new_pack === user.forfait
        && norm(operation.user_email) === norm(user.email)
        && (user.pack_amendment_id ? operation.id === user.pack_amendment_id : operation.quote.mode === 'renewal'
            && Boolean(user.active_lesson_contract_id) && operation.contract_id === user.active_lesson_contract_id));
    const operationVolume = currentOperation?.quote?.admin_course_override ? Number(currentOperation.quote.courses) : null;
    const provenOperationVolume = positiveInteger(operationVolume) ? operationVolume : null;
    const current = getPack(user.forfait) || PACKS[String(user.forfait || '').trim()];
    const recordedPurchase = normalizeContractPurchaseSnapshot(purchaseSnapshot);
    const hasUnprovenCustomizedBase = !currentOperation && !user.pack_amendment_id && !contractResult.data?.pack_order_id
        && recordedPurchase.pack_id === user.forfait && positiveInteger(recordedPurchase.hours_purchased)
        && recordedPurchase.hours_purchased !== Number(current?.courses);
    const catalogBase = current && positiveInteger(current.courses) && !hasUnprovenCustomizedBase ? Number(current.courses) : null;
    const baseCourses = provenOperationVolume ?? (invoiceBase ? Number(invoiceBase.pack_total_courses) : catalogBase);
    const baseCoursesKnown = baseCourses !== null;
    const baseCoursesSource = provenOperationVolume !== null ? 'admin_operation' : invoiceBase ? 'invoice' : catalogBase !== null ? 'catalog' : null;
    const applicableSources = sources.filter(row => !row.excluded_from_prior_payment);
    const priorPaymentKnown = applicableSources.length > 0 && applicableSources.every(row => !row.payment_evidence_required);
    const verifiedPreviousPaidCents = paymentSourceSnapshot.reduce((sum, item) => sum + item.amount_cents, 0);
    const previousPaidCents = priorPaymentKnown ? verifiedPreviousPaidCents : null;
    const offers = [...new Set([...Object.keys(PACKS).filter(id => id.startsWith('tarif-')),
        ...Object.entries(TARIF_PACK_PRICES_CENTS).flatMap(([base, prices]) => Object.keys(prices).map(count => `tarif-${base}-${count}`))])]
        .map(getPack).filter(pack => pack && pack.courses > 0 && pack.transmission !== 'none' && (!isExpressPack(pack.id) || isExpressEligible(user)));
    return { user, state, mode, invoices, sources, baseCourses, baseCoursesKnown, baseCoursesSource,
        baseCoursesInvoiceId: invoiceBase?.id || null, previousPaidCents, priorPaymentKnown, verifiedPreviousPaidCents, paymentSourceSnapshot, offers,
        overdrawn_seconds: overdrawnSeconds,
        profileMetadataBefore: legacyProfile.required ? snapshot(storedUser, usage) : null };
}
function packTier(id) {
    return String(id || '').match(/^tarif-(chill|premium|accelere)(?:-auto)?-\d+$/)?.[1]
        || ({ 'boite-auto': 'chill', '20h': 'chill', chill: 'chill', zen: 'chill', accelere: 'accelere' })[id] || null;
}
function availableOffers(context) {
    if (context.mode === 'renewal') return context.offers;
    return context.offers.filter(pack => pack.id !== context.user.forfait);
}
function proposal(context, input) {
    const { user, state, mode, sources } = context;
    const catalogPack = context.offers.find(row => row.id === input.new_pack);
    if (!catalogPack) fail('INVALID_PACK');
    if (!UUID.test(input.request_id || '')) fail('INVALID_REQUEST_ID');
    const custom = Object.hasOwn(input, 'custom_course_count') || Object.hasOwn(input, 'keep_catalog_price_confirmed');
    if (custom && (!CUSTOM_COURSE_PACK.test(catalogPack.id) || Number(state.lesson_unit_minutes) !== 45 || context.profileMetadataBefore)) {
        fail('CUSTOM_COURSE_VOLUME_UNAVAILABLE');
    }
    if (custom && (!Number.isSafeInteger(input.custom_course_count) || input.custom_course_count < 1 || input.custom_course_count > 40)) {
        fail('INVALID_CUSTOM_COURSE_COUNT');
    }
    if (custom && input.keep_catalog_price_confirmed !== true) fail('CATALOG_PRICE_CONFIRMATION_REQUIRED');
    const pack = custom ? { ...catalogPack, courses: input.custom_course_count,
        label: catalogPack.label.replace(/\s*[-·]?\s*\d+\s*cours\b/gi, '').trim() +
            ' · ' + input.custom_course_count + ' cours (volume ajusté en agence)' } : catalogPack;
    if (mode === 'amendment' && user.forfait === pack.id && !custom) fail('PACK_UNCHANGED');
    if (['legacy_reconciliation', 'profile_metadata_before', 'agreed_total_cents', 'agreed_price_confirmed', 'agreed_price_evidence', 'prior_payment_evidence', 'prior_invoice_ids', 'admin_course_override'].some(key => Object.hasOwn(input, key))) fail('UNSUPPORTED_PACK_CHANGE_INPUT');
    const unit = mode === 'renewal' ? 45 : state.lesson_unit_minutes;
    if (![45, 120].includes(unit)) fail('LESSON_FORMAT_REQUIRED');
    const secondsPerUnit = unit === 45 ? 2700 : 3600;
    if (state.invalid || ![state.hours_goal, state.hours_completed_initial, state.used].every(value => Number.isFinite(value) && value >= 0)) fail('CONTRACT_BALANCE_MISMATCH');
    let baseCourses = context.baseCourses;
    let baseCoursesSource = mode === 'renewal' ? 'not_required' : context.baseCoursesSource || 'catalog';
    let baseCoursesEvidence = null;
    const baseInputKeys = ['previous_base_courses', 'previous_base_courses_confirmed', 'previous_base_courses_evidence'];
    if (mode === 'amendment') {
        const baseKnown = context.baseCoursesKnown !== false && positiveInteger(baseCourses);
        if (baseKnown) {
            if (baseInputKeys.some(key => Object.hasOwn(input, key))) fail('UNSUPPORTED_PACK_CHANGE_INPUT');
            baseCourses = Number(baseCourses);
        } else {
            const evidence = typeof input.previous_base_courses_evidence === 'string' ? input.previous_base_courses_evidence.trim() : '';
            if (!Number.isSafeInteger(input.previous_base_courses) || !positiveInteger(input.previous_base_courses) || input.previous_base_courses_confirmed !== true
                || evidence.length < 30 || evidence.length > 1000) fail('PACK_VOLUME_REQUIRES_REVIEW');
            baseCourses = Number(input.previous_base_courses);
            baseCoursesSource = 'admin_confirmed';
            baseCoursesEvidence = evidence;
        }
        if (user.forfait === pack.id && pack.courses === baseCourses) fail('PACK_UNCHANGED');
    }
    // Replace only the pack's base volume; preserve purchased extras and all recorded usage.
    // A legacy hourly contract remains hourly: each new catalog course represents 45 minutes.
    const goal = mode === 'renewal' ? pack.courses
        : state.hours_goal + (pack.courses - baseCourses) * 2700 / secondsPerUnit;
    const includedSeconds = Math.round(goal * secondsPerUnit);
    const remainingSeconds = includedSeconds - (mode === 'renewal' ? 0 : Math.round(state.used * secondsPerUnit) + Math.round(state.hours_completed_initial * secondsPerUnit));
    if (remainingSeconds < 0) fail('PACK_TOO_SMALL');
    if (state.invalid || !Number.isSafeInteger(remainingSeconds) || !Number.isSafeInteger(includedSeconds)) fail('CONTRACT_BALANCE_MISMATCH');
    const known = mode === 'amendment' && context.priorPaymentKnown === true;
    const prior = mode === 'renewal' ? 0 : known ? context.previousPaidCents : Number(input.prior_paid_cents);
    if (!Number.isSafeInteger(prior) || prior < 0 || prior > 2147483647 || (!known && mode === 'amendment' && (input.prior_paid_cents == null || String(input.prior_paid_cents).trim() === ''))) fail('INVALID_PRIOR_PAYMENT');
    if (known && input.prior_paid_cents != null && Number(input.prior_paid_cents) !== prior) fail('PRIOR_PAYMENT_MISMATCH');
    if (!known && mode === 'amendment' && input.prior_payment_declared !== true) fail('PRIOR_PAYMENT_DECLARATION_REQUIRED');
    const price = Math.round(pack.price * 100);
    if (!Number.isSafeInteger(price) || price <= 0 || price > 2147483647) fail('INVALID_PACK');
    const proofs = mode === 'amendment' ? context.paymentSourceSnapshot || [] : [];
    const archivedSources = mode === 'amendment' ? sources.filter(row => !row.excluded_from_prior_payment) : [];
    const ids = [...new Set(proofs.map(row => row.invoice_id))];
    if (known && (!proofs.length || proofs.reduce((sum, row) => sum + row.amount_cents, 0) !== prior)) fail('PRIOR_PAYMENT_MISMATCH');
    if (!known && proofs.reduce((sum, row) => sum + row.amount_cents, 0) > prior) fail('PRIOR_PAYMENT_MISMATCH');
    const difference = price - prior;
    const label = mode === 'amendment' && unit === 120
        ? String(pack.label || pack.id).replace(/\s*[-·]?\s*\d+\s*cours\b/gi, '').trim() + ' — ' + goal + ' heures' : pack.label;
    return { version: '20261007-auto-balance', balance_policy: 'admin-flexible-v2', credit_policy: 'account-driving-credit-v1',
        request_id: input.request_id.toLowerCase(), email: norm(user.email), mode, expected: state,
        ...(context.profileMetadataBefore ? { profile_metadata_before: context.profileMetadataBefore } : {}),
        ...(custom ? { admin_course_override: { course_count: pack.courses, catalog_course_count: catalogPack.courses,
            kept_catalog_price: true } } : {}),
        new_pack: pack.id, pack_label: label, courses: pack.courses, new_goal: goal, new_lesson_unit_minutes: unit, transmission: pack.transmission,
        base_courses_before: baseCourses,
        previous_base_courses_source: baseCoursesSource, previous_base_courses_evidence: baseCoursesEvidence,
        previous_base_courses_confirmed: baseCoursesSource === 'admin_confirmed',
        previous_base_courses_invoice_id: mode === 'amendment' && baseCoursesSource === 'invoice' ? context.baseCoursesInvoiceId || null : null,
        balance: { remaining_seconds: remainingSeconds, remaining_course_count: unit === 45 ? remainingSeconds / 2700 : null,
            included_course_count: unit === 45 ? goal : null, included_seconds: includedSeconds },
        catalog_total_cents: price, total_cents: price, prior_paid_cents: prior, difference_cents: difference,
        amount_due_cents: Math.max(0, difference), credit_issued_cents: Math.max(0, -difference),
        prior_payment_source: mode === 'renewal' ? 'none' : known ? 'verified' : 'admin_declared',
        prior_payment_declared: mode === 'amendment' && !known,
        prior_invoice_ids: ids, verified_payment_source_snapshot: proofs,
        supersedes_invoice_ids: archivedSources.map(row => row.id),
        invoice_snapshot: archivedSources.map(row => ({ id: row.id, amount: Number(row.amount), pack_total_cents: row.pack_total_cents || null })) };
}
function key() {
    const secret = (getEnv('SUPABASE_JWT_SECRET') || getEnv('APP_SESSION_SECRET'));
    if (secret.length < 32) fail('QUOTE_SIGNING_UNAVAILABLE');
    return secret;
}
function signQuote(value, actor, now = Date.now()) {
    const data = Buffer.from(JSON.stringify({ ...value, actor: norm(actor), expires_at: now + 15 * 60000 })).toString('base64url');
    return `${data}.${crypto.createHmac('sha256', key()).update('admin-pack-change-v1:' + data).digest('base64url')}`;
}
function verifyQuote(token, actor, now = Date.now()) {
    const [data, signature, extra] = String(token || '').split('.');
    if (!data || !signature || extra) fail('INVALID_QUOTE');
    const expected = crypto.createHmac('sha256', key()).update('admin-pack-change-v1:' + data).digest();
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) fail('INVALID_QUOTE');
    let quote; try { quote = JSON.parse(Buffer.from(data, 'base64url').toString()); } catch (_) { fail('INVALID_QUOTE'); }
    if (quote.actor !== norm(actor) || !Number.isFinite(quote.expires_at) || quote.expires_at <= now) fail('QUOTE_EXPIRED');
    return quote;
}
module.exports = { loadContext, proposal, signQuote, verifyQuote, snapshot, availableOffers, CUSTOM_COURSE_PACK };

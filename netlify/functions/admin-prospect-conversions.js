const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { isRegistrationNotification } = require('./_lib/analytics-pack-reconciliation');
const { normalizeLeadPhone } = require('./_lib/lead-phone');
const { buildPackPurchases } = require('./_lib/analytics-pack-purchases');
const { RECEIPT_FIELDS, INVOICE_FIELDS, loadPackPurchaseBase, completePackPurchaseContext } = require('./_lib/analytics-pack-purchase-data');

const REGISTRATION_STATUSES = ['approved', 'accepted', 'confirmed'];
const PROSPECT_SUBJECTS = ['inscription', 'tarifs', 'planning', 'cpf', 'financement', 'autre'];
const PARTNER_SOURCES = ['pagesjaunes', 'permifast', 'insurance_partner'];
const PARIS_MONTH = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit'
});

function emailKey(value) {
    const email = String(value ?? '').trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !email.endsWith('.local') ? email : '';
}

function isProspectRequest(row) {
    if (!PROSPECT_SUBJECTS.includes(row.sujet)) return false;
    const message = String(row.message ?? '');
    return !message.startsWith("Demande de rappel conseiller depuis l'espace élève.")
        && !message.startsWith('EXAM_REQUEST::')
        && !message.includes('[EMMA_REQUEST:');
}

function recordFirst(index, key, date, source, contact, requestSource) {
    if (!key || !Number.isFinite(date)) return;
    const previous = index.get(key);
    const first = !previous || date < previous.date ? { ...previous, date, source, contact } : previous;
    if (requestSource) (first.requestSources ??= new Set()).add(requestSource);
    if (first !== previous) index.set(key, first);
}

function buildProspectCohort({ contacts, quotes, phoneOffers, registrations, year, now, includeDetails }) {
    const newRegistrations = registrations.filter(isRegistrationNotification);
    const emailsByPhone = new Map();
    const prospectContacts = contacts.filter(isProspectRequest);
    for (const [address, telephone] of [
        ...prospectContacts.map(row => [row.email, row.telephone]),
        ...quotes.map(row => [row.email, row.telephone]),
        ...newRegistrations.filter(row => Date.parse(row.created_at) <= now.getTime())
            .map(row => [row.user_email, row.user_telephone])
    ]) {
        const phone = normalizeLeadPhone(telephone), email = emailKey(address);
        if (!phone || !email) continue;
        if (!emailsByPhone.has(phone)) emailsByPhone.set(phone, new Set());
        emailsByPhone.get(phone).add(email);
    }
    const partnerKey = row => {
        const email = emailKey(row.email), phone = normalizeLeadPhone(row.telephone);
        if (email || !phone) return email;
        const candidates = emailsByPhone.get(phone);
        if (candidates?.size > 1) return `request:${row.lead_source}:${row.lead_source_ref ?? row.id}`;
        return candidates?.size === 1 ? [...candidates][0] : `phone:${phone}`;
    };
    const firstContacts = new Map();
    const addRequest = (key, date, source, contact, requestSource) => {
        recordFirst(firstContacts, key, date, source, contact, includeDetails ? requestSource : undefined);
    };
    for (const row of prospectContacts) {
        if (PARTNER_SOURCES.includes(row.lead_source)) {
            addRequest(partnerKey(row), Date.parse(row.created_at), row.lead_source, row, row.lead_source);
        } else {
            const requestSource = String(row.message ?? '').startsWith('Demande de rappel conseiller') ? 'callback' : 'contact';
            addRequest(emailKey(row.email), Date.parse(row.created_at), 'site', row, requestSource);
        }
    }
    for (const row of quotes) addRequest(emailKey(row.email), Date.parse(row.created_at), 'site', row, 'quote');
    for (const row of phoneOffers) addRequest(emailKey(row.email), Date.parse(row.first_contact_at), 'telephone', row, 'telephone');

    const firstRegistrations = new Map();
    for (const row of newRegistrations) {
        const submittedAt = Date.parse(row.created_at);
        const reviewedAt = Date.parse(row.reviewed_at);
        const registeredAt = Number.isFinite(reviewedAt) ? Math.max(submittedAt, reviewedAt) : submittedAt;
        if (registeredAt <= now.getTime()) recordFirst(firstRegistrations, emailKey(row.user_email), registeredAt);
    }

    const cohort = [];
    for (const [key, { date: firstContactAt, source, contact, requestSources }] of firstContacts) {
        if (firstContactAt > now.getTime()) continue;
        const firstRegistrationAt = firstRegistrations.get(key)?.date;
        if (firstRegistrationAt !== undefined && firstRegistrationAt <= firstContactAt) continue;

        const parts = PARIS_MONTH.formatToParts(new Date(firstContactAt));
        if (parts.find(part => part.type === 'year').value !== year) continue;
        const month = year + '-' + parts.find(part => part.type === 'month').value;
        cohort.push({ key, firstContactAt, source, contact, requestSources, month, converted: firstRegistrationAt !== undefined });
    }
    return cohort;
}

function buildConversionMonths(cohort, now, purchases = null) {
    const months = new Map();
    const purchasesByEmail = new Map();
    for (const purchase of purchases ?? []) {
        const key = emailKey(purchase.fulfillment?.email);
        const date = Date.parse(purchase.purchased_at);
        if (!key || !Number.isFinite(date) || purchase.evidence === 'approved_registration') continue;
        if (!purchasesByEmail.has(key)) purchasesByEmail.set(key, []);
        purchasesByEmail.get(key).push(date);
    }
    for (const { key, firstContactAt, source, month, converted } of cohort) {
        if (!months.has(month)) months.set(month, { month, prospects: 0, converted: 0, sources: {} });
        const totals = months.get(month);
        const channel = totals.sources[source] ??= { prospects: 0, converted: 0, buyers: purchases ? 0 : null };
        totals.prospects++;
        channel.prospects++;
        if (converted) {
            totals.converted++;
            channel.converted++;
        }
        if (purchasesByEmail.get(key)?.some(date => date >= firstContactAt && date <= now.getTime())) channel.buyers++;
        if (PARTNER_SOURCES.includes(source)) {
            totals.partners ??= {};
            totals.partners[source] = channel;
        }
    }
    return [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
}

const cleanDetail = value => typeof value === 'string' ? value.trim() : '';

function contactIdentity(row) {
    const fields = [emailKey(row.email), cleanDetail(row.prenom), cleanDetail(row.nom)];
    return fields.every(Boolean) ? JSON.stringify(fields.map(value => value.toLowerCase().normalize('NFC'))) : '';
}

function readUnconvertedDetails(cohort, month, contacts, quotes) {
    const phonesByIdentity = new Map();
    for (const row of [...contacts.filter(isProspectRequest), ...quotes]) {
        const identity = contactIdentity(row);
        const phone = normalizeLeadPhone(row.telephone);
        if (!identity || !phone) continue;
        if (!phonesByIdentity.has(identity)) phonesByIdentity.set(identity, new Set());
        phonesByIdentity.get(identity).add(phone);
    }
    return cohort.filter(prospect => prospect.month === month && !prospect.converted)
        .sort((a, b) => b.firstContactAt - a.firstContactAt)
        .map(({ key, contact, firstContactAt, requestSources }) => {
            const email = emailKey(contact.email);
            const matchedEmail = key.startsWith('phone:') || key.startsWith('request:') ? '' : key;
            // Fill in contact details only when the same full name, email and phone support the match.
            const knownPhones = phonesByIdentity.get(contactIdentity({ ...contact, email: email || matchedEmail }));
            const matchConfirmed = knownPhones?.size === 1 && knownPhones.has(normalizeLeadPhone(contact.telephone));
            return {
                lastName: cleanDetail(contact.nom),
                firstName: cleanDetail(contact.prenom),
                phone: cleanDetail(contact.telephone) || (knownPhones?.size === 1 ? [...knownPhones][0] : ''),
                email: email || (matchConfirmed ? matchedEmail : ''),
                firstContactAt: new Date(firstContactAt).toISOString(),
                sources: [...requestSources]
            };
        });
}

async function fetchAll(buildQuery) {
    const pageSize = 1000;
    const rows = [];
    for (let from = 0; from < 50000; from += pageSize) {
        const { data, error } = await buildQuery().order('id').range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...data);
        if (data.length < pageSize) return rows;
    }
    throw Error('PROSPECT_CONVERSION_DATA_LIMIT');
}

async function loadPhoneOffers(db, contactsEnd, includeDetails) {
    try {
        const selection = 'email,first_contact_at' + (includeDetails ? ',nom,prenom' : '');
        return await fetchAll(() => db.from('prospect_offer_emails').select(selection)
            .eq('source', 'admin').lt('first_contact_at', contactsEnd));
    } catch (error) {
        const detail = [error.message, error.details].join(' ');
        // The historical site can still report website contacts before the offer queue is installed.
        if (['42P01', 'PGRST205'].includes(error.code) && /\bprospect_offer_emails\b/.test(detail)) return null;
        throw error;
    }
}

async function loadContactRequests(db, contactsEnd, includeDetails) {
    const selection = 'id,email,telephone,created_at,sujet,message' + (includeDetails ? ',nom,prenom' : '');
    const load = fields => fetchAll(() => db.from('contact_requests').select(fields)
        .in('sujet', PROSPECT_SUBJECTS).lt('created_at', contactsEnd));
    try {
        return { rows: await load(selection + ',lead_source,lead_source_ref'), includesPartnerImports: true };
    } catch (error) {
        if (['42703', 'PGRST204'].includes(error.code) && /\blead_source(?:_ref)?\b/.test(error.message || '')) {
            return { rows: await load(selection), includesPartnerImports: false };
        }
        throw error;
    }
}

async function loadProspectPurchases(db, year, now) {
    const start = new Date(`${year}-01-01T00:00:00+01:00`).toISOString();
    const end = now.toISOString();
    if (start >= end) return [];
    const fields = 'id,created_at,user_email,pack,status,hours_purchased,amount_paid,payment_method,stripe_payment_intent_id,transmission_type,lesson_unit_minutes';
    const [notifications, receipts, invoices, base] = await Promise.all([
        fetchAll(() => db.from('inscription_notifications').select(fields).gte('created_at', start).lt('created_at', end)),
        fetchAll(() => db.from('payments').select(RECEIPT_FIELDS).gte('created_at', start).lt('created_at', end)),
        fetchAll(() => db.from('invoices').select(INVOICE_FIELDS).gte('payment_date', start).lt('payment_date', end)),
        loadPackPurchaseBase(db, fetchAll, start, end)
    ]);
    const context = await completePackPurchaseContext(db, fetchAll, base, { notifications, receipts, invoices });
    return buildPackPurchases({
        ...context, notifications, receipts, invoices, start, end, includeFulfillment: true, includeRevenue: true
    }).purchases;
}

function createHandler({ verify = verifySession, active = assertSessionActive, getDb = getSupabaseAdmin,
    now = () => new Date() } = {}) {
    return async event => {
        const options = handleOptions(event);
        if (options) return options;
        if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        try {
            const session = verify(getBearerToken(event), ['admin']);
            const db = getDb();
            await active(session, db);
            const { year, detailsMonth } = event.queryStringParameters ?? {};
            if (typeof year !== 'string' || !/^20\d{2}$/.test(year)) {
                return response(400, { ok: false, error: 'INVALID_YEAR' });
            }
            const includeDetails = detailsMonth !== undefined;
            if (includeDetails && (typeof detailsMonth !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(detailsMonth)
                || !detailsMonth.startsWith(year + '-'))) {
                return response(400, { ok: false, error: 'INVALID_MONTH' });
            }
            const asOf = now();
            const parisYearEnd = new Date((Number(year) + 1) + '-01-01T00:00:00+01:00');
            const contactsEnd = new Date(Math.min(parisYearEnd.getTime(), asOf.getTime())).toISOString();
            const quoteSelection = 'email,telephone,created_at' + (includeDetails ? ',nom,prenom' : '');
            // Retain earlier contacts for deduplication and later registrations for delayed conversions.
            const [{ rows: contacts, includesPartnerImports }, quotes, phoneOffers, registrations] = await Promise.all([
                loadContactRequests(db, contactsEnd, includeDetails),
                fetchAll(() => db.from('demandes_devis').select(quoteSelection).lt('created_at', contactsEnd)),
                loadPhoneOffers(db, contactsEnd, includeDetails),
                fetchAll(() => db.from('inscription_notifications').select('user_email,user_telephone,created_at,reviewed_at,status,pack')
                    .in('status', REGISTRATION_STATUSES).lt('created_at', asOf.toISOString()))
            ]);
            const cohort = buildProspectCohort({ contacts, quotes, phoneOffers: phoneOffers ?? [], registrations,
                year, now: asOf, includeDetails });
            if (includeDetails) {
                return response(200, { ok: true, month: detailsMonth,
                    unconverted: readUnconvertedDetails(cohort, detailsMonth, contacts, quotes) });
            }
            let purchases = null;
            if (cohort.length) {
                try {
                    purchases = await loadProspectPurchases(db, year, asOf);
                } catch (error) {
                    console.error('admin-prospect-conversions purchases:', error.code || 'LOAD_FAILED');
                }
            }
            return response(200, { ok: true, prospectConversions: {
                available: true, includesPhoneOffers: phoneOffers !== null, includesPartnerImports,
                months: buildConversionMonths(cohort, asOf, purchases)
            } });
        } catch (error) {
            if (['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message)) {
                return response(401, { ok: false, error: 'AUTH_REQUIRED' });
            }
            console.error('admin-prospect-conversions:', error.code || error.message);
            return response(503, { ok: false, error: 'PROSPECT_CONVERSIONS_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };

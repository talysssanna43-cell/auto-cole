const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..');
const discovery = () => require('../netlify/functions/_lib/registration-discovery');

function database(options = {}) {
    const calls = [];
    const state = { users: options.user || null, pending_registrations: options.pending || [],
        partner_organization_members: options.partnerMembers || [],
        inscription_notifications: options.notification || null, invoices: null, student_code_access: null };
    const db = {
        from(table) {
            const call = { table, operation: 'select', filters: [] };
            const chain = {};
            for (const method of ['select', 'limit', 'order', 'eq', 'ilike', 'is', 'maybeSingle', 'single', 'upsert', 'insert', 'update', 'delete']) {
                chain[method] = (...args) => {
                    if (['upsert', 'insert', 'update', 'delete'].includes(method)) {
                        call.operation = method; call.value = args[0]; call.options = args[1];
                    } else call.filters.push([method, ...args]);
                    return chain;
                };
            }
            chain.then = (resolve, reject) => {
                calls.push(call);
                const preflight = call.operation === 'select' && call.filters.some(f => f[0] === 'limit' && f[1] === 0);
                if (preflight) return Promise.resolve({ data: [], error: options.storageMissing
                    ? { code: '42703', message: 'column inscription_notifications.discovery_source does not exist' } : null }).then(resolve, reject);
                if (table === 'inscription_notifications' && call.operation === 'insert' && options.notificationRace) {
                    state[table] = { id: 'n-concurrent', status: 'approved', amount_paid: 379 };
                    return Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate payment notification' } }).then(resolve, reject);
                }
                if (table === 'inscription_notifications' && call.operation === 'update' && options.decisionCompatibilityError && Object.hasOwn(call.value, 'decision_at')) {
                    return Promise.resolve({ data: null, error: { code: '42703', message: 'decision_at does not exist' } }).then(resolve, reject);
                }
                if (call.operation === 'insert') state[table] = { id: table === 'inscription_notifications' ? 'n-created' : 'fixture-row', ...call.value };
                if (call.operation === 'upsert' && (!call.options?.ignoreDuplicates || !state[table])) state[table] = { ...call.value };
                if (call.operation === 'update' && state[table]) Object.assign(state[table], call.value);
                if (call.operation === 'delete') state[table] = null;
                return Promise.resolve({ data: state[table], error: null }).then(resolve, reject);
            };
            return chain;
        },
        async rpc(name, args) {
            calls.push({ table: 'rpc', operation: name, value: args });
            if (name === 'replace_pending_registration') {
                state.pending_registrations = args.p_registration;
                return { data: true, error: null };
            }
            if (name === 'activate_pending_registration_account') {
                if (!state.users) state.users = { id: 1, ...args.p_data };
                return { data: { state: 'activated' }, error: null };
            }
            if (name === 'create_registration_account') {
                state.inscription_notifications = { id: 'n1', status: 'pending', ...args.p_data };
                return { data: { user_id: 1, notification_id: 'n1' }, error: null };
            }
            if (name === 'decide_registration' && state.inscription_notifications) state.inscription_notifications.status = args.p_decision;
            return { data: name === 'generate_invoice_number' ? 'LOCAL-DISCOVERY-1' : { ok: true }, error: null };
        }
    };
    return { db, calls, state };
}

function endpoint(name, options = {}) {
    const fixture = database(options);
    const file = path.join(root, 'netlify/functions', name + '.js');
    const original = createRequire(file);
    const stripe = {
        paymentIntents: {
            async create(value) { fixture.calls.push({ operation: 'stripe-create', value }); return { id: 'pi_fixture', client_secret: 'fixture-only', metadata: value.metadata }; },
            async update(id, value) { fixture.calls.push({ operation: 'stripe-update', value }); },
            async retrieve(id) { fixture.calls.push({ operation: 'stripe-retrieve' }); return { id, status: 'requires_payment_method' }; },
            async cancel(id) { fixture.calls.push({ operation: 'stripe-cancel' }); }
        },
        customers: { async create(value) { fixture.calls.push({ operation: 'stripe-customer', value }); return { id: 'cus_fixture' }; }, async del() {} }
    };
    const Clock = options.now ? class extends Date {
        constructor(...args) { super(...(args.length ? args : [options.now])); }
        static now() { return new Date(options.now).getTime(); }
    } : Date;
    const context = vm.createContext({ exports: {}, Date: Clock, console: { error() {}, warn() {} }, require(id) {
        if (id === 'stripe') return function Stripe() { return stripe; };
        if (id === './_lib/auth') return {
            getSupabaseAdmin: () => fixture.db, getEnv: () => 'sk_test_fixture_not_a_key',
            hashPassword: () => 'fixture-hash', verifyPassword: () => true, getBearerToken: () => 'fixture-token',
            verifySession: () => ({ email: 'admin@example.test' }), assertSessionActive: async () => {}
        };
        // These business scenarios submit an already verified email. The proof boundary has dedicated end-to-end tests.
        if (id === './_lib/paid-registration-email') return { verifyPaidRegistrationEmail: async () => ({verifiedAt:'2030-10-20T10:00:00Z',authorization:'synthetic-mail-proof'}) };
        if (id === './_lib/registration-email-verification') return { verifyRegistrationEmail: async () => null };
        if (id === './_lib/rate-limit') return { consumeRateLimit: () => ({ allowed: true }) };
        if (id === './_lib/decision-email') return { sendDecisionEmail: async () => false };
        return original(id);
    } });
    vm.runInContext(fs.readFileSync(file, 'utf8'), context);
    return { ...fixture, async submit(body) {
        const result = await context.exports.handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify(body) });
        return { status: result.statusCode, ...JSON.parse(result.body) };
    } };
}

const student = { email: 'student@example.test', prenom: 'Test', nom: 'Local', telephone: '0600000000', password: 'FixturePass123!',
    cgvAccepted: true, cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION,
    adresse: 'Adresse locale', ville: 'Marseille', codePostal: '13006', codeObtained: 'oui', numeroNeph: '123456789012' };
const paidBody = profile => ({ source: 'registration', customerEmail: student.email, packId: 'tarif-premium-auto-5', amount: 37900,
    hours: 5, transmission: 'auto', cgvAccepted: true, cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION, registration: { ...student, contract_framework: { purpose: 'personal', payer: 'student', conclusion_mode: 'distance' }, ...profile } });
const freeBody = profile => ({ ...student, pack: 'code', ...profile });

test('a reserved partner identity is detected before Stripe payment or a public registration write', async () => {
    for (const [name, body] of [['create-payment-intent', paidBody({})], ['create-registration-request', freeBody({})]]) {
        const api = endpoint(name, { partnerMembers: [{ status: 'pending' }] });
        const result = await api.submit(body);
        assert.equal(result.status, 409);
        assert.equal(result.error, 'ACCOUNT_EXISTS');
        assert.ok(!api.calls.some(call => ['stripe-customer', 'stripe-create', 'create_registration_account'].includes(call.operation)));
    }
});

test('code-only registration records only a strict current-version choice without inventing permission for legacy forms', async () => {
    for (const value of [true, false, undefined, 'true']) {
        const api = endpoint('create-registration-request');
        const result = await api.submit(freeBody({code_customer_offer_consent: value,
            code_customer_offer_notice_version: 'code-customer-offers-v1-20261116'}));
        assert.equal(result.status, 200);
        const stored = api.state.inscription_notifications;
        assert.equal(Object.hasOwn(stored, 'code_customer_offer_consent'), typeof value === 'boolean');
        if (typeof value === 'boolean') assert.equal(stored.code_customer_offer_consent, value);
    }
    const old = endpoint('create-registration-request');
    assert.equal((await old.submit(freeBody({code_customer_offer_consent:true,
        code_customer_offer_notice_version:'obsolete'}))).status,200);
    assert.equal(Object.hasOwn(old.state.inscription_notifications,'code_customer_offer_consent'),false);
});
const adminBody = profile => ({ ...student, contract_framework: { purpose: 'personal', payer: 'student', conclusion_mode: 'agency' }, pack: 'tarif-premium-auto-5', transmission_type: 'auto', hours_completed_initial: 0, ...profile });
const professionalBody = (pack, hours, transmission, extra = {}) => ({
    ...student, pack, hours, transmission, contract_review: true,
    contract_student_details: { contract_framework: { purpose: 'professional', payer: 'student', conclusion_mode: 'distance' },
        professional_purpose: { professional_need: true, project: 'Devenir technicien itinérant', permit_role: 'Me rendre chez les clients' } },
    ...extra
});

test('professional registration locks the server seasonal or ordinary price without charging a student', async () => {
    const sale = '2026-12-25T10:00:00Z';
    const normal = '2027-01-06T00:00:00+01:00';
    const cases = [
        [sale, 'tarif-accelere-20', 20, 'manual', 89900],
        [normal, 'tarif-accelere-20', 20, 'manual', 96500],
        [sale, 'tarif-accelere-auto-13', 13, 'auto', 74900],
        [normal, 'tarif-accelere-auto-13', 13, 'auto', 77500],
        [sale, 'tarif-premium-auto-5', 5, 'auto', 37900],
        [sale, 'tarif-aac-auto-13', 13, 'auto', 63900],
        [sale, 'tarif-supervisee-30', 30, 'manual', 99900],
        [sale, 'supervisee', 30, 'manual', 99900],
        [sale, 'heures-conduite', 4, 'auto', 24000]
    ];
    for (const [now, pack, hours, transmission, total] of cases) {
        const api = endpoint('create-registration-request', { now });
        const result = await api.submit(professionalBody(pack, hours, transmission, { expected_amount_cents: total, amount: 1 }));
        assert.equal(result.status, 200, pack);
        assert.equal(result.contract_review_required, true);
        assert.equal(api.state.inscription_notifications.payment_method, 'contract_review');
        assert.equal(api.state.inscription_notifications.hours_purchased, 0);
        assert.deepEqual(api.state.inscription_notifications.contract_purchase_snapshot, {
            pack_id: pack, hours_purchased: hours, lesson_unit_minutes: 45, transmission_type: transmission,
            base_amount_cents: total, total_due_cents: total, installment_fee_cents: 0, quoted_at: new Date(now).toISOString()
        });
        assert.equal(api.calls.some(call => call.operation.startsWith('stripe')), false);
    }
});

test('all fixed-size licence B catalog variants except Express support the deferred professional payment route', async () => {
    const { TARIF_PACK_PRICES_CENTS } = require('../netlify/functions/_lib/catalog');
    const now = '2027-01-06T00:00:00+01:00';
    for (const [family, sizes] of Object.entries(TARIF_PACK_PRICES_CENTS)) {
        if (family.startsWith('express')) continue;
        const transmission = family.includes('-auto') ? 'auto' : 'manual';
        for (const [courses, price] of Object.entries(sizes)) {
            const pack = `tarif-${family}-${courses}`;
            const api = endpoint('create-registration-request', { now });
            const result = await api.submit(professionalBody(pack, Number(courses), transmission, { expected_amount_cents: price }));
            assert.equal(result.status, 200, pack);
            assert.equal(api.state.inscription_notifications.contract_purchase_snapshot.total_due_cents, price, pack);
            assert.equal(api.state.inscription_notifications.contract_purchase_snapshot.hours_purchased, Number(courses), pack);
        }
    }
});

test('professional registration asks for reconfirmation when an offer expires before submission', async () => {
    const api = endpoint('create-registration-request', { now: '2027-01-06T00:00:00+01:00' });
    const body = professionalBody('tarif-accelere-20', 20, 'manual', { expected_amount_cents: 89900 });
    const changed = await api.submit(body);
    assert.equal(changed.status, 409);
    assert.equal(changed.error, 'REGISTRATION_PRICE_CHANGED');
    assert.equal(changed.amount_cents, 96500);
    assert.deepEqual(api.calls, []);
    const confirmed = await api.submit({ ...body, expected_amount_cents: changed.amount_cents });
    assert.equal(confirmed.status, 200);
    assert.equal(api.state.inscription_notifications.contract_purchase_snapshot.total_due_cents, 96500);
});

test('professional registration rejects a pack volume mismatch, a block too short, or dated Express before account creation', async () => {
    const cases = [
        [professionalBody('tarif-aac-20', 30, 'manual'), 400, 'INVALID_PACK'],
        [professionalBody('tarif-accelere-auto-13', 13, 'manual'), 400, 'INVALID_PACK'],
        [professionalBody('heures-conduite', 3, 'manual'), 400, 'CONTRACT_PAYMENT_SCHEDULE_UNAVAILABLE'],
        [professionalBody('tarif-express-5', 5, 'manual'), 409, 'EXPRESS_PROFESSIONAL_REVIEW_REQUIRED']
    ];
    for (const [body, status, error] of cases) {
        const api = endpoint('create-registration-request', { now: '2026-12-25T10:00:00Z' });
        const result = await api.submit(body);
        assert.equal(result.status, status, body.pack);
        assert.equal(result.error, error, body.pack);
        assert.deepEqual(api.calls, []);
    }
});

test('non-payment registration requires valid NEPH for an obtained code before persistence',async()=>{
    for(const numeroNeph of ['',null,'123','1234567890123','12345678901x']) {
        const api=endpoint('create-registration-request');
        const result=await api.submit({...student,pack:'',numeroNeph});
        assert.equal(result.status,400);assert.equal(result.error,'INVALID_NEPH');assert.equal(api.calls.length,0);
    }
    const codeOnly=endpoint('create-registration-request');
    assert.equal((await codeOnly.submit(freeBody({numeroNeph:''}))).status,200);
});

test('normalizer accepts the five sources, trims other detail, and removes stale detail for standard answers', () => {
    const { normalizeRegistrationDiscovery: normalize } = discovery();
    for (const source of ['google', 'word_of_mouth', 'social_media', 'artificial_intelligence']) {
        assert.deepEqual(normalize({ discovery_source: source, discovery_source_detail: 'stale text' }),
            { discovery_source: source, discovery_source_detail: null });
    }
    assert.deepEqual(normalize({ discovery_source: 'other', discovery_source_detail: '  Un salon  ' }),
        { discovery_source: 'other', discovery_source_detail: 'Un salon' });
    assert.deepEqual(normalize({ discovery_source: 'other', discovery_source_detail: 'x'.repeat(200) }).discovery_source_detail, 'x'.repeat(200));
    assert.deepEqual(normalize({}), {});
});

test('normalizer rejects invalid enums and incomplete/oversized other answers without truncating them', () => {
    const { normalizeRegistrationDiscovery: normalize } = discovery();
    for (const input of [
        { discovery_source: 'Google' }, { discovery_source: 'unknown' }, { discovery_source: 1 },
        { discovery_source: 'other' }, { discovery_source: 'other', discovery_source_detail: '   ' },
        { discovery_source: 'other', discovery_source_detail: 'x'.repeat(201) },
        { discovery_source: 'other', discovery_source_detail: { text: 'Un salon' } },
        { discovery_source_detail: 'Un salon' }
    ]) assert.throws(() => normalize(input), /REGISTRATION_DISCOVERY_INVALID/, JSON.stringify(input));
});

test('storage preflight makes only a zero-row read and old requests without source remain compatible', async () => {
    const { assertRegistrationDiscoveryStorage: preflight } = discovery();
    const old = database({ storageMissing: true });
    await preflight(old.db, {});
    assert.equal(old.calls.length, 0);
    const current = database();
    await preflight(current.db, { discovery_source: 'google', discovery_source_detail: null });
    assert.equal(current.calls.length, 1);
    assert.equal(current.calls[0].table, 'inscription_notifications');
    assert.equal(current.calls[0].operation, 'select');
    assert.ok(current.calls[0].filters.some(f => f[0] === 'limit' && f[1] === 0));
    assert.match(current.calls[0].filters.find(f => f[0] === 'select')[1], /discovery_source/);
    const missing = database({ storageMissing: true });
    await assert.rejects(preflight(missing.db, { discovery_source: 'google' }), /REGISTRATION_DISCOVERY_NOT_INSTALLED/);
});

test('paid registration preserves the source in pending JSON before finalization and keeps the catalog amount', async () => {
    const f = endpoint('create-payment-intent');
    const result = await f.submit(paidBody({ discovery_source: 'other', discovery_source_detail: '  Un événement local  ' }));
    assert.equal(result.status, 200);
    const pending = f.calls.find(call => call.table === 'rpc' && call.operation === 'replace_pending_registration').value.p_registration;
    assert.equal(pending.profile.discovery_source, 'other');
    assert.equal(pending.profile.discovery_source_detail, 'Un événement local');
    assert.equal(pending.hours_purchased, 5);
    assert.equal(pending.amount, 379);
    assert.equal(f.calls.find(call => call.operation === 'stripe-create').value.amount, 37900);
    const preflightIndex = f.calls.findIndex(call => call.filters?.some(filter => filter[0] === 'limit' && filter[1] === 0));
    assert.ok(preflightIndex >= 0 && preflightIndex < f.calls.findIndex(call => call.operation === 'stripe-create'));
});

test('all registration endpoints reject malformed source before any writes or Stripe operation', async () => {
    for (const [name, body] of [['create-payment-intent', paidBody], ['create-registration-request', freeBody], ['admin-create-registration', adminBody]]) {
        const f = endpoint(name);
        const result = await f.submit(body({ discovery_source: 'other', discovery_source_detail: '' }));
        assert.equal(result.status, 400, name);
        assert.equal(result.error, 'REGISTRATION_DISCOVERY_INVALID', name);
        assert.equal(f.calls.some(call => !call.table || call.table === 'rpc' || ['insert', 'update', 'upsert', 'delete'].includes(call.operation)), false, name);
    }
});

test('missing discovery columns block a new answered registration before any account, Stripe or notification write', async () => {
    for (const [name, body] of [['create-payment-intent', paidBody], ['create-registration-request', freeBody], ['admin-create-registration', adminBody]]) {
        const f = endpoint(name, { storageMissing: true });
        const result = await f.submit(body({ discovery_source: 'google' }));
        assert.equal(result.status, 503, name);
        assert.equal(result.error, 'REGISTRATION_DISCOVERY_NOT_INSTALLED', name);
        assert.equal(f.calls.some(call => !call.table || call.table === 'rpc' || ['insert', 'update', 'upsert', 'delete'].includes(call.operation)), false, name);
    }
});

test('free-code and admin creation store origin on their notification even with the unchanged legacy RPC', async () => {
    for (const [name, body] of [['create-registration-request', freeBody], ['admin-create-registration', adminBody]]) {
        const f = endpoint(name);
        const result = await f.submit(body({ discovery_source: 'social_media', discovery_source_detail: 'ignored stale detail' }));
        assert.equal(result.status, 200, name);
        const enrichment = f.calls.find(call => call.table === 'inscription_notifications' && call.operation === 'update');
        assert.equal(enrichment.value.discovery_source, 'social_media', name);
        assert.equal(enrichment.value.discovery_source_detail, null, name);
        assert.equal(f.state.inscription_notifications.discovery_source, 'social_media', name);
        assert.equal(f.state.inscription_notifications.status, 'approved', name);
    }
});

test('old clients without the new fields can finish paid, free-code and admin registrations before the additive migration', async () => {
    for (const [name, body] of [['create-payment-intent', paidBody], ['create-registration-request', freeBody], ['admin-create-registration', adminBody]]) {
        const f = endpoint(name, { storageMissing: true });
        const result = await f.submit(body({}));
        assert.equal(result.status, 200, name);
        assert.equal(f.calls.some(call => call.filters?.some(filter => filter[0] === 'limit' && filter[1] === 0)), false, name);
    }
});

test('paid finalization inserts origin and a replay enriches an approved notification without resetting it or the account', async () => {
    const { _test } = require('../netlify/functions/_lib/payment-processing');
    const pending = { user_email: student.email, pack: 'tarif-premium-auto-5', pack_label: 'Premium auto 5 cours', hours_purchased: 5,
        lesson_unit_minutes: 45, transmission_type: 'auto', profile: { ...student, password_hash: 'initial-hash', code_obtained: true,
            discovery_source: 'other', discovery_source_detail: '  Un événement local  ' } };
    for (const replay of [false, true]) {
        const f = database({ pending, user: replay ? { id: 1, forfait: 'tarif-premium-auto-5', hours_goal: 20, password_hash: 'later-hash',
            lesson_unit_minutes: 45, transmission_type: 'auto' } : null,
            notification: replay ? { id: 'n-existing', status: 'approved', amount_paid: 379, admin_reviewed_by: 'admin@example.test' } : null });
        await _test.ensureRegistrationAccount(f.db, { paymentReference: 'pi_fixture', amount: replay ? 1 : 379 });
        assert.equal(f.state.inscription_notifications.discovery_source, 'other');
        assert.equal(f.state.inscription_notifications.discovery_source_detail, 'Un événement local');
        assert.equal(f.state.inscription_notifications.status, 'approved');
        if (replay) {
            assert.equal(f.state.users.hours_goal, 20);
            assert.equal(f.state.users.password_hash, 'later-hash');
            assert.equal(f.state.inscription_notifications.amount_paid, 379);
            const update = f.calls.find(call => call.table === 'inscription_notifications' && call.operation === 'update');
            assert.equal(Object.hasOwn(update.value, 'status'), false);
            assert.equal(f.calls.some(call => call.operation === 'decide_registration'), false);
        }
    }
});

test('a recorded commercial yes or no survives paid finalization without being inferred from the general terms', async()=>{
    const {_test}=require('../netlify/functions/_lib/payment-processing');
    for(const choice of [true,false]){
        const permission={email_offers:choice,notice_version:'breteuil-commercial-offers-v1-20261117',recorded_at:'2026-11-17T10:00:00Z'};
        const f=database({pending:{user_email:student.email,pack:'tarif-premium-auto-5',hours_purchased:5,
            lesson_unit_minutes:45,transmission_type:'auto',profile:{...student,password_hash:'fixture',
                contract_student_details:{communication_preferences:permission}}}});
        await _test.ensureRegistrationAccount(f.db,{paymentReference:'pi_fixture',amount:379});
        assert.deepEqual(f.state.inscription_notifications.contract_student_details.communication_preferences,permission);
        assert.deepEqual(f.state.users.contract_student_details.communication_preferences,permission);
    }
});

test('a concurrent paid notification insert preserves origin on the unique-conflict retry without resetting approval', async () => {
    const { _test } = require('../netlify/functions/_lib/payment-processing');
    const f = database({ notificationRace: true, pending: { user_email: student.email, pack: 'tarif-premium-auto-5',
        hours_purchased: 5, transmission_type: 'auto', lesson_unit_minutes: 45, profile: { ...student,
            password_hash: 'fixture-hash', discovery_source: 'google' } } });
    await _test.ensureRegistrationAccount(f.db, { paymentReference: 'pi_fixture', amount: 379 });
    assert.equal(f.state.inscription_notifications.discovery_source, 'google');
    assert.equal(f.state.inscription_notifications.discovery_source_detail, null);
    assert.equal(f.state.inscription_notifications.status, 'approved');
    const retry = f.calls.find(call => call.table === 'inscription_notifications' && call.operation === 'update');
    assert.equal(Object.hasOwn(retry.value, 'status'), false);
    assert.equal(f.calls.some(call => call.operation === 'decide_registration'), false);
});

test('admin legacy decision-column retry retains the answer in the successful enrichment', async () => {
    const f = endpoint('admin-create-registration', { decisionCompatibilityError: true });
    const result = await f.submit(adminBody({ discovery_source: 'word_of_mouth' }));
    assert.equal(result.status, 200);
    const updates = f.calls.filter(call => call.table === 'inscription_notifications' && call.operation === 'update');
    assert.equal(updates.length, 2);
    assert.equal(updates[1].value.discovery_source, 'word_of_mouth');
    assert.equal(updates[1].value.discovery_source_detail, null);
    assert.equal(f.state.inscription_notifications.discovery_source, 'word_of_mouth');
});

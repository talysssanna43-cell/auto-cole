const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { assertContractRegistrationDetails, isCategoryBRegistration, isMinor, normalizeContractRegistrationDetails } = require('../netlify/functions/_lib/contract-registration-details');
const { ensureRegistrationAccount } = require('../netlify/functions/_lib/payment-processing')._test;
const { buildContractPurchaseSnapshot } = require('../netlify/functions/_lib/contract-purchase-snapshot');

const today = new Date('2030-10-20T10:00:00Z');
const student = {
    cgvAccepted: true,
    cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION,
    prenom: 'Camille', nom: 'Test', email: 'camille@example.invalid', telephone: '0612345678', password: 'fixture-only-password',
    dateNaissance: '2000-10-20', lieuNaissance: '  Marseille, France  ', adresse: '10 rue Exemple', codePostal: '13006', ville: 'Marseille', codeObtained: 'oui', numeroNeph: '123456789012'
};
const minor = { ...student, dateNaissance: '2020-10-20', parentPrenom: '  Léa  ', parentNom: 'Test',
    parentTelephone: ' 06 12 34 56 78 ', parentEmail: ' PARENT@Example.Invalid ', parentAdresseIdentique: 'on' };

function database(pending = null) {
    const calls = [], state = { pending_registrations: pending, users: null, inscription_notifications: null };
    const db = {
        from(table) {
            const call = { table, type: 'select', filters: [] };
            const q = {};
            for (const method of ['select', 'eq', 'ilike', 'is', 'limit', 'order', 'maybeSingle', 'single', 'update', 'upsert', 'insert', 'delete']) {
                q[method] = (...args) => {
                    if (['update', 'upsert', 'insert', 'delete'].includes(method)) { call.type = method; call.data = args[0]; call.options = args[1]; }
                    else call.filters.push([method, ...args]);
                    return q;
                };
            }
            q.then = (resolve, reject) => Promise.resolve().then(() => {
                calls.push(call);
                if (call.filters.some(([method, count]) => method === 'limit' && count === 0)) return { data: [], error: null };
                if (call.type === 'insert') state[table] = { id: 'row-fixture', ...call.data };
                if (call.type === 'upsert' && (!state[table] || !call.options?.ignoreDuplicates)) state[table] = { ...call.data };
                if (call.type === 'update' && state[table]) Object.assign(state[table], call.data);
                return { data: state[table] ?? (table === 'pending_registrations' ? [] : null), error: null };
            }).then(resolve, reject);
            return q;
        },
        async rpc(name, args) {
            calls.push({ table: 'rpc', name, args });
            if (name === 'activate_pending_registration_account') { if (!state.users) state.users = { ...args.p_data, password_hash: state.pending_registrations.profile.password_hash }; return { data: { state: 'activated' }, error: null }; }
            if (name === 'replace_pending_registration') { state.pending_registrations = args.p_registration; return { data: true, error: null }; }
            if (name === 'create_registration_account') {
                state.users = { id: 'user-fixture', ...args.p_data };
                state.inscription_notifications = { id: 'notification-fixture', status: 'pending' };
                return { data: { user_id: 'user-fixture', notification_id: 'notification-fixture' }, error: null };
            }
            return { data: name === 'generate_invoice_number' ? 'LOCAL-CONTRACT-FIXTURE' : { ok: true }, error: null };
        }
    };
    return { db, calls, state };
}

function endpoint(name, enabled = true, { now, role = 'admin' } = {}) {
    const fixture = database();
    const file = require.resolve('../netlify/functions/' + name);
    const native = createRequire(file);
    const exports = {};
    const stripe = { paymentIntents: {
        async create(value) { fixture.calls.push({ type: 'stripe-create', data: value }); return { id: 'pi_fixture', client_secret: 'fixture-only', metadata: value.metadata }; },
        async retrieve() { throw Error('fixture has no prior payment'); }, async cancel() {}, async update() {}
    }, customers: { async create() { return { id: 'cus_fixture' }; }, async del() {} } };
    const Clock = now ? class extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return Date.parse(now); }
    } : Date;
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), { exports, Date: Clock, console: { error() {} }, require(key) {
        if (key === 'stripe') return function Stripe() { return stripe; };
        if (key === './_lib/auth') return {
            getEnv: key => key === 'STUDENT_CONTRACT_WORKFLOW_ENABLED' ? String(enabled) : 'sk_test_isolated_fixture',
            getSupabaseAdmin: () => fixture.db, hashPassword: () => 'fixture-hash', verifyPassword: () => true,
            getBearerToken: () => 'fixture-session', verifySession: (_token, roles) => {
                if (roles && !roles.includes(role)) throw Error('FORBIDDEN');
                return { email: 'admin@example.invalid', role };
            }, assertSessionActive: async () => {}
        };
        // These business scenarios submit an already verified email. No production bypass is introduced.
        if (key === './_lib/paid-registration-email') return { verifyPaidRegistrationEmail: async () => ({verifiedAt:'2030-10-20T10:00:00Z',authorization:'synthetic-mail-proof'}) };
        if (key === './_lib/registration-email-verification') return { verifyRegistrationEmail: async () => null };
        if (key === './_lib/rate-limit') return { consumeRateLimit: () => ({ allowed: true }) };
        if (key === './_lib/checkout-rate-limit') return { checkoutRateLimit: async () => null };
        if (key === './_lib/decision-email') return { sendDecisionEmail: async () => false };
        return native(key);
    } });
    return { ...fixture, async submit(body) {
        const result = await exports.handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify(body) });
        return { status: result.statusCode, body: JSON.parse(result.body) };
    } };
}
const personalFramework = { purpose: 'personal', payer: 'student', conclusion_mode: 'distance' };

test('only an admin can register a smaller number of courses for a fixed pack; price and internal records agree', async () => {
    const body = { ...student, contract_framework: { ...personalFramework, conclusion_mode: 'agency' },
        pack: 'tarif-premium-auto-5', pack_label: 'Premium boîte automatique', transmission_type: 'auto',
        hours_purchased: 3, custom_course_count: 3, keep_catalog_price_confirmed: true, expected_amount_cents: 37900 };
    const h = endpoint('admin-create-registration');
    assert.equal((await h.submit(body)).status, 200);
    assert.equal(h.state.users.hours_purchased, 3);
    assert.equal(h.state.users.lesson_unit_minutes, 45);
    assert.equal(h.state.inscription_notifications.contract_purchase_snapshot.hours_purchased, 3);
    const invoice = h.calls.find(call => call.table === 'invoices' && call.type === 'insert').data;
    assert.equal(invoice.amount, 379);
    assert.equal(invoice.pack_total_courses, 3);
    assert.match(invoice.description, /3 cours/);

    for (const role of ['student', 'instructor', 'secretary']) {
        const denied = endpoint('admin-create-registration', true, { role });
        assert.equal((await denied.submit(body)).status, 401, role);
        assert.equal(denied.calls.length, 0);
    }

    const publicCheckout = endpoint('create-payment-intent');
    assert.equal((await publicCheckout.submit({ ...paidBody(student), hours: 3, custom_course_count: 3 })).status, 400);
    assert.equal(publicCheckout.calls.some(call => call.type === 'stripe-create'), false);
});

test('custom volume has no effect without an eligible personal pack, exact price and explicit confirmation', async () => {
    const body = { ...student, contract_framework: personalFramework, pack: 'tarif-premium-auto-5', transmission_type: 'auto',
        hours_purchased: 3, custom_course_count: 3, keep_catalog_price_confirmed: true, expected_amount_cents: 37900 };
    for (const [patch, reason] of [
        [{ custom_course_count: 3.5 }, 'INVALID_CUSTOM_COURSES'],
        [{ keep_catalog_price_confirmed: false }, 'CUSTOM_COURSES_PRICE_CONFIRMATION_REQUIRED'],
        [{ expected_amount_cents: 100 }, 'REGISTRATION_PRICE_CHANGED'],
        [{ hours_completed_initial: 4 }, 'INVALID_COMPLETED_COURSES'],
        [{ contract_framework: { ...personalFramework, purpose: 'professional' } }, 'CUSTOM_COURSES_NOT_AVAILABLE'],
        [{ pack: 'am' }, 'CUSTOM_COURSES_NOT_AVAILABLE']
    ]) {
        const h = endpoint('admin-create-registration');
        const result = await h.submit({ ...body, ...patch });
        assert.equal(result.body.error, reason);
        assert.equal(h.calls.length, 0);
    }

    const legacy = endpoint('admin-create-registration');
    assert.equal((await legacy.submit({ ...body, custom_course_count: undefined })).status, 200);
    assert.equal(legacy.state.users.hours_purchased, 5);
});

function paidBody(registration) {
    return { source: 'registration', customerEmail: student.email, packId: 'tarif-premium-auto-5', amount: 37900,
        hours: 5, transmission: 'auto', cgvAccepted: true, cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION, registration: { contract_framework: personalFramework, ...registration } };
}

test('normalization retains only legal identity, trims text and never retains passwords or health answers', () => {
    const details = normalizeContractRegistrationDetails({ ...minor, lieuNaissance: '<Marseille>  France',
        health: 'sensitive answer', permisInvalide: 'oui', documents: { id: 'private' }, unknown: 'drop me' });
    assert.deepEqual(details, { birth_place: 'Marseille France', legal_representative: {
        first_name: 'Léa', last_name: 'Test', address: '10 rue Exemple', postal_code: '13006', city: 'Marseille',
        telephone: '06 12 34 56 78', email: 'parent@example.invalid', address_same_as_student: true
    } });
    assert.doesNotMatch(JSON.stringify(details), /password|health|sensitive|permisInvalide|documents|unknown/);
    assert.deepEqual(normalizeContractRegistrationDetails({}), {});
    assert.deepEqual(normalizeContractRegistrationDetails({ birth_place: { malicious: true }, legal_representative: { email: [] } }), {});
    assert.deepEqual(normalizeContractRegistrationDetails(details), details);
});

test('a shared parent address needs explicit declaration and is never inferred from a missing address', () => {
    const noDeclaration = { ...minor, parentAdresseIdentique: undefined };
    assert.throws(() => assertContractRegistrationDetails(noDeclaration, { required: true, now: today }), error => {
        assert.ok(error.missing.includes('legal_representative.address'));
        return true;
    });
    assert.equal(assertContractRegistrationDetails(minor, { required: true, now: today }).legal_representative.address, student.adresse);
    const separate = assertContractRegistrationDetails({ ...noDeclaration, parentAdresse: '20 autre rue', parentCodePostal: '13008', parentVille: 'Marseille' }, { required: true, now: today });
    assert.equal(separate.legal_representative.address, '20 autre rue');
    assert.equal(separate.legal_representative.address_same_as_student, undefined);
});

test('legal age and parent contacts are checked without treating a provisional unknown age as adult', () => {
    assert.equal(isMinor('2012-10-21', today), true);
    assert.equal(isMinor('2012-10-20', today), false);
    assert.equal(isMinor('2030-02-30', today), null);
    assert.equal(isMinor('2012-10-20junk', today), null);
    assert.throws(() => assertContractRegistrationDetails({ ...minor, parentEmail: 'invalid', parentTelephone: '123' }, { required: true, now: today }), error => {
        assert.ok(error.missing.includes('legal_representative.email'));
        assert.ok(error.missing.includes('legal_representative.telephone'));
        return true;
    });
    for (const pack of ['code', 'code-etudiant', 'am', 'carte-evaluation', '', null]) assert.equal(isCategoryBRegistration(pack), false);
    for (const pack of ['tarif-premium-auto-5', 'aac', 'supervisee', 'heures-conduite']) assert.equal(isCategoryBRegistration(pack), true);
});

test('active B registration rejects missing contract details before Stripe or account writes', async () => {
    for (const name of ['create-payment-intent', 'admin-create-registration']) {
        const h = endpoint(name);
        const incomplete = { ...student, lieuNaissance: undefined };
        const body = name === 'create-payment-intent' ? paidBody(incomplete)
            : { ...incomplete, pack: 'tarif-premium-auto-5', transmission_type: 'auto' };
        const result = await h.submit(body);
        assert.equal(result.status, 400);
        assert.equal(result.body.error, 'CONTRACT_REGISTRATION_DETAILS_REQUIRED');
        assert.ok(result.body.missing.includes('student.birth_place'));
        assert.equal(h.calls.filter(call => call.type === 'stripe-create' || call.name === 'create_registration_account' || ['insert', 'upsert', 'update'].includes(call.type)).length, 0);
    }
});

test('paid and admin registrations preserve complete contract details without changing the catalog amount', async () => {
    const paid = endpoint('create-payment-intent');
    assert.equal((await paid.submit(paidBody(minor))).status, 200);
    assert.equal(paid.calls.find(call => call.type === 'stripe-create').data.amount, 37900);
    const pending = paid.calls.find(call => call.name === 'replace_pending_registration').args.p_registration;
    assert.equal(pending.amount, 379);
    assert.equal(pending.profile.contract_student_details.legal_representative.email, 'parent@example.invalid');
    assert.doesNotMatch(JSON.stringify(pending.profile.contract_student_details), /password/);
    const admin = endpoint('admin-create-registration');
    assert.equal((await admin.submit({ ...minor, contract_framework: { ...personalFramework, conclusion_mode: 'agency' }, pack: 'tarif-premium-auto-5', transmission_type: 'auto' })).status, 200);
    assert.equal(admin.calls.find(call => call.name === 'create_registration_account').args.p_data.contract_student_details.birth_place, 'Marseille, France');
    assert.equal(admin.calls.find(call => call.table === 'inscription_notifications' && call.type === 'update').data.contract_student_details.legal_representative.address, student.adresse);
});

test('code-only, pack-later and inactive legacy registrations do not require B contract fields', async () => {
    const oldStudent = { ...student, lieuNaissance: undefined };
    for (const pack of ['code', null]) {
        const h = endpoint('create-registration-request');
        assert.equal((await h.submit({ ...oldStudent, pack })).status, 200);
        assert.deepEqual(h.calls.find(call => call.name === 'create_registration_account').args.p_data.contract_student_details, {});
    }
    const legacy = endpoint('create-payment-intent', false);
    assert.equal((await legacy.submit(paidBody(oldStudent))).status, 200);
});

test('verified payment copies legal identity to new accounts and notifications, while a replay preserves later account details', async () => {
    const details = normalizeContractRegistrationDetails(minor);
    const h = database({ user_email: student.email, profile: { prenom: student.prenom, nom: student.nom, contract_student_details: details },
        pack: 'tarif-premium-auto-5', hours_purchased: 5, transmission_type: 'auto', lesson_unit_minutes: 45 });
    await ensureRegistrationAccount(h.db, { paymentReference: 'pi_fixture', amount: 379 });
    assert.deepEqual(h.state.users.contract_student_details, details);
    assert.deepEqual(h.state.inscription_notifications.contract_student_details, details);
    h.state.users.contract_student_details = { birth_place: 'Owner corrected place' };
    await ensureRegistrationAccount(h.db, { paymentReference: 'pi_fixture', amount: 379 });
    assert.equal(h.state.users.contract_student_details.birth_place, 'Owner corrected place');
});

test('installment registration freezes the full validated quote and fee while Stripe charges the first installment', async () => {
    const h = endpoint('create-payment-intent');
    const body = { ...paidBody({ ...student, contract_purchase_snapshot: { total_due_cents: 1 } }),
        installments: 2, installmentConsent: true, amount: 39037 };
    assert.equal((await h.submit(body)).status, 200);
    const pending = h.calls.find(call => call.name === 'replace_pending_registration').args.p_registration;
    const snapshot = pending.profile.contract_purchase_snapshot;
    assert.equal(snapshot.pack_id, 'tarif-premium-auto-5');
    assert.equal(snapshot.hours_purchased, 5);
    assert.equal(snapshot.lesson_unit_minutes, 45);
    assert.equal(snapshot.transmission_type, 'auto');
    assert.equal(snapshot.base_amount_cents, 37900);
    assert.equal(snapshot.total_due_cents, 39037);
    assert.equal(snapshot.installment_fee_cents, 1137);
    assert.ok(Number.isFinite(new Date(snapshot.quoted_at).getTime()));
    assert.equal(h.calls.find(call => call.type === 'stripe-create').data.amount, 19519);
    assert.equal(pending.amount, 390.37);
});

test('later catalog changes and replayed payments preserve the original contract price snapshot', async () => {
    const snapshot = buildContractPurchaseSnapshot({ packId: 'tarif-premium-auto-5', hours: 5, transmission: 'auto',
        baseAmountCents: 37900, totalDueCents: 39037, quotedAt: '2030-10-20T10:00:00Z' });
    const h = database({ user_email: student.email, profile: { prenom: student.prenom, nom: student.nom,
        contract_purchase_snapshot: snapshot }, pack: snapshot.pack_id, hours_purchased: 5, transmission_type: 'auto', lesson_unit_minutes: 45 });
    const catalog = require('../netlify/functions/_lib/catalog');
    const oldPrice = catalog.TARIF_PACK_PRICES_CENTS['premium-auto'][5];
    catalog.TARIF_PACK_PRICES_CENTS['premium-auto'][5] = 49900;
    try {
        await ensureRegistrationAccount(h.db, { paymentReference: 'pi_fixture', amount: 130.13 });
        assert.deepEqual(h.state.users.contract_purchase_snapshot, snapshot);
        assert.deepEqual(h.state.inscription_notifications.contract_purchase_snapshot, snapshot);
        h.state.users.contract_purchase_snapshot = { ...snapshot, pack_id: 'owner-confirmed-later-contract' };
        await ensureRegistrationAccount(h.db, { paymentReference: 'pi_fixture', amount: 130.12 });
        assert.equal(h.state.users.contract_purchase_snapshot.pack_id, 'owner-confirmed-later-contract');
        assert.equal(h.state.inscription_notifications.contract_purchase_snapshot.total_due_cents, 39037);
    } finally { catalog.TARIF_PACK_PRICES_CENTS['premium-auto'][5] = oldPrice; }
});

test('professional review preserves the catalog price without taking payment or granting credits', async () => {
    const details = {
        contract_framework: { purpose: 'professional', payer: 'student', conclusion_mode: 'distance' },
        professional_purpose: { professional_need: true, project: 'Maintenance itinérante', permit_role: 'Conduire le véhicule de service' }
    };
    const stripe = endpoint('create-payment-intent');
    const blocked = await stripe.submit(paidBody({ ...student, ...details }));
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error, 'PROFESSIONAL_CONTRACT_PAYMENT_REQUIRED');
    assert.equal(stripe.calls.length, 0);
    const review = endpoint('create-registration-request');
    const result = await review.submit({ ...student, ...details, pack: 'tarif-premium-auto-5', hours: 5, transmission: 'auto', contract_review: true });
    assert.equal(result.status, 200);
    assert.equal(result.body.contract_review_required, true);
    const profile = review.calls.find(call => call.name === 'create_registration_account').args.p_data;
    assert.equal(profile.payment_method, 'contract_review');
    assert.equal(profile.hours_purchased, 0);
    assert.equal(profile.contract_purchase_snapshot.total_due_cents, 37900);
    assert.equal(profile.contract_purchase_snapshot.hours_purchased, 5);
    const cgv = require('../netlify/functions/_lib/contract-cgv');
    assert.ok(cgv.acceptedTermsSnapshot(profile.contract_student_details.terms_acceptance));
    assert.equal(review.calls.some(call => call.table === 'payments' || call.table === 'invoices'), false);
});

test('public B registration records distance conclusion without a mode field', async () => {
    const review = endpoint('create-registration-request');
    const result = await review.submit({ ...student, pack: 'tarif-premium-auto-5', hours: 5, transmission: 'auto',
        contract_review: true, contract_framework: { purpose: 'professional', payer: 'student' },
        professional_purpose: { professional_need: true, project: 'Maintenance itinérante', permit_role: 'Conduire le véhicule de service' },
        contract_intake: { source: 'fake', version: 2 }
    });
    assert.equal(result.status, 200);
    const profile = review.calls.find(call => call.name === 'create_registration_account').args.p_data;
    assert.equal(profile.contract_student_details.contract_framework.conclusion_mode, 'distance');
    assert.deepEqual(profile.contract_student_details.contract_intake, { source: 'student_registration', version: 1 });
    assert.equal(profile.hours_purchased, 0);

    const paid = endpoint('create-payment-intent');
    const payment = await paid.submit(paidBody({ ...student, contract_framework: { purpose: 'personal', payer: 'student' } }));
    assert.equal(payment.status, 200);
    const pending = paid.calls.find(call => call.name === 'replace_pending_registration').args.p_registration;
    assert.deepEqual(pending.profile.contract_student_details.contract_framework, personalFramework);
});

test('public institutional funding requires an inquiry before opening a B account or payment', async () => {
    for (const payer of ['employer', 'organization', 'mixed']) {
        const details = { ...student, contract_framework: { purpose: 'professional', payer, funder_name: 'Financeur fictif' },
            professional_purpose: { professional_need: true, project: 'Maintenance itinérante', permit_role: 'Conduire le véhicule de service' } };
        for (const [name, payload] of [
            ['create-registration-request', { ...details, pack: 'tarif-premium-auto-5', hours: 5, transmission: 'auto', contract_review: true }],
            ['create-payment-intent', paidBody(details)]
        ]) {
            const h = endpoint(name);
            const result = await h.submit(payload);
            assert.equal(result.status, name === 'create-registration-request' ? 400 : 409);
            assert.equal(result.body.error, 'PUBLIC_REGISTRATION_FUNDER_INQUIRY_REQUIRED');
            assert.equal(result.body.message, 'Fais une demande de financement depuis la page Contact.');
            assert.deepEqual(h.calls, []);
        }
    }
});

test('legacy relative help follows the student route without persisting the relative identity', async () => {
    const relative = { payer: 'relative', funder_name: 'Proche fictif', funder_type: 'other', address: '10 rue Test', contact: 'proche@example.invalid' };
    const paid = endpoint('create-payment-intent');
    assert.equal((await paid.submit(paidBody({ ...student, contract_framework: { ...relative, purpose: 'personal' } }))).status, 200);
    const pending = paid.calls.find(call => call.name === 'replace_pending_registration').args.p_registration;
    assert.deepEqual(pending.profile.contract_student_details.contract_framework, personalFramework);

    const professional = { ...student, contract_framework: { ...relative, purpose: 'professional' },
        professional_purpose: { professional_need: true, project: 'Maintenance itinérante', permit_role: 'Conduire le véhicule de service' } };
    const paidProfessional = endpoint('create-payment-intent');
    assert.equal((await paidProfessional.submit(paidBody(professional))).body.error, 'PROFESSIONAL_CONTRACT_PAYMENT_REQUIRED');
    assert.deepEqual(paidProfessional.calls, []);
    const review = endpoint('create-registration-request');
    const result = await review.submit({ ...professional, pack: 'tarif-premium-auto-5', hours: 5, transmission: 'auto', contract_review: true });
    assert.equal(result.status, 200);
    const profile = review.calls.find(call => call.name === 'create_registration_account').args.p_data;
    assert.deepEqual(profile.contract_student_details.contract_framework, { ...personalFramework, purpose: 'professional' });
    assert.equal(profile.contract_student_details.professional_purpose.self_funded, true);
    assert.equal(profile.hours_purchased, 0);
});

test('assisted personal registrations can retain a named relative as payer', async () => {
    const h = endpoint('admin-create-registration');
    const framework = { purpose: 'personal', payer: 'relative', conclusion_mode: 'agency', funder_name: 'Proche fictif' };
    assert.equal((await h.submit({ ...student, contract_framework: framework, pack: 'tarif-premium-auto-5', transmission_type: 'auto' })).status, 200);
    const account = h.calls.find(call => call.name === 'create_registration_account').args.p_data;
    assert.deepEqual(account.contract_student_details.contract_framework, framework);
});

const assistedProfessional = {
    ...student,
    contract_framework: { purpose: 'professional', payer: 'student', conclusion_mode: 'agency' },
    professional_purpose: { professional_need: true, project: 'Maintenance itinérante', permit_role: 'Conduire le véhicule de service' }
};

test('assisted professional registrations freeze the seasonal price at the Paris cutoff', async () => {
    const fixtures = [
        ['2026-11-28T22:59:59.000Z', 'tarif-accelere-20', 20, 'manual', 89900],
        ['2026-11-28T22:59:59.000Z', 'tarif-accelere-auto-13', 13, 'auto', 74900],
        ['2026-11-28T23:00:00.000Z', 'tarif-accelere-20', 20, 'manual', 96500],
        ['2026-11-28T23:00:00.000Z', 'tarif-accelere-auto-13', 13, 'auto', 77500],
        ['2026-12-26T22:59:59.000Z', 'tarif-aac-auto-accelere-13', 13, 'auto', 73900],
        ['2026-12-26T22:59:59.000Z', 'tarif-supervisee-30', 30, 'manual', 99900],
        ['2026-12-26T22:59:59.000Z', 'supervisee', 30, 'manual', 99900],
        ['2026-12-26T22:59:59.000Z', 'heures-conduite', 4, 'auto', 24000]
    ];
    for (const [now, pack, hours, transmission, amount] of fixtures) {
        const h = endpoint('admin-create-registration', true, { now });
        const result = await h.submit({ ...assistedProfessional, pack, hours_purchased: hours,
            transmission_type: transmission, expected_amount_cents: amount });
        assert.equal(result.status, 200, JSON.stringify(result.body));
        assert.equal(result.body.contract_review_required, true);
        const snapshot = h.state.inscription_notifications.contract_purchase_snapshot;
        assert.equal(snapshot.base_amount_cents, amount);
        assert.equal(snapshot.total_due_cents, amount);
        assert.equal(snapshot.installment_fee_cents, 0);
        assert.equal(snapshot.hours_purchased, hours);
        assert.equal(snapshot.quoted_at, now);
        assert.equal(h.state.users.hours_purchased, 0);
        assert.equal(h.state.invoices, undefined);
    }
    const personal = endpoint('admin-create-registration', true, { now: fixtures[0][0] });
    const result = await personal.submit({ ...student, contract_framework: { ...personalFramework, conclusion_mode: 'agency' },
        pack: 'tarif-accelere-20', hours_purchased: 20, transmission_type: 'manual' });
    assert.equal(result.status, 200);
    assert.equal(personal.state.inscription_notifications.contract_purchase_snapshot.total_due_cents, 96500);
});

test('assisted professional intake rejects stale prices and unsupported packs before account creation', async () => {
    for (const [offer, status, error, amount] of [
        [{ pack: 'tarif-accelere-20', hours_purchased: 20, expected_amount_cents: 89900 }, 409, 'REGISTRATION_PRICE_CHANGED', 96500],
        [{ pack: 'tarif-accelere-20', hours_purchased: 5 }, 400, 'INVALID_HOURS'],
        [{ pack: 'heures-conduite', hours_purchased: 3 }, 400, 'CONTRACT_PAYMENT_SCHEDULE_UNAVAILABLE'],
        [{ pack: 'tarif-express-5', hours_purchased: 5 }, 409, 'EXPRESS_PROFESSIONAL_REVIEW_REQUIRED'],
        [{ pack: 'tarif-express-5', hours_purchased: 5, contract_framework: {
            purpose: 'professional', payer: 'employer', conclusion_mode: 'agency', funder_name: 'Entreprise fictive'
        } }, 409, 'EXPRESS_PROFESSIONAL_REVIEW_REQUIRED']
    ]) {
        const h = endpoint('admin-create-registration', true, { now: '2026-11-28T23:00:00.000Z' });
        const result = await h.submit({ ...assistedProfessional, transmission_type: 'manual', ...offer });
        assert.equal(result.status, status, JSON.stringify(result.body));
        assert.equal(result.body.error, error);
        if (amount !== undefined) assert.equal(result.body.amount_cents, amount);
        assert.equal(h.state.users, null);
        assert.equal(h.calls.some(call => call.name === 'create_registration_account'), false);
    }
});

test('a stale agency conclusion is refused in public routes before account or payment creation', async () => {
    const details = { ...student, contract_framework: { ...personalFramework, conclusion_mode: 'agency' } };
    for (const [name, payload] of [
        ['create-registration-request', { ...details, pack: 'tarif-premium-auto-5', hours: 5, transmission: 'auto', contract_review: true }],
        ['create-payment-intent', paidBody(details)]
    ]) {
        const h = endpoint(name);
        const result = await h.submit(payload);
        assert.equal(result.body.error, 'ONLINE_CONCLUSION_MODE_REQUIRED');
        assert.deepEqual(h.calls, []);
    }
});

test('new student and assisted registrations reject off-premises before creating any account or payment', async () => {
    const details = { ...student, contract_framework: { ...personalFramework, conclusion_mode: 'off_premises' } };
    for (const [name, payload] of [
        ['create-registration-request', { ...details, pack: 'tarif-premium-auto-5', hours: 5, transmission: 'auto', contract_review: true }],
        ['create-payment-intent', paidBody(details)],
        ['admin-create-registration', { ...details, pack: 'tarif-premium-auto-5', transmission_type: 'auto' }]
    ]) {
        const h = endpoint(name);
        const result = await h.submit(payload);
        assert.equal(result.status, name === 'create-registration-request' ? 400 : 409);
        assert.equal(result.body.error, 'REGISTRATION_CONCLUSION_MODE_UNSUPPORTED');
        assert.deepEqual(result.body.missing, ['conclusion_mode']);
        assert.equal(h.calls.filter(call => call.type === 'stripe-create' || call.name === 'create_registration_account' || ['insert', 'upsert', 'update'].includes(call.type)).length, 0);
    }
    assert.equal(normalizeContractRegistrationDetails(details).contract_framework.conclusion_mode, 'off_premises');
});

test('validated Stripe registration answers survive the webhook account and notification write', async () => {
    const h = endpoint('create-payment-intent');
    assert.equal((await h.submit(paidBody(student))).status, 200);
    const pending = h.calls.find(call => call.name === 'replace_pending_registration').args.p_registration;
    const captured = database(pending);
    await ensureRegistrationAccount(captured.db, { paymentReference: 'pi_fixture', paymentMethod: 'stripe', amount: 379 });
    for (const record of [captured.state.users, captured.state.inscription_notifications]) {
        assert.deepEqual(record.contract_student_details.contract_intake, { source: 'student_registration', version: 1 });
        assert.deepEqual(record.contract_student_details.contract_framework, personalFramework);
    }
});

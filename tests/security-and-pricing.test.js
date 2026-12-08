const test = require('node:test');
const assert = require('node:assert/strict');
const { getAllowedAmounts, getHourlyPriceCents, getInstallmentSchedule, validatePurchase } = require('../netlify/functions/_lib/catalog');

test('les cours supplémentaires sont tarifés côté serveur', () => {
    assert.equal(getHourlyPriceCents('manual'), 5000);
    assert.equal(getHourlyPriceCents('auto'), 6000);
    assert.deepEqual(getAllowedAmounts({ hours: 5, transmission: 'auto' }, 'heures-conduite'), [30000]);
    assert.deepEqual(getAllowedAmounts({ hours: 0, transmission: 'manual' }, 'carte-rdv'), [8000]);
    assert.deepEqual(getAllowedAmounts({ hours: 0, transmission: 'manual' }, 'carte-evaluation'), [8000]);
    assert.equal(validatePurchase({ amount: 8000, hours: 0, transmission: 'auto' }, 'carte-evaluation'), false);
    assert.equal(validatePurchase({ amount: 8000, hours: 1, transmission: 'manual' }, 'carte-evaluation'), false);
    assert.equal(validatePurchase({ amount: 1, hours: 0, transmission: 'manual' }, 'carte-evaluation'), false);
    assert.deepEqual(getAllowedAmounts({ hours: 0, transmission: 'manual' }, 'carte-accompagnement-manual'), [6500]);
    assert.deepEqual(getAllowedAmounts({ hours: 0, transmission: 'auto' }, 'carte-accompagnement-auto'), [8000]);
});

test('les montants officiels des packs ne dépendent pas du navigateur', () => {
    assert.deepEqual(getAllowedAmounts({}, 'boite-auto'), [56500]);
    assert.deepEqual(getAllowedAmounts({}, 'code'), []);
    assert.deepEqual(getAllowedAmounts({}, 'inconnu'), []);
});

test('le webhook reçoit les deux confirmations Stripe nécessaires', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require.resolve('../netlify/functions/stripe-webhook.js'), 'utf8');
    assert.match(source, /payment_intent\.succeeded/);
    assert.match(source, /checkout\.session\.completed/);
    assert.match(source, /processSuccessfulPayment/);
});

test('les nouveaux paiements Stripe sont limités à 2 échéances exactes', () => {
    const payload = { amount: 58195, hours: 13, transmission: 'auto', installments: 2 };
    const schedule = getInstallmentSchedule(payload, 'boite-auto');
    assert.deepEqual(schedule.amounts, [29098, 29097]);
    assert.equal(schedule.amounts.reduce((sum, amount) => sum + amount, 0), 58195);
    assert.equal(getInstallmentSchedule({ ...payload, installments: 3 }, 'boite-auto'), null);
    assert.equal(getInstallmentSchedule({ ...payload, installments: 4 }, 'boite-auto'), null);
});

test('le serveur exige le consentement avant de creer un paiement fractionne', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require.resolve('../netlify/functions/create-payment-intent.js'), 'utf8');
    assert.match(source, /installmentConsent !== true/);
    assert.match(source, /consent_at:/);
});

test('a displayed pack cannot credit more courses than its official definition', () => {
    assert.equal(validatePurchase({ amount: 56500, hours: 13, transmission: 'auto' }, 'boite-auto'), true);
    assert.equal(validatePurchase({ amount: 56500, hours: 99, transmission: 'auto' }, 'boite-auto'), false);
    assert.equal(validatePurchase({ amount: 24500, hours: 5, transmission: 'manual' }, 'tarif-chill-5'), true);
    assert.equal(validatePurchase({ amount: 24500, hours: 5, transmission: 'manual' }, 'tarif-zen-5'), true);
    assert.equal(validatePurchase({ amount: 56500, hours: 13, transmission: 'auto' }, 'tarif-zen-auto-13'), true);
    assert.equal(validatePurchase({ amount: 100, hours: 5, transmission: 'manual' }, 'tarif-chill-5'), false);
});

test('accelerated packs match the displayed offers', () => {
    assert.equal(validatePurchase({ amount: 56900, hours: 6, transmission: 'manual' }, 'second-chance'), false);
    assert.equal(validatePurchase({ amount: 99900, hours: 20, transmission: 'manual' }, 'tarif-aac-accelere-20'), true);
    assert.equal(validatePurchase({ amount: 73900, hours: 13, transmission: 'auto' }, 'tarif-aac-auto-accelere-13'), true);
});

test('les prix TTC des forfaits manuels et automatiques correspondent au classeur fourni', () => {
    const { getPack } = require('../netlify/functions/_lib/pack-change');
    const expected = {
        chill: { 5: 24500, 10: 49500, 20: 79900, 25: 99900 },
        premium: { 5: 38900, 10: 59500, 20: 82900, 25: 109500 },
        accelere: { 5: 49500, 10: 74500, 20: 96500, 25: 119900 },
        'chill-auto': { 5: 26900, 10: 53500, 13: 56500 },
        'premium-auto': { 5: 37900, 10: 59500, 13: 59900 },
        'accelere-auto': { 5: 49900, 10: 64500, 13: 77500 }
    };

    for (const [pack, prices] of Object.entries(expected)) {
        const transmission = pack.endsWith('-auto') ? 'auto' : 'manual';
        for (const [hours, amount] of Object.entries(prices)) {
            const packId = `tarif-${pack}-${hours}`;
            assert.equal(validatePurchase({ amount, hours: Number(hours), transmission }, packId), true, packId);
            assert.equal(getPack(packId).price, amount / 100, packId);
        }
    }

    assert.equal(validatePurchase({ amount: 23900, hours: 5, transmission: 'manual' }, 'tarif-chill-5'), false);
    assert.equal(validatePurchase({ amount: 74900, hours: 13, transmission: 'auto' }, 'tarif-accelere-auto-13'), false);
    assert.equal(validatePurchase({ amount: 114900, hours: 30, transmission: 'manual' }, 'tarif-chill-30'), false);
    assert.equal(validatePurchase({ amount: 124900, hours: 30, transmission: 'manual' }, 'tarif-premium-30'), false);
    assert.equal(validatePurchase({ amount: 139900, hours: 30, transmission: 'manual' }, 'tarif-accelere-30'), false);
});

test('les anciens packs 30 cours restent lisibles mais ne peuvent plus etre choisis', () => {
    const { computePackChange, getCurrentPack, getPack } = require('../netlify/functions/_lib/pack-change');
    assert.equal(getCurrentPack({ forfait: 'tarif-chill-30' }).courses, 30);
    assert.equal(getPack('tarif-chill-30'), null);
    assert.equal(getPack('tarif-chill-25').price, 999);
    assert.throws(
        () => computePackChange({ forfait: 'tarif-chill-20' }, 'tarif-chill-30'),
        /INVALID_PACK/
    );
});

test('un nouvel achat utilise le prix integral sans avoir catalogue implicite', () => {
    const { computePackChange, getPack } = require('../netlify/functions/_lib/pack-change');
    assert.equal(getPack('tarif-chill-auto-13').price, 565);
    assert.equal(getPack('boite-auto').price, 565);
    assert.equal(computePackChange({ forfait: 'tarif-chill-auto-5' }, 'tarif-chill-auto-13', 'purchase').amountDue, 565);
    const student = { forfait: 'tarif-chill-auto-13', hours_goal: 13 };
    assert.equal(computePackChange(student, 'tarif-premium-auto-13', 'purchase').amountDue, 599);
    assert.equal(computePackChange(student, 'tarif-premium-auto-13').amountDue, null);
    assert.equal(computePackChange({ forfait: 'boite-auto', hours_goal: 13 }, 'tarif-premium-auto-5', 'purchase').amountDue, 379);
    assert.deepEqual(student, { forfait: 'tarif-chill-auto-13', hours_goal: 13 });
    const fs = require('node:fs');
    const path = require('node:path');
    for (const file of ['assets/js/admin-change-forfait.js', 'assets/js/student-profile-upgrade.js', 'netlify/functions/_lib/pack-change.js']) {
        const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
        for (const id of ['tarif-chill-auto-13', 'boite-auto']) {
            assert.match(source, new RegExp("'" + id + "': \\{[^\\n]+price: 565,"), file);
        }
    }
});

test('Stripe valide les packs 25 cours au comptant et en plusieurs fois', () => {
    const packs = [
        { id: 'tarif-chill-25', amount: 99900 },
        { id: 'tarif-premium-25', amount: 109500 },
        { id: 'tarif-accelere-25', amount: 119900 }
    ];

    for (const pack of packs) {
        assert.equal(validatePurchase({ amount: pack.amount, hours: 25, transmission: 'manual' }, pack.id), true);
        for (const installments of [2]) {
            const total = Math.round(pack.amount * 1.03);
            const payload = { amount: total, hours: 25, transmission: 'manual', installments };
            assert.equal(validatePurchase(payload, pack.id), true);
            const schedule = getInstallmentSchedule(payload, pack.id);
            assert.equal(schedule.amounts.length, installments);
            assert.equal(schedule.amounts.reduce((sum, amount) => sum + amount, 0), total);
        }
    }

    const fs = require('node:fs');
    const stripeSource = fs.readFileSync(require.resolve('../netlify/functions/create-payment-intent.js'), 'utf8');
    assert.match(stripeSource, /validatePurchase\(payload, packId, pricing\)/);
    assert.match(stripeSource, /amount:\s*chargedAmount/);
    assert.match(stripeSource, /pack_id:\s*packId/);
});

test('the server rejects a transmission that does not match the selected pack', () => {
    assert.equal(validatePurchase({ amount: 56500, hours: 13, transmission: 'manual' }, 'tarif-chill-auto-13'), false);
    assert.equal(validatePurchase({ amount: 79900, hours: 20, transmission: 'auto' }, 'tarif-chill-20'), false);
});

test('les formules fixes restent compactes sans masquer leur nombre de cours', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require.resolve('../tarifs.html'), 'utf8');

    assert.doesNotMatch(source, /hours-selector\s+is-static/);
    const fixedCards = [...source.matchAll(/<div class="pricing-card fixed-pack">([\s\S]*?)<div class="price-display">/g)];
    const courseLabels = fixedCards.map((match) => match[1].match(/<p class="card-subtitle">(Code \+ \d+ cours de conduite)<\/p>/)?.[1]);

    assert.equal(fixedCards.length, 5);
    assert.deepEqual(courseLabels, [
        'Code + 20 cours de conduite',
        'Code + 20 cours de conduite',
        'Code + 13 cours de conduite',
        'Code + 13 cours de conduite',
        'Code + 8 cours de conduite'
    ]);
});

test('le devis propose toutes les offres avec des montants reconnus par le serveur', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require.resolve('../devis.html'), 'utf8');
    const options = [...source.matchAll(/<option[^>]+data-pack-id="([^"]+)"[^>]+data-price="(\d+)"[^>]+data-hours="(\d+)"[^>]+data-transmission="([^"]+)"/g)];

    assert.equal(options.length, 35);
    for (const id of ['tarif-aac-accelere-20', 'tarif-aac-auto-accelere-13',
        'tarif-supervisee-accelere-20', 'tarif-supervisee-auto-accelere-13']) {
        assert.ok(options.some(([, packId]) => packId === id), `${id} doit être proposé dans le devis`);
    }
    assert.equal(options.some(([, packId]) => packId === 'carte-evaluation'), false);
    assert.equal(options.some(([, packId]) => packId === 'code' || packId.startsWith('code-')), false);
    for (const option of options) {
        const [, packId, price, hours, transmission] = option;
        assert.equal(
            validatePurchase({ amount: Number(price) * 100, hours: Number(hours), transmission }, packId),
            true,
            `${packId} doit correspondre au catalogue serveur`
        );
    }
});

test('les packs promotionnels affichent clairement Super Promo et leurs anciens tarifs', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require.resolve('../tarifs.html'), 'utf8');
    assert.equal((source.match(/<span class="price-label">Super Promo/g) || []).length, 11);
    assert.equal((source.match(/<span class="old-price">1050€<\/span>/g) || []).length, 4);
    assert.equal((source.match(/<span class="old-price">400€<\/span>/g) || []).length, 1);
});

test('active admin workflows do not rely on unsupported prompt dialogs', () => {
    const fs = require('node:fs');
    const planning = fs.readFileSync(require.resolve('../assets/js/admin-planning.js'), 'utf8');
    const accounting = fs.readFileSync(require.resolve('../assets/js/admin-comptabilite.js'), 'utf8');
    assert.doesNotMatch(planning, /\bprompt\s*\(/);
    assert.doesNotMatch(accounting, /\bprompt\s*\(/);
});

test('cash and installment card fields use separate Stripe Elements instances', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require.resolve('../assets/js/inscription.js'), 'utf8');
    assert.match(source, /const installmentsElements = stripe\.elements\(\)/);
    assert.match(source, /installmentsElements\.create\('cardNumber'/);
});

test('student and admin bookings enforce Sunday closure on the server', () => {
    const fs = require('node:fs');
    for (const file of ['student-book-slot.js', 'admin-book-slot.js']) {
        const source = fs.readFileSync(require.resolve(`../netlify/functions/${file}`), 'utf8');
        assert.match(source, /makeBookHandler/);
    }
    const sql = fs.readFileSync(require.resolve('../sql/release-20260908-booking.sql'), 'utf8');
    assert.match(sql, /IF v_day=7 THEN RAISE EXCEPTION 'SUNDAY_CLOSED'/);
});

test('refusing a cancellation keeps the reservation active', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require.resolve('../netlify/functions/admin-cancellation-decision.js'), 'utf8');
    assert.doesNotMatch(source, /status:\s*'cancelled_refused'/);
    assert.match(source, /decide_lesson_cancellation/);
    const sql = fs.readFileSync(require.resolve('../sql/release-20260908-cancellation.sql'), 'utf8');
    assert.match(sql, /REQUEST_ALREADY_PROCESSED/);
    assert.match(sql, /WHEN status='pending' THEN 'upcoming'/);
});

test('accounting does not count the same Stripe payment more than once', () => {
    const { _test } = require('../netlify/functions/admin-accounting-data.js');
    const rows = [
        { id: 'invoice-1', stripe_payment_intent_id: 'pi_same', amount: 649, email: 'a@example.fr', payment_date: '2026-08-10', pack: 'tarif-chill-20', hours_purchased: 20 },
        { id: 'payment-1', stripe_payment_intent_id: 'pi_same', amount: 649, email: 'a@example.fr', payment_date: '2026-08-10', pack: 'tarif-chill-20', hours_purchased: 20 }
    ];
    assert.equal(_test.dedupeInvoices(rows).length, 1);
});

test('accounting includes instructor bonuses in cash outflow and EBE', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require.resolve('../netlify/functions/admin-accounting-data.js'), 'utf8');
    assert.match(source, /const decaissements = fixedCosts \+ variableExpenses \+ bonusCharges/);
    assert.match(source, /const ebe = valeurAjoutee - salaryCharges - bonusCharges - taxes/);
});

test('every admin server endpoint checks an active session for its allowed roles', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const directory = path.resolve(__dirname, '../netlify/functions');
    const adminSessionPattern = /verifySession\(\s*getBearerToken\(\s*event\s*\)\s*,\s*\[\s*'admin'\s*\]\s*\)/;
    const secretarySessionPattern = /verifySession\(\s*getBearerToken\(\s*event\s*\)\s*,\s*\['admin','secretary'\]\s*\)/;
    const secretaryPlanningEndpoints = new Set(['admin-block-unavailable.js', 'admin-cancel-exam-block.js',
        'admin-cancel-slot.js', 'admin-cancellation-decision.js', 'admin-delete-unavailable-slot.js',
        'admin-open-planning-slot.js', 'admin-planning-data.js']);
    for (const unsafe of ["verifySession(getBearerToken(event),['student'])",
        "verifySession(getBearerToken(event),['admin','student'])", "getBearerToken(event)"]) {
        assert.doesNotMatch(unsafe, adminSessionPattern);
    }
    const files = fs.readdirSync(directory).filter((file) => /^admin-.*\.js$/.test(file));
    assert.ok(files.length >= 10);
    for (const file of files) {
        const source = fs.readFileSync(path.join(directory, file), 'utf8');
        if (file === 'admin-book-slot.js') {
            assert.match(source, /exports\.handler = makeBookHandler\('admin'\)/);
            const shared = fs.readFileSync(path.join(directory, '_lib/booking-rpc.js'), 'utf8');
            assert.match(shared, /verifySession\(getBearerToken\(event\), role === 'admin' \? \['admin','secretary'\] : \[role\]\)/);
            assert.match(shared, /await assertSessionActive\(session, supabase\)/);
            continue;
        }
        if (file === 'admin-page-data.js') {
            assert.match(source, /verify\s*=\s*verifySession/);
            assert.match(source, /active\s*=\s*assertSessionActive/);
            assert.match(source, /verify\(\s*getBearerToken\(event\)\s*,\s*\['admin','secretary'\]\s*\)/);
            assert.match(source, /await active\(session, supabase\)/);
            assert.match(source, /await requireAdmin\(event, dependencies\)/);
            assert.match(source, /assertPageDataAccess\(session,resource,event\.httpMethod,accessBody\?\.action\)/);
            continue;
        }
        if (['admin-staff.js', 'admin-student-notes.js'].includes(file)) {
            const roles = file === 'admin-staff.js' ? "['admin']" : "['admin','secretary']";
            assert.ok(source.includes(`(deps.verify||auth.verifySession)(auth.getBearerToken(event),${roles})`));
            assert.match(source, /await\s*\(deps\.active\|\|auth\.assertSessionActive\)\(session,db\)/);
            continue;
        }
        if (['admin-review-reminders.js', 'admin-image-consent.js',
            'admin-prospect-conversions.js', 'admin-prospect-offer.js', 'admin-import-partner-leads.js'].includes(file)) {
            assert.match(source, /function createHandler\(\{ verify = verifySession, active = assertSessionActive/);
            const rolePattern = file === 'admin-prospect-offer.js'
                ? /const session = verify\(getBearerToken\(event\), \['admin', 'secretary'\]\)/
                : /const session = verify\(getBearerToken\(event\), \['admin'\]\)/;
            assert.match(source, rolePattern, `${file} must require the configured roles`);
            assert.match(source, /await active\(session, db\)/);
            continue;
        }
        assert.match(source, secretaryPlanningEndpoints.has(file) ? secretarySessionPattern : adminSessionPattern, `${file} must require the configured roles`);
        assert.match(source, /assertSessionActive\(/, `${file} must verify that the account is active`);
    }
});

test('image consent requires a signed active admin session before reading a pupil or preparing an invitation', async (t) => {
    const auth = require('../netlify/functions/_lib/auth');
    const { createHandler } = require('../netlify/functions/admin-image-consent')._test;
    const envBefore = { SUPABASE_JWT_SECRET: process.env.SUPABASE_JWT_SECRET, ADMIN_EMAIL: process.env.ADMIN_EMAIL };
    process.env.SUPABASE_JWT_SECRET = 'synthetic-image-consent-auth-test-secret-at-least-32-characters';
    process.env.ADMIN_EMAIL = 'other-configured-admin@example.invalid';
    t.after(() => {
        for (const [name, value] of Object.entries(envBefore)) {
            if (value === undefined) delete process.env[name]; else process.env[name] = value;
        }
    });
    const actor = 'image-consent-admin@example.invalid', pupil = 'image-consent-pupil@example.invalid';
    for (const method of ['GET', 'POST']) {
        for (const role of [null, 'student', 'instructor', 'disabled-admin', 'admin']) {
            const reads = [];
            let dbRequests = 0, sent = 0;
            const db = { from(table) {
                assert.equal(table, 'users', 'Auth and preview may only read the mocked account records');
                let fields, email;
                return { select(value) { fields = value; return this; }, ilike(_field, value) { email = value; return this; },
                    async maybeSingle() {
                        reads.push({ fields, email });
                        return { data: email === actor ? { id: 'actor-fixture', is_admin: role === 'admin' }
                            : { id: 'pupil-fixture', email: pupil, prenom: 'Alex', nom: 'Fictif', date_nais: '2000-01-01' }, error: null };
                    } };
            } };
            const handler = createHandler({ getDb() { dbRequests++; return db; },
                send: async () => { sent++; throw new Error('UNEXPECTED_EMAIL'); } });
            const token = role ? auth.signSession({ email: actor, role: role === 'disabled-admin' ? 'admin' : role }) : '';
            // A successful admin checks a preview via POST; GET success is covered
            // by the dedicated consent tests. Every rejected identity is checked
            // against both methods before any pupil lookup.
            if (method === 'GET' && role === 'admin') continue;
            const result = await handler({ httpMethod: method, headers: token ? { authorization: `Bearer ${token}` } : {},
                queryStringParameters: { email: pupil }, body: JSON.stringify({ action: 'preview', email: pupil,
                    scope: { title: 'Projet fictif', channels: ['Instagram'], duration_months: 24, paid_ads: false } }) });
            if (role === 'admin') {
                assert.equal(result.statusCode, 200);
                assert.deepEqual(reads.map(read => read.email), [actor, pupil]);
                assert.equal(JSON.parse(result.body).prepared.student.email, pupil);
            } else {
                assert.equal(result.statusCode, 401, `${method}: ${role || 'anonymous'}`);
                assert.equal(JSON.parse(result.body).error, 'AUTH_REQUIRED');
                assert.equal(dbRequests, role === 'disabled-admin' ? 1 : 0);
                assert.deepEqual(reads.map(read => read.email), role === 'disabled-admin' ? [actor] : []);
            }
            assert.equal(sent, 0);
        }
    }
});

test('payment emails are never sent directly from the browser', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require.resolve('../assets/js/inscription.js'), 'utf8');
    assert.doesNotMatch(source, /sendPaymentConfirmationEmail/);
});

test('public registration reaches the server before any legacy browser query', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require.resolve('../assets/js/inscription.js'), 'utf8');
    const secureBranch = source.indexOf('await processPublicRegistration(data, documents);');
    const legacyUsersQuery = source.indexOf(".from('users')");
    assert.ok(secureBranch >= 0);
    assert.ok(legacyUsersQuery > secureBranch);
    assert.match(source, /create-registration-request/);
});

test('admin login is resolved before instructor login for the same email', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require.resolve('../netlify/functions/auth-login.js'), 'utf8');
    const userLookup = source.indexOf(".from('users')");
    const adminPriority = source.indexOf("user?.is_admin === true");
    const instructorLookup = source.indexOf(".from('instructors')");
    const configuredFallback = source.indexOf('configuredAdmin');

    assert.ok(userLookup >= 0);
    assert.ok(adminPriority > userLookup);
    assert.ok(instructorLookup > adminPriority);
    assert.ok(configuredFallback > instructorLookup);
});

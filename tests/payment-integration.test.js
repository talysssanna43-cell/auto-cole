const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { createRequire } = require('node:module');

function endpoint(options = {}) {
    const file = path.join(__dirname, '../netlify/functions/create-payment-intent.js');
    const sourceRequire = createRequire(file), calls = [];
    const now = options.now || '2026-07-01T12:00:00Z';
    const RequestDate = class extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return new Date(now).getTime(); }
    };
    const stripe = { paymentIntents: {
        async retrieve(id) { calls.push(['retrieve', id]); if (options.retrieveError) throw new Error('STRIPE_UNAVAILABLE'); return { id, status: options.previousStatus || 'requires_payment_method' }; },
        async cancel(id) { calls.push(['cancel', id]); if (options.cancelError) throw new Error('STRIPE_UNAVAILABLE'); return { id, status: 'canceled' }; },
        async create(values) { calls.push(['create', values]); return { id: 'pi_test_fixture', client_secret: 'fixture_only', metadata: values.metadata }; },
        async update(id, values) { calls.push(['intent-update', id, values]); }
    }, customers: { async create(values) { calls.push(['customer-create', values]); return { id: 'cus_fixture' }; }, async del(id) { calls.push(['customer-delete', id]); } } };
    function query(table) {
        const call = ['db', table, 'select'], chain = {};
        for (const method of ['select', 'ilike', 'is', 'eq', 'maybeSingle', 'upsert', 'insert', 'delete']) chain[method] = (...args) => {
            if (['upsert', 'insert', 'delete'].includes(method)) call[2] = method;
            call.push([method, ...args]); return chain;
        };
        chain.then = (resolve, reject) => {
            calls.push(call);
            const data = table === 'users' ? (options.existingUser ? { id: 'existing' } : null)
                : table === 'pending_registrations' && call[2] === 'select' && options.previous
                    ? [{ stripe_payment_intent_id: 'pi_previous', profile: { password_hash: 'stored' } }] : [];
            return Promise.resolve({ data, error: null }).then(resolve, reject);
        };
        return chain;
    }
    const context = vm.createContext({ console: { error() {} }, exports: {}, Date: RequestDate, require(id) {
        if (id === 'stripe') return function Stripe() { return stripe; };
        if (id === './_lib/auth') return {
            getEnv: () => options.live ? 'sk_live_fixture_not_a_key' : 'sk_test_fixture_not_a_key', getSupabaseAdmin: () => ({ from: query, rpc: async (name, args) => { calls.push(['rpc', name, args]); return { data: true, error: null }; } }), hashPassword: () => 'hashed',
            verifyPassword: () => !options.wrongPassword, getBearerToken: () => '', assertSessionActive: async () => {},
            verifySession() { if (options.unauthorized) throw new Error('AUTH_REQUIRED'); return { email: 'a_b@example.test' }; }
        };
        if (id === './_lib/http') return { handleOptions: () => null, parseJsonBody: e => JSON.parse(e.body), response: (statusCode, data) => ({ statusCode, data }) };
        if (id === './_lib/checkout-rate-limit') return { checkoutRateLimit: async () => options.rateDenied ? { statusCode: 429, data: { error: 'TOO_MANY_ATTEMPTS' } } : null };
        if (id === './_lib/express-approval') return { checkApproval: async () => options.approved === true };
        return sourceRequire(id);
    } });
    vm.runInContext(fs.readFileSync(file, 'utf8'), context);
    const personalFramework = { purpose: 'personal', payer: 'student', conclusion_mode: 'distance' };
    const payload = { source: 'registration', customerEmail: 'a_b@example.test', packId: 'tarif-chill-20', amount: 79900, hours: 20, transmission: 'manual', registration: { email: 'a_b@example.test', prenom: 'Test', nom: 'Fixture', telephone: '0000000000', password: 'fixture-password' } };
    return { calls, request: changes => context.exports.handler({ httpMethod: 'POST', headers: options.headers || {}, body: JSON.stringify({ ...payload, cgvAccepted: true, cgvVersion: require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION, ...changes, registration: changes?.registration === null ? null : { contract_framework: personalFramework, ...(changes?.registration || payload.registration) } }) }) };
}

test('Localhost: les cles Stripe reelles ne peuvent pas declencher de paiement', async () => {
    const api = endpoint({ live: true, headers: { origin: 'http://localhost:8892' } });
    assert.equal((await api.request()).data.error, 'LOCAL_LIVE_PAYMENT_BLOCKED');
    assert.equal(api.calls.length, 0);
});

test('checkout denial happens before password hashing, database writes and Stripe allocation', async () => {
    const api = endpoint({ rateDenied: true });
    assert.equal((await api.request()).statusCode, 429);
    assert.equal(api.calls.length, 0);
});

test('Stripe uses the seasonal total for both installments and keeps it in the contract snapshot', async () => {
    const start = '2026-11-30T23:00:00Z';
    const offer = { packId: 'tarif-accelere-20', hours: 20, amount: 92597, installments: 2, installmentConsent: true };
    const api = endpoint({ now: start });
    assert.equal((await api.request(offer)).statusCode, 200);
    assert.equal(api.calls.find(call => call[0] === 'create')[1].amount, 46299);
    const pending = api.calls.find(call => call[0] === 'rpc' && call[1] === 'replace_pending_registration')[2].p_registration;
    const { contract_purchase_snapshot: snapshot } = pending.profile;
    assert.equal(snapshot.base_amount_cents, 89900);
    assert.equal(snapshot.total_due_cents, 92597);
    assert.equal(snapshot.installment_fee_cents, 2697);
    assert.equal(snapshot.quoted_at, '2026-11-30T23:00:00.000Z');

    for (const now of ['2026-11-30T22:59:59.999Z', '2027-01-05T23:00:00Z']) {
        const outside = endpoint({ now });
        assert.equal((await outside.request({ ...offer, offerAt: start })).statusCode, 400);
        assert.equal(outside.calls.length, 0);
    }
    const student = endpoint({ now: start });
    assert.equal((await student.request({ ...offer, source: 'student_pack', installments: 0, amount: 89900 })).statusCode, 400);
    assert.equal(student.calls.length, 0);
});

const expressProfile = { email: 'a_b@example.test', prenom: 'Test', nom: 'Fixture', telephone: '0000000000', password: 'fixture-password', dateNaissance: '1990-01-01', codeObtained: 'oui', numeroNeph: '123456789012' };
test('obtained-code registration validates NEPH before a Stripe customer or payment is created',async()=>{
    for(const numeroNeph of ['',null,'123','1234567890123','12345678901x']) {
        const api=endpoint();const out=await api.request({registration:{...expressProfile,numeroNeph}});
        assert.equal(out.statusCode,400);assert.equal(out.data.error,'INVALID_NEPH');assert.equal(api.calls.length,0);
    }
});
test('Évaluation initiale retirée : aucun nouveau paiement ni compte créé par un ancien lien', async () => {
    for (const changes of [{}, { transmission: 'auto' }, { amount: 1 }, { hours: 1 }, { source: 'a_la_carte' }]) {
        const invalid = endpoint();
        assert.equal((await invalid.request({ packId: 'carte-evaluation', amount: 8000, hours: 0, ...changes })).statusCode, 400);
        assert.equal(invalid.calls.length, 0);
    }
});
test('Les cinq offres à la carte créent un montant Stripe validé côté serveur', async () => {
    const offers = [
        ['heures-conduite', 'manual', 1, 5000],
        ['heures-conduite', 'auto', 1, 6000],
        ['carte-rdv', 'manual', 0, 8000],
        ['carte-accompagnement-manual', 'manual', 0, 6500],
        ['carte-accompagnement-auto', 'auto', 0, 8000]
    ];
    for (const [packId, transmission, hours, amount] of offers) {
        const api = endpoint();
        assert.equal((await api.request({ packId, transmission, hours, amount })).statusCode, 200, packId);
        const intent = api.calls.find(call => call[0] === 'create')[1];
        assert.equal(intent.amount, amount, packId);
        assert.equal(intent.metadata.pack_id, packId);
        assert.equal(intent.metadata.hours, String(hours));
        assert.equal(intent.metadata.transmission, transmission);
    }
});
const expressOffers = [
    ['manual', 5, 69900], ['manual', 8, 99900], ['manual', 10, 119900], ['manual', 13, 129900], ['manual', 20, 179900],
    ['auto', 5, 79900], ['auto', 8, 109900], ['auto', 10, 129900], ['auto', 13, 139900]
];
test('Express: neuf inscriptions avec le bon paiement et le bon nombre de cours de 45 minutes', async () => {
    for (const [transmission, hours, amount] of expressOffers) {
        const api = endpoint({ approved: true });
        const packId = `tarif-express${transmission === 'auto' ? '-auto' : ''}-${hours}`;
        assert.equal((await api.request({ packId, transmission, hours, amount, registration: expressProfile })).statusCode, 200, packId);
        const intent = api.calls.find(c => c[0] === 'create')[1];
        assert.equal(intent.amount, amount);
        assert.equal(intent.metadata.pack_id, packId);
        assert.equal(intent.metadata.hours, String(hours));
        assert.equal(intent.metadata.transmission, transmission);
        assert.equal(intent.metadata.installments_count, '');
        const pending = api.calls.find(c => c[0] === 'rpc' && c[1] === 'replace_pending_registration')[2].p_registration;
        assert.equal(pending.hours_purchased, hours);
        assert.equal(pending.lesson_unit_minutes, 45);
        assert.equal(pending.profile.code_obtained, true);
    }
});
test('Express: conditions et tarifs invalides refuses avant toute operation externe', async () => {
    for (const changes of [
        { registration: { ...expressProfile, codeObtained: 'non' } },
        { registration: { ...expressProfile, dateNaissance: '2020-01-01' } },
        { registration: { ...expressProfile, dateNaissance: '1990-02-30' } },
        { installments: 2, amount: 71997, installmentConsent: true },
        { installments: 3, amount: 71997, installmentConsent: true },
        { transmission: 'auto' }, { hours: 8 }, { amount: 1 },
        { packId: 'tarif-express-auto-20', transmission: 'auto', hours: 20, amount: 209900 },
        { packId: 'tarif-express-sejour-5', amount: 99900 }
    ]) {
        const api = endpoint({ approved: true });
        assert.equal((await api.request({ packId: 'tarif-express-5', transmission: 'manual', hours: 5, amount: 69900, registration: expressProfile, ...changes })).statusCode, 400);
        assert.equal(api.calls.length, 0);
    }
});

test('Express: aucun paiement sans demande acceptee, meme par appel direct a l’API', async () => {
    const api = endpoint();
    const result = await api.request({ packId: 'tarif-express-5', transmission: 'manual', hours: 5, amount: 69900, registration: expressProfile });
    assert.equal(result.statusCode, 403);
    assert.equal(result.data.error, 'EXPRESS_APPROVAL_REQUIRED');
    assert.equal(api.calls.some(call => ['create', 'customer-create'].includes(call[0])), false);
});

test('CGV : aucune operation externe sans acceptation expresse de la version courante', async () => {
    for (const changes of [{ cgvAccepted: false }, { cgvAccepted: 'true' }, { cgvAccepted: undefined }, { cgvVersion: '2026-08-30' }]) {
        const api = endpoint();
        const result = await api.request(changes);
        assert.equal(result.statusCode, 400);
        assert.equal(result.data.error, 'TERMS_ACCEPTANCE_REQUIRED');
        assert.equal(api.calls.length, 0);
    }
    const api = endpoint();
    await api.request();
    assert.equal(api.calls.find(c => c[0] === 'create')[1].metadata.cgv_version, require('../netlify/functions/_lib/legal-acceptance').TERMS_VERSION);
    assert.equal(api.calls.find(c => c[0] === 'create')[1].metadata.cgv_accepted, 'true');
});

test('Paiement: montant et inscription invalides ne declenchent aucune operation externe', async () => {
    for (const changes of [{ amount: 1 }, { registration: null }, { installments: 3, installmentConsent: false }]) {
        const api = endpoint({ previous: true });
        assert.equal((await api.request(changes)).statusCode, 400);
        assert.equal(api.calls.length, 0);
    }
});
test('Paiement: connaitre un email ne permet pas de remplacer son inscription en cours', async () => {
    const api = endpoint({ previous: true, wrongPassword: true });
    assert.equal((await api.request()).statusCode, 409);
    assert.ok(api.calls.every(c => c[0] === 'db' && c[2] === 'select'));
    for (const call of api.calls) {
        const partnerLookup = call[1] === 'partner_organization_members';
        assert.ok(call.some(c => Array.isArray(c) && c[0] === (partnerLookup ? 'eq' : 'ilike')
            && c[2] === (partnerLookup ? 'a_b@example.test' : 'a\\_b@example.test')));
    }
});
test('Paiement: aucun effacement si Stripe ne confirme pas la lecture ou l annulation', async () => {
    for (const options of [{ retrieveError: true }, { cancelError: true }]) {
        const api = endpoint({ previous: true, ...options });
        assert.equal((await api.request()).statusCode, 500);
        assert.equal(api.calls.filter(c => c[0] === 'db' && c[2] === 'delete').length, 0);
        assert.equal(api.calls.filter(c => c[0] === 'create').length, 0);
    }
});
test('Paiement: un paiement deja traite interdit une seconde creation', async () => {
    for (const previousStatus of ['processing', 'succeeded']) {
        const api = endpoint({ previous: true, previousStatus });
        assert.equal((await api.request()).statusCode, 409);
        assert.equal(api.calls.filter(c => ['create', 'cancel'].includes(c[0])).length, 0);
    }
});
test('Paiement: le remplacement autorise annule avant effacement et garde le tarif serveur', async () => {
    const api = endpoint({ previous: true }), result = await api.request();
    assert.equal(result.statusCode, 200);
    assert.ok(api.calls.findIndex(c => c[0] === 'cancel') < api.calls.findIndex(c => c[0] === 'db' && c[2] === 'delete'));
    assert.equal(api.calls.find(c => c[0] === 'create')[1].amount, 79900);
    assert.equal(result.data.amountCharged, 79900);
});
test('Chill automatique: Stripe recoit 565 euros et rejette l ancien tarif', async () => {
    const payload = { packId: 'tarif-chill-auto-13', hours: 13, transmission: 'auto', amount: 56500 };
    const api = endpoint();
    const result = await api.request(payload);
    assert.equal(result.statusCode, 200);
    assert.equal(api.calls.find(c => c[0] === 'create')[1].amount, 56500);
    const stale = endpoint();
    assert.equal((await stale.request({ ...payload, amount: 49900 })).statusCode, 400);
    assert.equal(stale.calls.length, 0);
    const split = endpoint();
    assert.equal((await split.request({ ...payload, amount: 58195, installments: 2, installmentConsent: true })).statusCode, 200);
    assert.equal(split.calls.find(c => c[0] === 'create')[1].amount, 29098);
    const retired = endpoint();
    assert.equal((await retired.request({ ...payload, amount: 58195, installments: 3, installmentConsent: true })).statusCode, 400);
});

test('Promos manuelles septembre: Stripe recoit les nouveaux prix, jamais les anciens', async () => {
    for (const [packId, hours, amount, oldAmount] of [
        ['tarif-chill-20', 20, 79900, 69900],
        ['tarif-chill-25', 25, 99900, 96500],
        ['tarif-premium-20', 20, 82900, 79900]
    ]) {
        const payload = { packId, hours, amount, transmission: 'manual' };
        const stale = endpoint();
        assert.equal((await stale.request({ ...payload, amount: oldAmount })).statusCode, 400);
        assert.equal(stale.calls.length, 0);
        for (const installments of [0, 2]) {
            const api = endpoint();
            const total = installments ? Math.round(amount * 1.03) : amount;
            const result = await api.request({ ...payload, amount: total, installments, installmentConsent: true });
            assert.equal(result.statusCode, 200, `${packId}, ${installments}`);
            assert.equal(api.calls.find(c => c[0] === 'create')[1].amount, installments ? Math.ceil(total / installments) : total);
        }
    }
});

test('Paiement: l achat eleve exige une session et le meme compte', async () => {
    const unauthorized = endpoint({ unauthorized: true });
    assert.equal((await unauthorized.request({ source: 'student_pack' })).statusCode, 401);
    assert.equal(unauthorized.calls.length, 0);
    const different = endpoint();
    assert.equal((await different.request({ source: 'student_pack', customerEmail: 'different@example.test' })).statusCode, 403);
    assert.equal(different.calls.length, 0);
});

test('Renouvellement: l ancien paiement generique ne peut pas ajouter un pack au solde existant', async () => {
    const api=endpoint();
    const result=await api.request({source:'student_pack'});
    assert.equal(result.statusCode,409);
    assert.equal(result.data.error,'USE_PACK_RENEWAL');
    assert.equal(api.calls.filter(call=>call[0]==='create').length,0);
});

test('Inscription: un paiement refuse restaure le bouton commun aux deux modes de paiement', () => {
    const source = fs.readFileSync(path.join(__dirname, '../assets/js/inscription.js'), 'utf8');
    assert.match(source, /if\s*\(!paymentResult\)\s*\{\s*restoreRegistrationSubmitButton\(\);\s*return false;\s*\}/);
    assert.match(source, /function restoreRegistrationSubmitButton\(\)[\s\S]*?submitButton\.disabled = false;[\s\S]*?Finaliser/);
});

test('Confirmation inscription: indique la validation en attente et conserve la navigation mobile', () => {
    const source = fs.readFileSync(path.join(__dirname, '../inscription-success.html'), 'utf8');
    assert.match(source, /espace élève est accessible immédiatement/);
    assert.doesNotMatch(source, /Ton espace élève est prêt|Tu peux maintenant te connecter/);
    assert.match(source, /<script\b[^>]*(?:src|data-minify-source)="\/?assets\/js\/main\.js(?:\?[^"]*)?"/);
});

test('Identite email: aucune comparaison ILIKE brute pour les identifiants de comptes', () => {
    const unsafe = [];
    function unsafeComparisons(source) {
        const matches = [];
        for (const match of source.matchAll(/\.ilike\(['"](?:\w+_)?email['"],\s*(\w+(?:\.\w+)*)\s*\)/g)) {
            if (match[1] === 'emailPattern') continue;
            const prefix = source.slice(0, match.index).replace(/\s+/g, '');
            const escapedDeclarations = [
                String.raw`const${match[1]}=email.replace(/[\\%_]/g,'\\$&');`,
                String.raw`const${match[1]}=email.replace(/[\\%_]/g,"\\$&");`,
                String.raw`const${match[1]}=data.email.replace(/[\\%_]/g,'\\$&');`,
                String.raw`const${match[1]}=email(reservation.email).replace(/[\\%_]/g,'\\$&');`
            ];
            if (!escapedDeclarations.some(declaration => prefix.includes(declaration))) matches.push(match[0]);
        }
        return matches;
    }
    assert.equal(unsafeComparisons("query.ilike('email', email)").length, 1);
    assert.equal(unsafeComparisons("const pattern = email; query.ilike('user_email', pattern)").length, 1);
    assert.equal(unsafeComparisons(String.raw`const pattern = email.replace(/[\\%_]/g,'\\$&'); query.ilike('email', pattern)`).length, 0);
    assert.equal(unsafeComparisons('const student = email(reservation.email); query.ilike("email", student)').length, 1);
    assert.equal(unsafeComparisons(String.raw`const student = email(reservation.email).replace(/[\\%_]/g,'\\$&'); query.ilike('email', student)`).length, 0);
    function inspect(directory) {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const file = path.join(directory, entry.name);
            if (entry.isDirectory()) { inspect(file); continue; }
            if (!entry.name.endsWith('.js')) continue;
            const source = fs.readFileSync(file, 'utf8');
            for (const match of unsafeComparisons(source)) unsafe.push(path.basename(file) + ': ' + match);
        }
    }
    inspect(path.join(__dirname, '../netlify/functions'));
    assert.deepEqual(unsafe, []);
});

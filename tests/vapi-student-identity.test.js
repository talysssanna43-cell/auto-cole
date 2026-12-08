const test = require('node:test');
const assert = require('node:assert/strict');

const auth = require('../netlify/functions/_lib/auth');
const { handleStudentTool, _test } = require('../netlify/functions/_lib/vapi-student-tools');

const siblings = [
    { id: 'student-a', prenom: 'Élodie', nom: 'Martin', email: 'elodie@example.fr', telephone: '07 07 07 07 07' },
    { id: 'student-b', prenom: 'Théo', nom: 'Martin', email: 'theo@example.fr', telephone: '+33 7 07 07 07 07' }
];

function candidateDatabase(rows, calls = []) {
    return {
        from(table) {
            assert.equal(table, 'users', 'la recherche seule ne doit rien ecrire');
            let filtered = rows;
            const query = {
                select() { return query; },
                ilike(column, value) {
                    assert.equal(column, 'email');
                    const exact = value.replace(/\\([\\%_])/g, '$1');
                    filtered = filtered.filter((row) => row.email.toLowerCase() === exact.toLowerCase());
                    return query;
                },
                not() { filtered = filtered.filter((row) => row.telephone != null); return query; },
                order() { return query; },
                limit(count) { return Promise.resolve({ data: filtered.slice(0, count), error: null }); },
                range(from, to) {
                    calls.push([from, to]);
                    return Promise.resolve({ data: filtered.slice(from, to + 1), error: null });
                }
            };
            return query;
        }
    };
}

test('un numero familial partage est departage par email exact normalise', () => {
    const result = _test.selectStudentMatch(siblings, { telephone: '0033 7 07 07 07 07', email: ' Theo @ Example.FR ' });
    assert.equal(result.student, siblings[1]);
    assert.equal(result.error, null);
    assert.equal(result.matchedBy, 'telephone_et_email');
    assert.equal(result.contactMismatch, false);
});

test('le numero partage seul demande un email sans exposer de candidat', () => {
    const result = _test.selectStudentMatch(siblings, { telephone: '0707070707' });
    assert.deepEqual(result, {
        student: null, error: 'STUDENT_MATCH_AMBIGUOUS', recoveryAction: 'ASK_ACCOUNT_EMAIL', retryable: true
    });
});

test('une faute dans email ne choisit pas arbitrairement parmi les telephones partages', () => {
    const result = _test.selectStudentMatch(siblings, { telephone: '0707070707', email: 'teo@example.fr' });
    assert.equal(result.student, null);
    assert.equal(result.error, 'STUDENT_MATCH_AMBIGUOUS');
    assert.equal(result.recoveryAction, 'ASK_ACCOUNT_EMAIL');
});

test('un telephone unique reconnait le dossier malgre un email mal transcrit', () => {
    const result = _test.selectStudentMatch([siblings[0]], { telephone: '+33 7 07 07 07 07', email: 'elodi@example.fr' });
    assert.equal(result.student, siblings[0]);
    assert.equal(result.matchedBy, 'telephone');
    assert.equal(result.contactMismatch, true);
    assert.equal(siblings[0].email, 'elodie@example.fr', 'aucune correction ne modifie le dossier');
});

test('email exact hors du groupe familial provoque un refus sans identites', () => {
    const result = _test.selectStudentMatch([
        ...siblings,
        { id: 'student-c', email: 'autre@example.fr', telephone: '0611111111' }
    ], { telephone: '0707070707', email: 'autre@example.fr' });
    assert.deepEqual(result, {
        student: null, error: 'CONTACT_DETAILS_CONFLICT', recoveryAction: 'REQUEST_TEAM_CALLBACK', retryable: false
    });
});

test('les comptes partageant email restent bloques car la session est rattachee a email', () => {
    const result = _test.selectStudentMatch([
        siblings[0],
        { id: 'student-c', email: siblings[0].email, telephone: '0611111111' }
    ], { telephone: '0707070707', email: 'elodie@example.fr' });
    assert.equal(result.student, null);
    assert.equal(result.error, 'STUDENT_MATCH_AMBIGUOUS');
    assert.equal(result.retryable, false);
});

test('le numero explicitement invalide ne bascule jamais vers le numero appelant', async () => {
    const forbiddenDatabase = { from() { assert.fail('aucune recherche avec un numero incomplet'); } };
    const result = await _test.findStudent(forbiddenDatabase, { telephone: '07 07 07' }, {
        call: { customer: { number: '+33 7 07 07 07 07' } }
    });
    assert.equal(result.student, null);
    assert.equal(result.error, 'INVALID_PHONE');
    assert.equal(result.recoveryAction, 'CONFIRM_PHONE');
});

test('un numero appelant inconnu ne permet pas de reconnaitre un autre dossier par email', async () => {
    const calls = [];
    const result = await _test.findStudent(candidateDatabase(siblings, calls), { email: 'theo@example.fr' }, {
        call: { customer: { number: '+33 6 99 99 99 99' } }
    });
    assert.equal(result.student, null);
    assert.equal(result.recoveryAction, 'COLLECT_DECLARED_IDENTITY');
    assert.deepEqual(calls, [[0, 999]]);
});

test('le numero du bureau ou du transfert ne sert jamais a identifier le correspondant', async () => {
    const forbidden = { from() { assert.fail('aucune recherche sans numero de l eleve'); } };
    for (const number of ['04 91 53 36 98', '06 06 60 81 76']) {
        const result = await _test.findStudent(forbidden, {}, { call: { customer: { number } } });
        assert.equal(result.error, 'PHONE_REQUIRED');
    }
});

test('la recherche ne tronque pas les doublons au premier millier de dossiers', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({
        id: `student-${i}`, email: `student-${i}@example.fr`, telephone: '0611111111'
    }));
    rows[0] = siblings[0];
    rows[1000] = siblings[1];
    const calls = [];
    const result = await _test.findStudent(candidateDatabase(rows, calls), { telephone: '0707070707' }, {});
    assert.equal(result.error, 'STUDENT_MATCH_AMBIGUOUS');
    assert.equal(result.recoveryAction, 'ASK_ACCOUNT_EMAIL');
    assert.deepEqual(calls, [[0, 999], [1000, 1999]]);
});

test('identifier_eleve renvoie une relance explicite et aucune identite si numero partage', async (t) => {
    const candidates=candidateDatabase(siblings);
    t.mock.method(auth,'getSupabaseAdmin',()=>({from(table){return table==='password_reset_tokens'?{insert:async()=>({error:null})}:candidates.from(table)}}));
    t.mock.method(auth,'getEnv',()=> 'synthetic-identity-secret');
    const response = await handleStudentTool('identifier_eleve', { telephone: '0707070707' }, {
        call: { id: 'test-identity-shared-phone' }
    }, { headers: {} });
    assert.equal(response.ok, true);
    assert.equal(response.recoveryAction, 'ASK_DECLARED_NAME_THEN_BIRTHDATE');
    assert.equal(response.personalInfoAuthorized, false);
    assert.match(response.message, /meme telephone/);
    const serialized = JSON.stringify(response);
    assert.doesNotMatch(serialized, /Élodie|Théo|Martin|elodie@example|theo@example/);
    assert.equal(response.challengeId, undefined);
});

test('un nom ressemble a un dossier ne permet jamais de l identifier sans contact exact', () => {
    const result = _test.selectStudentMatch(siblings, { prenom: 'Elody', nom: 'Martain', email: 'elody@example.fr' });
    assert.equal(result.student, null);
    assert.equal(result.error, 'STUDENT_NOT_FOUND');
    assert.equal(result.recoveryAction, 'ASK_ACCOUNT_PHONE');
});

test('le telephone partage et email exact donnent une reconnaissance puis un OTP distinct lie au meme appel', async (t) => {
    const tokens = [];
    let sentCode;
    const database = {
        from(table) {
            if (table === 'users') return candidateDatabase(siblings).from(table);
            assert.equal(table, 'password_reset_tokens');
            let matched = tokens;
            let patch;
            const query = {
                select() { return query; },
                eq(key, value) { matched = matched.filter((row) => row[key] === value); return query; },
                is(key, value) { matched = matched.filter((row) => row[key] === value); return query; },
                gt(key, value) { matched = matched.filter((row) => row[key] > value); return query; },
                update(value) { patch = value; return query; },
                insert(value) {
                    tokens.push({ id: tokens.length + 1, used_at: null, ...value });
                    return Promise.resolve({ error: null });
                },
                maybeSingle() {
                    assert.ok(matched.length <= 1);
                    if (patch && matched[0]) Object.assign(matched[0], patch);
                    return Promise.resolve({ data: matched[0] || null, error: null });
                }
            };
            return query;
        }
    };
    t.mock.method(auth, 'getSupabaseAdmin', () => database);
    t.mock.method(auth, 'getEnv', (key) => ({
        VAPI_SESSION_SECRET: 'local-identity-test-secret',
        RESEND_API_KEY: 'local-fake-key',
        RESEND_FROM_EMAIL: 'test@example.fr'
    }[key] || ''));
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, 'https://api.resend.com/emails');
        const mail = JSON.parse(options.body);
        assert.equal(mail.to, 'theo@example.fr', 'le code part au contact du dossier choisi, jamais a une adresse devinee');
        sentCode = mail.html.match(/>(\d{6})</)?.[1];
        return { ok: true };
    });

    const message = { call: { id: 'identity-otp-call' } };
    const event = { headers: {} };
    const identified = await handleStudentTool('identifier_eleve', {
        telephone: '0707070707', email: 'theo@example.fr', prenom: 'Teo', nom: 'Martain'
    }, message, event);
    assert.equal(identified.ok, true);
    assert.equal(identified.matchedBy, undefined);
    assert.equal(identified.officialIdentity, undefined, 'le nom officiel reste prive avant verification');
    assert.equal(identified.personalInfoAuthorized, false);
    assert.equal(sentCode, undefined, 'la reconnaissance ne doit pas envoyer de code');
    const issued = await handleStudentTool('demander_code_verification', {
        identityToken: identified.identityToken, identityConfirmed: true
    }, message, event);
    assert.equal(issued.ok, true);
    assert.match(sentCode, /^\d{6}$/);
    const args = { challengeId: issued.challengeId, code: sentCode };

    const wrongCall = await handleStudentTool('verifier_code', args, { call: { id: 'different-call' } }, event);
    assert.equal(wrongCall.ok, false);
    assert.equal(wrongCall.officialIdentity, undefined);

    const verified = await handleStudentTool('verifier_code', args, message, event);
    assert.equal(verified.ok, true);
    assert.deepEqual(verified.officialIdentity, { firstName: 'Théo', lastName: 'Martin', fullName: 'Théo Martin' });
    assert.ok(verified.sessionToken);

    const replayed = await handleStudentTool('verifier_code', args, message, event);
    assert.equal(replayed.ok, false);
    assert.equal(replayed.sessionToken, undefined);
});

test('la date de naissance ouvre seulement la lecture; changer d appel ne renouvelle pas les trois essais', async (t) => {
    const student = { id: 'student-dob', prenom: 'Emma', nom: 'Test', email: 'emma@example.fr', telephone: '0612345678', date_nais: '2001-04-05' };
    const tokens = [];
    const database = {
        from(table) {
            if (table === 'users') return candidateDatabase([student]).from(table);
            assert.equal(table, 'password_reset_tokens');
            let matched = tokens;
            let patch;
            const query = {
                select() { return query; },
                eq(key, value) { matched = matched.filter(row => row[key] === value); return query; },
                is(key, value) { matched = matched.filter(row => row[key] === value); return query; },
                gt(key, value) { matched = matched.filter(row => row[key] > value); return query; },
                update(value) { patch = value; return query; },
                insert(value) {
                    if (tokens.some(row => row.token_hash === value.token_hash)) return Promise.resolve({ error: { code: '23505' } });
                    tokens.push({ id: tokens.length + 1, used_at: null, ...value });
                    return Promise.resolve({ error: null });
                },
                maybeSingle() {
                    assert.ok(matched.length <= 1);
                    if (patch && matched[0]) Object.assign(matched[0], patch);
                    return Promise.resolve({ data: matched[0] || null, error: null });
                }
            };
            return query;
        }
    };
    t.mock.method(auth, 'getSupabaseAdmin', () => database);
    t.mock.method(auth, 'getEnv', (key) => key === 'VAPI_SESSION_SECRET' ? 'birthdate-test-secret' : '');
    const message = { call: { id: 'birthdate-call-test' } };
    const event = { headers: {} };
    const recognized = await handleStudentTool('identifier_eleve', { telephone: student.telephone }, message, event);
    assert.equal(recognized.ok, true);
    assert.equal(recognized.date_nais, undefined);
    const base = { identityToken: recognized.identityToken, identityConfirmed: true };
    const wrong = await handleStudentTool('verifier_date_naissance', { ...base, dateNaissance: '04/04/2001' }, message, event);
    assert.equal(wrong.ok, false);
    assert.equal(wrong.attemptsRemaining, undefined);
    const correct = await handleStudentTool('verifier_date_naissance', { ...base, dateNaissance: '05/04/2001' }, message, event);
    assert.equal(correct.ok, true);
    assert.deepEqual(correct.permissions, ['read']);
    const booking = await assert.rejects(() => handleStudentTool('reserver_cours', { sessionToken: correct.sessionToken, confirmed: true }, message, event), { message: 'STUDENT_STRONG_AUTH_REQUIRED' });
    assert.equal(booking, undefined);
    const replay = await handleStudentTool('verifier_date_naissance', { ...base, dateNaissance: '05/04/2001' }, message, event).catch(error => error);
    assert.equal(replay.message, 'STUDENT_IDENTITY_REQUIRED');

    const secondMessage = { call: { id: 'a-new-call-must-not-reset-account-budget' } };
    const second = await handleStudentTool('identifier_eleve', { telephone: student.telephone }, secondMessage, event);
    const base2 = { identityToken: second.identityToken, identityConfirmed: true };
    await handleStudentTool('verifier_date_naissance', { ...base2, dateNaissance: '01/01/2001' }, secondMessage, event);
    const exhausted = await handleStudentTool('verifier_date_naissance', { ...base2, dateNaissance: '02/01/2001' }, secondMessage, event);
    assert.equal(exhausted.recoveryAction, 'REQUEST_VERIFICATION_CODE');
    const blocked = await handleStudentTool('verifier_date_naissance', { ...base2, dateNaissance: '05/04/2001' }, secondMessage, event);
    assert.equal(blocked.error, 'IDENTITY_VERIFICATION_FAILED');
    assert.equal(blocked.sessionToken, undefined);
});

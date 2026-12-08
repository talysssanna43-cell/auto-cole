const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const token = 'b'.repeat(32);
const examId = '11111111-1111-4111-8111-111111111111';

function loadRoute(file, mocks) {
    const context = {
        exports: {}, console: { error() {} }, Date, JSON,
        require: id => mocks[id] || require(path.join(root, 'netlify/functions', id))
    };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'netlify/functions', file), 'utf8'), context);
    return context.exports.handler;
}

function emailMock(messages, tokenLookups) {
    return {
        resultReceivedHtml(exam) { return JSON.stringify(exam); },
        async reviewTokenForResult(_db, id) { tokenLookups.push(id); return token; },
        async sendResendEmail(message) { messages.push(message); }
    };
}

function authMock(db, role) {
    return {
        verifySession(_token, roles) { assert.ok(roles.includes(role)); return { email: 'alice@example.invalid' }; },
        getBearerToken() { return 'session'; }, getEnv() { return ''; }, getSupabaseAdmin() { return db; },
        async assertSessionActive() {}
    };
}

test('la saisie élève transmet le jeton de la nouvelle campagne au premier mail', async () => {
    const messages = []; const tokenLookups = [];
    const db = { from(table) {
        if (table === 'driving_exam_dates') return { select() { return this; }, ilike() { return this; }, eq() { return this; },
            async maybeSingle() { return { data: { instructor: 'Moniteur A', exam_date: '2020-01-01' } }; } };
        if (table === 'users') return { select() { return this; }, ilike() { return this; },
            async maybeSingle() { return { data: { prenom: 'Alice', nom: 'Test' }, error: null }; } };
        if (table === 'reservations') return { select() { return this; }, ilike() { return this; },
            async in() { return { data: [{ slots: { instructor: 'Moniteur A', end_at: '2020-01-01' } }], error: null }; } };
        if (table === 'exam_results') return {
            select() { return this; }, ilike() { return this; }, eq() { return this; },
            async maybeSingle() { return { data: null, error: null }; },
            insert() { return this; }, async single() { return { data: { id: examId }, error: null }; }
        };
        throw new Error(`Unexpected table: ${table}`);
    } };
    const handler = loadRoute('submit-exam-result.js', {
        './_lib/auth': authMock(db, 'student'),
        './_lib/exam-email': emailMock(messages, tokenLookups),
        './_lib/rate-limit': { consumeRateLimit: () => ({ allowed: true }) },
        './_lib/weekly-availability': { async disablePassedAvailability() {} }
    });
    const response = await handler({ httpMethod: 'POST', body: JSON.stringify({
        result: 'passed', exam_date: '2020-01-01', rating: 5
    }) });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(tokenLookups, [examId]);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].idempotencyKey, `exam-result-received-${examId}`);
    assert.equal(messages[0].replyTo, 'breteuilautoecole@gmail.com');
    assert.equal(JSON.parse(messages[0].html).review_token, token);
});

test('la saisie admin envoie le même mail après réussite, sans avis demandé en cas d’échec', async () => {
    for (const result of ['passed', 'failed']) {
        const messages = []; const tokenLookups = [];
        const db = { from(table) {
            if (table === 'exam_results') return { insert() { return this; }, select() { return this; },
                ilike() { return this; }, eq() { return this; },
                async limit() { return { data: [], error: null }; },
                async single() { return { data: { id: examId }, error: null }; } };
            if (table === 'driving_exam_dates') return { update() { return this; }, ilike() { return this; },
                eq() { return { error: null }; } };
            throw new Error(`Unexpected table: ${table}`);
        } };
        const handler = loadRoute('admin-submit-exam-result.js', {
            './_lib/auth': authMock(db, 'admin'),
            './_lib/exam-email': emailMock(messages, tokenLookups),
            './_lib/weekly-availability': { async disablePassedAvailability() {} }
        });
        const response = await handler({ httpMethod: 'POST', body: JSON.stringify({
            student_email: 'alice@example.invalid', student_name: 'Alice Test', result,
            exam_date: '2020-01-01', instructor: 'Moniteur A', rating: 5
        }) });
        assert.equal(response.statusCode, 200);
        assert.equal(messages.length, result === 'passed' ? 1 : 0);
        assert.deepEqual(tokenLookups, result === 'passed' ? [examId] : []);
        if (result === 'passed') {
            assert.equal(JSON.parse(messages[0].html).review_token, token);
            assert.equal(messages[0].replyTo, 'breteuilautoecole@gmail.com');
        }
    }
});

test('une saisie admin déjà enregistrée ne crée ni nouveau résultat ni invitation', async () => {
    let inserted = false;
    const db = { from(table) {
        assert.equal(table, 'exam_results');
        return { select() { return this; }, ilike() { return this; }, eq() { return this; },
            async limit() { return { data: [{ id: examId }], error: null }; },
            insert() { inserted = true; throw new Error('MUST_NOT_INSERT'); } };
    } };
    const handler = loadRoute('admin-submit-exam-result.js', {
        './_lib/auth': authMock(db, 'admin'),
        './_lib/exam-email': emailMock([], []),
        './_lib/weekly-availability': { async disablePassedAvailability() {} }
    });
    const response = await handler({ httpMethod: 'POST', body: JSON.stringify({
        student_email: 'alice@example.invalid', student_name: 'Alice Test', result: 'passed',
        exam_date: '2020-01-01', instructor: 'Moniteur A', rating: 5
    }) });
    assert.equal(response.statusCode, 409);
    assert.equal(inserted, false);
});

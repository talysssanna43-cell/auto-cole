const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function harness(name, { role = 'admin', disabled = false, studentExists = true,
    policyError = 'EXAM_DATES_REQUIRE_REVIEW', rpcError = null } = {}) {
    const file = require.resolve('../netlify/functions/' + name);
    const original = createRequire(file);
    const rpcCalls = [], policyCalls = [], reads = [], emails = [];
    const db = {
        from(table) {
            reads.push(table);
            return {
                select() { return this; }, eq() { return this; }, ilike() { return this; }, order() { return this; }, limit() { return this; },
                maybeSingle: async () => ({ data: table === 'users' && studentExists ? {
                    prenom: 'Élève', nom: 'Test', forfait: 'heures-conduite',
                    transmission_type: 'auto', lesson_unit_minutes: null, hours_completed_initial: 4
                } : null })
            };
        },
        async rpc(name, payload) {
            rpcCalls.push({ name, payload });
            return rpcError ? { error: Error(rpcError) }
                : { data: { ok: true, slot_id: 's', exam: { id: 'e', scheduled_email_sent_at: null } } };
        }
    };
    const context = { exports: {}, Date, Intl, console: { error() {}, warn() {} }, require(id) {
        if (id === './_lib/auth') return {
            getSupabaseAdmin: () => db, getBearerToken: () => '',
            verifySession: (_, roles) => {
                if (!roles.includes(role)) throw Error('FORBIDDEN');
                return { email: 'admin@example.invalid', app_role: role };
            },
            assertSessionActive: async () => { if (disabled) throw Error('ACCOUNT_DISABLED'); }
        };
        if (id === './_lib/exam-window') return { loadWindow: async (_, email, options) => {
            policyCalls.push({ email, options });
            throw Object.assign(Error(policyError), { statusCode: 409, publicMessage: 'Validation automatique bloquée.' });
        } };
        if (id === './_lib/instructor-student-access') return { instructorStudentAccess: async () => ({ emails: ['student@example.invalid'], instructor: 'Nail' }) };
        if (id === './_lib/exam-email') return { sendExamScheduledEmail: async (_, exam) => { emails.push(exam); return true; } };
        return original(id);
    } };
    context.module = { exports: context.exports };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
    return { rpcCalls, policyCalls, reads, emails,
        request: body => context.exports.handler({ httpMethod: 'POST', body: JSON.stringify(body), headers: {} }) };
}
const common = { start_at: '2030-01-07T09:00:00Z', end_at: '2030-01-07T10:00:00Z', instructor: 'Nail', location: 'Aubagne' };
function payload(name) {
    return name === 'create-exam-date'
        ? { ...common, student_email: 'student@example.invalid', student_name: 'Élève Test', exam_date: '2030-01-07' }
        : { ...common, candidates: [{ email: 'student@example.invalid', name: 'Élève Test', transmission: 'BA' }] };
}
const endpoints = ['create-exam-date', 'admin-block-exam'];

test('admin exam scheduling accepts a historical or incomplete dossier without extending a pack guarantee', async () => {
    for (const name of endpoints) {
        for (const policyError of ['EXAM_DATES_REQUIRE_REVIEW', 'EXAM_ASSESSMENTS_REQUIRED', 'EXAM_DEADLINE_EXPIRED', 'EXAM_TRAINING_DEADLINE_EXPIRED']) {
            const h = harness(name, { policyError });
            const result = await h.request(payload(name));
            assert.equal(result.statusCode, 200, name + ': ' + policyError);
            assert.equal(h.rpcCalls.length, 1);
            assert.equal(h.rpcCalls[0].name, 'book_exam_block_atomic');
            assert.equal(h.rpcCalls[0].payload.p_actor_email, 'admin@example.invalid');
            assert.equal(h.policyCalls.length, 0);
            assert.ok(h.reads.every(table => ['users', 'slots'].includes(table)));
            if (name === 'create-exam-date') {
                assert.equal(h.rpcCalls[0].payload.p_register_email, 'student@example.invalid');
                assert.equal(h.emails.length, 1);
                assert.equal(JSON.parse(result.body).email_sent, true);
            }
        }
    }
});

test('only an active admin can use the manual exam scheduling decision', async () => {
    for (const name of endpoints) {
        for (const options of [{ role: 'student' }, { role: 'instructor' }, { role: 'secretary' }, { disabled: true }]) {
            const h = harness(name, options);
            const result = await h.request({ ...payload(name), app_role: 'admin', force: true });
            assert.equal(result.statusCode, 401);
            assert.equal(h.rpcCalls.length, 0);
            assert.equal(h.emails.length, 0);
        }
    }
});

test('unknown students remain rejected before any exam booking or email', async () => {
    for (const name of endpoints) {
        const h = harness(name, { studentExists: false });
        const result = await h.request(payload(name));
        assert.equal(result.statusCode, 404);
        assert.equal(JSON.parse(result.body).error, 'STUDENT_NOT_FOUND');
        assert.equal(h.rpcCalls.length, 0);
        assert.equal(h.emails.length, 0);
    }
});

test('a multi-candidate exam validates every student before the atomic booking', async () => {
    const h = harness('admin-block-exam');
    const body = payload('admin-block-exam');
    body.candidates.push({ email: 'second@example.invalid', name: 'Deuxième Élève', transmission: 'BM' });
    assert.equal((await h.request(body)).statusCode, 200);
    assert.equal(h.reads.filter(table => table === 'users').length, 2);
    assert.equal(h.rpcCalls[0].payload.p_candidates.length, 2);
});

test('planning and instructor conflicts still refuse the decision without sending a convocation', async () => {
    for (const name of endpoints) {
        for (const rpcError of ['EXAM_SLOT_ALREADY_BOOKED', 'VEHICLE_TIME_CONFLICT', 'STUDENT_TIME_CONFLICT', 'STUDENT_EXAM_CONFLICT', 'INSTRUCTOR_NOT_AVAILABLE', 'EXAM_LOCATION_CONFLICT']) {
            const h = harness(name, { rpcError });
            const result = await h.request(payload(name));
            assert.equal(result.statusCode, 409);
            assert.equal(JSON.parse(result.body).error, rpcError);
            assert.equal(h.emails.length, 0);
        }
    }
});

test('invalid scheduling inputs never reach the exam transaction', async () => {
    for (const name of endpoints) {
        const h = harness(name);
        assert.equal((await h.request({ ...payload(name), start_at: 'not-a-date' })).statusCode, 400);
        assert.equal(h.rpcCalls.length, 0);
    }
});

test('retired Eric cannot receive a new exam through either admin endpoint or trigger an email', async () => {
    for (const name of endpoints) {
        for (const instructor of ['Eric', 'ÉRIC', ' eric ', 'Éric Exemple', 'eric-exemple', 'Daho']) {
            const h = harness(name);
            const result = await h.request({ ...payload(name), instructor });
            assert.equal(result.statusCode, 409, `${name}: ${instructor}`);
            assert.equal(JSON.parse(result.body).error, 'INSTRUCTOR_NOT_AVAILABLE');
            assert.deepEqual(h.reads, [], 'no student, slot, exam or balance read/write occurs after retirement rejection');
            assert.deepEqual(h.rpcCalls, []);
            assert.deepEqual(h.emails, [], 'retired instructor rejection must not send a convocation');
        }
        const other = harness(name);
        assert.equal((await other.request({ ...payload(name), instructor: 'Erica' })).statusCode, 200);
        assert.equal(other.rpcCalls[0].payload.p_instructor, 'Erica');
    }
});

test('an instructor exam request still requires automatic validation', async () => {
    const h = harness('exam-requests', { role: 'instructor', policyError: 'EXAM_ASSESSMENTS_REQUIRED' });
    const result = await h.request({ student_email: 'student@example.invalid', student_name: 'Élève Test' });
    assert.equal(result.statusCode, 409);
    assert.equal(JSON.parse(result.body).error, 'EXAM_ASSESSMENTS_REQUIRED');
    assert.equal(h.policyCalls[0].options.requireReady, true);
    assert.equal(h.rpcCalls.length, 0);
});

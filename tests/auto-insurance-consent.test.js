'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function load(name, overrides) {
    const file = path.join(__dirname, '../netlify/functions', name);
    const requireSource = createRequire(file);
    const module = { exports: {} };
    const context = { module, exports: module.exports, console: { error() {} }, require: key => overrides[key] || requireSource(key) };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
    return module.exports;
}

test('the optional invitation is available only for an enabled service with an active authorized insurer', async () => {
    let active = false;
    let enabled = false;
    const lookups = [];
    const rpcCalls = [];
    const db = {
        from(table) {
            lookups.push(table);
            return {
                select(column) { assert.equal(column, 'id'); return this; },
                eq(...filter) { assert.deepEqual(filter, ['is_active', true]); return this; },
                not(...filter) { assert.deepEqual(filter, ['auto_insurance_authorized_at', 'is', null]); return this; },
                limit() { return { data: active ? [{ id: 'fiction' }] : [] }; }
            };
        },
        rpc(name, identity) { rpcCalls.push([name, identity]); return { data: true }; }
    };
    const { requestInsuranceInvitation } = load('_lib/auto-insurance-consent.js', {
        './auth': { getEnv: () => enabled ? 'true' : '' }
    });
    const identity = { p_student_email: 'fixture@example.invalid' };
    assert.equal(await requestInsuranceInvitation(db, identity), false);
    assert.deepEqual(lookups, []);
    enabled = true;
    assert.equal(await requestInsuranceInvitation(db, identity), false);
    assert.deepEqual(rpcCalls, []);
    active = true;
    assert.equal(await requestInsuranceInvitation(db, identity), true);
    assert.deepEqual(lookups, ['partner_organizations', 'partner_organizations']);
    assert.deepEqual(rpcCalls, [['enqueue_auto_insurance_invitation', identity]]);
});

test('only a saved successful examination with explicit opt-in queues the authenticated pupil', async () => {
    const email = 'candidate@example.invalid';
    const calls = [];
    const db = {
        from(table) {
            const query = {
                select() { return query; }, ilike() { return query; }, eq() { return query; },
                maybeSingle() { return { data: table === 'users' ? { prenom: 'Camille', nom: 'Exemple' }
                    : table === 'driving_exam_dates' ? { instructor: 'Demo', exam_date: '2025-01-01' } : null }; },
                in() { return { data: [{ slots: { instructor: 'Démo', end_at: '2020-01-01' } }] }; },
                insert(row) { calls.push(['result', row.result, row.student_email]); return query; },
                single() { return { data: { id: 'result' } }; }
            };
            return query;
        }
    };
    const { handler } = load('submit-exam-result.js', {
        './_lib/auth': { assertSessionActive: async () => {}, getBearerToken: () => 'fixture', getEnv: () => '',
            getSupabaseAdmin: () => db, verifySession: () => ({ email }) },
        './_lib/exam-email': { resultReceivedHtml: () => '', reviewTokenForResult: async () => '', sendResendEmail: async () => {} },
        './_lib/weekly-availability': { disablePassedAvailability: async () => {} },
        './_lib/rate-limit': { consumeRateLimit: () => ({ allowed: true }) },
        './_lib/auto-insurance-consent': { requestInsuranceInvitation: async (requestDb, identity) => {
            assert.equal(requestDb, db);
            calls.push(['invite', identity.p_student_email]);
            return true;
        } }
    });
    for (const [result, permission] of [['failed', true], ['passed', 'true'], ['passed', false], ['passed', true]]) {
        const reply = await handler({ httpMethod: 'POST', body: JSON.stringify({ result, rating: 5, exam_date: '2025-01-01',
            student_email: 'other@example.invalid', insurance_email_opt_in: permission }) });
        assert.equal(reply.statusCode, 200);
        assert.equal(JSON.parse(reply.body).insurance_invitation_scheduled,
            result === 'passed' && permission === true ? true : undefined);
    }
    assert.deepEqual(calls, [
        ['result', 'failed', email], ['result', 'passed', email], ['result', 'passed', email], ['result', 'passed', email],
        ['invite', email]
    ]);
});

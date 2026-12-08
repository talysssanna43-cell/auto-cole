const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertSessionActive, publicProfile, signSession, verifySession } = require('../netlify/functions/_lib/auth');
const { findAccount } = require('../netlify/functions/auth-login')._test;
const { hasPartnerMemberEmail } = require('../netlify/functions/_lib/registration-email-access');

const organization = { id: '00000000-0000-4000-8000-000000000001', email: 'manager@fixture.invalid',
    prenom: 'Camille', nom: 'Gestionnaire', password_hash: 'legacy-hash', is_active: true };
const member = { id: '00000000-0000-4000-8000-000000000002', organization_id: organization.id,
    email: 'member@fixture.invalid', prenom: 'Noa', nom: 'Collègue', telephone: '', status: 'active',
    password_hash: 'member-hash', partner_organizations: { is_active: true } };

function fixture(tables) {
    return {
        from(table) {
            const filters = [];
            return {
                select() { return this; },
                eq(field, value) { filters.push(row => row[field] === value); return this; },
                ilike(field, value) { return this.eq(field, value); },
                in(field, values) { filters.push(row => values.includes(row[field])); return this; },
                async maybeSingle() {
                    if (tables[table]?.error) return tables[table];
                    return { data: (tables[table] || []).find(row => filters.every(filter => filter(row))) || null };
                }
            };
        }
    };
}

test('named members log into their organization without becoming managers, and inactive identities cannot log in', async () => {
    const data = { partner_organizations: [organization], partner_organization_members: [member] };
    const account = await findAccount(fixture(data), member.email);
    assert.equal(account.id, organization.id);
    assert.equal(account.partner_member_id, member.id);
    assert.equal(account.role, 'partner');
    assert.equal(account.disabled, false);
    for (const change of [{ status: 'pending' }, { partner_organizations: { is_active: false } }]) {
        const blockedData = { ...data, partner_organization_members: [{ ...member, ...change }] };
        assert.equal((await findAccount(fixture(blockedData), member.email)).disabled, true);
    }
    assert.equal(await findAccount(fixture({ ...data, partner_organization_members: [{ ...member, status: 'revoked' }] }), member.email), null);
    const primary = await findAccount(fixture(data), organization.email);
    assert.equal(primary.id, organization.id);
    assert.equal(primary.partner_member_id, undefined);
    assert.equal(primary.disabled, false);
    assert.equal(await findAccount(fixture({ ...data, partner_organization_members: { error: { code: 'PGRST205' } } }), member.email), null);
    assert.equal((await findAccount(fixture({ ...data, users: [{ ...member, id: 8, password_hash: 'student', is_admin: false }] }), member.email)).role, 'partner');
});

test('checkout lookup stays compatible before the partner-members migration and ignores revoked identities', async () => {
    const lookup = (data, error = null) => ({
        from(table) {
            assert.ok(['partner_organization_members','partner_organizations'].includes(table));
            return { select() { return this; }, async ilike(column, value) {
                assert.equal(column, 'email');
                assert.equal(value, member.email);
                return table === 'partner_organizations' ? {data:[],error:null} : { data, error };
            } };
        }
    });
    assert.equal(await hasPartnerMemberEmail(lookup(null, { code: 'PGRST205' }), member.email), false);
    assert.equal(await hasPartnerMemberEmail(lookup([{ status: 'revoked' }]), member.email), false);
    assert.equal(await hasPartnerMemberEmail(lookup([{ status: 'pending' }]), member.email), true);
    await assert.rejects(hasPartnerMemberEmail(lookup(null, Error('storage error')), member.email), /storage error/);
});

test('signed sessions carry an individual identity, with immediate organization and member revocation checks', async () => {
    const before = process.env.APP_SESSION_SECRET;
    process.env.APP_SESSION_SECRET = 'fixture-local-friday-secret-at-least-32-characters';
    try {
        const db = { partner_organizations: [organization], partner_organization_members: [member] };
        const account = await findAccount(fixture(db), member.email);
        const session = verifySession(signSession(account), ['partner']);
        assert.equal(session.profile.id, organization.id);
        assert.equal(session.profile.partner_member_id, member.id);
        assert.equal(publicProfile(await assertSessionActive(session, fixture(db))).can_manage_partner_access, false);
        assert.equal(publicProfile(session).password_hash, undefined);
        assert.equal(publicProfile(session).prenom, member.prenom);

        const changed = [
            { ...db, partner_organizations: [{ ...organization, is_active: false }] },
            { ...db, partner_organization_members: [{ ...member, status: 'revoked' }] },
            { ...db, partner_organization_members: [{ ...member, id: '00000000-0000-4000-8000-000000000003' }] },
            { ...db, partner_organization_members: [{ ...member, organization_id: '00000000-0000-4000-8000-000000000004' }] },
            { ...db, partner_organization_members: [{ ...member, email: 'other@fixture.invalid' }] }
        ];
        for (const state of changed) await assert.rejects(assertSessionActive(session, fixture(state)), /ACCOUNT_DISABLED/);
        const legacy = { app_role: 'partner', email: organization.email, profile: { id: organization.id } };
        await assert.rejects(assertSessionActive(legacy, fixture(db)), /SESSION_EXPIRED/);
        const manager = verifySession(signSession(await findAccount(fixture(db), organization.email)), ['partner']);
        assert.equal(publicProfile(await assertSessionActive(manager, fixture(db))).can_manage_partner_access, true);
    } finally {
        if (before === undefined) delete process.env.APP_SESSION_SECRET;
        else process.env.APP_SESSION_SECRET = before;
    }
});

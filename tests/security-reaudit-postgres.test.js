const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

test('native PostgreSQL denies old browser grants and preserves server reads, owner recovery and provider history',
    { skip: !process.env.SECURITY_PG_HARNESS }, async () => {
    const { withDatabase } = await import(pathToFileURL(process.env.SECURITY_PG_HARNESS).href);
    await withDatabase(async pool => {
        await pool.query(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
          GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
          CREATE TABLE users(email text,password_hash text,password text);
          CREATE TABLE instructors(email text,password_hash text);
          CREATE TABLE slots(id int,notes text);
          CREATE TABLE referrals(id int,reward_credited boolean);
          CREATE TABLE password_reset_tokens(token_hash text UNIQUE,user_email text,expires_at timestamptz,used_at timestamptz);
          CREATE TABLE pending_registrations(user_email text,profile jsonb,stripe_payment_intent_id text UNIQUE,expires_at timestamptz,
            pack text,pack_label text,hours_purchased numeric,lesson_unit_minutes integer,transmission_type text,amount numeric);
          CREATE UNIQUE INDEX pending_registrations_user_uidx ON pending_registrations(lower(user_email));
          CREATE VIEW legacy_users AS SELECT email,password_hash FROM users;
          CREATE VIEW nested_legacy_users AS SELECT * FROM legacy_users;
          GRANT ALL ON ALL TABLES IN SCHEMA public TO anon,authenticated,service_role;
          GRANT SELECT(password_hash) ON users TO authenticated;
          CREATE FUNCTION credit_referral_reward(uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS 'SELECT true';
          INSERT INTO slots VALUES(1,'PERMIS_JSON::private candidate');
          INSERT INTO users VALUES('student@example.invalid','old','obsolete plaintext');
          INSERT INTO pending_registrations(user_email,profile,stripe_payment_intent_id,expires_at)
            VALUES('pending@example.invalid','{"password_hash":"attacker-hash","prenom":"Camille"}', 'PAYPAL123456789',now()-interval '1 day');`);
        const client = await pool.connect();
        async function asRole(role, sql, args = []) {
            await client.query('SET ROLE ' + role);
            try { return await client.query(sql, args); } finally { await client.query('RESET ROLE'); }
        }
        try {
            assert.match((await asRole('anon', 'SELECT notes FROM slots')).rows[0].notes, /private candidate/);
            assert.equal((await asRole('authenticated', 'SELECT password_hash FROM legacy_users')).rows[0].password_hash, 'old');
            await pool.query(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261208101101_close_direct_private_access_and_pending_recovery.sql'), 'utf8'));
            for (const role of ['anon', 'authenticated']) {
                for (const sql of ['SELECT notes FROM slots', 'SELECT password_hash FROM users', 'SELECT * FROM legacy_users',
                    'SELECT * FROM nested_legacy_users', "SELECT credit_referral_reward('00000000-0000-0000-0000-000000000001')",
                    "UPDATE referrals SET reward_credited=true", "SELECT consume_password_reset('x','scrypt$fixture')"])
                    await assert.rejects(() => asRole(role, sql), /permission denied/, `${role}: ${sql}`);
            }
            assert.equal((await asRole('service_role', 'SELECT password_hash FROM users')).rows[0].password_hash, 'old');
            await pool.query(`INSERT INTO password_reset_tokens VALUES('owner-reset','pending@example.invalid',now()+interval '30 min',NULL)`);
            assert.equal((await asRole('service_role', "SELECT consume_password_reset('owner-reset','scrypt$owner-proof') AS ok")).rows[0].ok, true);
            assert.equal((await asRole('service_role', "SELECT consume_password_reset('owner-reset','scrypt$replay') AS ok")).rows[0].ok, false);
            const row = (await pool.query('SELECT * FROM pending_registrations')).rows[0];
            assert.equal(row.profile.password_hash, 'scrypt$owner-proof');
            assert.equal(row.profile.prenom, 'Camille');
            assert.equal(row.stripe_payment_intent_id, 'PAYPAL123456789');
            const replacement = { user_email: 'pending@example.invalid', stripe_payment_intent_id: 'pi_new_owner', profile: { password_hash: 'scrypt$owner-proof' }, amount: 799 };
            const rpc = (record, previous, hash) => pool.query('SELECT replace_pending_registration($1,$2,$3)', [JSON.stringify(record), previous, hash]);
            const race = await Promise.allSettled([
                rpc(replacement, 'PAYPAL123456789', 'scrypt$owner-proof'),
                rpc({ ...replacement, stripe_payment_intent_id: 'pi_attacker_racing', profile: { password_hash: 'scrypt$attacker' } }, null, null)
            ]);
            assert.equal(race[0].status, 'fulfilled');
            assert.equal(race[1].status, 'rejected');
            assert.match(race[1].reason.message, /REGISTRATION_ALREADY_STARTED/);
            assert.equal((await pool.query('SELECT count(*)::int AS n FROM pending_registrations')).rows[0].n, 2);
            assert.equal((await pool.query('SELECT profile FROM pending_registrations WHERE superseded_at IS NULL')).rows[0].profile.password_hash, 'scrypt$owner-proof');
            await pool.query("INSERT INTO password_reset_tokens VALUES('second-reset','pending@example.invalid',now()+interval '30 min',NULL)");
            await asRole('service_role', "SELECT consume_password_reset('second-reset','scrypt$new-owner-proof')");
            await assert.rejects(rpc({ ...replacement, stripe_payment_intent_id: 'pi_stale_proof' }, 'pi_new_owner', 'scrypt$owner-proof'), /REGISTRATION_ALREADY_STARTED/);
            await assert.rejects(pool.query("INSERT INTO pending_registrations(user_email) VALUES('PENDING@example.invalid')"), /duplicate key/);
        } finally { client.release(); }
    });
});

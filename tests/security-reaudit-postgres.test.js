const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

test('native PostgreSQL denies old browser grants and preserves server reads, owner recovery and provider history',
    { skip: !process.env.SECURITY_PG_HARNESS }, async () => {
    const { withDatabase } = await import(pathToFileURL(process.env.SECURITY_PG_HARNESS).href);
    await withDatabase(async pool => {
        await pool.query(`DO $roles$ BEGIN
          IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
          IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
          IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role BYPASSRLS; END IF;
          END $roles$;
          GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
          CREATE TABLE users(email text UNIQUE,password_hash text,password text,prenom text,nom text,telephone text,date_nais date,
            adresse text,code_postal text,ville text,numero_neph text,contract_student_details jsonb,contract_purchase_snapshot jsonb,
            forfait text,hours_goal numeric,transmission_type text,lesson_unit_minutes integer);
          CREATE TABLE instructors(email text,password_hash text);
          CREATE TABLE slots(id int,notes text);
          CREATE TABLE referrals(id int,reward_credited boolean);
          CREATE TABLE payments(id int,user_email text,amount numeric);
          CREATE TABLE invoices(id int,user_email text,amount numeric);
          CREATE VIEW legacy_invoices AS SELECT * FROM invoices;
          CREATE TABLE stripe_payment_ledger(payment_reference text,user_email text,amount numeric,source text);
          CREATE TABLE contact_requests(prenom text,nom text,email text,telephone text,sujet text,message text,newsletter boolean,checkin_eligible boolean,status text);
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
          INSERT INTO users(email,password_hash,password) VALUES('student@example.invalid','old','obsolete plaintext');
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
            await pool.query(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261208110811_close_financial_browser_access.sql'), 'utf8'));
            for (const role of ['anon', 'authenticated']) {
                for (const sql of ['SELECT notes FROM slots', 'SELECT password_hash FROM users', 'SELECT * FROM legacy_users',
                    'SELECT * FROM nested_legacy_users', 'SELECT * FROM payments', 'SELECT * FROM invoices', 'SELECT * FROM legacy_invoices',
                    "SELECT credit_referral_reward('00000000-0000-0000-0000-000000000001')",
                    "UPDATE referrals SET reward_credited=true", "SELECT consume_password_reset('x','scrypt$fixture')"])
                    await assert.rejects(() => asRole(role, sql), /permission denied/, `${role}: ${sql}`);
            }
            await client.query("SELECT set_config('request.jwt.claims',$1,false)", [JSON.stringify({ role: 'authenticated', app_role: 'admin', email: 'retired@example.invalid', profile: { instructor_name: 'Retired' } })]);
            const legacyIdentity = (await asRole('authenticated', 'SELECT current_app_role() AS role,current_app_email() AS email,current_app_instructor() AS instructor')).rows[0];
            assert.deepEqual(legacyIdentity, { role: '', email: '', instructor: '' });
            await pool.query("CREATE FUNCTION legacy_service_policy_test() RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS 'SELECT public.current_app_role()=''admin'''; GRANT EXECUTE ON FUNCTION legacy_service_policy_test() TO authenticated,service_role;");
            assert.equal((await asRole('authenticated', 'SELECT legacy_service_policy_test() AS allowed')).rows[0].allowed, false);
            assert.equal((await asRole('service_role', 'SELECT legacy_service_policy_test() AS allowed')).rows[0].allowed, true);
            await client.query("SELECT set_config('request.jwt.claims','',false)");
            assert.equal((await asRole('service_role', 'SELECT password_hash FROM users')).rows[0].password_hash, 'old');
            await pool.query(`INSERT INTO password_reset_tokens VALUES('owner-reset','pending@example.invalid',now()+interval '30 min',NULL)`);
            assert.equal((await asRole('service_role', "SELECT consume_password_reset('owner-reset','scrypt$owner-proof') AS ok")).rows[0].ok, true);
            assert.equal((await asRole('service_role', "SELECT consume_password_reset('owner-reset','scrypt$replay') AS ok")).rows[0].ok, false);
            const row = (await pool.query('SELECT * FROM pending_registrations')).rows[0];
            assert.equal(row.profile.password_hash, 'scrypt$owner-proof');
            assert.equal(row.profile.prenom, 'Camille');
            assert.equal(row.stripe_payment_intent_id, 'PAYPAL123456789');
            const replacement = { user_email: 'pending@example.invalid', stripe_payment_intent_id: 'pi_new_owner', profile: { password_hash: 'scrypt$owner-proof' },
                pack: 'tarif-chill-5', hours_purchased: 5, lesson_unit_minutes: 45, transmission_type: 'manual', amount: 799 };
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
            const activate = (reference, data = {}) => asRole('service_role', 'SELECT activate_pending_registration_account($1,$2,799,$3) AS result',
                [reference, JSON.stringify(data), 'paypal']);
            assert.equal((await activate('pi_new_owner', { prenom: 'Camille', nom: 'Test', password_hash: 'stale-before-reset' })).rows[0].result.state, 'activated');
            const owner = (await pool.query("SELECT * FROM users WHERE email='pending@example.invalid'")).rows[0];
            assert.equal(owner.password_hash, 'scrypt$new-owner-proof', 'account creation rereads the credential under the reset lock');
            assert.equal(owner.forfait, 'tarif-chill-5');
            await assert.rejects(rpc({ ...replacement, stripe_payment_intent_id: 'pi_after_capture' }, 'pi_new_owner', 'scrypt$new-owner-proof'), /PAYMENT_ALREADY_PROCESSING/);
            for (let replay = 0; replay < 2; replay++) assert.equal((await activate('PAYPAL123456789')).rows[0].result.state, 'review_required');
            assert.equal((await pool.query('SELECT count(*)::int AS n FROM contact_requests')).rows[0].n, 1);
            assert.equal((await pool.query("SELECT forfait FROM users WHERE email='pending@example.invalid'")).rows[0].forfait, 'tarif-chill-5');
            assert.equal((await pool.query('SELECT count(*)::int AS n FROM stripe_payment_ledger')).rows[0].n, 0);
            await pool.query("INSERT INTO stripe_payment_ledger VALUES('PAYPAL123456789','pending@example.invalid',799,'registration')");
            assert.equal((await activate('PAYPAL123456789')).rows[0].result.state, 'already_recorded');
            await assert.rejects(pool.query("INSERT INTO pending_registrations(user_email) VALUES('PENDING@example.invalid')"), /duplicate key/);
        } finally { client.release(); }
    });
});

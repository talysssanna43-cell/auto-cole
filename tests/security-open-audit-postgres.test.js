const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {hashPassword,sha256}=require('../netlify/functions/_lib/auth');

test('legacy history conversion and partner identity guards preserve credentials and enforce browser denial',
 {skip:!process.env.SECURITY_PG_HARNESS},async()=>{
 const {withDatabase}=await import(pathToFileURL(process.env.SECURITY_PG_HARNESS).href);
 await withDatabase(async pool=>{
  await pool.query("DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon;END IF;IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated;END IF;IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role BYPASSRLS;END IF;END $$;"+
   "GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;"+
   "CREATE TABLE users(email text UNIQUE,password_hash text,prenom text);"+
   "CREATE TABLE inscription_notifications(id text PRIMARY KEY,user_email text,user_password text);"+
   "CREATE TABLE partner_organizations(email text,is_active boolean);"+
   "CREATE TABLE partner_organization_members(email text,status text);"+
   "GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;"+
   "INSERT INTO users VALUES('legacy@example.invalid','current-reset-hash','Camille');"+
   "INSERT INTO inscription_notifications VALUES('legacy','legacy@example.invalid',' Legacy123! ');"+
   "INSERT INTO inscription_notifications VALUES('blank','blank@example.invalid','   ');");
  await pool.query(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261208140819_remaining_security_email_and_legacy_credentials.sql'),'utf8'));
  const client=await pool.connect();
  const asRole=async(role,sql,args=[])=>{await client.query('SET ROLE '+role);try{return await client.query(sql,args)}finally{await client.query('RESET ROLE')}};
  try{
   const password=hashPassword('Legacy123!');
   assert.equal((await asRole('service_role',"SELECT migrate_legacy_registration_credential('legacy','stale',$1) ok",[password])).rows[0].ok,false);
   assert.equal((await asRole('service_role',"SELECT migrate_legacy_registration_credential('legacy',$1,$2) ok",[sha256(' Legacy123! '),password])).rows[0].ok,true);
   const row=(await pool.query("SELECT * FROM inscription_notifications WHERE id='legacy'")).rows[0];
   assert.equal(row.user_password,null);assert.equal(row.legacy_password_hash,password);
   assert.equal((await pool.query("SELECT password_hash FROM users WHERE email='legacy@example.invalid'")).rows[0].password_hash,'current-reset-hash');
   assert.equal((await asRole('service_role',"SELECT migrate_legacy_registration_credential('blank',$1,NULL) ok",[sha256('   ')])).rows[0].ok,false);
   assert.equal((await asRole('service_role',"SELECT migrate_legacy_registration_credential('blank',$1,$2) ok",[sha256('   '),hashPassword('')])).rows[0].ok,true);
   for(const role of ['anon','authenticated'])await assert.rejects(asRole(role,"SELECT migrate_legacy_registration_credential('legacy','x','scrypt$x')"),/permission denied/);
   await assert.rejects(pool.query("INSERT INTO inscription_notifications VALUES('new','new@example.invalid','plaintext',NULL)"),/PLAINTEXT_REGISTRATION_PASSWORD_DISABLED/);
   await pool.query("INSERT INTO partner_organizations VALUES('Manager@Example.invalid',true)");
   await assert.rejects(pool.query("INSERT INTO users(email) VALUES('manager@example.invalid')"),/ACCOUNT_EXISTS/);
   await pool.query("INSERT INTO users(email) VALUES('student@example.invalid')");
   await assert.rejects(pool.query("INSERT INTO partner_organizations VALUES('STUDENT@example.invalid',true)"),/ACCOUNT_EXISTS/);
   await pool.query("INSERT INTO partner_organization_members VALUES('student@example.invalid','revoked')");
   await assert.rejects(pool.query("UPDATE partner_organization_members SET status='active' WHERE email='student@example.invalid'"),/ACCOUNT_EXISTS/);
   const first=await pool.connect(),second=await pool.connect();
   try{
    await first.query('BEGIN');
    await first.query("INSERT INTO users(email) VALUES('race@example.invalid')");
    let settled=false;
    const competing=second.query("INSERT INTO partner_organizations VALUES('RACE@example.invalid',true)").then(()=>{settled=true;return null},error=>{settled=true;return error});
    await new Promise(done=>setTimeout(done,40));assert.equal(settled,false);
    await first.query('COMMIT');
    assert.match((await competing).message,/ACCOUNT_EXISTS/);
   }finally{await first.query('ROLLBACK');first.release();second.release()}
  }finally{client.release()}
 });
});

test('paid account activation requires email proof; old unverified payments are held for agency review',
 {skip:!process.env.SECURITY_PG_HARNESS},async()=>{
 const {withDatabase}=await import(pathToFileURL(process.env.SECURITY_PG_HARNESS).href);
 await withDatabase(async pool=>{
  await pool.query(`
   CREATE TABLE pending_registrations(stripe_payment_intent_id text PRIMARY KEY,user_email text,profile jsonb,
    pack text,hours_purchased integer,transmission_type text,lesson_unit_minutes integer,superseded_at timestamptz,
    payment_review_required_at timestamptz,fulfillment_locked boolean);
   CREATE TABLE stripe_payment_ledger(payment_reference text,user_email text,amount numeric,source text);
   CREATE TABLE contact_requests(prenom text,nom text,email text,telephone text,sujet text,message text,newsletter boolean,checkin_eligible boolean,status text);
   CREATE TABLE users(prenom text,nom text,email text UNIQUE,telephone text,date_nais date,adresse text,code_postal text,ville text,numero_neph text,
    contract_student_details jsonb,contract_purchase_snapshot jsonb,password_hash text,forfait text,hours_goal integer,transmission_type text,lesson_unit_minutes integer);
   INSERT INTO pending_registrations VALUES('pi_legacy','legacy@example.invalid','{"password_hash":"old"}','pack',20,'manual',45,NULL,NULL,false);
  `);
  await pool.query(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261208151351_paid_registration_email_activation_guard.sql'),'utf8'));
  const legacy=await pool.query("SELECT activate_pending_registration_account('pi_legacy','{}',799,'stripe') result");
  assert.equal(legacy.rows[0].result.state,'review_required');
  assert.equal((await pool.query('SELECT count(*) FROM users')).rows[0].count,'0');
  assert.equal((await pool.query('SELECT count(*) FROM contact_requests')).rows[0].count,'1');
  await pool.query("SELECT activate_pending_registration_account('pi_legacy','{}',799,'stripe')");
  assert.equal((await pool.query('SELECT count(*) FROM contact_requests')).rows[0].count,'1');
  await assert.rejects(pool.query("INSERT INTO pending_registrations(stripe_payment_intent_id,user_email,profile) VALUES('pi_bad','bad@example.invalid','{}')"),/REGISTRATION_EMAIL_VERIFICATION_REQUIRED/);
  const profile={password_hash:'verified-hash',registration_email_verified_at:new Date().toISOString()};
  await pool.query("INSERT INTO pending_registrations(stripe_payment_intent_id,user_email,profile,pack,hours_purchased,transmission_type,lesson_unit_minutes) VALUES('pi_verified','verified@example.invalid',$1,'pack',20,'manual',45)",[profile]);
  const result=await pool.query("SELECT activate_pending_registration_account('pi_verified',$1,799,'stripe') result",[{prenom:'Camille',nom:'Exemple'}]);
  assert.equal(result.rows[0].result.state,'activated');
  assert.equal((await pool.query("SELECT password_hash FROM users WHERE email='verified@example.invalid'")).rows[0].password_hash,'verified-hash');
 });
});

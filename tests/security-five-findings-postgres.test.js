const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');

test('upload allowance is atomic, persistent and service-only; expense owners preserve history',
 {skip:!process.env.SECURITY_PG_HARNESS},async()=>{
 const {withDatabase}=await import(pathToFileURL(process.env.SECURITY_PG_HARNESS).href);
 await withDatabase(async pool=>{
  await pool.query(`
   DO $$ BEGIN
    IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
    IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
    IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role BYPASSRLS; END IF;
   END $$;
   GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
   CREATE TABLE public.users(id bigint PRIMARY KEY);
   CREATE TABLE public.instructors(id uuid PRIMARY KEY,prenom text,is_active boolean);
   CREATE TABLE public.expenses(id integer PRIMARY KEY,instructor_name text,montant numeric,photo_url text,date date,created_at timestamptz DEFAULT now());
   ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
   GRANT SELECT,INSERT,UPDATE ON public.users,public.instructors,public.expenses TO service_role;
   INSERT INTO users VALUES(42),(43);
   INSERT INTO instructors VALUES('11111111-1111-4111-8111-111111111111','Anne',true),('22222222-2222-4222-8222-222222222222','Anne',false);
   INSERT INTO expenses(id,instructor_name,montant,photo_url,date) VALUES(1,'Anne',25,'private-legacy-receipt','2026-01-01');
  `);
  const migration=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261210083343_instructor_ownership_and_document_upload_allowance.sql'),'utf8');
  const before=(await pool.query('SELECT * FROM expenses')).rows[0];
  // Supabase's existing default ACLs grant service_role ALL on new tables.
  await pool.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;');
  await pool.query(migration);await pool.query(migration);
  const after=(await pool.query('SELECT * FROM expenses')).rows[0];
  assert.deepEqual(after,{...before,instructor_id:null});
  const client=await pool.connect();
  const asRole=async(role,sql,args=[])=>{await client.query('SET ROLE '+role);try{return await client.query(sql,args);}finally{await client.query('RESET ROLE');}};
  try{
   for(const role of ['anon','authenticated']){
    await assert.rejects(asRole(role,'SELECT reserve_student_document_upload(42)'),/permission denied/);
    for(const sql of ['SELECT * FROM student_document_upload_allowances','INSERT INTO student_document_upload_allowances VALUES(42,1,now())','UPDATE student_document_upload_allowances SET issued_count=1','DELETE FROM student_document_upload_allowances'])await assert.rejects(asRole(role,sql),/permission denied/);
    await assert.rejects(asRole(role,'SELECT * FROM expenses'),/permission denied/);
   }
   for(let i=0;i<49;i++)assert.equal((await asRole('service_role','SELECT reserve_student_document_upload(42) ok')).rows[0].ok,true);
   const results=await Promise.all(Array.from({length:12},async()=>{
    const c=await pool.connect();try{await c.query('SET ROLE service_role');return (await c.query('SELECT reserve_student_document_upload(42) ok')).rows[0].ok;}finally{await c.query('RESET ROLE');c.release();}
   }));
   assert.equal(results.filter(Boolean).length,1);
   assert.equal((await asRole('service_role','SELECT reserve_student_document_upload(42) ok')).rows[0].ok,false);
   assert.equal((await asRole('service_role','SELECT reserve_student_document_upload(43) ok')).rows[0].ok,true);
   assert.equal((await pool.query('SELECT issued_count FROM student_document_upload_allowances WHERE user_id=42')).rows[0].issued_count,50);
   await assert.rejects(asRole('service_role','DELETE FROM student_document_upload_allowances WHERE user_id=42'),/permission denied/);
   await assert.rejects(pool.query('DELETE FROM users WHERE id=42'),/foreign key/);
   await assert.rejects(pool.query('SELECT reserve_student_document_upload(999)'),/foreign key/);
   await asRole('service_role',"INSERT INTO expenses(id,instructor_name,instructor_id,montant) VALUES(2,'Old display','11111111-1111-4111-8111-111111111111',30)");
   await pool.query("UPDATE instructors SET prenom='Renamed',is_active=false WHERE id='11111111-1111-4111-8111-111111111111'");
   assert.equal((await pool.query("SELECT count(*) FROM expenses WHERE instructor_id='11111111-1111-4111-8111-111111111111'")).rows[0].count,'1');
   await assert.rejects(pool.query("DELETE FROM instructors WHERE id='11111111-1111-4111-8111-111111111111'"),/foreign key/);
   await assert.rejects(pool.query("INSERT INTO expenses(id,instructor_id) VALUES(3,'33333333-3333-4333-8333-333333333333')"),/foreign key/);
   assert.equal((await pool.query('SELECT relrowsecurity FROM pg_class WHERE oid=\'public.student_document_upload_allowances\'::regclass')).rows[0].relrowsecurity,true);
  }finally{client.release();}
 });
});

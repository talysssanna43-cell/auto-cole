// An isolated database inside the workflow's disposable PostgreSQL service.
// Never accepts production hosts, credentials, or database names.
import crypto from 'node:crypto';
import pg from 'pg';
export async function withDatabase(callback) {
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.PGHOST!=='127.0.0.1'||process.env.PGPORT!=='55432')
  throw Error('SYNTHETIC_GITHUB_SERVICE_REQUIRED');
 const connection={host:'127.0.0.1',port:55432,user:'postgres',password:'codex-ci-synthetic'};
 const admin=new pg.Pool({...connection,database:'postgres'});
 const name='codex_security_'+crypto.randomBytes(12).toString('hex');
 if(!/^codex_security_[0-9a-f]{24}$/.test(name))throw Error('INVALID_SYNTHETIC_DATABASE');
 let pool,created=false;
 try{
  await admin.query('CREATE DATABASE '+name);created=true;
  pool=new pg.Pool({...connection,database:name,max:20});
  return await callback(pool);
 }finally{
  if(pool)await pool.end();
  if(created)await admin.query('DROP DATABASE '+name);
  await admin.end();
 }
}

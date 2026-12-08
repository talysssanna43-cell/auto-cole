// Run only during the approved coordinated installation, after the schema migration.
// Secrets remain in process memory; output contains counts only. No account password is overwritten.
const { getSupabaseAdmin,hashPassword,sha256 }=require('../netlify/functions/_lib/auth');
async function migrate(db,{execute=false}={}){
 let count=0,changed=0;
 for(;;){
   const {data,error}=await db.from('inscription_notifications').select('id,user_password').not('user_password','is',null).order('id').limit(100);
   if(error)throw Error('LEGACY_CREDENTIAL_SCAN_FAILED');
   if(!data?.length)break;
   count+=data.length;
   if(!execute)break;
   for(const row of data){
      const raw=String(row.user_password),hash=raw.trim()?hashPassword(raw.trim()):null;
      const result=await db.rpc('migrate_legacy_registration_credential',{p_id:String(row.id),p_expected_digest:sha256(raw),p_password_hash:hash});
      if(result.error||result.data!==true)throw Error('LEGACY_CREDENTIAL_COMPARE_FAILED');
      changed++;
   }
 }
 return {execute,observed:count,changed,complete:execute||count===0};
}
if(require.main===module)migrate(getSupabaseAdmin(),{execute:process.argv.includes('--execute')})
 .then(result=>console.log(JSON.stringify(result))).catch(()=>{console.error('LEGACY_CREDENTIAL_MIGRATION_FAILED');process.exitCode=1;});
module.exports={migrate};

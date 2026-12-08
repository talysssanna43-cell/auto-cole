'use strict';
const {UUID,validEmail,rows}=require('./partner-portal');
const {dateOnly,parisDate}=require('./vehicle-registry');
const TABLE='partner_candidate_submissions';
const FIELDS='id,organization_id,candidate_id,status,profile,organization_snapshot,created_at,reviewed_at';

function text(value,max,required=false){
    if(value==null&&!required)return '';
    if(typeof value!=='string')throw Error('INVALID_CANDIDATE_PROFILE');
    const result=value.replace(/\s+/g,' ').trim();
    if(result.length>max||/[\u0000-\u001f<>]/.test(result)||(required&&!result))throw Error('INVALID_CANDIDATE_PROFILE');
    return result;
}
function nullableBoolean(value){
    if(value==null)return null;
    if(typeof value!=='boolean')throw Error('INVALID_CANDIDATE_PROFILE');
    return value;
}
function telephone(value,required=false){
    const result=text(value,30,required);
    if(result&&result.replace(/\D/g,'').length<8)throw Error('INVALID_CANDIDATE_PROFILE');
    return result;
}
function addressEmail(value,required=false){
    const result=text(value,254,required).toLowerCase();
    if(result&&!validEmail(result))throw Error('INVALID_CANDIDATE_PROFILE');
    return result;
}
function profile(body={}){
    if(!UUID.test(body.submission_id||''))throw Error('INVALID_CANDIDATE_SUBMISSION');
    const formation=text(body.formation,20,true);
    if(!['permis','aac','supervisee','code'].includes(formation))throw Error('INVALID_CANDIDATE_PROFILE');
    const transmission=formation==='code'?null:text(body.transmission,10,true);
    if(formation==='code'&&body.transmission!=null&&body.transmission!=='')throw Error('INVALID_CANDIDATE_PROFILE');
    if(formation!=='code'&&!['manual','auto'].includes(transmission))throw Error('INVALID_CANDIDATE_PROFILE');
    const birth=dateOnly(body.date_naissance),postal=text(body.code_postal,5,true);
    if(!birth||birth<'1900-01-01'||birth>parisDate()||!/^\d{5}$/.test(postal))throw Error('INVALID_CANDIDATE_PROFILE');
    const genre=text(body.genre,10);
    if(genre&&!['homme','femme','autre'].includes(genre))throw Error('INVALID_CANDIDATE_PROFILE');
    const neph=text(body.neph,12).replace(/\s/g,'');
    if(neph&&!/^\d{12}$/.test(neph))throw Error('INVALID_CANDIDATE_PROFILE');
    let representative=null;
    if(body.representant!=null){
        if(typeof body.representant!=='object'||Array.isArray(body.representant))throw Error('INVALID_CANDIDATE_PROFILE');
        const source=body.representant;
        const value={prenom:text(source.prenom,100),nom:text(source.nom,100),email:addressEmail(source.email),
            telephone:telephone(source.telephone),lien:text(source.lien,80),adresse:text(source.adresse,300),
            code_postal:text(source.code_postal,5),ville:text(source.ville,100)};
        if(Object.values(value).some(Boolean)){
            if(!value.prenom||!value.nom||(value.code_postal&&!/^\d{5}$/.test(value.code_postal)))throw Error('INVALID_CANDIDATE_PROFILE');
            representative=value;
        }
    }
    const funded=nullableBoolean(body.finance_par_organisme);
    return {prenom:text(body.prenom,100,true),nom:text(body.nom,100,true),email:addressEmail(body.email,true),
        telephone:telephone(body.telephone,true),...(genre?{genre}:{}),date_naissance:birth,lieu_naissance:text(body.lieu_naissance,160,true),
        adresse:text(body.adresse,300,true),code_postal:postal,ville:text(body.ville,100,true),formation,transmission,
        neph:neph||null,representant:representative,code_obtenu:nullableBoolean(body.code_obtenu),
        finance_par_organisme:funded,organisme_financeur:funded===false?'':text(body.organisme_financeur,180),
        transmission_requested:nullableBoolean(body.transmission_requested)};
}
function item(row){
    return {id:row.id,status:row.status,created_at:row.created_at,submitted_at:row.created_at,reviewed_at:row.reviewed_at||null,
        candidate_id:row.candidate_id,profile:row.profile,organization:row.organization_snapshot};
}
async function count(db,organizationId){
    let query=db.from(TABLE).select('id',{count:'exact',head:true}).eq('status','pending');
    if(organizationId)query=query.eq('organization_id',organizationId);
    const result=await query;
    if(result.error)throw result.error;
    if(!Number.isSafeInteger(result.count)||result.count<0)throw Error('CANDIDATE_SUBMISSIONS_UNAVAILABLE');
    return result.count;
}
async function list(db,organizationId){
    return rows(()=>{
        let query=db.from(TABLE).select(FIELDS);
        if(organizationId)query=query.eq('organization_id',organizationId);
        return query.order('created_at',{ascending:false}).order('id');
    });
}
function migrationMissing(error){
    return ['PGRST202','PGRST205','42P01','42883'].includes(error?.code)
        && /partner_candidate_submissions|submit_partner_candidate_profile|review_partner_candidate_profile/.test(String(error.message||''));
}
module.exports={profile,item,count,list,migrationMissing};

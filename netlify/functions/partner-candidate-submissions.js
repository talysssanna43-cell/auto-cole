'use strict';
const {getSupabaseAdmin,getBearerToken,verifySession,assertSessionActive}=require('./_lib/auth');
const {handleOptions,parseJsonBody,response}=require('./_lib/http');
const {UUID}=require('./_lib/partner-portal');
const candidates=require('./_lib/partner-candidate-submissions');

exports.handler=async event=>{
    const options=handleOptions(event);if(options)return options;
    if(!['GET','POST'].includes(event.httpMethod))return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
    try{
        const db=getSupabaseAdmin(),session=verifySession(getBearerToken(event),['partner','admin']);
        await assertSessionActive(session,db);
        const admin=session.app_role==='admin',query=event.queryStringParameters||{};
        const organizationId=admin?query.organization_id:session.profile?.id;
        if((organizationId&&!UUID.test(organizationId))||(!admin&&!organizationId))throw Error('INVALID_PARTNER');
        if(event.httpMethod==='GET'){
            if(query.view&&query.view!=='count')throw Error('INVALID_ACTION');
            if(query.view==='count')return response(200,{ok:true,pending_count:await candidates.count(db,organizationId)});
            const [items,pendingCount]=await Promise.all([candidates.list(db,organizationId),candidates.count(db,organizationId)]);
            return response(200,{ok:true,items:items.map(candidates.item),pending_count:pendingCount});
        }
        const body=parseJsonBody(event);
        if(!body)throw Error('INVALID_CANDIDATE_PROFILE');
        if(admin){
            if(body.action!=='review')throw Error('FORBIDDEN');
            if(!UUID.test(body.submission_id||''))throw Error('INVALID_CANDIDATE_SUBMISSION');
            const result=await db.rpc('review_partner_candidate_profile',{p_submission_id:body.submission_id,p_actor:session.email});
            if(result.error)throw result.error;
            if(!result.data?.item?.id)throw Error('CANDIDATE_SUBMISSIONS_UNAVAILABLE');
            return response(200,{ok:true,item:candidates.item(result.data.item),duplicate:result.data.duplicate===true});
        }
        if(body.action!=='submit')throw Error('FORBIDDEN');
        const value=candidates.profile(body);
        const result=await db.rpc('submit_partner_candidate_profile',{p_submission_id:body.submission_id,
            p_organization_id:organizationId,p_profile:value,p_actor:session.email});
        if(result.error)throw result.error;
        if(!result.data?.item?.id)throw Error('CANDIDATE_SUBMISSIONS_UNAVAILABLE');
        return response(result.data.duplicate?200:201,{ok:true,item:candidates.item(result.data.item),
            duplicate:result.data.duplicate===true,submission_id:body.submission_id});
    }catch(error){
        const code=error.message||'';
        const auth=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED'].includes(code);
        const invalid=/^INVALID_CANDIDATE_|^INVALID_PARTNER$|^INVALID_ACTION$/.test(code);
        const conflict=['CANDIDATE_SUBMISSION_ALREADY_USED','CANDIDATE_PROFILE_ALREADY_PENDING'].includes(code);
        const missing=code==='CANDIDATE_SUBMISSION_NOT_FOUND';
        const migration=candidates.migrationMissing(error);
        return response(auth?403:invalid?400:conflict?409:missing?404:migration?424:503,
            {ok:false,error:auth?'AUTH_REQUIRED':(invalid||conflict||missing)?code:migration?
                'CANDIDATE_SUBMISSIONS_MIGRATION_REQUIRED':'CANDIDATE_SUBMISSIONS_UNAVAILABLE'});
    }
};

const { assertSessionActive,getBearerToken,getSupabaseAdmin,verifySession } = require('./_lib/auth');
const { handleOptions,parseJsonBody,response } = require('./_lib/http');
const ALLOWED_STATUS = new Set(['accepted', 'rejected', 'pending']);
function createHandler({getDb=getSupabaseAdmin,authenticate=async(event,db)=>assertSessionActive(verifySession(getBearerToken(event),['admin']),db)}={}) {
    return async event=>{
        const options=handleOptions(event);if(options)return options;
        if(event.httpMethod!=='POST')return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
        try {
            const db=getDb(),session=await authenticate(event,db),body=parseJsonBody(event)||{};
            const email=String(body.userEmail||'').trim().toLowerCase(),key=String(body.documentKey||''),status=String(body.status||'').toLowerCase();
            const comment=String(body.comment||'').trim().slice(0,800),revision=String(body.documentRevision||'');
            if(!email||!/^[a-zA-Z0-9_-]{1,60}$/.test(key)||!ALLOWED_STATUS.has(status)||(revision&&!/^[0-9a-f]{32}$/.test(revision)))return response(400,{ok:false,error:'INVALID_REQUEST'});
            if(status==='rejected'&&!comment)return response(400,{ok:false,error:'COMMENT_REQUIRED'});
            if(!revision)return response(409,{ok:false,error:'DOCUMENT_CHANGED'});
            const result=await db.rpc('review_student_document',{p_email:email,p_key:key,p_status:status,p_comment:comment,p_actor:session.email,p_revision:revision||null});
            if(result.error)throw result.error;
            return response(200,{ok:true,...result.data});
        }catch(error){
            console.error('admin-document-status:',error.message);
            const auth=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED'].includes(error.message);
            const known=['DOCUMENT_CHANGED','DOCUMENT_NOT_FOUND','COMMENT_REQUIRED','INVALID_REQUEST'].find(code=>String(error.message).includes(code));
            const missing=['PGRST202','42883'].includes(error.code)&&/review_student_document/i.test(String(error.message));
            return response(auth?401:known==='DOCUMENT_CHANGED'?409:known==='DOCUMENT_NOT_FOUND'?404:known?400:missing?503:500,
                {ok:false,error:auth?'AUTH_REQUIRED':known||(missing?'DOCUMENT_MIGRATION_REQUIRED':'DOCUMENT_STATUS_FAILED')});
        }
    };
}
exports.createHandler=createHandler;
exports.handler=createHandler();

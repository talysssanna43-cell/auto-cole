'use strict';
const {getSupabaseAdmin,getBearerToken,verifySession,assertSessionActive}=require('./_lib/auth');
const {handleOptions,response,parseJsonBody}=require('./_lib/http');
const {read,UUID}=require('./_lib/partner-portal');
const organization=require('./_lib/organization-invoices');
const {issuedInvoicePdf}=require('./_lib/issued-invoice-document');

exports.handler=async event=>{
    const options=handleOptions(event);if(options)return options;
    if(!['GET','POST'].includes(event.httpMethod))return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
    try{
        const db=getSupabaseAdmin(),session=verifySession(getBearerToken(event),['admin']);
        await assertSessionActive(session,db);
        const query=event.queryStringParameters||{};
        if(event.httpMethod==='GET'){
            if(query.invoice_id){
                if(!UUID.test(query.invoice_id))throw Error('INVOICE_NOT_FOUND');
                const invoice=await read(db.from('organization_invoices').select('*').eq('id',query.invoice_id).maybeSingle());
                if(!invoice)throw Error('INVOICE_NOT_FOUND');
                const pdf=await issuedInvoicePdf(db,invoice);
                return response(200,{ok:true,reference:invoice.invoice_number,pdf:pdf.toString('base64')});
            }
            if(query.quote_id)return response(200,{ok:true,...await organization.quoteDetail(db,query.quote_id)});
            return response(200,{ok:true,invoices:(await organization.list(db)).map(organization.summary)});
        }
        const body=parseJsonBody(event);
        if(!body||body.action!=='issue')throw Error('INVALID_ORGANIZATION_INVOICE');
        const value=organization.details(body);
        const result=await db.rpc('issue_organization_invoice',{p_quote_request_id:body.quote_id,p_request_id:body.request_id,
            p_details:value,p_actor:session.email});
        if(result.error)throw result.error;
        if(result.data?.ok!==true||!result.data.invoice?.id)throw Error('ORGANIZATION_INVOICE_UNAVAILABLE');
        // Freeze the first generated PDF before acknowledging the issue. If
        // storage fails, a retry obtains the same issued row and archives it.
        await issuedInvoicePdf(db,result.data.invoice);
        return response(200,{ok:true,duplicate:result.data.duplicate===true,invoice:organization.summary(result.data.invoice)});
    }catch(error){
        const code=error.message||'';
        const auth=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED'].includes(code);
        const missing=['INVOICE_NOT_FOUND','ORGANIZATION_QUOTE_NOT_FOUND'].includes(code);
        const conflict=['ORGANIZATION_INVOICE_ALREADY_ISSUED','ORGANIZATION_INVOICE_REQUEST_CONFLICT',
            'ORGANIZATION_INVOICE_SOURCE_REQUIRES_REVIEW','ORGANIZATION_QUOTE_NOT_APPROVED','ORGANIZATION_QUOTE_SOURCE_MISMATCH'].includes(code);
        const invalid=/^INVALID_ORGANIZATION_|^ORGANIZATION_INVOICE_BUYER_MISMATCH$/.test(code);
        const migration=organization.missingMigration(error);
        return response(auth?403:missing?404:conflict?409:invalid?400:migration?424:503,
            {ok:false,error:auth?'AUTH_REQUIRED':(missing||conflict||invalid)?code:migration?'ORGANIZATION_INVOICE_MIGRATION_REQUIRED':'ORGANIZATION_INVOICE_UNAVAILABLE'});
    }
};

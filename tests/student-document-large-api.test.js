const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {createHandler}=require('../netlify/functions/student-documents');
const {sanitizeDocuments,documentMetadata,isDocumentFile}=require('../netlify/functions/_lib/documents');
const {loadStudentDocument,loadStudentDocumentIndex}=require('../netlify/functions/admin-planning-data')._test;
const marker='storage://student-documents/42/pieceIdentite/73ef7663-4b96-484c-b1a1-0d1fd76034a8';
const descriptor={name:'Pièce.pdf',type:'application/pdf',data:marker,size_bytes:20_000_000};
const parse=result=>({...JSON.parse(result.body),status:result.statusCode});
const post=body=>({httpMethod:'POST',headers:{},body:JSON.stringify(body)});
function fixture({documents={},error=null,role='student'}={}) {
    const calls=[],db={from(table){calls.push({table});return {select(){return this;},ilike(column,email){calls.push({column,email});return this;},async maybeSingle(){return {data:{id:42,email:'student@example.invalid'},error:null};}};},
        async rpc(name,args){calls.push({name,args});return {data:{documents:name==='update_student_document_workspace'?{pieceIdentite:{...args.p_document,status:'draft'}}:documents,expected:['pieceIdentite'],missing:[],complete:true,submitted:false,revision:'a'.repeat(32)}};}};
    const storage={async issueUpload(_db,input){calls.push({issue:input});if(error)throw Error(error);return {upload_url:'https://storage.example.invalid/signed-upload',ticket:'private-ticket'};},async finalizeUpload(_db,input){calls.push({finalize:input});if(error)throw Error(error);return descriptor;},async signedDocumentRead(_db,file){calls.push({read:file});return 'https://storage.example.invalid/signed-read';}};
    return {calls,handler:createHandler({getDb:()=>db,documentStorage:storage,authenticate:async()=>({email:'student@example.invalid',app_role:role})})};
}
test('20 MB upload obtains a signed URL bound to the actual session account and cannot use client owner identifiers',async()=>{
    const {handler,calls}=fixture();const out=parse(await handler({...post({action:'upload-url',documentKey:'pieceIdentite',name:'Pièce.pdf',type:'application/pdf',size:20_000_000,userId:999,email:'victim@example.invalid'}),queryStringParameters:{email:'victim@example.invalid'}}));
    assert.equal(out.status,200);assert.equal(out.ticket,'private-ticket');assert.equal(out.upload_url,'https://storage.example.invalid/signed-upload');
    assert.deepEqual(calls.find(call=>call.issue).issue,{userId:42,email:'student@example.invalid',key:'pieceIdentite',name:'Pièce.pdf',type:'application/pdf',size:20_000_000});
    assert.equal(calls.find(call=>call.column).email,'student@example.invalid');assert.equal(calls.filter(call=>call.name==='update_student_document_workspace').length,0);
});
test('oversized, unsupported and accepted file requests cannot obtain an upload URL',async()=>{
    for(const [body,status] of [[{size:20_000_001,type:'application/pdf'},413],[{size:0,type:'application/pdf'},400],[{size:200,type:'text/html'},415]]){
        const {handler,calls}=fixture();assert.equal(parse(await handler(post({action:'upload-url',documentKey:'pieceIdentite',name:'x',...body}))).status,status);assert.equal(calls.length,0);
    }
    const {handler,calls}=fixture({documents:{pieceIdentite:{...descriptor,status:'accepted'}}});assert.equal(parse(await handler(post({action:'upload-url',documentKey:'pieceIdentite',name:'x',type:'application/pdf',size:100}))).error,'DOCUMENT_ALREADY_ACCEPTED');assert.equal(calls.some(call=>call.issue),false);
});

test('an exhausted upload allowance asks for agency review without changing the existing dossier',async()=>{
    const {handler,calls}=fixture({error:'DOCUMENT_UPLOAD_QUOTA_EXCEEDED'});
    const out=parse(await handler(post({action:'upload-url',documentKey:'pieceIdentite',name:'x.pdf',type:'application/pdf',size:1})));
    assert.equal(out.status,429);assert.equal(out.error,'DOCUMENT_UPLOAD_QUOTA_EXCEEDED');
    assert.equal(calls.some(call=>call.name==='update_student_document_workspace'),false);
});
test('finalization uses the authenticated ticket and saves only its verified storage descriptor as a private draft',async()=>{
    const {handler,calls}=fixture();const out=parse(await handler(post({action:'save-upload',documentKey:'pieceIdentite',ticket:'verified-ticket',document:{...descriptor,data:'storage://evil'}})));
    assert.equal(out.status,200);assert.equal(out.documents.pieceIdentite.has_file,true);assert.equal(out.documents.pieceIdentite.data,undefined);assert.equal(out.documents.pieceIdentite.size_bytes,20_000_000);assert.equal(out.submission.submitted,false);
    assert.deepEqual(calls.find(call=>call.finalize).finalize,{userId:42,email:'student@example.invalid',key:'pieceIdentite',ticket:'verified-ticket'});
    const update=calls.find(call=>call.name==='update_student_document_workspace');assert.equal(update.args.p_action,'save');assert.deepEqual(update.args.p_document,descriptor);
});
test('untrusted registration/legacy JSON cannot inject a storage reference and failures never save a descriptor',async()=>{
    assert.equal(sanitizeDocuments({pieceIdentite:descriptor}),null);assert.equal(isDocumentFile(descriptor),true);
    const metadata=documentMetadata({pieceIdentite:descriptor}).pieceIdentite;assert.equal(metadata.has_file,true);assert.equal(metadata.data,undefined);assert.equal(metadata.document_revision,crypto.createHash('md5').update(marker).digest('hex'));
    const direct=fixture();assert.equal(parse(await direct.handler(post({action:'save',documentKey:'pieceIdentite',document:descriptor}))).status,400);assert.equal(direct.calls.length,0);
    for(const [error,status] of [['INVALID_DOCUMENT_UPLOAD',400],['DOCUMENT_UPLOAD_EXPIRED',400],['DOCUMENT_STORAGE_UNAVAILABLE',503],['DOCUMENT_UNSUPPORTED_TYPE',415],['DOCUMENT_TOO_LARGE',413]]){
        const {handler,calls}=fixture({error});const out=parse(await handler(post({action:'save-upload',documentKey:'pieceIdentite',ticket:'bad'})));assert.equal(out.status,status);assert.equal(out.error,error);assert.equal(calls.some(call=>call.name==='update_student_document_workspace'),false);
    }
});
test('student reads return a short-lived download URL and never expose the private storage path',async()=>{
    const {handler}=fixture({documents:{pieceIdentite:descriptor}});const out=parse(await handler({httpMethod:'GET',queryStringParameters:{documentKey:'pieceIdentite'}}));assert.equal(out.status,200);assert.equal(out.download_url,'https://storage.example.invalid/signed-read');assert.equal(out.document.name,descriptor.name);assert.equal(out.document.data,undefined);assert.doesNotMatch(JSON.stringify(out),/storage:\/\//);assert.ok(JSON.stringify(out).length<1000);
});
test('admin single-file reads sign the stored object instead of buffering a 20 MB document',async()=>{
    const calls=[],db={from(table){return {select(fields){calls.push({table,fields});return this;},ilike(){return this;},async maybeSingle(){return {data:{document:descriptor},error:null};}};},storage:{from(bucket){assert.equal(bucket,'student-documents');return {async createSignedUrl(path,seconds){calls.push({path,seconds});return {data:{signedUrl:'https://storage.example.invalid/admin-read'}};}};}}};
    const out=await loadStudentDocument(db,'student@example.invalid',{document_key:'pieceIdentite',document_source:'user'});assert.equal(out.download_url,'https://storage.example.invalid/admin-read');assert.equal(out.document.data,undefined);assert.equal(out.document.has_file,true);assert.equal(out.document.size_bytes,20_000_000);assert.doesNotMatch(JSON.stringify(out),/storage:\/\//);assert.equal(calls.find(call=>call.path).seconds,300);
});

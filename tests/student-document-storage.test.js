const test = require('node:test');
const assert = require('node:assert/strict');
const {BUCKET, MAX_BYTES, issueUpload, finalizeUpload, signedDocumentRead, parseStorageReference} = require('../netlify/functions/_lib/student-document-storage');
const secret = 'isolated-unit-test-secret-do-not-use-in-production';
const now = Date.UTC(2026,9,16,12), options = {secret,now};
const input = {userId: 42, email: 'student@example.invalid', key: 'pieceIdentite', name: 'identity.pdf', type: 'application/pdf', size: 8_000_000};
function fixture({size=input.size, type=input.type, prefix=Buffer.from('%PDF-1.7\n'), infoError=null, signedError=null, ignoreRange=false} = {}) {
    const calls = [], bucket = {
        async createSignedUploadUrl(path, settings) {calls.push({action:'upload',path,settings});return signedError ? {error:signedError} : {data:{signedUrl:'https://isolated.invalid/upload',path}};},
        async info(path) {calls.push({action:'info',path});return infoError ? {error:infoError} : {data:{size,contentType:type}};},
        async createSignedUrl(path,seconds) {calls.push({action:'read',path,seconds});return {data:{signedUrl:'https://isolated.invalid/read'}};}
    };
    const reservations = [];
    const db = {async rpc(name,args){assert.equal(name,'reserve_student_document_upload');reservations.push(args);return {data:true};},storage:{from(name){assert.equal(name,BUCKET);return bucket;}}};
    const fetchImpl = async (url, request) => {
        calls.push({action:'fetch',url,request});
        let sent = false;
        return {ok:true,status:ignoreRange?200:206,body:{getReader(){return {
            async read(){if(sent)return {done:true};sent=true;return {done:false,value:prefix};},
            async cancel(){calls.push({action:'cancel'});}
        };}}};
    };
    return {db,calls,fetchImpl,reservations};
}
async function issued(fixture, values={}) {
    const request = {...input,...values}, result = await issueUpload(fixture.db,request,options);
    return {...request,...result};
}
test('files larger than 1 Mo use a direct, non-overwriting signed upload and a tiny identity-bound ticket', async () => {
    const f=fixture(), result=await issued(f);
    assert.equal(MAX_BYTES,20_000_000);assert.equal(result.upload_url,'https://isolated.invalid/upload');
    assert.ok(result.ticket.length<1500);assert.deepEqual(f.calls[0].settings,{upsert:false});
    assert.match(f.calls[0].path,/^42\/pieceIdentite\/[0-9a-f-]{36}$/);
    const final = await finalizeUpload(f.db,result,{...options,fetchImpl:f.fetchImpl});
    assert.equal(final.size_bytes,input.size);assert.equal(final.type,input.type);assert.equal(final.name,input.name);
    assert.ok(JSON.stringify(final).length<300);assert.deepEqual(parseStorageReference(final.data).path,f.calls[0].path);
    assert.equal(f.calls.find(call=>call.action==='fetch').request.headers.Range,'bytes=0-1023');
    assert.equal(f.calls.filter(call=>call.action==='cancel').length,1);
});
test('each attempt gets a fresh immutable path; missing storage is an explicit unavailable error', async () => {
    const f=fixture();await issued(f);await issued(f);assert.notEqual(f.calls[0].path,f.calls[1].path);
    await assert.rejects(issued(fixture({signedError:{message:'bucket missing'}})),error=>error.code==='DOCUMENT_STORAGE_UNAVAILABLE');
});
test('invalid document sizes and unsupported types never ask storage to sign an upload', async () => {
    const f=fixture();
    for(const size of [0,-1,1.5,NaN,MAX_BYTES+1]) await assert.rejects(issued(f,{size}),error=>error.code===(size>MAX_BYTES?'DOCUMENT_TOO_LARGE':'INVALID_DOCUMENT'));
    for(const patch of [{type:'text/html'},{key:'../pieceIdentite'},{userId:'../42'},{email:''}])await assert.rejects(issued(f,patch));
    assert.equal(f.calls.length,0);
});
test('20 Mo inclusive works and the next byte is rejected', async () => {
    const f=fixture({size:MAX_BYTES}), request=await issued(f,{size:MAX_BYTES});
    assert.equal((await finalizeUpload(f.db,request,{...options,fetchImpl:f.fetchImpl})).size_bytes,MAX_BYTES);
});
test('tampered, expired and cross-account tickets cannot inspect or attach an object', async () => {
    const f=fixture(), request=await issued(f);
    for(const patch of [{userId:43},{email:'other@example.invalid'},{key:'ephoto'},{ticket:request.ticket+'x'},{ticket:'bad'}])
        await assert.rejects(finalizeUpload(f.db,{...request,...patch},{...options,fetchImpl:f.fetchImpl}),error=>error.code==='INVALID_DOCUMENT_UPLOAD');
    await assert.rejects(finalizeUpload(f.db,request,{...options,now:now+15*60*1000,fetchImpl:f.fetchImpl}),error=>error.code==='DOCUMENT_UPLOAD_EXPIRED');
    assert.equal(f.calls.filter(call=>call.action==='info').length,0);
});
test('actual object size, MIME and bytes are verified, independently of browser assertions', async () => {
    for(const [config,code] of [[{size:7_999_999},'INVALID_DOCUMENT_UPLOAD'],[{size:MAX_BYTES+1},'DOCUMENT_TOO_LARGE'],[{type:'text/html'},'DOCUMENT_UNSUPPORTED_TYPE'],[{prefix:Buffer.from('<html>')},'DOCUMENT_UNSUPPORTED_TYPE'],[{infoError:{message:'missing'}},'INVALID_DOCUMENT_UPLOAD']]) {
        const f=fixture(config), request=await issued(f);
        await assert.rejects(finalizeUpload(f.db,request,{...options,fetchImpl:f.fetchImpl}),error=>error.code===code);
    }
});
test('all four supported formats require their true signature', async () => {
    const entries=[['application/pdf',Buffer.from('%PDF-1.7')],['image/jpeg',Buffer.from([255,216,255,224])],['image/png',Buffer.from([137,80,78,71,13,10,26,10])],['image/webp',Buffer.from('RIFF1234WEBP')]];
    for(const [type,prefix] of entries) {
        const f=fixture({type,prefix}), request=await issued(f,{type});
        assert.equal((await finalizeUpload(f.db,request,{...options,fetchImpl:f.fetchImpl})).type,type);
    }
});
test('a gateway ignoring Range is canceled after the bounded header; no full arrayBuffer is used', async () => {
    const prefix=Buffer.alloc(MAX_BYTES);Buffer.from('%PDF-1.7').copy(prefix);
    const f=fixture({prefix,ignoreRange:true}), request=await issued(f);
    await finalizeUpload(f.db,request,{...options,fetchImpl:f.fetchImpl});
    assert.equal(f.calls.filter(call=>call.action==='cancel').length,1);
});
test('private downloads use short-lived signed URLs and malformed references never reach storage', async () => {
    const f=fixture(), request=await issued(f), descriptor=await finalizeUpload(f.db,request,{...options,fetchImpl:f.fetchImpl});
    assert.equal(await signedDocumentRead(f.db,descriptor),'https://isolated.invalid/read');
    assert.equal(f.calls.at(-1).seconds,300);
    for(const data of [descriptor.data+'/../other',descriptor.data.replace('/42/','/../'),'storage://student-contracts/42/file.pdf','data:application/pdf;base64,JVBERi0=','https://public.invalid/a']) {
        assert.equal(parseStorageReference(data),null);
        await assert.rejects(signedDocumentRead(f.db,{data}),error=>error.code==='INVALID_DOCUMENT');
    }
});
test('failed upload verification never removes any object or old submitted file', async () => {
    const f=fixture({prefix:Buffer.from('not a document')}), request=await issued(f);
    await assert.rejects(finalizeUpload(f.db,request,{...options,fetchImpl:f.fetchImpl}));
    assert.equal(f.calls.some(call=>/delete|remove|download/.test(call.action)),false);
});

test('quota accounting failures never issue URLs and signing failures retain their full allowance', async () => {
    const f=fixture({signedError:{message:'provider timeout'}});
    await assert.rejects(issued(f),/DOCUMENT_STORAGE_UNAVAILABLE/);
    assert.deepEqual(f.reservations,[{p_user_id:'42'}]);
    for (const result of [{data:false},{error:{code:'PGRST202'}},{data:null},{data:1}]) {
        const blocked=fixture();blocked.db.rpc=async()=>result;
        await assert.rejects(issued(blocked),/DOCUMENT_UPLOAD_QUOTA_EXCEEDED|DOCUMENT_STORAGE_UNAVAILABLE/);
        assert.equal(blocked.calls.length,0);
    }
    const allowed=fixture();await issued(allowed,{size:1});
    assert.deepEqual(allowed.reservations,[{p_user_id:'42'}]);
    assert.equal(allowed.calls.filter(call=>call.action==='upload').length,1);
});

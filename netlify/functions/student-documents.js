const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { sanitizeDocuments, documentMetadata, isDocumentFile } = require('./_lib/documents');
const storage = require('./_lib/student-document-storage');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const DOCUMENT_KEYS = new Set(['pieceIdentite','assr','jdc','justifDomicile','ephoto','certifHebergement','pieceHebergeur','pieceIdentiteParent','codeStudentCardFile']);
const normalizeEmail = value => String(value || '').trim().toLowerCase();
function parseDocuments(value) {
    if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return {}; } }
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function expectedDocumentKeys(user = {}, now = new Date()) {
    if (['code','code-etudiant','code-classique'].includes(String(user.forfait || '').trim().toLowerCase())) return [];
    if (user.code_obtained === true || ['true','oui'].includes(String(user.code_obtained || '').trim().toLowerCase())) return ['ephoto'];
    const keys = String(user.permis_invalide || '').toLowerCase() === 'oui'
        ? ['pieceIdentite','ephoto'] : ['pieceIdentite','assr','jdc','justifDomicile','ephoto'];
    if (String(user.is_heberge || '').toLowerCase() === 'oui') keys.push('certifHebergement','pieceHebergeur');
    const today = now.toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
    const birth = String(user.date_nais || '').slice(0,10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(birth) && Number.isFinite(new Date(birth).getTime()) && birth <= today) {
        let age = Number(today.slice(0,4)) - Number(birth.slice(0,4));
        if (today.slice(5) < birth.slice(5)) age--;
        if (age < 18) keys.push('pieceIdentiteParent');
    }
    return keys;
}
function missingDocumentKeys(expected, documents) {
    return expected.filter(key => !isDocumentFile(documents[key])
        || String(documents[key]?.status || '').toLowerCase() === 'rejected');
}
function workspacePayload(saved) {
    if (!saved || !Array.isArray(saved.expected) || !saved.documents) throw new Error('INVALID_DOCUMENT_SAVE_RESULT');
    const metadata = documentMetadata(saved.documents);
    for (const file of Object.values(metadata)) file.editable = saved.workflow_enabled!==false && file.status !== 'accepted';
    return { expected:saved.expected,documents:metadata,
        submission:{complete:saved.complete===true,submitted:saved.submitted===true,missing:saved.missing || [],
            revision:saved.revision || '',submitted_at:saved.submitted_at || null,workflow_enabled:saved.workflow_enabled!==false} };
}
const migrationMissing = error => ['PGRST202','42883','42P01'].includes(error?.code) && /student_document|document_drafts/i.test(String(error?.message));
async function loadStudent(supabase, email) {
    const pattern = email.replace(/[\\%_]/g,'\\$&');
    const result = await supabase.from('users').select('id,email,prenom,nom,documents,date_nais,forfait,numero_neph').ilike('email',pattern).maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) return null;
    const notification = await supabase.from('inscription_notifications').select('documents,permis_invalide,is_heberge')
        .ilike('user_email',pattern).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle();
    if (notification.error) throw notification.error;
    const student = {...result.data,documents:{...parseDocuments(notification.data?.documents),...parseDocuments(result.data.documents)}};
    return {...student,...await loadDocumentProfile(supabase,email,student)};
}
async function loadDocumentProfile(supabase,email,student) {
    const {documents,...profile}=student;
    const result=await supabase.rpc('student_document_profile',{p_email:email,p_profile:profile});
    if(result.error)throw result.error;
    return result.data || profile;
}
async function loadStudentIdentity(db,email) {
    const result = await db.from('users').select('id,email').ilike('email',email.replace(/[\\%_]/g,'\\$&')).maybeSingle();
    if (result.error) throw result.error;
    if (!result.data || !/^[1-9][0-9]*$/.test(String(result.data.id || ''))) throw new Error('STUDENT_NOT_FOUND');
    return {userId:result.data.id,email:normalizeEmail(result.data.email)};
}
function createHandler({ getDb = getSupabaseAdmin, documentStorage = storage, authenticate = async(event, db) => assertSessionActive(verifySession(getBearerToken(event), ['student','admin']), db) } = {}) {
    return async event => {
        const options = handleOptions(event); if (options) return options;
        if (!['GET','POST'].includes(event.httpMethod)) return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
        try {
            const db = getDb(), session = await authenticate(event,db);
            const requested = normalizeEmail(event.queryStringParameters?.email);
            const email = session.app_role === 'admin' && requested ? requested : normalizeEmail(session.email);
            if (!email) return response(400,{ok:false,error:'EMAIL_REQUIRED'});
            if (event.httpMethod === 'GET') {
                const result = await db.rpc('student_document_workspace',{p_email:email,p_include_draft:session.app_role!=='admin'});
                let saved = result.data;
                if (result.error) {
                    if (!migrationMissing(result.error)) throw result.error;
                    // Keep existing files readable while the explicit-validation migration is prepared.
                    // Writes never fall back to the previous automatic transmission RPC.
                    const student = await loadStudent(db,email);
                    if (student) {
                        const documents = parseDocuments(student.documents),expected = expectedDocumentKeys(student),missing = missingDocumentKeys(expected,documents);
                        saved = {documents,expected,missing,complete:missing.length===0,submitted:false,workflow_enabled:false};
                    }
                }
                if (!saved) return response(404,{ok:false,error:'STUDENT_NOT_FOUND'});
                const documents = parseDocuments(saved.documents), key = event.queryStringParameters?.documentKey;
                if (key !== undefined) {
                    if (!DOCUMENT_KEYS.has(key)) return response(400,{ok:false,error:'INVALID_DOCUMENT'});
                    const file = documents[key];
                    if (!file?.data) return response(404,{ok:false,error:'DOCUMENT_NOT_FOUND'});
                    if (storage.parseStorageReference(file.data)) {
                        const {data,...metadata}=file;
                        return response(200,{ok:true,document:metadata,download_url:await documentStorage.signedDocumentRead(db,file)});
                    }
                    if (!/^data:(image\/(png|jpeg|jpg|webp)|application\/pdf);base64,[a-zA-Z0-9+/=\r\n]+$/i.test(String(file.data))) return response(422,{ok:false,error:'DOCUMENT_INVALID_FILE'});
                    if (Buffer.byteLength(JSON.stringify({ok:true,document:file}),'utf8')>5_500_000) return response(413,{ok:false,error:'DOCUMENT_TOO_LARGE'});
                    return response(200,{ok:true,document:file});
                }
                return response(200,{ok:true,...workspacePayload(saved)});
            }
            const body = parseJsonBody(event), key = String(body?.documentKey || ''),action = String(body?.action || 'save');
            if (!['save','save-upload','upload-url','delete','submit'].includes(action)) return response(400,{ok:false,error:'INVALID_REQUEST'});
            if (action!=='submit' && !DOCUMENT_KEYS.has(key)) return response(400,{ok:false,error:'INVALID_DOCUMENT'});
            let savedDocument=null;
            if (action==='upload-url' || action==='save-upload') {
                if (action==='upload-url') {
                    const size=Number(body.size),type=String(body.type||'').trim().toLowerCase();
                    if (!Number.isInteger(size)||size<1) return response(400,{ok:false,error:'INVALID_DOCUMENT'});
                    if (size>storage.MAX_BYTES) return response(413,{ok:false,error:'DOCUMENT_TOO_LARGE'});
                    if (!['application/pdf','image/jpeg','image/png','image/webp'].includes(type)) return response(415,{ok:false,error:'DOCUMENT_UNSUPPORTED_TYPE'});
                    body.type=type;body.size=size;
                }
                const identity=await loadStudentIdentity(db,email);
                if (action==='upload-url') {
                    const current=await db.rpc('student_document_workspace',{p_email:email,p_include_draft:true});
                    if (current.error) throw current.error;
                    if (!current.data) throw new Error('STUDENT_NOT_FOUND');
                    if (current.data.documents?.[key]?.status==='accepted') throw new Error('DOCUMENT_ALREADY_ACCEPTED');
                    return response(200,{ok:true,...await documentStorage.issueUpload(db,{...identity,key,name:body.name,type:body.type,size:body.size})});
                }
                savedDocument=await documentStorage.finalizeUpload(db,{...identity,key,ticket:body.ticket});
            }
            const safe = action==='save' ? sanitizeDocuments({[key]:body?.document},{maxDocuments:1,maxDocumentLength:1_400_000}) : null;
            if (action==='save' && !safe?.[key]) return response(400,{ok:false,error:'INVALID_DOCUMENT'});
            if (action==='save') savedDocument=safe[key];
            const revision = String(action==='submit' ? body?.workspaceRevision || '' : body?.documentRevision || '');
            if (!['save','save-upload'].includes(action) && !/^[0-9a-f]{32}$/.test(revision)) return response(409,{ok:false,error:'DOCUMENT_CHANGED'});
            const result = await db.rpc('update_student_document_workspace',{p_email:email,p_action:action==='save-upload'?'save':action,p_key:action==='submit'?null:key,
                p_document:savedDocument,p_actor:session.email,p_revision:revision || null});
            if (result.error) throw result.error;
            const saved = result.data;
            const payload = workspacePayload(saved);
            if (saved.error) return response(saved.error==='DOCUMENTS_INCOMPLETE'?409:400,{ok:false,error:saved.error,...payload});
            return response(200,{ok:true,...payload});
        } catch(error) {
            console.error('student-documents:',error.message);
            const auth = ['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED','INSCRIPTION_PENDING','INSCRIPTION_REJECTED'].includes(error.message);
            const known = ['INVALID_DOCUMENT_UPLOAD','DOCUMENT_UPLOAD_EXPIRED','DOCUMENT_STORAGE_UNAVAILABLE','DOCUMENT_UPLOAD_QUOTA_EXCEEDED','DOCUMENT_UNSUPPORTED_TYPE','DOCUMENT_TOO_LARGE','DOCUMENT_READ_FAILED','INVALID_DOCUMENT','INVALID_REQUEST','DOCUMENT_CHANGED','DOCUMENT_NOT_FOUND','DOCUMENT_ALREADY_ACCEPTED','STUDENT_NOT_FOUND'].find(code => String(error.message).includes(code));
            const missing = migrationMissing(error);
            const status=auth?401:missing||known==='DOCUMENT_STORAGE_UNAVAILABLE'?503:known==='DOCUMENT_UPLOAD_QUOTA_EXCEEDED'?429:known==='DOCUMENT_TOO_LARGE'?413:known==='DOCUMENT_UNSUPPORTED_TYPE'?415:known==='DOCUMENT_READ_FAILED'?502:['STUDENT_NOT_FOUND','DOCUMENT_NOT_FOUND'].includes(known)?404:known==='DOCUMENT_CHANGED'?409:known?400:500;
            return response(status,
                {ok:false,error:auth ? 'AUTH_REQUIRED' : known || (missing ? 'DOCUMENT_MIGRATION_REQUIRED' : 'STUDENT_DOCUMENTS_FAILED')});
        }
    };
}
exports.handler = createHandler();
exports.createHandler = createHandler;
exports.expectedDocumentKeys = expectedDocumentKeys;
exports.parseDocuments = parseDocuments;
exports.loadDocumentProfile = loadDocumentProfile;
exports._test = { missingDocumentKeys,workspacePayload };

const crypto = require('node:crypto');
function normalizedEmail(value) { return String(value || '').trim().toLowerCase(); }
function normalizedName(value) { return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').trim().toLowerCase(); }
function parisDate(instant=new Date()) {
    const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(instant));
    const part=name=>parts.find(p=>p.type===name)?.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
}
function approvalPhrase(instant=new Date()) { const [y,m,d]=parisDate(instant).split('-'); return `Lue et approuvée le ${d}/${m}/${y}`; }
function sha256(buffer) { return crypto.createHash('sha256').update(buffer).digest('hex'); }
function preparationError(code,missing=[]) { return Object.assign(new Error(code),{code,missing,retryable:false}); }
async function read(query) { const result=await query;if(result.error)throw result.error;return result.data; }
async function readPdf(db,path,expectedHash) {
    if(!path||!expectedHash)throw preparationError('CONTRACT_PDF_UNAVAILABLE');
    const result=await db.storage.from('student-contracts').download(path);
    if(result.error||!result.data)throw result.error||preparationError('CONTRACT_PDF_UNAVAILABLE');
    const bytes=Buffer.from(await result.data.arrayBuffer());
    if(sha256(bytes)!==expectedHash)throw preparationError('CONTRACT_CHANGED');
    return bytes;
}
async function fileUrl(db,path) {if(!path)return '';const result=await db.storage.from('student-contracts').createSignedUrl(path,900);if(result.error)throw result.error;return result.data?.signedUrl||'';}
module.exports={normalizedEmail,normalizedName,parisDate,approvalPhrase,sha256,preparationError,read,readPdf,fileUrl};

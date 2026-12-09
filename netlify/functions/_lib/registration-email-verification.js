const crypto = require('node:crypto');
const { getEnv } = require('./auth');
const { consumeRateLimit } = require('./rate-limit');
const { response } = require('./http');

function proofHash(email, challenge, code) {
    const secret = getEnv('APP_SESSION_SECRET');
    if (!secret || secret.length < 32) throw new Error('EMAIL_VERIFICATION_UNAVAILABLE');
    return crypto.createHmac('sha256', secret).update('registration-email:' + email + ':' + challenge + ':' + code).digest('hex');
}
function linkHash(email, token) {
    const secret = getEnv('APP_SESSION_SECRET');
    if (!secret || secret.length < 32) throw new Error('EMAIL_VERIFICATION_UNAVAILABLE');
    return crypto.createHmac('sha256', secret).update('registration-mail-link:' + email + ':' + token).digest('hex');
}
async function consumeProof(db,email,hash) {
    const {data,error}=await db.from('password_reset_tokens').update({used_at:new Date().toISOString()})
        .eq('user_email',email).eq('token_hash',hash).is('used_at',null).gt('expires_at',new Date().toISOString())
        .select('id').maybeSingle();
    if(error)throw error;
    return data ? null : response(400,{ok:false,error:'EMAIL_VERIFICATION_REQUIRED'});
}
async function verifyRegistrationEmail(db, event, body, email) {
    const ingress = await consumeRateLimit(event,{scope:'registration-email-ingress',limit:30,windowMs:1800000});
    if (!ingress.allowed) return response(429,{ok:false,error:'TOO_MANY_REQUESTS'});
    if(body.registration_email_link) {
        const token=String(body.registration_email_link);
        if(!/^[A-Za-z0-9_-]{43}$/.test(token))return response(400,{ok:false,error:'EMAIL_VERIFICATION_REQUIRED'});
        return consumeProof(db,email,linkHash(email,token));
    }
    const proof = body.email_verification;
    if (proof) {
        if (!/^[A-Za-z0-9_-]{24}$/.test(String(proof.challenge_id || '')) || !/^\d{6}$/.test(String(proof.code || '')))
            return response(400,{ok:false,error:'EMAIL_VERIFICATION_REQUIRED'});
        const rate = await consumeRateLimit(event,{scope:'registration-email-verify',identifier:proof.challenge_id,limit:5,windowMs:1800000});
        if (!rate.allowed) return response(429,{ok:false,error:'TOO_MANY_REQUESTS'});
        const hash = proofHash(email, proof.challenge_id, proof.code);
        return consumeProof(db,email,hash);
    }
    const rate = await consumeRateLimit(event,{scope:'registration-email-send',limit:10,windowMs:1800000});
    if (!rate.allowed) return response(429,{ok:false,error:'TOO_MANY_REQUESTS'});
    const challenge=crypto.randomBytes(18).toString('base64url');
    const pending=()=>response(202,{ok:true,verification_required:true,challenge_id:challenge});
    // Admission never depends on this destination budget: any prior mail link
    // stays usable for the whole window, from a different browser or IP.
    const global=await consumeRateLimit(event,{scope:'registration-email-global',identifier:'all-destinations',limit:60,windowMs:60000});
    if(!global.allowed)return pending();
    const destination=await consumeRateLimit(event,{scope:'registration-email-destination',identifier:email,limit:3,windowMs:1800000});
    if(!destination.allowed)return pending();
    const apiKey=getEnv('RESEND_API_KEY'),from=getEnv('RESEND_FROM_EMAIL');
    if (!apiKey || !from) throw new Error('EMAIL_VERIFICATION_UNAVAILABLE');
    const code=String(crypto.randomInt(1000000)).padStart(6,'0');
    const hash=proofHash(email,challenge,code);
    const {error}=await db.from('password_reset_tokens').insert({user_email:email,token_hash:hash,expires_at:new Date(Date.now()+600000).toISOString()});
    if(error)throw error;
    const mailToken=crypto.randomBytes(32).toString('base64url');
    const {error:linkError}=await db.from('password_reset_tokens').insert({user_email:email,token_hash:linkHash(email,mailToken),expires_at:new Date(Date.now()+1800000).toISOString()});
    if(linkError)throw linkError;
    const base=new URL(getEnv('URL',['SITE_URL']) || 'https://autoecolebreteuil.com');
    if(!['https:','http:'].includes(base.protocol))throw Error('EMAIL_VERIFICATION_UNAVAILABLE');
    const link=base.origin+'/inscription.html#registration-email-link='+mailToken;
    const { withOutboundDeadline }=require('./outbound-deadline');
    const sent=await withOutboundDeadline(async signal=>{
        const result=await fetch('https://api.resend.com/emails',{method:'POST',signal,headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},
            body:JSON.stringify({from,to:email,subject:'Confirme ton adresse e-mail — Auto-École Breteuil',
                html:'<p>Pour confirmer ta demande d’inscription, saisis ce code dans le formulaire ouvert sur le site :</p><p style="font-size:28px">'+code+'</p><p>Code valable 10 minutes.</p><p>Tu peux aussi <a href="'+link+'">reprendre le formulaire avec ce lien personnel</a> pendant 30 minutes, avec l’adresse ayant reçu ce message. Aucun compte n’est créé sans compléter et confirmer le formulaire.</p><p>Ne transmets ni code ni lien à personne. Si tu n’as pas demandé cette inscription, ignore ce message.</p>'})});
        return result.ok;
    });
    if(!sent)throw new Error('EMAIL_VERIFICATION_UNAVAILABLE');
    // Identical path for new and existing identities: no account lookup occurs before proof.
    return pending();
}
module.exports={verifyRegistrationEmail,proofHash,linkHash};

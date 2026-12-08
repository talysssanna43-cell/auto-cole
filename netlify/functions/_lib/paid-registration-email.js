const crypto = require('node:crypto');
const { getEnv } = require('./auth');
const { verifyRegistrationEmail } = require('./registration-email-verification');
function signature(email, password, expiry, nonce) {
    const secret = getEnv('APP_SESSION_SECRET');
    if (!secret || secret.length < 32) throw Error('EMAIL_VERIFICATION_UNAVAILABLE');
    return crypto.createHmac('sha256', secret).update(JSON.stringify(['paid-registration-email',email,crypto.createHash('sha256').update(String(password)).digest('hex'),expiry,nonce])).digest('hex');
}
async function verifyPaidRegistrationEmail(db,event,body,email) {
    const password=body.registration?.password;
    const token=String(body.registration_email_authorization || '');
    const parts=/^(\d{13})\.([A-Za-z0-9_-]{24})\.([a-f0-9]{64})$/.exec(token);
    const expiry=parts ? Number(parts[1]) : 0;
    if (parts && expiry>Date.now() && expiry<=Date.now()+600000 &&
        crypto.timingSafeEqual(Buffer.from(parts[3],'hex'),Buffer.from(signature(email,password,parts[1],parts[2]),'hex'))) {
        return {authorization:token,verifiedAt:new Date().toISOString()};
    }
    const challenge=await verifyRegistrationEmail(db,event,body,email);
    if(challenge)return {response:challenge};
    const until=String(Date.now()+600000),nonce=crypto.randomBytes(18).toString('base64url');
    return {authorization:until+'.'+nonce+'.'+signature(email,password,until,nonce),verifiedAt:new Date().toISOString()};
}
module.exports={verifyPaidRegistrationEmail};

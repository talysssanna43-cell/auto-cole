const crypto = require('crypto');
const { getEnv } = require('./auth');
const { isExpressPack } = require('./catalog');

function approvalToken(ticket) {
    const secret = (getEnv('SUPABASE_JWT_SECRET') || getEnv('APP_SESSION_SECRET'));
    if (!secret || secret.length < 32) throw new Error('SESSION_SECRET_NOT_CONFIGURED');
    return crypto.createHmac('sha256', secret).update(JSON.stringify([
        'express-approval-v1', ticket.id, ticket.user_email, ticket.metadata.pack_id,
        ticket.metadata.approved_at, ticket.metadata.expires_at
    ])).digest('hex');
}

async function checkApproval(supabase, payload, packId, email) {
    if (!isExpressPack(packId)) return true;
    if (!/^[a-f0-9]{64}$/.test(payload.expressToken || '') || !payload.expressRequest) return false;
    const { data: ticket, error } = await supabase.from('support_tickets').select('*').eq('id', payload.expressRequest).maybeSingle();
    if (error) throw error;
    const m = ticket?.metadata;
    if (!m || m.kind !== 'express_request' || m.express_status !== 'approved' || m.pack_id !== packId
        || ticket.user_email.toLowerCase() !== email.toLowerCase() || !(Date.parse(m.expires_at) > Date.now())) return false;
    return crypto.timingSafeEqual(Buffer.from(approvalToken(ticket)), Buffer.from(payload.expressToken));
}

async function markApprovalPaid(supabase, requestId, packId, email, paymentReference) {
    if (!requestId || !isExpressPack(packId)) return;
    const { data: ticket, error } = await supabase.from('support_tickets').select('*').eq('id', requestId).maybeSingle();
    if (error) throw error;
    if (ticket?.metadata?.kind !== 'express_request' || ticket.metadata.pack_id !== packId
        || ticket.user_email.toLowerCase() !== email.toLowerCase()) throw new Error('EXPRESS_REQUEST_PAYMENT_MISMATCH');
    if (ticket.metadata.express_status === 'paid' && ticket.metadata.payment_reference === paymentReference) return;
    if (ticket.metadata.express_status !== 'approved') throw new Error('EXPRESS_REQUEST_NOT_APPROVED');
    const { error: updateError } = await supabase.from('support_tickets').update({
        metadata: { ...ticket.metadata, express_status: 'paid', paid_at: new Date().toISOString(), payment_reference: paymentReference },
        updated_at: new Date().toISOString()
    }).eq('id', requestId).eq('metadata->>express_status', 'approved');
    if (updateError) throw updateError;
}

module.exports = { approvalToken, checkApproval, markApprovalPaid };

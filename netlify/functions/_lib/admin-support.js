// Acknowledging a request is separate from answering or resolving it.
// Questionnaire storage remains available to evaluation and first-booking APIs.
function isEvaluationTicket(ticket) {
    return ticket?.metadata?.kind === 'evaluation_depart_intake'
        || String(ticket?.source_reference || '').startsWith('evaluation-depart:');
}

function isSupportTicket(ticket) {
    return Boolean(ticket) && ticket.category !== 'availability' && !isEvaluationTicket(ticket);
}

function supportRevision(ticket) {
    return ticket?.updated_at || ticket?.created_at || null;
}

function isSeenSupportTicket(ticket) {
    const metadata = ticket?.metadata || {};
    return Boolean(String(metadata.admin_seen_by || '').trim()) && Number.isFinite(Date.parse(metadata.admin_seen_at))
        && metadata.admin_seen_updated_at === supportRevision(ticket);
}

function countUnseenSupport(items) {
    return (items || []).filter((ticket) => isSupportTicket(ticket)
        && ticket.status === 'pending' && !isSeenSupportTicket(ticket)).length;
}

function matchSnapshot(query, ticket) {
    // Compare the complete JSON snapshot rather than replacing newer context.
    query = ticket.metadata == null ? query.is('metadata', null)
        : query.eq('metadata', JSON.stringify(ticket.metadata));
    query = ticket.updated_at == null ? query.is('updated_at', null)
        : query.eq('updated_at', ticket.updated_at);
    return ticket.status == null ? query.is('status', null) : query.eq('status', ticket.status);
}

async function markSupportSeen(supabase, id, body, session) {
    if (!id || !Object.prototype.hasOwnProperty.call(body, 'updated_at')) throw new Error('INVALID_REQUEST');
    for (let attempt = 0; attempt < 4; attempt += 1) {
        const current = await supabase.from('support_tickets').select('*').eq('id', id).maybeSingle();
        if (current.error) return current;
        if (!isSupportTicket(current.data)) throw new Error('INVALID_REQUEST');
        const ticket = current.data;
        if (body.updated_at !== supportRevision(ticket)) throw new Error('SUPPORT_REQUEST_CHANGED');
        if (isSeenSupportTicket(ticket)) return current;
        const metadata = {
            ...(ticket.metadata || {}),
            admin_seen_at: new Date().toISOString(),
            admin_seen_by: session.email,
            admin_seen_updated_at: supportRevision(ticket)
        };
        const result = await matchSnapshot(supabase.from('support_tickets').update({ metadata }).eq('id', id), ticket)
            .select('*').maybeSingle();
        if (result.error || result.data) return result;
        // Another administrator may have acknowledged this same revision or
        // added metadata. Reread it before merging; do not overwrite that work.
    }
    throw new Error('SUPPORT_REQUEST_CHANGED');
}

module.exports = {
    isEvaluationTicket, isSupportTicket, supportRevision, isSeenSupportTicket,
    countUnseenSupport, matchSnapshot, markSupportSeen
};

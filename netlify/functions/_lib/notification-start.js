// Owner-requested reset of notification queues; historical records stay intact.
const NOTIFICATION_START = '2026-09-14T13:57:45.000Z';

function pendingDocumentCount(value, createdAt) {
    let documents = value || {};
    if (typeof documents === 'string') {
        try { documents = JSON.parse(documents); } catch { return 0; }
    }
    return Object.values(documents).filter(document => {
        const status = String(document?.status || '').toLowerCase();
        const pending = status === 'pending' || (!status && Boolean(document?.data || document?.name));
        return pending && new Date(document?.uploaded_at || createdAt).getTime() >= Date.parse(NOTIFICATION_START);
    }).length;
}

module.exports = { NOTIFICATION_START, pendingDocumentCount };

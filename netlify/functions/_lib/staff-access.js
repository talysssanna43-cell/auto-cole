// Explicit capabilities, never an alias that turns staff into administrators.
const STAFF_ROLES = ['secretary', 'marketing'];
const SECRETARY_PLANNING_TYPES = new Set(['students','student-index','student-details','instructors','vehicles','exam-slot-check','booking-slot-check','booked-slots','global-stats','cancellation-requests','cancellation-attachment','student-availabilities']);
function assertPlanningAccess(session, type) {
    if (session.app_role === 'admin') return;
    if (session.app_role !== 'secretary' || !SECRETARY_PLANNING_TYPES.has(type)) throw new Error('FORBIDDEN');
}
function assertPageDataAccess(session, resource, method, action) {
    if (session.app_role === 'admin') return;
    if (session.app_role !== 'secretary' || !['contact','support','availability'].includes(resource)) throw new Error('FORBIDDEN');
    if (method === 'GET') return;
    if (method !== 'POST' || !['update','mark_seen'].includes(action)) throw new Error('FORBIDDEN');
}
function staffTableMissing(error) { return ['42P01','PGRST205'].includes(error?.code) && /staff_accounts/i.test(error?.message || ''); }
module.exports = { STAFF_ROLES, assertPlanningAccess, assertPageDataAccess, staffTableMissing };

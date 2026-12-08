const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { parseParisLocal } = require('./_lib/booking-date');
const { resolveInstructor } = require('./admin-block-unavailable')._test;
const { readConfirmedPlanningSlot } = require('./_lib/planning-slot-response');

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, {ok:false,error:'METHOD_NOT_ALLOWED'});
    try {
        const session = verifySession(getBearerToken(event), ['admin','secretary']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const body = parseJsonBody(event);
        const start = parseParisLocal(body?.date, body?.start_time);
        const end = parseParisLocal(body?.date, body?.end_time);
        if (!start || !end || end<=start || !body?.instructor) return response(400,{ok:false,error:'INVALID_SLOT_DATA'});
        const teacher = await resolveInstructor(db, String(body.instructor).slice(0,120));
        const {data,error} = await db.rpc('admin_open_planning_slot',{
            p_start:start.toISOString(),p_end:end.toISOString(),p_teacher:teacher.label
        });
        if (error) {
            if (error.code === 'PGRST202') return response(503,{ok:false,error:'OPENING_NOT_INSTALLED',
                message:'La mise à jour des ouvertures exceptionnelles doit être installée en base. Aucun créneau modifié.'});
            throw error;
        }
        if (!data?.ok) throw new Error('OPENING_FAILED');
        const slot = await readConfirmedPlanningSlot(db, data, { expectedStatuses: ['available'] });
        return response(200,{ ...data, slot });
    } catch(error) {
        const auth = ['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED'].includes(error.message);
        const invalidSchedule = ['INVALID_SLOT_TIME','INVALID_SLOT_DURATION','OUTSIDE_WORKING_HOURS'].includes(error.message);
        const conflict = ['SLOT_HAS_RESERVATIONS','OVERLAPPING_BLOCK','SLOT_IN_PAST','INSTRUCTOR_NOT_FOUND','INSTRUCTOR_NOT_AVAILABLE','AMBIGUOUS_INSTRUCTOR','INVALID_SLOT_DATA'].includes(error.message);
        if (invalidSchedule) return response(400, { ok:false, error:error.message,
            message:'Choisis un créneau de cours dans les horaires du moniteur, en respectant les pauses. Aucun créneau modifié.' });
        return response(auth?401:conflict?409:500,{ok:false,error:auth?'AUTH_REQUIRED':conflict?error.message:'OPENING_FAILED'});
    }
};

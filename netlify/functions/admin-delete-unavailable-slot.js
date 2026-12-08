const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { readConfirmedPlanningSlot } = require('./_lib/planning-slot-response');
const { assertLessonSchedule, resolveScheduleInstructor } = require('./_lib/booking-rpc');

function text(value, max = 200) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['admin','secretary']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        if (event.httpMethod === 'GET') {
            const params = event.queryStringParameters || {};
            const instructor = text(params.instructor, 120);
            const slots = [];
            const pageSize = 500;
            for (let offset = 0; ; offset += pageSize) {
                let query = supabase
                    .from('slots')
                    .select('id,start_at,end_at,instructor,status,notes')
                    .eq('status', 'indisponible')
                    .order('start_at', { ascending: true })
                    .order('id', { ascending: true })
                    .range(offset, offset + pageSize - 1);
                if (instructor) query = query.eq('instructor', instructor);
                const { data, error } = await query;
                if (error) throw error;
                slots.push(...(data || []));
                if (!data || data.length < pageSize) break;
            }
            return response(200, { ok: true, slots });
        }

        const body = parseJsonBody(event);
        const slotId = text(body?.slot_id, 80);
        if (!slotId) return response(400, { ok: false, error: 'SLOT_ID_REQUIRED' });

        const { data: slot, error: slotError } = await supabase
            .from('slots')
            .select('id,status,start_at,end_at,instructor')
            .eq('id', slotId)
            .maybeSingle();
        if (slotError) throw slotError;
        if (!slot) return response(404, { ok: false, error: 'SLOT_NOT_FOUND' });
        if (slot.status !== 'indisponible') {
            return response(409, { ok: false, error: 'SLOT_IS_NOT_UNAVAILABLE' });
        }

        const { data: reservations, error: reservationError } = await supabase
            .from('reservations').select('id').eq('slot_id', slotId).limit(1);
        if (reservationError) throw reservationError;
        if (reservations?.length) return response(409, { ok: false, error: 'SLOT_HAS_RESERVATIONS' });

        let canReopenAsLesson = true;
        try {
            assertLessonSchedule(await resolveScheduleInstructor(supabase, slot.instructor), new Date(slot.start_at), new Date(slot.end_at));
        } catch (error) {
            if (error.message !== 'INVALID_SLOT_TIME') throw error;
            // A wider unavailable block can span a break. Remove the block
            // without creating an available lesson that includes that break.
            canReopenAsLesson = false;
        }
        if (canReopenAsLesson && new Date(slot.end_at).getTime() > Date.now()
            && (new Date(slot.end_at) - new Date(slot.start_at)) / 60000 <= 135) {
            const {data,error} = await supabase.rpc('admin_open_planning_slot', {
                p_start:slot.start_at,p_end:slot.end_at,p_teacher:slot.instructor
            });
            if (error) {
                if (error.code === 'PGRST202') return response(503,{ok:false,error:'OPENING_NOT_INSTALLED'});
                throw error;
            }
            if (!data?.ok) return response(409, data || {ok:false,error:'SLOT_NOT_AVAILABLE'});
            const confirmedSlot = await readConfirmedPlanningSlot(supabase, data, { expectedStatuses: ['available'] });
            return response(200, { ...data, slot: confirmedSlot });
        }

        const { data: deleted, error: deleteError } = await supabase
            .from('slots')
            .delete()
            .eq('id', slotId)
            .eq('status', 'indisponible')
            .select('id');
        if (deleteError) throw deleteError;
        if (!deleted?.length) return response(409, { ok: false, error: 'SLOT_IS_NOT_UNAVAILABLE' });

        return response(200, { ok: true });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        if (['INVALID_SLOT_TIME','INVALID_SLOT_DURATION','OUTSIDE_WORKING_HOURS'].includes(error.message)) {
            return response(400, { ok:false, error:error.message,
                message:'Ce créneau doit respecter les horaires et les pauses du moniteur. Aucun créneau modifié.' });
        }
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('admin-delete-unavailable-slot:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'DELETE_UNAVAILABLE_SLOT_FAILED' });
    }
};

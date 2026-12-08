const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./auth');
const { handleOptions, parseJsonBody, response } = require('./http');
const { parseIsoDate } = require('./booking-date');
const { firstBookingEvaluationStatus } = require('./first-booking-evaluation');
const { studentContractBookingStatus, contractGateMessage } = require('./student-contract-gate');
const { STRIPE_SECOND_INSTALLMENT_OVERDUE_MESSAGE, CASH_SECOND_INSTALLMENT_OVERDUE_MESSAGE,
    AGENCY_SECOND_INSTALLMENT_NOT_RECEIVED_MESSAGE } = require('./student-payment-gate');
const { getPack } = require('./pack-change');
const lessonSchedule = require('../../../assets/js/lesson-schedule');
const { withInstructorColumns } = require('./instructor-profile-columns');
const { isRetiredInstructor } = require('./instructor-visibility');
const { readPlanningVehicles,vehicleAvailableForRange,planningVehicleId,LEGACY_VEHICLES } = require('./planning-vehicles');
const { refreshSupplementalPlan } = require('./supplemental-lesson-integration');

const AUTH_ERRORS = new Set(['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED','INSCRIPTION_PENDING','INSCRIPTION_REJECTED','ACCOUNT_NOT_APPROVED']);
const CONFLICT_ERRORS = new Set(['SLOT_NOT_AVAILABLE','STUDENT_TIME_CONFLICT','STUDENT_PROFILE_CHANGED','VEHICLE_TIME_CONFLICT','VEHICLE_ALLOCATION_REQUIRED','INSUFFICIENT_BALANCE','SUNDAY_CLOSED','SLOT_IN_PAST','INCOMPATIBLE_PLANNING_MODE','INSTRUCTOR_NOT_AVAILABLE','AMBIGUOUS_INSTRUCTOR','OUTSIDE_WORKING_HOURS','JUSTIFICATION_REQUIRED','REQUEST_ALREADY_PROCESSED','RESERVATION_NOT_CANCELLABLE']);
const INPUT_ERRORS = new Set(['INVALID_BODY','INVALID_SLOT_DATA','INVALID_SLOT_DURATION','INVALID_SLOT_TIME','INVALID_VEHICLE','INVALID_CANCELLATION_REQUEST','INVALID_DECISION','ADMIN_REASON_REQUIRED']);
const NOT_FOUND_ERRORS = new Set(['STUDENT_NOT_FOUND','RESERVATION_NOT_FOUND','REQUEST_NOT_FOUND','SLOT_NOT_FOUND']);
const ACTIVE_BOOKING_STATUSES = new Set(['upcoming', 'booked', 'pending', 'done', 'completed']);

function bookingFailure(error, fallback = 'BOOKING_FAILED') {
    const reason = String(error?.message || error?.error || '');
    if (reason === 'AGENCY_SECOND_INSTALLMENT_NOT_RECEIVED') return response(409, {
        ok: false, error: reason, message: AGENCY_SECOND_INSTALLMENT_NOT_RECEIVED_MESSAGE,
        paymentGate: { blocked: true, reason: 'agency_installment_not_received' }
    });
    if (reason === 'CASH_SECOND_INSTALLMENT_OVERDUE') return response(409, {
        ok: false, error: reason, message: CASH_SECOND_INSTALLMENT_OVERDUE_MESSAGE,
        paymentGate: { blocked: true, reason: 'cash_installment_overdue' }
    });
    if (reason === 'STRIPE_SECOND_INSTALLMENT_OVERDUE') return response(409, {
        ok: false, error: reason, message: STRIPE_SECOND_INSTALLMENT_OVERDUE_MESSAGE,
        paymentGate: { blocked: true }
    });
    if (reason === 'STUDENT_CONTRACT_STATUS_UNAVAILABLE') return response(503, { ok: false, error: reason,
        message: 'La vérification de ton contrat est indisponible. Réessaie dans un instant.' });
    if (reason === 'CONTRACT_EARLY_START_CONSENT_REQUIRED') return response(409, { ok:false, error:reason,
        message:'Ce créneau est avant la fin du délai de rétractation. Une demande de démarrage anticipé doit être enregistrée pour ce contrat.' });
    if (reason === 'PROFESSIONAL_FIRST_PAYMENT_REQUIRED') return response(409, { ok:false, error:reason,
        message: fallback.startsWith('ADMIN_')
            ? 'Stripe doit confirmer le premier versement de cet élève avant la réservation.'
            : 'Tu pourras réserver dès que Stripe aura confirmé ton premier versement. Tu peux le retrouver dans Mon parcours.' });
    if (reason === 'PROFESSIONAL_NEXT_PAYMENT_REQUIRED') return response(409, { ok:false, error:reason,
        message: fallback.startsWith('ADMIN_')
            ? 'Ce créneau dépasse les cours couverts par les versements confirmés. Choisis un créneau plus court ou attends le prochain versement.'
            : 'Ce créneau dépasse le nombre de cours que tu as réglés. Choisis un créneau plus court ou consulte ton échéancier dans Mon parcours.' });
    if (reason === 'STUDENT_CONTRACT_REQUIRED') return response(409, { ok: false, error: reason,
        message: fallback.startsWith('ADMIN_')
            ? 'Le contrat de cet élève doit être signé par l’élève et l’agence avant de réserver ses cours.'
            : contractGateMessage(error.contractGate),
        contractGate: error.contractGate || { required: true, completed: false, blocked: true,
            reason: 'contract_signature_required', contract_id: null,
            contract_url: 'espace-eleve.html#mon-parcours-contract', evaluation_completed: true } });
    if (reason === 'INITIAL_EVALUATION_STATUS_UNAVAILABLE') return response(503, { ok: false, error: reason,
        message: 'La vérification de ta fiche est indisponible. Réessaie dans un instant.' });
    if (reason === 'INITIAL_EVALUATION_REQUIRED') return response(409, { ok: false, error: reason,
        message: 'Complète ta fiche générale avant de réserver ton premier cours. Les réponses confidentielles restent facultatives.',
        bookingGate: error.bookingGate || { required: true, completed: false, blocked: true,
            reason: 'questionnaire_required', evaluation_url: 'evaluation-depart.html' } });
    if (reason === 'ARCHIVED_CONTRACT') return response(409, {ok:false,error:reason,message:'Cette séance appartient à un contrat terminé. Son historique est conservé et ne peut pas être utilisé sur le nouveau solde.'});
    if (reason === 'LESSON_FORMAT_REQUIRED') return response(409, { ok:false, error:reason,
        message:'La duree du forfait doit etre confirmee par l’agence avant de reserver. Aucun solde modifie.' });
    if (AUTH_ERRORS.has(reason)) return response(401, { ok:false,error:'AUTH_REQUIRED' });
    if (reason === 'CONSECUTIVE_COURSE_LIMIT') return response(409, {ok:false,error:reason});
    if (CONFLICT_ERRORS.has(reason)) return response(409, { ok:false,error:reason });
    if (INPUT_ERRORS.has(reason)) return response(400, { ok:false,error:reason });
    if (NOT_FOUND_ERRORS.has(reason)) return response(404, { ok:false,error:reason });
    console.error(fallback, error?.code || 'UNEXPECTED_ERROR');
    return response(500, { ok:false,error:fallback });
}

const vehicleId = planningVehicleId;

function normalized(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

function isAcceleratedPack(value) {
    return /^(tarif-)?(accelere(-auto)?|(aac|supervisee)(-auto)?-accelere)(-[0-9]+)?$/.test(normalized(value));
}

function assertNailAfternoonSlot(instructor, start, end) {
    if (normalized(instructor).split(/\s+/)[0] !== 'nail') return;
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris',
        year: 'numeric', month: '2-digit', day: '2-digit' }).format(start);
    if (date >= '2026-11-01') {
        const endClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(end);
        if (endClock > '13:00') throw new Error('INSTRUCTOR_NOT_AVAILABLE');
        return;
    }
    if (lessonSchedule.usesPauseSchedule(instructor, date)) return;
    const clock = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });
    const parts = clock.formatToParts(start);
    const minutes = Number(parts.find(part => part.type === 'hour').value) * 60
        + Number(parts.find(part => part.type === 'minute').value);
    const duration = (end - start) / 60000;
    const isShort = (minutes === 900 || minutes === 945) && duration === 45
        && start.getUTCSeconds() === 0 && start.getUTCMilliseconds() === 0;
    if (minutes < 1020 && minutes + duration > 900 && !isShort) {
        throw new Error('INCOMPATIBLE_PLANNING_MODE');
    }
}

function assertLessonSchedule(instructor, start, end) {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const local = value => {
        const parts = formatter.formatToParts(value);
        const part = type => parts.find(item => item.type === type).value;
        return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
    };
    const from = local(start), to = local(end);
    if (!(lessonSchedule.usesCourseSchedule || lessonSchedule.usesPauseSchedule)(instructor, from.date)) return;
    if (from.date !== to.date || start.getUTCSeconds() || start.getUTCMilliseconds()
        || end.getUTCSeconds() || end.getUTCMilliseconds()
        || !lessonSchedule.isCourseRange(instructor, from.time, to.time, from.date)) {
        throw new Error('INVALID_SLOT_TIME');
    }
}

async function resolveScheduleInstructor(supabase, instructor) {
    const key = lessonSchedule.instructorKey(instructor);
    const data = await withInstructorColumns(async fields => {
        const result = await supabase.from('instructors').select(fields)
            .eq('is_active', true).limit(300);
        if (result.error) throw result.error;
        return result.data;
    }, ['prenom', 'extra_ten_minute_breaks', 'no_automatic_breaks', 'break_schedule_history', 'is_active'],
    ['extra_ten_minute_breaks', 'no_automatic_breaks', 'break_schedule_history']);
    const matches = (data || []).filter(row => lessonSchedule.instructorKey(row.prenom) === key);
    if (matches.length > 1) throw new Error('AMBIGUOUS_INSTRUCTOR');
    return matches[0] || instructor;
}

function lessonUnitForProfile(profile) {
    if ([45, 120].includes(Number(profile?.lesson_unit_minutes))) return Number(profile.lesson_unit_minutes);
    // All current `tarif-*` products are sold as 45-minute lessons. The
    // fallback only runs while the database has not received the newer RPC.
    if (String(profile?.forfait || '').toLowerCase().startsWith('tarif-')) return 45;
    return Number(profile?.lesson_unit_minutes) === 45 ? 45 : 120;
}

function parisWeekKey(value) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date(value));
    const part = (type) => Number(parts.find((item) => item.type === type)?.value || 0);
    const year = part('year');
    const month = part('month');
    const day = part('day');
    if (!year || !month || !day) return '';
    const localDay = new Date(Date.UTC(year, month - 1, day));
    const mondayOffset = (localDay.getUTCDay() + 6) % 7;
    localDay.setUTCDate(localDay.getUTCDate() - mondayOffset);
    return localDay.toISOString().slice(0, 10);
}

function coursesForRange(start, end, lessonUnitMinutes) {
    const minutes = (new Date(end).getTime() - new Date(start).getTime()) / 60000;
    return Math.max(0, Math.ceil(minutes / (lessonUnitMinutes === 45 ? 45 : 120)));
}

function activeBooking(row) {
    return ACTIVE_BOOKING_STATUSES.has(String(row?.status || 'upcoming').toLowerCase());
}

function missingWeeklyBookingRpc(error) {
    return error?.code === 'PGRST202'
        && /book_lesson_with_weekly_limit/i.test(String(error?.message || error?.details || ''));
}

async function loadBookingProfile(supabase, email) {
    const { data, error } = await supabase.from('users')
        .select('id,email,forfait,lesson_unit_minutes,transmission_type')
        .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
        .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('STUDENT_NOT_FOUND');
    return data;
}

async function repairUnambiguousAutomaticProfile(supabase, profile, vehicle, vehicles) {
    if (!vehicle || getPack(profile?.forfait)?.transmission !== 'auto' || profile?.transmission_type === 'auto') return profile;
    const entry=typeof vehicle==='object' && vehicle ? vehicle
        : (vehicles || LEGACY_VEHICLES).find(row=>row.id===vehicle)
            || (await readPlanningVehicles(supabase)).find(row=>row.id===vehicle);
    if (entry?.transmission !== 'auto') return profile;
    let updateQuery = supabase.from('users')
        .update({ transmission_type: 'auto' })
        .eq('id', profile.id)
        .eq('forfait', profile.forfait);
    updateQuery = profile?.transmission_type == null
        ? updateQuery.is('transmission_type', null)
        : updateQuery.eq('transmission_type', profile.transmission_type);
    const { data, error } = await updateQuery.select('id,email,forfait,lesson_unit_minutes,transmission_type').maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('STUDENT_PROFILE_CHANGED');
    return data;
}

async function weeklyLimitDetail(supabase, profile, start, end) {
    const unit = lessonUnitForProfile(profile);
    const requested = coursesForRange(start, end, unit);
    const weekKey = parisWeekKey(start);
    const { data: reservations, error } = await supabase.from('reservations')
        .select('status,lesson_unit_minutes,slots(start_at,end_at)')
        .ilike('email', String(profile.email || '').replace(/[\\%_]/g, '\\$&'))
        .limit(3000);
    if (error) throw error;
    const used = (reservations || []).reduce((total, reservation) => {
        const slot = reservation?.slots;
        if (!activeBooking(reservation) || !slot?.start_at || !slot?.end_at || parisWeekKey(slot.start_at) !== weekKey) return total;
        const reservationUnit = Number(reservation.lesson_unit_minutes) === 45 ? 45 : unit;
        return total + coursesForRange(slot.start_at, slot.end_at, reservationUnit);
    }, 0);
    return { limit: 4, used, requested, total: used + requested, week_start: weekKey };
}

async function bookWithExistingAtomicRpc(supabase, args) {
    // Historical instructor handling belongs to the same transaction as the
    // reservation. A failed availability check must not create a free slot.
    const { data, error } = await supabase.rpc('book_lesson_atomic', args);
    if (error) throw error;
    if (!data?.ok) throw new Error(data?.error || 'INVALID_BOOKING_RESPONSE');
    return data;
}

async function bookWithWeeklyFallback(supabase, args, vehicles) {
    let profile = await loadBookingProfile(supabase, args.p_email);
    profile = await repairUnambiguousAutomaticProfile(supabase, profile, args.p_vehicle_id, vehicles);
    let weekly = null;
    if (!isAcceleratedPack(profile.forfait)) {
        weekly = await weeklyLimitDetail(supabase, profile, args.p_start_at, args.p_end_at);
        if (weekly.total > weekly.limit) {
            if (args.p_actor_role !== 'admin') return { ok: false, error: 'WEEKLY_COURSE_LIMIT', weekly };
            if (args.p_confirm_weekly_override !== true) return { ok: false, error: 'WEEKLY_LIMIT_CONFIRMATION_REQUIRED', weekly };
        }
    }
    const data = await bookWithExistingAtomicRpc(supabase, {
        p_start_at: args.p_start_at,
        p_end_at: args.p_end_at,
        p_instructor: args.p_instructor,
        p_email: args.p_email,
        p_actor_role: args.p_actor_role,
        p_vehicle_id: args.p_vehicle_id
    });
    return data?.ok && weekly && weekly.total > weekly.limit ? { ...data, weekly_override: true, weekly } : data;
}

function makeBookHandler(role) {
    return async (event) => {
        const options = handleOptions(event);
        if (options) return options;
        if (event.httpMethod !== 'POST') return response(405, { ok:false,error:'METHOD_NOT_ALLOWED' });
        try {
            // The legacy RPC calls office bookings "admin". This dedicated
            // operation admits active secretaries; it never changes their JWT
            // or grants access to any other administrator capability.
            const session = verifySession(getBearerToken(event), role === 'admin' ? ['admin','secretary'] : [role]);
            const supabase = getSupabaseAdmin();
            await assertSessionActive(session, supabase);
            const body = parseJsonBody(event);
            if (!body) throw new Error('INVALID_BODY');
            const start = parseIsoDate(body.start_at), end = parseIsoDate(body.end_at);
            const instructor = String(body.instructor || '').trim().slice(0,120);
            const email = String(role === 'admin' ? body.email || '' : session.email || '').trim().toLowerCase();
            if (!start || !end || !instructor || !email || end<=start || end-start>135*60000) throw new Error('INVALID_SLOT_DATA');
            if (isRetiredInstructor(instructor)) throw new Error('INSTRUCTOR_NOT_AVAILABLE');
            assertLessonSchedule(await resolveScheduleInstructor(supabase, instructor), start, end);
            if (role === 'student') {
                const contractGate = await studentContractBookingStatus(supabase, email);
                if (contractGate.blocked) {
                    const required = new Error('STUDENT_CONTRACT_REQUIRED');
                    required.contractGate = contractGate;
                    throw required;
                }
                const bookingGate = await firstBookingEvaluationStatus(supabase, email);
                if (bookingGate.blocked) {
                    const required = new Error('INITIAL_EVALUATION_REQUIRED');
                    required.bookingGate = bookingGate;
                    throw required;
                }
            }
            try {
                assertNailAfternoonSlot(instructor, start, end);
            } catch (scheduleError) {
                const {data: opened, error: openingError} = await supabase.rpc('has_planning_opening', {
                    p_start:start.toISOString(), p_end:end.toISOString(), p_teacher:instructor
                });
                if (openingError || opened !== true) throw scheduleError;
            }
            let vehicle = null;
            let planningVehicles;
            if (role === 'admin') {
                // Respect an explicit automatic-car selection; transmission alone
                // retains the historical first-car default for older admin clients.
                const selectedVehicle = body.vehicle_id || body.vehicle_name;
                planningVehicles = await readPlanningVehicles(supabase);
                const available = planningVehicles.filter(entry=>vehicleAvailableForRange(entry,start,end));
                vehicle = selectedVehicle ? vehicleId(selectedVehicle,available)
                    : body.transmission_type === 'auto'
                        ? (available.find(entry=>entry.id==='c4' && entry.transmission==='auto') || available.find(entry=>entry.transmission==='auto'))?.id : null;
                if (!vehicle) throw new Error('INVALID_VEHICLE');
                const selected=available.find(entry=>entry.id===vehicle);
                if (['auto','manual'].includes(body.transmission_type) && selected.transmission!==body.transmission_type) throw new Error('INVALID_VEHICLE');
                // Apply this repair before the installed weekly RPC, as well as its fallback.
                // The stored, known pack is the evidence; a client pack label is not.
                if (selected.transmission === 'auto') {
                    const profile = await loadBookingProfile(supabase, email);
                    await repairUnambiguousAutomaticProfile(supabase, profile, selected, planningVehicles);
                }
            }
            const bookingArgs = {
                p_start_at:start.toISOString(),p_end_at:end.toISOString(),p_instructor:instructor,
                p_email:email,p_actor_role:role,p_vehicle_id:vehicle,
                p_confirm_weekly_override:role === 'admin' && body.confirm_weekly_override === true
            };
            let { data,error } = await supabase.rpc('book_lesson_with_weekly_limit', bookingArgs);
            // Production has the proven atomic booking RPC, but this project
            // has not yet received the later weekly-limit database migration.
            // Use the existing RPC with a server-side weekly guard until then.
            if (error && missingWeeklyBookingRpc(error)) {
                data = await bookWithWeeklyFallback(supabase, bookingArgs, planningVehicles);
                error = null;
            }
            if (error) throw error;
            if (data?.ok === false && ['WEEKLY_COURSE_LIMIT','WEEKLY_LIMIT_CONFIRMATION_REQUIRED'].includes(data.error)) {
                return response(409, data);
            }
            if (!data?.ok) throw new Error(data?.error || 'INVALID_BOOKING_RESPONSE');
            // The booking has already committed. A preparation outage must not
            // turn it into a failed booking or invite a second balance debit.
            try {
                const supplemental = await refreshSupplementalPlan(supabase, email);
                if (supplemental.storage_ready) data = { ...data, supplemental_plan: {
                    storage_ready: true, persisted: supplemental.persisted === true
                } };
            } catch (planError) {
                console.error('supplemental-booking-plan:', planError?.code || 'UNAVAILABLE');
            }
            return response(200,data);
        } catch (error) {
            // A timeout may follow a committed transaction. Never compensate by freeing a slot.
            return bookingFailure(error, `${role.toUpperCase()}_BOOK_SLOT_FAILED`);
        }
    };
}

module.exports = {
    makeBookHandler,
    bookingFailure,
    vehicleId,
    assertLessonSchedule,
    resolveScheduleInstructor,
    _test: { assertNailAfternoonSlot, assertLessonSchedule, bookWithWeeklyFallback, repairUnambiguousAutomaticProfile, coursesForRange, parisWeekKey, weeklyLimitDetail, isAcceleratedPack }
};

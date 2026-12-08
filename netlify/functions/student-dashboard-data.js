const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { annotateReservations, professionalPaidCourses, loadPendingPackChanges } = require('./_lib/lesson-contracts');
const { annotateLessonAttendance, isAbsent } = require('./_lib/lesson-attendance');
const { installmentSuspendedStudents, isPaymentSuspendedLesson, studentAgencyInstallmentReason } = require('./_lib/student-payment-gate');
const { professionalPackCapabilities } = require('./_lib/professional-pack-renewal');
const { readProfessionalOnboarding } = require('./_lib/professional-onboarding');

function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function isCourseBasedPack(value) {
    return String(value || '').toLowerCase().trim().startsWith('tarif-');
}

function inferLessonUnitMinutes(user) {
    const explicit = Number(user?.lesson_unit_minutes || 0);
    if (explicit === 45 || explicit === 120) return explicit;
    return isCourseBasedPack(user?.forfait || user?.pack) ? 45 : 120;
}

function durationHours(slot) {
    if (!slot?.start_at || !slot?.end_at) return 0;
    const start = new Date(slot.start_at);
    const end = new Date(slot.end_at);
    const hours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
    return Number.isFinite(hours) && hours > 0 ? hours : 0;
}

function effectiveStatus(reservation, nowMs = Date.now()) {
    const status = String(reservation.status || 'upcoming').toLowerCase();
    const endMs = reservation.slots?.end_at ? new Date(reservation.slots.end_at).getTime() : 0;
    if (status === 'done' || status === 'completed') return 'done';
    if (['upcoming', 'booked', 'pending'].includes(status) && endMs && endMs <= nowMs) return 'done';
    if (status === 'booked') return 'upcoming';
    return status;
}

function sessionFromReservation(reservation) {
    const slot = reservation.slots;
    if (!slot?.start_at || !slot?.end_at) return null;
    const startAt = new Date(slot.start_at);
    const endAt = new Date(slot.end_at);
    if (!Number.isFinite(startAt.getTime()) || !Number.isFinite(endAt.getTime())) return null;
    const paris = value => Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(value).map(part => [part.type, part.value]));
    const start = paris(startAt), end = paris(endAt);
    return {
        id: reservation.id,
        date: `${start.year}-${start.month}-${start.day}`,
        start_time: `${start.hour}:${start.minute}`,
        end_time: `${end.hour}:${end.minute}`,
        duration_hours: durationHours(slot),
        instructor: slot.instructor || 'Moniteur',
        status: effectiveStatus(reservation),
        notes: reservation.notes || '',
        slot_id: reservation.slot_id || null,
        lesson_contract_id: reservation.lesson_contract_id || null,
        lesson_unit_minutes: reservation.lesson_unit_minutes || null,
        counts_toward_balance: reservation.counts_toward_balance !== false,
        attendance: reservation.attendance || null, attendance_status: reservation.attendance_status || 'unrecorded',
        attendance_storage_ready: reservation.attendance_storage_ready !== false
    };
}

async function bankTransferCancelledSessions(supabase, studentId) {
    if (studentId == null || typeof supabase.rpc !== 'function') return [];
    const { data, error } = await supabase.rpc('student_bank_transfer_cancellation_history', {
        p_student_id: studentId
    });
    if (error?.code === 'PGRST202') return [];
    if (error || !Array.isArray(data)) throw new Error('STUDENT_PAYMENT_CANCELLATIONS_UNAVAILABLE', { cause: error });
    return data.filter(row => row.status === 'cancelled' && row.payment_cancellation_reason === 'bank_transfer_not_received')
        .flatMap(row => {
            const lesson = sessionFromReservation({ ...row, counts_toward_balance: false });
            return lesson ? [{ ...lesson, payment_cancellation_reason: row.payment_cancellation_reason }] : [];
        });
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['student', 'admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const requestedEmail = normalizeEmail(event.queryStringParameters?.email);
        const email = session.app_role === 'admin' && requestedEmail ? requestedEmail : normalizeEmail(session.email);
        if (!email) return response(400, { ok: false, error: 'EMAIL_REQUIRED' });

        let { data: user, error: userError } = await supabase
            .from('users')
            .select('id,prenom,nom,email,telephone,numero_neph,forfait,hours_goal,hours_completed_initial,transmission_type,lesson_unit_minutes,active_lesson_contract_id,contract_student_details')
            .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
            .maybeSingle();
        if (userError && /lesson_unit_minutes|schema cache|column/i.test(String(userError.message || userError.details || ''))) {
            const fallback = await supabase
                .from('users')
                .select('id,prenom,nom,email,telephone,numero_neph,forfait,hours_goal,hours_completed_initial,transmission_type')
                .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
                .maybeSingle();
            user = fallback.data;
            userError = fallback.error;
        }
        if (userError) throw userError;
        if (!user) return response(404, { ok: false, error: 'STUDENT_NOT_FOUND' });
        user.lesson_format_needs_review = isCourseBasedPack(user.forfait)
            && ![45, 120].includes(Number(user.lesson_unit_minutes));
        user.lesson_unit_minutes = inferLessonUnitMinutes(user);

        const [reservationResult, purchaseResult, historyResult, paymentHolds, paymentCancellations, paidCourses, packCapabilities, pendingPackChanges, professionalOnboarding] = await Promise.all([
            supabase
            .from('reservations')
            .select('id,email,status,notes,slot_id,lesson_contract_id,lesson_unit_minutes,slots(start_at,end_at,instructor)')
            .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
            .order('created_at', { ascending: false }),
            supabase.from('pack_purchase_orders')
                .select('id,pack_label,courses,amount_cents,status,paid_at')
                .eq('user_email', email).eq('status', 'paid_pending_review').order('paid_at', { ascending: false }),
            supabase.from('lesson_contracts')
                .select('id,forfait,lesson_unit_minutes,hours_goal,hours_completed_initial,status,started_at,closed_at')
                .eq('user_email', email).eq('status', 'closed').order('closed_at', { ascending: false }),
            installmentSuspendedStudents(supabase, [email]),
            bankTransferCancelledSessions(supabase, user.id),
            professionalPaidCourses(supabase, user.active_lesson_contract_id),
            professionalPackCapabilities(supabase, user, email, { evaluate: getEnv('PACK_PURCHASES_ENABLED') !== 'false' }),
            loadPendingPackChanges(supabase, email),
            readProfessionalOnboarding(supabase, user, email)
        ]);
        const { data: reservations, error: reservationsError } = reservationResult;
        if (reservationsError) throw reservationsError;

        const cancelledIds = new Set(paymentCancellations.map(lesson => lesson.id));
        const activeReservations = (reservations || []).filter(reservation => !cancelledIds.has(reservation.id));
        const [attendedReservations, paymentSuspensionReason] = await Promise.all([
            annotateLessonAttendance(supabase, activeReservations, { includeActor: session.app_role === 'admin' }),
            paymentHolds.has(email) ? studentAgencyInstallmentReason(supabase, email) : null
        ]);
        const nowMs = Date.now();
        const sessions = annotateReservations(user, attendedReservations)
            .map(reservation => {
                const lesson = sessionFromReservation(reservation);
                if (lesson && isPaymentSuspendedLesson(paymentHolds, email, reservation.slots?.start_at, reservation.status, nowMs)) {
                    lesson.payment_suspended = true;
                    if (paymentSuspensionReason) lesson.payment_suspension_reason = paymentSuspensionReason;
                }
                return lesson;
            })
            .filter(Boolean)
            .concat(paymentCancellations)
            .sort((a, b) => {
                const dateA = new Date(`${a.date}T${a.start_time}:00`).getTime();
                const dateB = new Date(`${b.date}T${b.start_time}:00`).getTime();
                return dateB - dateA;
            });

        const unitHours = user.lesson_unit_minutes === 45 ? 0.75 : 1;
        const toUnits = (hours) => Math.max(0, Math.round((Number(hours) || 0) / unitHours));
        const completedHours = sessions
            .filter((item) => item.counts_toward_balance && ['done', 'completed'].includes(item.status))
            .reduce((sum, item) => sum + toUnits(item.duration_hours), 0);
        const reservedHours = sessions
            .filter((item) => item.counts_toward_balance && ['upcoming', 'booked', 'pending'].includes(item.status))
            .reduce((sum, item) => sum + toUnits(item.duration_hours), 0);
        const absentUnits = sessions.filter(item => item.counts_toward_balance && isAbsent(item))
            .reduce((sum,item) => sum + toUnits(item.duration_hours),0);
        const attendedCompletedUnits = sessions.filter(item => item.counts_toward_balance && ['done','completed'].includes(item.status) && !isAbsent(item))
            .reduce((sum,item) => sum + toUnits(item.duration_hours),0);
        const initialCompletedHours = Math.max(Number(user.hours_completed_initial || 0), 0);
        const hoursGoal = Math.max(Number(user.hours_goal || 0), 0);
        const bookingGoal = paidCourses === null ? hoursGoal : Math.min(hoursGoal, paidCourses);
        const remainingHours = Math.max(bookingGoal - initialCompletedHours - completedHours - reservedHours, 0);

        if (purchaseResult.error && !['42P01', 'PGRST205'].includes(purchaseResult.error.code)) throw purchaseResult.error;
        if (historyResult.error && !['42P01', 'PGRST205'].includes(historyResult.error.code)) throw historyResult.error;
        const professionalPackReview = packCapabilities.review || paidCourses !== null;
        const { contract_student_details: _contractDetails, ...publicUser } = user;

        return response(200, {
            ok: true,
            user: { ...publicUser, professional_pack_review: professionalPackReview, professional_onboarding: professionalOnboarding,
                professional_pack_renewal_available: packCapabilities.available,
                professional_pack_renewal_reason: packCapabilities.reason || null,
                professional_pack_renewal_contract_id: packCapabilities.contractId || null,
                professional_pack_renewal_state: packCapabilities.state || null },
            pack_purchases: purchaseResult.data || [],
            pending_pack_changes: pendingPackChanges,
            lesson_contract_history: historyResult.data || [],
            pack_purchase_enabled: getEnv('PACK_PURCHASES_ENABLED') !== 'false' && Object.hasOwn(user, 'active_lesson_contract_id'),
            sessions,
            totals: {
                hours_goal: hoursGoal,
                ...(paidCourses === null ? {} : { professional_paid_courses: paidCourses }),
                hours_completed_initial: initialCompletedHours,
                completed_hours: completedHours,
                absent_units: absentUnits, attended_completed_units: attendedCompletedUnits,
                reserved_hours: reservedHours,
                remaining_hours: remainingHours,
                session_count: sessions.length
            }
        });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'INSCRIPTION_PENDING', 'INSCRIPTION_REJECTED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('student-dashboard-data:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'STUDENT_DASHBOARD_FAILED' });
    }
};

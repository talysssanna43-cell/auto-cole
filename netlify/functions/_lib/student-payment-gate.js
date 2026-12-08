const STRIPE_SECOND_INSTALLMENT_OVERDUE_MESSAGE =
    'Nous n’avons pas encore reçu la confirmation Stripe de ta deuxième échéance. Contacte l’auto-école pour vérifier le paiement.';
const CASH_SECOND_INSTALLMENT_OVERDUE_MESSAGE =
    'Le deuxième paiement en espèces n’a pas encore été enregistré. Rends-toi à l’agence pour régler le reste de ton forfait et reprendre ta formation.';
const AGENCY_SECOND_INSTALLMENT_NOT_RECEIVED_MESSAGE =
    'L’auto-école n’a pas encore reçu ton deuxième règlement. Règle le solde auprès de l’agence. Si tu as déjà payé, contacte directement l’auto-école pour vérifier le paiement.';

const normalizeEmail = email => String(email || '').trim().toLowerCase();

async function suspendedStudentsFor(supabase, rpc, emails) {
    const requested = [...new Set(emails.map(normalizeEmail).filter(Boolean))];
    if (!requested.length || typeof supabase.rpc !== 'function') return new Set();
    const { data, error } = await supabase.rpc(rpc, { p_student_emails: requested });
    if (error?.code === 'PGRST202') return new Set();
    if (error || !Array.isArray(data)) {
        throw new Error('STUDENT_PAYMENT_STATUS_UNAVAILABLE', { cause: error });
    }
    return new Set(data);
}

function cashSuspendedStudents(supabase, emails) {
    return suspendedStudentsFor(supabase, 'cash_installment_suspended_students', emails);
}

async function installmentSuspendedStudents(supabase, emails) {
    const [cash, agency, stripe] = await Promise.all([
        cashSuspendedStudents(supabase, emails),
        suspendedStudentsFor(supabase, 'agency_second_installment_not_received_students', emails),
        suspendedStudentsFor(supabase, 'stripe_installment_suspended_students', emails)
    ]);
    return new Set([...cash, ...agency, ...stripe]);
}

function isPaymentSuspendedLesson(holds, email, startAt, status, now = Date.now()) {
    return holds.has(normalizeEmail(email)) && Date.parse(startAt) >= now
        && ['upcoming', 'booked', 'pending', 'active', 'confirmed'].includes(String(status || 'upcoming').trim().toLowerCase());
}

async function studentAgencyInstallmentReason(supabase, email) {
    if (typeof supabase.rpc !== 'function') return null;
    const { data, error } = await supabase.rpc('student_agency_installment_payment_method', {
        p_student_email: normalizeEmail(email)
    });
    if (error?.code === 'PGRST202') return null;
    if (error || (data !== null && !['virement', 'cheque'].includes(data))) {
        throw new Error('STUDENT_PAYMENT_STATUS_UNAVAILABLE', { cause: error });
    }
    if (data === 'virement') return 'agency_transfer_second_installment_not_received';
    return data === 'cheque' ? 'agency_installment_not_received' : null;
}

async function studentPaymentBookingStatus(supabase, email) {
    const [stripe, cash, agency] = await Promise.all([
        supabase.rpc('student_stripe_booking_blocked', { p_student_email: email }),
        cashSuspendedStudents(supabase, [email]),
        suspendedStudentsFor(supabase, 'agency_second_installment_not_received_students', [email])
    ]);
    if (agency.has(normalizeEmail(email))) {
        const reason = await studentAgencyInstallmentReason(supabase, email);
        return { blocked: true, reason: reason || 'agency_installment_not_received' };
    }
    if (cash.has(normalizeEmail(email))) return { blocked: true, reason: 'cash_installment_overdue' };
    const { data, error } = stripe;
    // The status endpoint can be deployed while the database migration is still pending.
    if (error?.code === 'PGRST202') return { blocked: false };
    if (error || typeof data !== 'boolean') {
        throw new Error('STUDENT_PAYMENT_STATUS_UNAVAILABLE', { cause: error });
    }
    return { blocked: data };
}

module.exports = { studentPaymentBookingStatus, installmentSuspendedStudents, isPaymentSuspendedLesson,
    studentAgencyInstallmentReason,
    STRIPE_SECOND_INSTALLMENT_OVERDUE_MESSAGE, CASH_SECOND_INSTALLMENT_OVERDUE_MESSAGE,
    AGENCY_SECOND_INSTALLMENT_NOT_RECEIVED_MESSAGE };

const { validateAnswers } = require('./evaluation-general-answers');

// Owner's agreement on 6 October 2026. Keep this boundary fixed on later releases.
const REQUIRED_FROM = '2026-10-06T20:04:43.000Z';
const ACTIVE_STATUSES = ['upcoming', 'booked', 'pending', 'done', 'completed'];

function gate(required, completed, reason) {
    return { required, completed, blocked: required && !completed, reason,
        evaluation_url: 'evaluation-depart.html' };
}

function dated(value) {
    if (typeof value !== 'string' || !value.trim()) return false;
    const calendar = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(value);
    if (calendar) {
        const [year, month, day] = calendar.slice(1).map(Number);
        const date = new Date(Date.UTC(year, month - 1, day));
        if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return false;
    }
    return Number.isFinite(Date.parse(value));
}

function officialComplete(row) {
    return dated(row?.evaluated_at) && String(row?.evaluator_name || '').trim().length > 0
        && Number(row?.recommended_hours) > 0;
}

function missingOptionalOfficialStorage(error) {
    return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error?.code);
}

async function hasOfficialEvaluation(supabase, email) {
    const official = await supabase.from('student_evaluations')
        .select('evaluated_at,evaluator_name,recommended_hours')
        .eq('student_email', email).order('evaluated_at', { ascending: false }).limit(1).maybeSingle();
    if (official.error && !missingOptionalOfficialStorage(official.error)) throw official.error;
    if (officialComplete(official.data)) return true;
    const contracts = await supabase.from('student_contracts').select('contract_data')
        .eq('student_email', email).order('created_at', { ascending: false }).limit(20);
    if (contracts.error && !missingOptionalOfficialStorage(contracts.error)) throw contracts.error;
    return (contracts.data || []).some(row => {
        const item = row.contract_data?.evaluation;
        return item?.sheet_attached === true && officialComplete({ evaluated_at: item.date,
            evaluator_name: item.evaluator_name, recommended_hours: item.estimated_hours });
    });
}

async function firstBookingEvaluationStatus(supabase, emailValue) {
    const email = String(emailValue || '').trim().toLowerCase();
    const emailPattern = email.replace(/[\\%_]/g, '\\$&');
    try {
        const profile = await supabase.from('users').select('id,created_at')
            .ilike('email', emailPattern).maybeSingle();
        if (profile.error) throw profile.error;
        if (!profile.data) throw new Error('STUDENT_NOT_FOUND');
        // An undated legacy record is never reclassified as a new registration.
        if (!dated(profile.data.created_at) || Date.parse(profile.data.created_at) < Date.parse(REQUIRED_FROM)) {
            return gate(false, false, 'existing_student');
        }
        const [history, intake] = await Promise.all([
            supabase.from('reservations').select('id').ilike('email', emailPattern)
                .in('status', ACTIVE_STATUSES).limit(1),
            supabase.from('support_tickets').select('metadata').eq('source_reference', `evaluation-depart:${email}`)
                .eq('user_email', email).maybeSingle()
        ]);
        if (history.error) throw history.error;
        if ((history.data || []).length) return gate(false, false, 'reservation_exists');
        if (intake.error) throw intake.error;
        if (validateAnswers(intake.data?.metadata?.evaluation_answers)) {
            return gate(true, true, 'questionnaire_completed');
        }
        if (await hasOfficialEvaluation(supabase, email)) return gate(false, true, 'official_evaluation_exists');
        return gate(true, false, 'questionnaire_required');
    } catch (error) {
        if (error?.message === 'STUDENT_NOT_FOUND') throw error;
        const unavailable = new Error('INITIAL_EVALUATION_STATUS_UNAVAILABLE');
        unavailable.cause = error;
        throw unavailable;
    }
}

module.exports = { firstBookingEvaluationStatus,
    _test: { REQUIRED_FROM, ACTIVE_STATUSES, officialComplete } };

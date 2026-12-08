const crypto = require('crypto');
const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { getHourlyPriceCents, getPackDefinition, isExpressPack } = require('./_lib/catalog');
const { enforceCodeAccessExpiry, isMissingCodeAccessStorage } = require('./_lib/code-access');
const { buildContractPdf, buildFundingConventionPdf, contractFileName, requiredSchoolFields, validateContractData } = require('./_lib/contract-pdf');
const { normalizeContractFramework, applyCourseDurations, conventionMinuteFields } = require('./_lib/contract-framework');
const { normalizeProfessionalPurpose, PROFESSIONAL_PAYMENT_METHODS, PROFESSIONAL_PAYMENT_SCHEDULE_VERSION, PROFESSIONAL_CONTRACT_TERMS_VERSION, outdatedUnsignedProfessionalSchedule, findPreparedContract } = require('./_lib/professional-training-contract');
const { sendResendEmail } = require('./_lib/exam-email');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');

const BUCKET = 'student-contracts';
const CONTRACT_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const REVIEW_ACTIONS = new Map([
    ['review_status', 'status'],
    ['activate_review', 'activate'],
    ['save_review_payment', 'save_manual'],
    ['remove_review_payment', 'remove_manual'],
    ['record_review_receipt', 'receipt']
]);
const DEFAULT_THEORY_DESCRIPTION = 'Accès individuel à distance à la plateforme Code Rousseau pendant 12 mois à compter de la date d’inscription, sous réserve de l’activation du compte.';
const DEFAULT_FUNDED_TRAINER = 'SANNA Naila — monitrice de conduite';
const DEFAULT_DELIVERY_METHOD = 'L’enseignement théorique est dispensé à distance sur la plateforme Code Rousseau pendant la durée d’accès prévue au contrat. L’enseignement pratique est réalisé en véhicule-école à double commande, principalement sur voies ouvertes à la circulation, selon une progression adaptée aux acquis constatés. Les leçons sont planifiées du lundi au samedi, de 7 h à 19 h, parmi les créneaux effectivement publiés, sous réserve des disponibilités des enseignants et des véhicules. Le rythme dépend des disponibilités communiquées par l’élève, de sa progression, des fermetures de l’établissement, des conditions de circulation et de sécurité, ainsi que des contraintes administratives. Toute réservation, modification ou annulation reste soumise aux délais et conditions prévus au présent contrat et au règlement intérieur.';

const DEFAULT_SETTINGS = Object.freeze({
    legal_name: 'AUTO ECOLE BRETEUIL',
    trade_name: 'Auto-Ecole Breteuil',
    legal_form: 'SARL',
    share_capital: '7 622,45 €',
    siren: '398 665 596',
    siret: '398 665 596 00027',
    rcs: '398 665 596 RCS Marseille',
    vat_number: 'FR89398665596',
    address: '1A rue Edouard Delanglade, 13006 Marseille',
    phone: '04 91 53 36 98',
    email: 'breteuilautoecole@gmail.com',
    operator_name: 'SANNA Naila',
    operator_capacity: 'Gérante',
    approval_number: 'E1501300290',
    approval_date: '2025-08-11',
    approval_valid_until: '2030-08-11',
    approval_authority: 'Préfecture des Bouches-du-Rhône',
    insurer_name: 'Abeille Assurances',
    insurance_policy_number: '',
    financial_guarantee: '',
    guarantor_name: '',
    guarantor_address: '',
    guarantor_reference: '',
    guarantee_contract_number: '',
    guarantee_valid_from: '',
    guarantee_valid_until: '',
    guarantee_amount: '',
    guarantee_renewal_date: '',
    professional_trainer_references: '',
    quality_label: 'Non',
    quality_label_authority: '',
    quality_label_valid_until: '',
    privacy_contact: 'breteuilautoecole@gmail.com',
    mediator_name: '',
    mediator_address: '',
    mediator_email: '',
    data_retention_years: '5',
    data_processors: 'Hébergement, base de données, authentification et stockage des documents pour le fonctionnement du site et des espaces privés ; prestataires de paiement pour l’encaissement et le suivi des règlements ; prestataires de messagerie électronique et SMS pour les confirmations et notifications ; outils de planification et de suivi pédagogique pour la gestion des cours et de la progression ; plateforme d’apprentissage du code pour la mise à disposition et le suivi des accès.',
    internal_rules: true,
    legal_confirmed: false
});

function clean(value, max = 240) {
    return String(value ?? '').replace(/[<>\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function email(value) {
    return clean(value, 254).toLowerCase();
}

function int(value, min = 0, max = 100000000) {
    const parsed = Math.round(Number(value));
    if (!Number.isFinite(parsed)) return min;
    return Math.max(min, Math.min(max, parsed));
}

function bool(value) {
    return value === true || value === 'true';
}

function isoDate(value) {
    const match = clean(value, 10).match(/^\d{4}-\d{2}-\d{2}$/);
    return match ? match[0] : '';
}

function isReviewDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function reviewPaymentPayload(action, input) {
    if (action === 'status') return input?.agency_protocol === true ? { agency_protocol: true } : {};
    if (action === 'activate') return {};
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw Error('CONTRACT_RECEIPT_INVALID');
    }
    // Keep the existing whole-stage receipt contract for non-professional reviews.
    if (action === 'receipt' && !Object.hasOwn(input, 'entry_id')) return input;
    const { entry_id: entryId } = input;
    const newEntry = action === 'save_manual' && !Object.hasOwn(input, 'entry_id');
    if (!newEntry && (typeof entryId !== 'string' || !CONTRACT_ID.test(entryId))) {
        throw Error('CONTRACT_RECEIPT_INVALID');
    }
    if (action === 'remove_manual') return { entry_id: entryId };
    if (action === 'receipt') {
        const { paid_on: paidOn } = input;
        const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
        if (!isReviewDate(paidOn) || reference.length < 3 || reference.length > 180 || /[\u0000-\u001f\u007f]/.test(reference)) {
            throw Error('CONTRACT_RECEIPT_INVALID');
        }
        return { entry_id: entryId, paid_on: paidOn, reference };
    }
    const { stage, method, amount_cents: amountCents, planned_on: plannedOn } = input;
    if (![stage, amountCents].every(value => Number.isInteger(value) && value > 0 && value <= 2_147_483_647)
        || !['cheque', 'cash'].includes(method) || !isReviewDate(plannedOn)) {
        throw Error('CONTRACT_RECEIPT_INVALID');
    }
    return { ...(newEntry ? {} : { entry_id: entryId }), stage, method, amount_cents: amountCents, planned_on: plannedOn };
}

function isMissingSchema(error) {
    return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error?.code)
        || /school_contract_settings|student_evaluations|contract_reference|storage_path|schema cache|does not exist/i.test(String(error?.message || error?.details || ''));
}

function addMonths(dateValue, months) {
    const date = new Date(`${isoDate(dateValue)}T12:00:00`);
    if (Number.isNaN(date.getTime())) return '';
    date.setMonth(date.getMonth() + int(months, 1, 60));
    return date.toISOString().slice(0, 10);
}

function normalizedName(value) {
    return clean(value, 180).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function dateInMarseille(value) {
    const date = new Date(value || '');
    if (Number.isNaN(date.getTime())) return '';
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(date);
    const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${byType.year}-${byType.month}-${byType.day}`;
}

function ageOnDate(birthDateValue, referenceDateValue) {
    const birthDate = new Date(`${isoDate(birthDateValue)}T12:00:00`);
    const referenceDate = new Date(`${isoDate(referenceDateValue)}T12:00:00`);
    if (Number.isNaN(birthDate.getTime()) || Number.isNaN(referenceDate.getTime())) return null;
    let age = referenceDate.getFullYear() - birthDate.getFullYear();
    const monthDifference = referenceDate.getMonth() - birthDate.getMonth();
    if (monthDifference < 0 || (monthDifference === 0 && referenceDate.getDate() < birthDate.getDate())) age -= 1;
    return age;
}

function isMinorOnDate(birthDateValue, referenceDateValue = new Date().toISOString().slice(0, 10)) {
    const age = ageOnDate(birthDateValue, referenceDateValue);
    return age !== null && age < 18;
}

function registrationOrigin(registration) {
    if (registration?.payment_method === 'contract_review') return 'contract_review';
    if (!registration?.id) return 'unknown';
    return clean(registration.payment_method, 80).toLowerCase() === 'admin' ? 'admin' : 'self';
}

function isActiveCodeAccess(access, now = Date.now()) {
    if (clean(access?.status, 30).toLowerCase() !== 'active') return false;
    if (access?.external_account_confirmed === false) return false;
    const expiry = new Date(access?.expires_at || '').getTime();
    return Number.isFinite(expiry) && expiry > Number(now);
}

function examMandates(registration, codeAccess) {
    return {
        theory_exam: isActiveCodeAccess(codeAccess) ? 'school' : 'student',
        practical_exam: registrationOrigin(registration) === 'admin' ? 'school' : 'student',
        theory_exam_transport: 'student',
        theory_fee_payment: 'student'
    };
}

function instructorForSlot(slot = {}, instructors = []) {
    if (slot.instructor_id) {
        const byId = instructors.find((instructor) => String(instructor.id) === String(slot.instructor_id));
        if (byId) return byId;
    }
    const slotName = normalizedName(slot.instructor);
    if (!slotName) return null;
    return instructors.find((instructor) => {
        const firstName = normalizedName(instructor.prenom);
        const fullName = normalizedName(`${instructor.prenom || ''} ${instructor.nom || ''}`);
        return slotName === firstName || slotName === fullName;
    }) || null;
}

function firstDrivingLesson(reservations = [], instructors = [], now = Date.now()) {
    const eligible = (reservations || []).filter((reservation) => {
        const slot = reservation.slots || {};
        const reservationStatus = clean(reservation.status, 30).toLowerCase();
        const slotStatus = clean(slot.status, 30).toLowerCase();
        const endAt = new Date(slot.end_at || slot.start_at || '').getTime();
        if (!Number.isFinite(endAt) || endAt > Number(now)) return false;
        if (['cancelled', 'canceled', 'rejected', 'pending'].includes(reservationStatus)) return false;
        if (['cancelled', 'canceled', 'permis'].includes(slotStatus) || /\bpermis\b/i.test(String(slot.notes || ''))) return false;
        return ['done', 'completed'].includes(reservationStatus) || ['upcoming', 'booked'].includes(reservationStatus);
    }).sort((left, right) => new Date(left.slots.start_at) - new Date(right.slots.start_at));
    const reservation = eligible[0];
    if (!reservation) return null;
    const slot = reservation.slots || {};
    const instructor = instructorForSlot(slot, instructors);
    return {
        reservation_id: String(reservation.id || ''),
        date: dateInMarseille(slot.start_at),
        instructor_id: instructor?.id || slot.instructor_id || null,
        instructor_name: clean(instructor ? `${instructor.prenom || ''} ${instructor.nom || ''}` : slot.instructor, 180),
        authorization_number: clean(instructor?.teaching_authorization_number, 120),
        authorization_date: isoDate(instructor?.teaching_authorization_date),
        instructor_profile_complete: Boolean(instructor?.teaching_authorization_number && isoDate(instructor?.teaching_authorization_date))
    };
}

function firstLessonsByEmail(reservations = [], instructors = [], now = Date.now()) {
    const grouped = new Map();
    for (const reservation of reservations || []) {
        const key = email(reservation.email);
        if (!key) continue;
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(reservation);
    }
    const result = new Map();
    for (const [key, rows] of grouped) result.set(key, firstDrivingLesson(rows, instructors, now));
    return result;
}

function settingsPayload(input = {}) {
    const result = {};
    Object.keys(DEFAULT_SETTINGS).forEach((key) => {
        if (key === 'internal_rules' || key === 'legal_confirmed') result[key] = bool(input[key]);
        else result[key] = clean(input[key], key === 'professional_trainer_references' ? 1200 : key.includes('address') ? 500 : 240);
    });
    result.data_retention_years = '5';
    return result;
}

async function requireAdmin(event) {
    const session = verifySession(getBearerToken(event), ['admin']);
    const supabase = getSupabaseAdmin();
    await assertSessionActive(session, supabase);
    return { session, supabase };
}

async function loadSettings(supabase) {
    const result = await supabase.from('school_contract_settings').select('*').eq('id', 'main').maybeSingle();
    if (result.error && isMissingSchema(result.error)) {
        return { settings: { ...DEFAULT_SETTINGS }, verified_at: null, verified_by: '', storage_ready: false };
    }
    if (result.error) throw result.error;
    const settings = { ...DEFAULT_SETTINGS, ...(result.data?.settings || {}) };
    // The signed renewal of 11 August 2025 supersedes the old seeded May dates.
    if (settings.approval_number === DEFAULT_SETTINGS.approval_number
        && ['', '2025-05-20', DEFAULT_SETTINGS.approval_date].includes(clean(settings.approval_date))
        && ['', '2030-05-20', DEFAULT_SETTINGS.approval_valid_until].includes(clean(settings.approval_valid_until))) {
        settings.approval_date = DEFAULT_SETTINGS.approval_date;
        settings.approval_valid_until = DEFAULT_SETTINGS.approval_valid_until;
    }
    settings.legal_confirmed = Boolean(result.data?.verified_at && settings.legal_confirmed);
    return {
        settings,
        verified_at: result.data?.verified_at || null,
        verified_by: result.data?.verified_by || '',
        storage_ready: true
    };
}

function latestByEmail(rows, field = 'user_email') {
    const map = new Map();
    for (const row of rows || []) {
        const key = email(row[field]);
        if (key && !map.has(key)) map.set(key, row);
    }
    return map;
}

function matchesStudentRegistration(user, registration) {
    if (!registration || email(user?.email) !== email(registration.user_email)) return false;
    if (['rejected', 'declined', 'cancelled', 'canceled', 'refused', 'deleted'].includes(clean(registration.status).toLowerCase())) return false;
    const currentPack = clean(user?.forfait).toLowerCase();
    return !currentPack || currentPack === clean(registration.pack).toLowerCase();
}

function resolveRegisteredQualification(user, registration) {
    const matched = matchesStudentRegistration(user, registration) ? registration : null;
    const registrationDetails = matched?.contract_student_details || {};
    const userDetails = user?.contract_student_details || {};
    const registrationFramework = normalizeContractFramework(registrationDetails.contract_framework);
    const profilePack = clean(user?.contract_purchase_snapshot?.pack_id).toLowerCase();
    const currentPack = clean(user?.forfait).toLowerCase();
    const profileFramework = profilePack && currentPack && profilePack !== currentPack
        ? null : normalizeContractFramework(userDetails.contract_framework);
    const framework = registrationFramework || profileFramework;
    const details = registrationFramework ? registrationDetails : userDetails;
    const intake = details.contract_intake;
    const purpose = normalizeProfessionalPurpose(details.professional_purpose);
    return {
        framework,
        professional_purpose: framework?.purpose === 'professional' && purpose?.professional_need === true ? {
            professional_need: true, project: purpose.project, permit_role: purpose.permit_role, self_funded: framework.payer === 'student'
        } : null,
        source: registrationFramework ? 'registration' : profileFramework ? 'profile' : null,
        registration_id: matched?.id || null,
        intake: framework && intake?.source === 'student_registration' && intake?.version === 1
            ? { source: intake.source, version: intake.version } : null
    };
}

function frameworkWithFundingEvidence(framework, input = {}) {
    if (!framework || !['employer', 'organization', 'mixed'].includes(framework.payer)) return framework;
    const evidence = {};
    for (const field of ['funder_type', 'funder_name', 'address', 'contact', 'agreement_reference', 'payment_terms', 'coverage_amount_cents',
        'buyer_is_funder', 'buyer_name', 'buyer_address', 'buyer_representative', 'practice_exception', 'practice_explanation', 'practice_included_in_price', 'distance_delivery',
        ...Object.keys(conventionMinuteFields)]) {
        if (Object.prototype.hasOwnProperty.call(input || {}, field)) evidence[field] = input[field];
    }
    if (framework.funder_type) evidence.funder_type = framework.funder_type;
    return normalizeContractFramework({ ...framework, ...evidence });
}

async function signedFileUrl(supabase, row) {
    if (row.storage_path) {
        const signed = await supabase.storage.from(BUCKET).createSignedUrl(row.storage_path, 15 * 60);
        if (!signed.error) return signed.data?.signedUrl || '';
    }
    return /^https:\/\//i.test(String(row.file_url || '')) ? row.file_url : '';
}

async function listDashboard(supabase) {
    const [settingsState, users, registrations, invoices, requests, contracts, reservations, instructors, codeAccesses, evaluations, decisions] = await Promise.all([
        loadSettings(supabase),
        supabase.from('users').select('id,email,prenom,nom,telephone,date_nais,adresse,code_postal,ville,forfait,hours_goal,transmission_type,numero_neph,created_at,is_admin,contract_student_details,contract_purchase_snapshot').order('nom', { ascending: true }).limit(500),
        supabase.from('inscription_notifications').select('id,user_email,pack,pack_label,hours_purchased,amount_paid,payment_method,stripe_payment_intent_id,transmission_type,user_date_naissance,user_adresse,user_code_postal,user_ville,parent_prenom,parent_nom,numero_neph,status,created_at,contract_student_details,contract_purchase_snapshot').order('created_at', { ascending: false }).limit(1000),
        supabase.from('invoices').select('id,user_email,amount,payment_method,stripe_payment_intent_id,description,forfait,hours_purchased,payment_date,created_at').order('created_at', { ascending: false }).limit(1000),
        supabase.from('support_tickets').select('id,user_email,user_name,subject,message,status,created_at,updated_at,admin_response,metadata').eq('category', 'contract').order('created_at', { ascending: false }).limit(200),
        supabase.from('student_contracts').select('*').order('created_at', { ascending: false }).limit(500),
        supabase.from('reservations').select('id,email,status,slots(id,start_at,end_at,status,notes,instructor,instructor_id)').order('created_at', { ascending: true }).limit(5000),
        supabase.from('instructors').select('*').limit(300),
        supabase.from('student_code_access').select('*').limit(1000),
        supabase.from('student_evaluations').select('*').order('evaluated_at', { ascending: false }).order('created_at', { ascending: false }).limit(1000),
        supabase.from('student_contract_decisions').select('contract_id,decision,decided_at,signed_pdf_path').limit(500)
    ]);
    for (const result of [users, registrations, invoices, requests, reservations, instructors]) if (result.error) throw result.error;
    if (contracts.error && !isMissingSchema(contracts.error)) throw contracts.error;
    if (codeAccesses.error && !isMissingCodeAccessStorage(codeAccesses.error)) throw codeAccesses.error;
    if (evaluations.error && !isMissingSchema(evaluations.error)) throw evaluations.error;
    if (decisions.error && !isMissingSchema(decisions.error)) throw decisions.error;

    const registrationsByEmail = new Map();
    for (const row of registrations.data || []) {
        const key = email(row.user_email);
        if (!registrationsByEmail.has(key)) registrationsByEmail.set(key, []);
        registrationsByEmail.get(key).push(row);
    }
    const invoicesByReference = latestByEmail(invoices.data, 'stripe_payment_intent_id');
    const codeAccessByEmail = latestByEmail(codeAccesses.error ? [] : codeAccesses.data, 'student_email');
    const lessonsByEmail = firstLessonsByEmail(reservations.data, instructors.data);
    const evaluationsByEmail = latestByEmail(evaluations.error ? [] : evaluations.data);
    const decisionsByContract = new Map((decisions.data || []).map((row) => [row.contract_id, row]));
    const contractCount = new Map();
    for (const row of contracts.data || []) {
        const key = email(row.student_email);
        contractCount.set(key, (contractCount.get(key) || 0) + 1);
    }
    const students = (users.data || []).filter((user) => !user.is_admin).map((user) => {
        const key = email(user.email);
        const registration = (registrationsByEmail.get(key) || []).find(row => matchesStudentRegistration(user, row)) || {};
        const qualification = resolveRegisteredQualification(user, registration);
        const invoiceByReference = invoicesByReference.get(email(registration.stripe_payment_intent_id));
        const invoice = email(invoiceByReference?.user_email) === key ? invoiceByReference : {};
        const codeAccess = codeAccessByEmail.get(key) || null;
        const firstLesson = lessonsByEmail.get(key) || null;
        const evaluation = evaluationsByEmail.get(key) || null;
        const studentDetails = require('./_lib/contract-registration-details').normalizeContractRegistrationDetails({
            contract_student_details: user.contract_student_details || registration.contract_student_details });
        const minor = isMinorOnDate(user.date_nais || registration.user_date_naissance);
        const mandates = examMandates(registration, codeAccess);
        const contractTerms = contractPackFacts(user, registration, invoice);
        return {
            id: user.id,
            email: key,
            first_name: clean(user.prenom, 100),
            last_name: clean(user.nom, 100),
            phone: clean(user.telephone, 40),
            birth_date: isoDate(user.date_nais || registration.user_date_naissance),
            birth_place: studentDetails.birth_place || '',
            professional_purpose: qualification.professional_purpose,
            trainer_references: qualification.framework?.purpose === 'professional'
                ? settingsState.settings.professional_trainer_references || (qualification.framework.payer === 'student' ? '' : DEFAULT_FUNDED_TRAINER) : '',
            framework: qualification.framework,
            qualification_source: qualification.source,
            automatic_contract_ready: Boolean(qualification.intake && evaluation && (contracts.data || []).some(row =>
                email(row.student_email) === key && row.evaluation_id === evaluation.id
                && String(row.contract_data?.traceability?.registration_id || '') === String(qualification.registration_id || '')
                && ['available', 'signed_copy'].includes(row.status)
                && !outdatedUnsignedProfessionalSchedule(row, decisionsByContract.get(row.id)))),
            address: clean(user.adresse || registration.user_adresse, 400),
            postal_code: clean(user.code_postal || registration.user_code_postal, 20),
            city: clean(user.ville || registration.user_ville, 120),
            neph: clean(user.numero_neph || registration.numero_neph, 30),
            is_minor: minor,
            legal_representative: minor ? clean(`${registration.parent_prenom || ''} ${registration.parent_nom || ''}`, 180) : '',
            pack_id: contractTerms.pack_id,
            pack_label: contractTerms.pack_label,
            transmission: contractTerms.transmission,
            practical_lessons: contractTerms.practical_lessons,
            amount_cents: contractTerms.total_cents,
            paid_cents: verifiedPaidCents(registration, invoice),
            payment_method: clean(registration.payment_method || invoice.payment_method, 100),
            enrolled_at: isoDate(registration.created_at || user.created_at),
            contract_terms: contractTerms,
            registration_origin: registrationOrigin(registration),
            code_access: codeAccess ? {
                status: clean(codeAccess.status, 30),
                active: isActiveCodeAccess(codeAccess),
                expires_at: codeAccess.expires_at || null
            } : { status: 'not_found', active: false, expires_at: null },
            first_lesson: firstLesson,
            evaluation: evaluation ? publicEvaluation(evaluation) : null,
            mandates,
            contract_count: contractCount.get(key) || 0
        };
    });
    const depositedCopies = new Set((contracts.data || []).filter(row => row.status === 'signed_copy')
        .map(row => row.contract_data?.document?.signature_evidence?.source_contract_id).filter(Boolean));
    const signedContracts = [];
    for (const row of contracts.data || []) {
        const decision = decisionsByContract.get(row.id);
        signedContracts.push({
            id: row.id,
            student_email: row.student_email,
            label: row.label,
            file_name: row.file_name,
            status: decision?.decision === 'accepted'
                ? row.school_signed_at && ['personal_school_approval', 'delegated_school_approval'].includes(row.school_signature_evidence?.signature_method)
                    ? 'fully_signed' : 'accepted_online'
                : decision?.decision === 'declined' ? 'declined' : row.status,
            framework: require('./_lib/contract-framework-errors').publicFrameworkState(row.contract_data),
            internal_funding_draft: row.contract_data?.document?.internal_funding_draft === true,
            awaiting_paper_signature: row.contract_data?.document?.signature_channel === 'verified_copy' && row.status === 'available'
                && !depositedCopies.has(row.id),
            paper_copy_deposited: depositedCopies.has(row.id),
            conclusion_mode: row.contract_data?.framework?.conclusion_mode || null,
            registration_id: row.contract_data?.traceability?.registration_id || null,
            contract_review: ['contract_review', 'professional_pack_renewal'].includes(row.contract_data?.traceability?.registration_origin),
            contract_reference: row.contract_reference || '',
            issued_at: row.issued_at,
            decided_at: decision?.decided_at || null,
            email_sent_at: row.email_sent_at || null,
            created_at: row.created_at,
            file_url: await signedFileUrl(supabase, row.school_signed_pdf_path
                ? { ...row, storage_path: row.school_signed_pdf_path }
                : decision?.decision === 'accepted' && decision.signed_pdf_path ? { ...row, storage_path: decision.signed_pdf_path } : row)
        });
    }
    return {
        settings: settingsState.settings,
        settings_verified_at: settingsState.verified_at,
        settings_verified_by: settingsState.verified_by,
        storage_ready: settingsState.storage_ready && !contracts.error,
        settings_missing: requiredSchoolFields(settingsState.settings, { onDate: dateInMarseille(new Date()) }),
        students,
        requests: requests.data || [],
        contracts: signedContracts
    };
}

function publicEvaluation(row) {
    if (!row) return null;
    return {
        id: clean(row.id, 80), evaluated_at: isoDate(row.evaluated_at), evaluator_name: clean(row.evaluator_name, 180),
        method: clean(row.method, 180), transmission: normalizeTransmission(row.transmission),
        authorization_number: clean(row.authorization_number, 120), authorization_date: isoDate(row.authorization_date),
        answers: Array.isArray(row.answers) ? row.answers : [], score_total: int(row.score_total, -1000, 1000),
        score_max: int(row.score_max, 0, 1000), recommended_hours: Number(row.recommended_hours || 0),
        notes: clean(row.notes, 2000), created_by: clean(row.created_by, 180),
        source:row.source || 'teacher_assessment', questionnaire_data:row.source === 'student_questionnaire' ? row.questionnaire_data : null,
        pdf_available:Boolean(row.pdf_storage_path && row.pdf_sha256 && row.pdf_ready_at)
    };
}

function evaluationInput(body = {}) {
    const input = body.evaluation || {};
    const rubric = require('../../assets/js/evaluation-rubric');
    const supplied = Array.isArray(input.answers) ? input.answers : [];
    let answers, summary;
    const paper = require('../../assets/js/evaluation-paper-rubric');
    if(input.rubric_version === paper.version){
        try { summary=paper.calculate(supplied,{complete:true}); }
        catch(error){throw new Error('INVALID_EVALUATION');}
        answers=summary.answers;
    } else {
    if(input.rubric_version)throw new Error('INVALID_EVALUATION');
    const seen = new Map();
    for (const answer of supplied) {
        const index = Number(String(answer?.id || '').replace(/^q/,''));
        if (answer?.id !== `q${index}` || index < 1 || index > rubric.questions.length || seen.has(answer.id)
            || (answer.score !== null && (!Number.isInteger(answer.score) || answer.score < 0 || answer.score > 4))) {
            throw new Error('INVALID_EVALUATION');
        }
        seen.set(answer.id,answer.score);
    }
    answers = rubric.questions.map((question,index)=>({id:`q${index+1}`,category:question[1],question:question[2],score:seen.has(`q${index+1}`)?seen.get(`q${index+1}`):null}));
    summary=rubric.summarize(answers);
    }
    const transmission = normalizeTransmission(input.transmission);
    const recommended = Number(input.recommended_hours);
    const floor = transmission === 'automatic' ? 13 : 20;
    const notes = clean(input.notes,2000);
    if (!isoDate(input.evaluated_at) || !clean(input.evaluator_name, 180) || !clean(input.method, 180)
        || !['manual', 'automatic'].includes(input.transmission) || !clean(input.authorization_number, 120)
        || !isoDate(input.authorization_date) || (input.rubric_version !== paper.version && summary.observed < rubric.minimumObserved)
        || !Number.isFinite(recommended) || recommended < floor || recommended > 60
        || notes.length < rubric.minimumNotes) {
        const error = new Error('INVALID_EVALUATION');
        throw error;
    }
    return {
        evaluated_at: isoDate(input.evaluated_at), evaluator_name: clean(input.evaluator_name, 180),
        method: clean(input.method, 180), transmission, authorization_number: clean(input.authorization_number, 120),
        authorization_date: isoDate(input.authorization_date), answers, score_total: summary.total, score_max: summary.max,
        recommended_hours: Math.max(transmission === 'manual' ? 20 : 13, Math.min(60, Math.round(recommended * 2) / 2)),
        notes
    };
}

async function saveEvaluation(supabase, session, body) {
    const studentEmail = email(body.student_email);
    if (!studentEmail) throw new Error('INVALID_STUDENT_EMAIL');
    const student = await supabase.from('users').select('email').eq('email', studentEmail).maybeSingle();
    if (student.error) throw student.error;
    if (!student.data) throw new Error('STUDENT_NOT_FOUND');
    const evaluation = evaluationInput(body);
    const result = await supabase.from('student_evaluations').insert({
        student_email: studentEmail, ...evaluation, created_by: session.email, updated_at: new Date().toISOString()
    }).select().single();
    if (result.error) throw result.error;
    let contractInvitation = { queued: false };
    // The INSERT trigger queues the official, instructor-validated evaluation.
    // A later worker retry must not turn a confirmed evaluation save into a failure.
    try {
        contractInvitation = await require('./_lib/evaluation-contract-workflow').prepareAfterEvaluation(supabase, result.data);
    } catch (error) {
        console.error('evaluation contract preparation:', error.code || error.message);
        contractInvitation = { queued: true, ready: false, needs_review: true };
    }
    return { evaluation: publicEvaluation(result.data), contractInvitation };
}

async function saveSettings(supabase, session, body) {
    const settings = settingsPayload(body.settings || {});
    const missing = requiredSchoolFields(settings, { onDate: dateInMarseille(new Date()) });
    const requestedConfirmation = bool(body.confirm_accuracy);
    if (requestedConfirmation && missing.length) {
        const error = new Error('SCHOOL_SETTINGS_INCOMPLETE');
        error.details = missing;
        throw error;
    }
    settings.legal_confirmed = requestedConfirmation && !missing.length;
    const now = new Date().toISOString();
    const result = await supabase.from('school_contract_settings').upsert({
        id: 'main', settings,
        verified_at: settings.legal_confirmed ? now : null,
        verified_by: settings.legal_confirmed ? session.email : null,
        updated_at: now
    }, { onConflict: 'id' }).select().single();
    if (result.error) throw result.error;
    return { settings, missing, verified_at: result.data.verified_at };
}

function normalizeTransmission(value) {
    const normalized = clean(value, 60).toLowerCase();
    if (/auto/.test(normalized)) return 'automatic';
    if (/adapt/.test(normalized)) return 'adapted';
    return 'manual';
}

function contractPackFacts(user = {}, registration = {}, invoice = {}) {
    const packId = clean(user?.forfait || registration?.pack || invoice?.forfait, 80);
    const { normalizeContractPurchaseSnapshot } = require('./_lib/contract-purchase-snapshot');
    const registrationPrice = matchesStudentRegistration(user, registration)
        ? normalizeContractPurchaseSnapshot(registration?.contract_purchase_snapshot) : {};
    const profilePrice = normalizeContractPurchaseSnapshot(user?.contract_purchase_snapshot);
    const purchase = [registrationPrice, profilePrice].find(snapshot => snapshot.pack_id === packId) || {};
    const requiresFrozenPrice = resolveRegisteredQualification(user, registration).framework?.purpose === 'professional';
    const definition = getPackDefinition(packId);
    const practicalLessons = int(
        purchase.hours_purchased ?? (registration?.hours_purchased || user?.hours_goal || invoice?.hours_purchased || definition?.hours),
        0,
        100
    );
    const transmission = normalizeTransmission(
        purchase.transmission_type || registration?.transmission_type || user?.transmission_type || definition?.transmissions?.[0]
    );
    const rawLabel = clean(
        registration?.pack_label || invoice?.description?.replace(/^forfait\s+/i, '') || packId || 'Forfait non renseigné',
        180
    );
    const codeOnly = ['code', 'code-etudiant', 'code-classique'].includes(packId)
        || (/\bcode\b/i.test(rawLabel) && practicalLessons === 0);
    const drivingOnly = packId === 'heures-conduite'
        || packId.startsWith('heure-conduite')
        || isExpressPack(packId)
        || packId === 'second-chance'
        || /conduite seule|heures? de conduite/i.test(rawLabel);
    const includesTheory = codeOnly || !drivingOnly;
    const includesPractical = !codeOnly && practicalLessons > 0;
    const mode = /(?:^|-)aac(?:-|$)|accompagn/i.test(`${packId} ${rawLabel}`)
        ? 'aac'
        : /supervis/i.test(`${packId} ${rawLabel}`)
            ? 'supervised'
            : 'standard';
    const family = definition?.basePack;
    // Use the exact sold offer: a similar label or an older volume is not proof of an inclusion.
    const preliminaryAppointmentIncluded = ['tarif-aac-20', 'tarif-aac-auto-13',
        'tarif-supervisee-20', 'tarif-supervisee-auto-13'].includes(packId);
    const premiumFollowupIncluded = family === 'premium' || family === 'premium-auto';
    const priorityPlanningIncluded = family === 'premium' || (family === 'premium-auto' && definition.hours !== 5);
    const intensivePlanningIncluded = family === 'accelere' || family === 'accelere-auto';

    const recordedAmount = Number(registration?.amount_paid || 0) > 0
        ? Number(registration.amount_paid)
        : Number(invoice?.amount || 0);
    let totalCents = purchase.base_amount_cents ?? 0;
    if (!requiresFrozenPrice && !totalCents) totalCents = int(recordedAmount * 100, 0, 10000000);
    if (!requiresFrozenPrice && !totalCents && definition?.amounts?.[0]) totalCents = int(definition.amounts[0], 0, 10000000);
    if (!requiresFrozenPrice && !totalCents && practicalLessons && (packId === 'heures-conduite' || packId.startsWith('heure-conduite'))) {
        totalCents = int(practicalLessons * getHourlyPriceCents(transmission), 0, 10000000);
    }

    const contents = [];
    if (includesTheory) contents.push('Code en ligne');
    if (includesPractical) contents.push(`${practicalLessons} cours de conduite`);
    const itemLabel = `Forfait ${rawLabel}${contents.length ? ` (${contents.join(' + ')})` : ''}`;

    return {
        pack_id: packId,
        pack_label: rawLabel,
        mode,
        transmission,
        includes_theory: includesTheory,
        includes_practical: includesPractical,
        preliminary_appointment_included: preliminaryAppointmentIncluded,
        premium_followup_included: premiumFollowupIncluded,
        priority_planning_included: priorityPlanningIncluded,
        intensive_planning_included: intensivePlanningIncluded,
        practical_lessons: practicalLessons,
        lesson_unit_minutes: purchase.lesson_unit_minutes || 45,
        convention_per_course: includesPractical && purchase.lesson_unit_minutes === 45,
        verified_snapshot: Boolean(purchase.pack_id),
        estimated_hours: practicalLessons,
        total_cents: totalCents,
        pricing_items: [{ label: itemLabel, quantity: 1, unit_cents: totalCents, total_cents: totalCents }]
    };
}

function verifiedPaidCents(registration = {}, invoice = {}) {
    const reference = clean(registration?.stripe_payment_intent_id, 180);
    if (!reference || reference !== clean(invoice?.stripe_payment_intent_id, 180)) return 0;
    return int(Number(invoice?.amount || 0) * 100, 0, 10000000);
}

function buildContractData(body, school, user, registration, invoice, context = {}) {
    const input = body.contract || {};
    const qualification = resolveRegisteredQualification(user, registration);
    const framework = frameworkWithFundingEvidence(qualification.framework, input.funding_evidence);
    const onlinePersonal = framework?.purpose === 'personal' && framework.conclusion_mode === 'distance'
        && ['student', 'relative'].includes(framework.payer);
    const selfFunded = framework?.purpose === 'professional' && framework.payer === 'student';
    const studentInput = input.student || {};
    const trainingInput = input.training || {};
    const signingDate = isoDate(input.document?.signing_date);
    const startDate = signingDate;
    const duration = int(trainingInput.duration_months || 12, 1, 60);
    const birthDate = isoDate(studentInput.birth_date || user.date_nais || registration?.user_date_naissance);
    const minor = isMinorOnDate(birthDate, signingDate || new Date().toISOString().slice(0, 10));
    const parent = minor ? require('./_lib/contract-registration-details').normalizeContractRegistrationDetails({
        contract_student_details: user.contract_student_details || registration?.contract_student_details
    }).legal_representative : null;
    const representative = minor ? clean([parent?.first_name || registration?.parent_prenom,
        parent?.last_name || registration?.parent_nom].filter(Boolean).join(' '), 180) : '';
    const firstLesson = context.firstLesson || {};
    const mandates = examMandates(registration, context.codeAccess);
    const packFacts = contractPackFacts(user, registration, invoice);
    const practicalLocations = Array.isArray(trainingInput.practical_locations)
        ? trainingInput.practical_locations.filter((value) => ['open_roads', 'track', 'simulator_with_instructor', 'simulator_without_instructor'].includes(value)).slice(0, 4)
        : [];
    if (!practicalLocations.length) practicalLocations.push('open_roads');
    return {
        framework: applyCourseDurations(packFacts, framework),
        document: {
            reference: clean(input.document?.reference, 80),
            created_at: new Date().toISOString(),
            signing_city: clean(input.document?.signing_city || 'Marseille', 100),
            signing_date: signingDate,
            remote_contract: ['distance', 'off_premises'].includes(framework?.conclusion_mode),
            conclusion_mode: framework?.conclusion_mode || null,
            ...(selfFunded ? { professional_terms_version: PROFESSIONAL_CONTRACT_TERMS_VERSION } : {}),
            ...(onlinePersonal ? { consumer_early_start_version: require('./_lib/consumer-early-start').WORDING_VERSION } : {}),
            early_start_requested: !onlinePersonal && bool(input.document?.early_start_requested),
            full_performance_waiver: !onlinePersonal && bool(input.document?.full_performance_waiver),
            program_attached: bool(input.document?.program_attached),
            marketing_consent: bool(input.document?.marketing_consent)
        },
        school: { ...school },
        student: {
            first_name: clean(studentInput.first_name || user.prenom, 100),
            last_name: clean(studentInput.last_name || user.nom, 100),
            birth_date: birthDate,
            birth_place: clean(studentInput.birth_place, 180),
            address: clean(studentInput.address || user.adresse || registration?.user_adresse, 400),
            postal_code: clean(studentInput.postal_code || user.code_postal || registration?.user_code_postal, 20),
            city: clean(studentInput.city || user.ville || registration?.user_ville, 120),
            email: email(user.email),
            phone: clean(studentInput.phone || user.telephone, 40),
            neph: clean(user.numero_neph || registration?.numero_neph, 30),
            legal_representative: representative,
            ...(minor ? { parent_email: parent?.email || '', parent_phone: parent?.telephone || '',
                parent_address: [parent?.address, parent?.postal_code, parent?.city].filter(Boolean).join(', ') } : {}),
            is_minor: minor,
            professional_purpose: qualification.professional_purpose
        },
        evaluation: require('./_lib/digital-starting-evaluation').contractEvaluation(context.officialEvaluation)
            || require('./_lib/questionnaire-contract-evaluation').contractQuestionnaire(context.officialEvaluation, packFacts.transmission) || {
            date: isoDate(context.officialEvaluation?.evaluated_at || input.evaluation?.evaluated_at),
            method: clean(context.officialEvaluation?.method || input.evaluation?.method, 180),
            evaluator_name: clean(context.officialEvaluation?.evaluator_name || input.evaluation?.evaluator_name, 180),
            authorization_number: clean(context.officialEvaluation?.authorization_number || input.evaluation?.authorization_number, 120),
            authorization_date: isoDate(context.officialEvaluation?.authorization_date || input.evaluation?.authorization_date),
            estimated_hours: String(context.officialEvaluation?.recommended_hours || input.evaluation?.recommended_hours || ''),
            score_total: int(context.officialEvaluation?.score_total ?? input.evaluation?.score_total, -1000, 1000),
            score_max: int(context.officialEvaluation?.score_max ?? input.evaluation?.score_max, 0, 1000),
            answers: Array.isArray(context.officialEvaluation?.answers) ? context.officialEvaluation.answers.slice(0, 40).map((answer) => ({
                id: clean(answer.id,80), rubric_version: clean(answer.rubric_version,80),
                selection: Array.isArray(answer.selection) ? answer.selection.map(value=>clean(value,80)) : null,
                category: clean(answer.category, 120),
                question: clean(answer.question, 300),
                score: answer.score === null ? null : int(answer.score, -1000, 1000)
            })) : [],
            evaluation_notes: clean(context.officialEvaluation?.notes ?? input.evaluation?.notes, 2000),
            sheet_attached: Array.isArray(context.officialEvaluation?.answers)
                ? context.officialEvaluation.answers.length > 0
                : bool(input.evaluation?.sheet_attached),
            source_reservation_id: clean(firstLesson.reservation_id, 80),
            source_instructor_id: clean(firstLesson.instructor_id, 80)
        },
        training: {
            pack_id: packFacts.pack_id,
            mode: packFacts.mode,
            transmission: packFacts.transmission,
            includes_theory: packFacts.includes_theory,
            includes_practical: packFacts.includes_practical,
            start_date: startDate,
            end_date: addMonths(startDate, duration),
            duration_months: String(duration),
            pack_label: packFacts.pack_label,
            preliminary_appointment_included: packFacts.preliminary_appointment_included,
            premium_followup_included: packFacts.premium_followup_included,
            priority_planning_included: packFacts.priority_planning_included,
            intensive_planning_included: packFacts.intensive_planning_included,
            exam_accompaniment_included: isExpressPack(packFacts.pack_id),
            online_revision_included: packFacts.includes_theory || isExpressPack(packFacts.pack_id),
            theory_description: DEFAULT_THEORY_DESCRIPTION,
            practical_lessons: String(packFacts.practical_lessons || ''),
            lesson_unit_minutes: String(packFacts.lesson_unit_minutes),
            convention_per_course: packFacts.convention_per_course,
            delivery_method: clean(trainingInput.delivery_method, 1000) || DEFAULT_DELIVERY_METHOD,
            theory_delivery: 'distance',
            theory_format: 'individual',
            practical_locations: practicalLocations,
            practical_format: ['individual', 'group', 'both'].includes(trainingInput.practical_format) ? trainingInput.practical_format : '',
            trainer_references: clean(trainingInput.trainer_references, 1200) || (framework?.purpose === 'professional'
                ? clean(school.professional_trainer_references, 1200) || (selfFunded ? '' : DEFAULT_FUNDED_TRAINER) : '')
        },
        pricing: { items: packFacts.pricing_items, total_cents: packFacts.total_cents, tariff_schedule_confirmed: packFacts.verified_snapshot === true,
            ...(selfFunded ? { professional_payment_schedule_version: PROFESSIONAL_PAYMENT_SCHEDULE_VERSION } : {}) },
        payment: {
            method: framework?.purpose === 'professional' && framework?.payer === 'student'
                ? PROFESSIONAL_PAYMENT_METHODS : framework?.purpose === 'personal' && framework?.conclusion_mode === 'off_premises'
                ? 'Règlement en agence après le délai applicable' : clean(input.payment?.method || registration?.payment_method || invoice?.payment_method, 180),
            plan: framework?.purpose === 'personal' && framework?.conclusion_mode === 'off_premises' ? 'single'
                : ['deposit', 'single', 'per_service', 'installments', 'one_euro', 'other'].includes(input.payment?.plan) ? input.payment.plan : '',
            schedule: framework?.purpose === 'personal' && framework?.conclusion_mode === 'off_premises'
                ? 'Un versement à l’agence après expiration du délai de sept jours.' : clean(input.payment?.schedule, 400),
            paid_cents: verifiedPaidCents(registration, invoice),
            professional_schedule_confirmed: input.payment?.professional_schedule_confirmed === true
        },
        mandates: {
            administration: bool(input.mandates?.administration),
            ...mandates
        },
        traceability: {
            ...(matchedTermsAcceptance(user, registration) || {}),
            lesson_contract_id: clean(String(user.active_lesson_contract_id || ''), 100),
            contract_intake: qualification.intake,
            registration_origin: registrationOrigin(registration),
            registration_id: clean(registration?.id, 80),
            stripe_payment_intent_id: clean(registration?.stripe_payment_intent_id, 180),
            code_access_status: clean(context.codeAccess?.status || 'not_found', 30),
            code_access_expires_at: context.codeAccess?.expires_at || null,
            first_lesson_reservation_id: clean(firstLesson.reservation_id, 80),
            first_lesson_instructor_profile_complete: firstLesson.instructor_profile_complete === true
        }
    };
}

function matchedTermsAcceptance(user, registration) {
    if (!matchesStudentRegistration(user, registration)) return null;
    const terms = require('./_lib/contract-cgv').acceptedTermsSnapshot(registration.contract_student_details?.terms_acceptance);
    return terms ? { terms_acceptance: terms } : null;
}

async function loadStudentContext(supabase, studentEmail) {
    const [user, registrations, invoices, reservations, instructors, codeAccess, officialEvaluation] = await Promise.all([
        supabase.from('users').select('*').ilike('email', studentEmail.replace(/[\\%_]/g, '\\$&')).maybeSingle(),
        supabase.from('inscription_notifications').select('*').ilike('user_email', studentEmail.replace(/[\\%_]/g, '\\$&')).order('created_at', { ascending: false }).limit(100),
        supabase.from('invoices').select('*').ilike('user_email', studentEmail.replace(/[\\%_]/g, '\\$&')).order('created_at', { ascending: false }).limit(100),
        supabase.from('reservations').select('id,email,status,slots(id,start_at,end_at,status,notes,instructor,instructor_id)').ilike('email', studentEmail.replace(/[\\%_]/g, '\\$&')).order('created_at', { ascending: true }).limit(500),
        supabase.from('instructors').select('*').limit(300),
        supabase.from('student_code_access').select('*').ilike('student_email', studentEmail.replace(/[\\%_]/g, '\\$&')).maybeSingle(),
        supabase.from('student_evaluations').select('*').ilike('student_email', studentEmail.replace(/[\\%_]/g, '\\$&'))
            .order('evaluated_at', { ascending: false }).order('created_at', { ascending: false })
            .order('id', { ascending: false }).limit(1).maybeSingle()
    ]);
    if (user.error) throw user.error;
    if (!user.data) throw new Error('STUDENT_NOT_FOUND');
    if (registrations.error) throw registrations.error;
    if (invoices.error) throw invoices.error;
    if (reservations.error) throw reservations.error;
    if (instructors.error) throw instructors.error;
    if (codeAccess.error && !isMissingCodeAccessStorage(codeAccess.error)) throw codeAccess.error;
    if (officialEvaluation.error && !isMissingSchema(officialEvaluation.error)) throw officialEvaluation.error;
    let verifiedCodeAccess = codeAccess.error ? null : codeAccess.data;
    if (verifiedCodeAccess) verifiedCodeAccess = await enforceCodeAccessExpiry(supabase, verifiedCodeAccess);
    const registration = (registrations.data || []).find(row => matchesStudentRegistration(user.data, row)) || null;
    return {
        user: user.data,
        registration,
        qualification: resolveRegisteredQualification(user.data, registration),
        invoice: (invoices.data || []).find((row) => registration?.stripe_payment_intent_id
            && row.stripe_payment_intent_id === registration.stripe_payment_intent_id) || null,
        codeAccess: verifiedCodeAccess,
        officialEvaluation: officialEvaluation.error ? null : officialEvaluation.data,
        firstLesson: firstDrivingLesson(reservations.data, instructors.data)
    };
}

function referenceNow() {
    const now = new Date();
    const year = now.getFullYear();
    const stamp = `${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    return `AEB-${year}-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function ensureBucket(supabase) {
    const result = await supabase.storage.getBucket(BUCKET);
    if (!result.error) return;
    const created = await supabase.storage.createBucket(BUCKET, { public: false, fileSizeLimit: 10485760, allowedMimeTypes: ['application/pdf'] });
    if (created.error && !/already exists|duplicate/i.test(created.error.message || '')) throw created.error;
}

function contractEmailHtml(data) {
    const siteUrl = String(getEnv('URL') || getEnv('SITE_URL') || 'https://autoecolebreteuil.com').replace(/\/$/, '');
    return `<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#17172d;line-height:1.65">
        <div style="background:#ed267d;color:#fff;padding:24px 28px"><h1 style="margin:0;font-size:25px">Votre contrat est disponible</h1></div>
        <div style="padding:26px;border:1px solid #e5e7eb;border-top:0"><p>Bonjour ${clean(data.student.first_name, 100)},</p>
        <p>Votre contrat individuel d’enseignement à la conduite est joint à cet e-mail et reste disponible dans votre espace élève.</p>
        <p><strong>Référence :</strong> ${clean(data.document.reference, 80)}<br><strong>Formation :</strong> ${clean(data.training.pack_label, 180)}</p>
        <p>Prenez le temps de le lire avant toute signature. Pour demander une correction ou une explication, utilisez l’assistance de votre espace élève.</p>
        <p><a href="${siteUrl}/espace-eleve.html#mon-parcours-contract" style="display:inline-block;background:#ed267d;color:#fff;text-decoration:none;padding:12px 18px;font-weight:700">Ouvrir mon espace élève</a></p>
        <p><strong>Auto-Ecole Breteuil</strong><br>1A rue Edouard Delanglade, 13006 Marseille</p></div></div>`;
}

async function buildForRequest(supabase, body, options = {}) {
    const studentEmail = email(body.student_email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(studentEmail)) throw new Error('INVALID_STUDENT_EMAIL');
    const [{ settings }, context] = await Promise.all([loadSettings(supabase), loadStudentContext(supabase, studentEmail)]);
    if (!options.draft && !require('./_lib/teacher-evaluation-pdf').confirmedTeacherEvaluation(context.officialEvaluation)) {
        throw new Error('VALIDATED_EVALUATION_REQUIRED');
    }
    const data = buildContractData(body, settings, context.user, context.registration, context.invoice, context);
    if (!options.draft) require('./_lib/contract-framework').assertContractFrameworkReady(data, { allowFundingDocuments: options.funded === true });
    data.document.reference = clean(data.document.reference || referenceNow(), 80);
    const missing = validateContractData(data);
    if (!options.draft && missing.length) {
        const error = new Error('CONTRACT_INCOMPLETE');
        error.details = missing;
        throw error;
    }
    return { data, missing, student_id: String(context.user.id), evaluation_id: context.officialEvaluation?.id || null };
}

async function previewContract(supabase, body) {
    const built = await buildForRequest(supabase, body, { draft: true });
    const framework = require('./_lib/contract-framework').frameworkState(built.data);
    const render = framework.training_program ? buildFundingConventionPdf : buildContractPdf;
    const pdf = await render(built.data, { draft: true });
    return { pdf_base64: pdf.toString('base64'), file_name: contractFileName(built.data.document.reference), missing: built.missing,
        framework };
}

async function exportFundingConvention(supabase, body) {
    const { data } = await buildForRequest(supabase, body, { funded: true });
    const pdf = await buildFundingConventionPdf(data);
    return { pdf_base64: pdf.toString('base64'), file_name: `Convention_${contractFileName(data.document.reference)}` };
}

async function activateReviewedCopy(supabase, session, contractId, data, duplicate) {
    if (data.traceability.registration_origin !== 'contract_review') return { contract_id: contractId, duplicate };
    try {
        const activated = await supabase.rpc('manage_contract_review', {
            p_contract_id: contractId, p_actor: session.email, p_action: 'activate', p_receipt: {}
        });
        return { contract_id: contractId, duplicate, activation_pending: Boolean(activated.error) };
    } catch {
        return { contract_id: contractId, duplicate, activation_pending: true };
    }
}

async function loadPaperContract(supabase, contractId) {
    if (!CONTRACT_ID.test(contractId)) throw Error('INVALID_CONTRACT_ID');
    const result = await supabase.from('student_contracts').select('*').eq('id', contractId).maybeSingle();
    if (result.error) throw result.error;
    const row = result.data;
    if (!row || row.status !== 'available' || !row.evaluation_id || !row.student_id || !row.pdf_sha256
        || !row.storage_path || row.contract_data?.document?.signature_channel !== 'verified_copy'
        || row.contract_data.document.internal_funding_draft === true) throw Error('SIGNED_EVIDENCE_REQUIRED');
    const context = await loadStudentContext(supabase, email(row.student_email));
    const qualification = context.qualification?.framework;
    const stored = row.contract_data.framework;
    if (email(row.contract_data.student?.email) !== email(row.student_email)
        || String(context.user.id) !== String(row.student_id) || context.officialEvaluation?.id !== row.evaluation_id
        || !require('./_lib/teacher-evaluation-pdf').confirmedTeacherEvaluation(context.officialEvaluation)
        || ['purpose', 'payer', 'conclusion_mode'].some(key => qualification?.[key] !== stored?.[key])
        || String(row.contract_data.traceability?.registration_id || '') !== String(context.registration?.id || '')) {
        throw Error('CONTRACT_PREPARATION_OUTDATED');
    }
    return { data: row.contract_data, student_id: String(row.student_id), evaluation_id: row.evaluation_id,
        source_contract_id: row.id, source_pdf_sha256: row.pdf_sha256,
        prepared_on: dateInMarseille(row.issued_at || row.created_at) };
}

async function recordSignedContract(supabase, session, body) {
    const signedOn = isoDate(body.signed_on);
    const today = dateInMarseille(new Date());
    const encoded = body.pdf_base64;
    if (!signedOn || !Number.isFinite(Date.parse(signedOn)) || new Date(signedOn).toISOString().slice(0, 10) !== signedOn || signedOn > today || body.signatures_verified !== true
        || typeof encoded !== 'string' || encoded.length > 4200000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
        throw Error('SIGNED_EVIDENCE_REQUIRED');
    }
    const built = body.contract_id ? await loadPaperContract(supabase, body.contract_id)
        : await buildForRequest(supabase, body, { funded: true });
    const framework = require('./_lib/contract-framework').frameworkState(built.data);
    const mode = framework.framework.conclusion_mode;
    if (body.conclusion_mode !== mode || signedOn < built.data.evaluation.date
        || (built.source_contract_id && (!built.prepared_on || signedOn < built.prepared_on))
        || (!framework.requires_funding_agreement && (!built.source_contract_id || !['agency', 'off_premises'].includes(mode)))) {
        throw Error('SIGNED_EVIDENCE_REQUIRED');
    }
    if ((framework.requires_funding_agreement && body.funding_verified !== true)
        || (framework.requires_individual_student_contract && body.student_share_verified !== true)) {
        throw Error('FUNDING_EVIDENCE_REQUIRED');
    }
    const schoolMissing = requiredSchoolFields(built.data.school, { onDate: signedOn });
    if (schoolMissing.length) {
        const error = new Error('SCHOOL_SETTINGS_INCOMPLETE');
        error.details = schoolMissing;
        throw error;
    }
    const pdf = Buffer.from(encoded, 'base64');
    try {
        if (pdf.subarray(0, 5).toString() !== '%PDF-') throw Error('INVALID_PDF');
        const document = await require('pdf-lib').PDFDocument.load(pdf, { updateMetadata: false });
        if (!document.getPageCount()) throw Error('EMPTY_PDF');
    } catch {
        throw Error('FUNDING_PDF_INVALID');
    }
    const now = new Date().toISOString();
    const hash = require('./_lib/contract-workflow-common').sha256(pdf);
    const key = [framework.requires_funding_agreement ? 'funding' : 'signed-copy', built.student_id, built.evaluation_id,
        built.source_contract_id || hash].join(':');
    const previous = await supabase.from('student_contracts').select('id').eq('workflow_key', key).maybeSingle();
    if (previous.error) throw previous.error;
    if (previous.data) return activateReviewedCopy(supabase, session, previous.data.id, built.data, true);
    const id = crypto.randomUUID();
    const storagePath = ['students', built.student_id, 'signed', id + '.pdf'].join('/');
    built.data.document.signature_channel = 'verified_copy';
    built.data.document.signature_evidence = { conclusion_mode: mode, verified_at: now, verified_by: session.email, signed_on: signedOn, pdf_sha256: hash,
        ...(built.source_contract_id ? { source_contract_id: built.source_contract_id, source_pdf_sha256: built.source_pdf_sha256 } : {}) };
    if (framework.requires_funding_agreement) {
        built.data.document.funding_evidence = { ...built.data.document.signature_evidence,
            student_share_verified: framework.requires_individual_student_contract && body.student_share_verified === true };
    }
    await ensureBucket(supabase);
    const upload = await supabase.storage.from(BUCKET).upload(storagePath, pdf, { contentType: 'application/pdf', upsert: false });
    if (upload.error) throw upload.error;
    const saved = await supabase.from('student_contracts').insert({
        id, student_id: built.student_id, student_email: email(built.data.student.email), evaluation_id: built.evaluation_id,
        workflow_key: key, contract_reference: built.data.document.reference, contract_data: built.data,
        status: 'signed_copy', signed_at: new Date(Math.min(Date.now(), Date.parse(signedOn + 'T12:00:00Z'))).toISOString(),
        storage_path: storagePath, pdf_sha256: hash, file_url: '',
        file_name: contractFileName(built.data.document.reference), label: framework.requires_funding_agreement
            ? 'Dossier de formation financée · signé' : `${framework.document_title} · signé`,
        issued_at: now, issued_by: session.email, updated_at: now
    });
    if (saved.error) {
        // Confirm the database result before removing a private file after an ambiguous network failure.
        const confirmed = await supabase.from('student_contracts').select('id').eq('workflow_key', key).maybeSingle();
        if (confirmed.error) throw saved.error;
        if (confirmed.data?.id === id) return activateReviewedCopy(supabase, session, id, built.data, false);
        await supabase.storage.from(BUCKET).remove([storagePath]);
        if (confirmed.data) return activateReviewedCopy(supabase, session, confirmed.data.id, built.data, true);
        throw saved.error;
    }
    return activateReviewedCopy(supabase, session, id, built.data, false);
}

async function publishContract(supabase, session, body) {
    const requestId = clean(body.request_ticket_id, 80) || null;
    if (requestId) {
        const requestedStudent = email(body.student_email);
        const ticket = await supabase.from('support_tickets')
            .select('id,user_email,status,category')
            .eq('id', requestId)
            .eq('category', 'contract')
            .maybeSingle();
        if (ticket.error) throw ticket.error;
        if (!ticket.data || email(ticket.data.user_email) !== requestedStudent || ticket.data.status !== 'pending') {
            throw new Error('INVALID_CONTRACT_REQUEST');
        }
        const existing = await supabase.from('student_contracts').select('id,contract_reference').eq('request_ticket_id', requestId).maybeSingle();
        if (existing.error && !isMissingSchema(existing.error)) throw existing.error;
        if (existing.data) throw new Error('REQUEST_ALREADY_FULFILLED');
    }
    const built = await buildForRequest(supabase, body, { draft: false });
    const trustedIntake = built.data.traceability.contract_intake;
    const existing = trustedIntake ? await findPreparedContract(supabase, `initial:${built.student_id}:evaluation:${built.evaluation_id}`) : null;
    const workflowKey = existing?.key || null;
    if (existing?.contract) throw Error('CONTRACT_ALREADY_PREPARED');
    built.data.document.manually_attributed = true;
    const paper = ['agency', 'off_premises'].includes(built.data.framework.conclusion_mode);
    built.data.document.signature_channel = paper ? 'verified_copy' : 'online';
    const advanceApproval = require('./_lib/advance-school-approval').stampSnapshot(built.data);
    if (advanceApproval) built.data.document.advance_school_approval = advanceApproval;
    built.pdf = await buildContractPdf(built.data);
    await ensureBucket(supabase);
    const fileName = contractFileName(built.data.document.reference);
    const safeEmail = email(body.student_email).replace(/[^a-z0-9@._-]/g, '_');
    const storagePath = `${safeEmail}/${new Date().getFullYear()}/${built.data.document.reference}.pdf`;
    const upload = await supabase.storage.from(BUCKET).upload(storagePath, built.pdf, { contentType: 'application/pdf', upsert: false });
    if (upload.error) throw upload.error;
    const now = new Date().toISOString();
    const inserted = await supabase.from('student_contracts').insert({
        student_email: email(body.student_email),
        label: `${require('./_lib/contract-framework').frameworkState(built.data).document_title} · ${built.data.training.pack_label}`,
        file_name: fileName,
        file_url: '',
        storage_path: storagePath,
        contract_reference: built.data.document.reference,
        contract_data: built.data,
        evaluation_id: built.evaluation_id,
        student_id: built.student_id,
        ...(workflowKey ? { workflow_key: workflowKey } : {}),
        pdf_sha256: require('./_lib/contract-workflow-common').sha256(built.pdf),
        request_ticket_id: requestId,
        status: 'available',
        issued_at: now,
        issued_by: session.email,
        updated_at: now
    }).select().single();
    if (inserted.error) {
        await supabase.storage.from(BUCKET).remove([storagePath]);
        if (workflowKey && inserted.error.code === '23505') throw Error('CONTRACT_ALREADY_PREPARED');
        throw inserted.error;
    }

    let emailSent = false;
    if (!paper) {
        try {
            await sendResendEmail({
                to: email(body.student_email),
                subject: `Votre contrat Auto-Ecole Breteuil - ${built.data.document.reference}`,
                html: contractEmailHtml(built.data),
                attachments: [{ filename: fileName, content: built.pdf.toString('base64') }]
            });
            emailSent = true;
            await supabase.from('student_contracts').update({ email_sent_at: now, updated_at: now }).eq('id', inserted.data.id);
            inserted.data.email_sent_at = now;
        } catch (error) {
            console.error('admin-contracts email:', error.message);
        }
    }

    if (requestId) {
        await supabase.from('support_tickets').update({
            status: 'resolved',
            resolved_at: now,
            updated_at: now,
            admin_response: `Votre contrat ${built.data.document.reference} a été préparé et déposé dans votre espace élève. Prenez le temps de le lire avant toute signature.`,
            responded_at: now,
            responded_by: session.email,
            response_email_sent_at: emailSent ? now : null
        }).eq('id', requestId).eq('category', 'contract');
    }
    return { contract: inserted.data, email_sent: emailSent, awaiting_paper_signature: paper };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const { session, supabase } = await requireAdmin(event);
        if (event.httpMethod === 'GET') return response(200, { ok: true, ...(await listDashboard(supabase)) });
        const body = parseJsonBody(event);
        if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });
        const action = clean(body.action, 40);
        if (action === 'save_settings') return response(200, { ok: true, ...(await saveSettings(supabase, session, body)) });
        if (action === 'save_evaluation') return response(201, { ok: true, ...(await saveEvaluation(supabase, session, body)) });
        if (action === 'preview') return response(200, { ok: true, ...(await previewContract(supabase, body)) });
        if (action === 'export_funding_convention') return response(200, { ok: true, ...(await exportFundingConvention(supabase, body)) });
        const reviewAction = REVIEW_ACTIONS.get(action);
        if (reviewAction) {
            if (typeof body.contract_id !== 'string' || !CONTRACT_ID.test(body.contract_id)) throw Error('INVALID_CONTRACT_ID');
            const result = await supabase.rpc('manage_contract_review', {
                p_contract_id: body.contract_id, p_actor: session.email, p_action: reviewAction,
                p_receipt: reviewPaymentPayload(reviewAction, body.receipt ?? {})
            });
            if (result.error) throw result.error;
            return response(200, { ok: true, review: result.data });
        }
        if (action === 'record_signed') return response(201, { ok: true, ...(await recordSignedContract(supabase, session, body)) });
        if (action === 'publish') return response(201, { ok: true, ...(await publishContract(supabase, session, body)) });
        return response(400, { ok: false, error: 'INVALID_ACTION' });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const validationErrors = ['CONTRACT_ALREADY_PREPARED', 'CONTRACT_PREPARATION_OUTDATED', 'SIGNED_EVIDENCE_REQUIRED', 'FUNDING_EVIDENCE_REQUIRED', 'FUNDING_PDF_INVALID', 'FUNDING_CONVENTION_NOT_AVAILABLE', 'CONTRACT_FRAMEWORK_REQUIRED', 'CONTRACT_FUNDER_WORKFLOW_REQUIRED', 'CONTRACT_PAYMENT_SCHEDULE_REQUIRED', 'CONTRACT_PAYMENT_SCHEDULE_UNAVAILABLE', 'VALIDATED_EVALUATION_REQUIRED', 'INVALID_BODY', 'INVALID_ACTION', 'INVALID_STUDENT_EMAIL', 'STUDENT_NOT_FOUND', 'INVALID_EVALUATION', 'CONTRACT_INCOMPLETE', 'SCHOOL_SETTINGS_INCOMPLETE', 'INVALID_CONTRACT_REQUEST', 'REQUEST_ALREADY_FULFILLED'];
        const status = authErrors.includes(error.message) ? 401 : validationErrors.includes(error.message) || /^(CONTRACT_REVIEW_|CONTRACT_RECEIPT_|INVALID_CONTRACT_ID|CONTRACT_NOT_FOUND)/.test(error.message || '') ? 400 : isMissingSchema(error) ? 503 : 500;
        console.error('admin-contracts:', error.message);
        return response(status, {
            ok: false,
            error: status === 401 ? 'AUTH_REQUIRED' : isMissingSchema(error) ? 'CONTRACT_SCHEMA_REQUIRED' : error.message || 'CONTRACT_OPERATION_FAILED',
            missing: Array.isArray(error.details) ? error.details : undefined
        });
    }
};

exports._test = {
    DEFAULT_DELIVERY_METHOD,
    DEFAULT_SETTINGS,
    DEFAULT_THEORY_DESCRIPTION,
    ageOnDate,
    addMonths,
    buildContractData,
    contractPackFacts,
    evaluationInput,
    examMandates,
    firstDrivingLesson,
    isActiveCodeAccess,
    isMinorOnDate,
    isMissingSchema,
    listDashboard,
    normalizeTransmission,
    registrationOrigin,
    settingsPayload
};

exports._workflow = { buildContractData, loadSettings, loadStudentContext, publicEvaluation, referenceNow, resolveRegisteredQualification };

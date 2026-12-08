'use strict';

const { randomUUID } = require('node:crypto');
const { getPurchaseBaseAmount } = require('./catalog');
const { buildContractPurchaseSnapshot, normalizeContractPurchaseSnapshot } = require('./contract-purchase-snapshot');
const { normalizeContractRegistrationDetails } = require('./contract-registration-details');
const { contractFramework, frameworkState, assertContractFrameworkReady } = require('./contract-framework');
const { normalizedEmail, parisDate, preparationError, read, sha256 } = require('./contract-workflow-common');
const { confirmedTeacherEvaluation } = require('./teacher-evaluation-pdf');
const { isSelfFundedProfessional, loadStudentCheckoutContext, requiresProfessionalPackReview } = require('./professional-training-contract');

const CONTRACT_URL = 'espace-eleve.html#mon-parcours-contract';
const MESSAGES = {
    PROFESSIONAL_RENEWAL_REVIEW_REQUIRED: 'Demande une vérification à l’agence pour ce nouveau forfait. Aucun paiement n’a été créé.',
    PROFESSIONAL_RENEWAL_NOT_READY: 'Termine le forfait actuel et vérifie son dernier versement avant de préparer le nouveau contrat. Tu peux transmettre une demande à l’agence.',
    PROFESSIONAL_RENEWAL_REMAINDER: 'L’agence doit vérifier tes cours ou tes paiements restants avant de préparer le nouveau contrat.',
    PROFESSIONAL_RENEWAL_ALREADY_OPEN: 'Un contrat de renouvellement est déjà en préparation. Tu le retrouveras dans « Mon contrat ».',
    PACK_CHECKOUT_ALREADY_OPEN: 'Un paiement est déjà en cours sur ce dossier. L’agence peut vérifier le dossier avant de préparer le nouveau contrat.',
    CONTRACT_RENEWAL_CHANGED: 'Le dossier a changé pendant la préparation. Recharge la page ou transmets une demande à l’agence.',
    CONTRACT_CHANGED: 'Le dossier a changé pendant la préparation. Recharge la page ou transmets une demande à l’agence.',
    VALIDATED_EVALUATION_REQUIRED: 'Une évaluation validée pour la boîte de vitesses choisie est nécessaire. Contacte l’agence pour préparer la suite.',
    CONTRACT_FIELDS_INCOMPLETE: 'Certains éléments du dossier doivent être vérifiés pour préparer le contrat. Transmets une demande à l’agence.',
    CONTRACT_PDF_UNAVAILABLE: 'Le PDF est temporairement indisponible. Réessaie depuis « Mon contrat » ou contacte l’agence.'
};

function isOnlineSelfFunded(details) {
    return isSelfFundedProfessional(details) && contractFramework(details)?.conclusion_mode === 'distance';
}

async function professionalPackCapabilities(db, profile, email, { evaluate = true } = {}) {
    const checkoutContext = await loadStudentCheckoutContext(db, email || profile?.email, profile);
    profile = checkoutContext.profile;
    const currentDetails = checkoutContext.current?.contract_data;
    const details = contractFramework(currentDetails) ? currentDetails : profile;
    const review = requiresProfessionalPackReview(profile) || requiresProfessionalPackReview(currentDetails);
    const allowsCustomCourseVolume = !review && [contractFramework(profile), contractFramework(currentDetails)]
        .every(framework => !framework?.payer || ['student', 'relative'].includes(framework.payer));
    if (!review || !evaluate || !isOnlineSelfFunded(details)) return { review, available: false, allowsCustomCourseVolume };
    const status = await db.rpc('professional_pack_renewal_status', { p_email: checkoutContext.address });
    if (['42883', 'PGRST202'].includes(status.error?.code)) return { review, available: false };
    if (status.error) throw status.error;
    return { review, available: status.data?.available === true,
        reason: Object.hasOwn(MESSAGES, status.data?.reason) ? status.data.reason : null,
        contractId: status.data?.pending_contract_id || null, state: status.data?.state || null };
}

function professionalRenewalFailure(error) {
    const message = String(error?.message || '');
    const code = Object.keys(MESSAGES).find(key => message === key || message.startsWith(`${key}:`));
    if (code) return { status: 409, body: { ok: false, error: code, message: MESSAGES[code] } };
    if (['42883', 'PGRST202'].includes(error?.code)) {
        return { status: 503, body: { ok: false, error: 'PROFESSIONAL_RENEWAL_UNAVAILABLE',
            message: 'Le renouvellement automatique est indisponible. Tu peux transmettre ta demande à l’agence.' } };
    }
    return null;
}

function assertRenewalSnapshot(renewal, user, evaluation, nextPack) {
    const snapshot = normalizeContractPurchaseSnapshot(renewal?.purchase_snapshot);
    if (!renewal?.id || renewal.student_id !== String(user.id) || renewal.pack_id !== nextPack.id
        || !renewal.pack_label || renewal.evaluation_id !== evaluation.id || snapshot.pack_id !== renewal.pack_id
        || snapshot.transmission_type !== renewal.transmission || snapshot.hours_purchased !== renewal.courses
        || snapshot.lesson_unit_minutes !== 45 || snapshot.base_amount_cents !== renewal.amount_cents
        || snapshot.total_due_cents !== renewal.amount_cents || snapshot.installment_fee_cents !== 0
        || !Number.isSafeInteger(renewal.amount_cents) || renewal.amount_cents <= 0) {
        throw preparationError('CONTRACT_RENEWAL_CHANGED');
    }
    return snapshot;
}

function buildProfessionalRenewalData(user, settings, evaluation, renewal, details, { now, reference }) {
    const purchase = assertRenewalSnapshot(renewal, user, evaluation, { id: renewal.pack_id });
    if (!isOnlineSelfFunded({ contract_student_details: details })) throw preparationError('PROFESSIONAL_RENEWAL_REVIEW_REQUIRED');
    if (!confirmedTeacherEvaluation(evaluation, now) || normalizedEmail(evaluation.student_email) !== normalizedEmail(user.email)
        || evaluation.transmission !== (renewal.transmission === 'auto' ? 'automatic' : 'manual')) {
        throw preparationError('VALIDATED_EVALUATION_REQUIRED');
    }
    const frozenDetails = normalizeContractRegistrationDetails({ contract_student_details: details });
    const registration = { id: renewal.id, user_email: user.email, pack: renewal.pack_id, pack_label: renewal.pack_label,
        payment_method: 'contract_review', status: 'pending', amount_paid: 0,
        contract_purchase_snapshot: purchase, contract_student_details: frozenDetails };
    const nextUser = { ...user, forfait: renewal.pack_id, active_lesson_contract_id: null,
        contract_student_details: frozenDetails, contract_purchase_snapshot: purchase };
    const data = require('./evaluation-contract-workflow').buildAutomaticContractData({ user: nextUser, registration },
        settings, evaluation, { now, reference, professionalRenewal: true });
    if (frameworkState(data).kind !== 'self_funded_professional' || data.payment.paid_cents !== 0) {
        throw preparationError('PROFESSIONAL_RENEWAL_REVIEW_REQUIRED');
    }
    data.traceability.registration_origin = 'professional_pack_renewal';
    data.traceability.registration_id = '';
    data.traceability.professional_pack_renewal_id = renewal.id;
    data.traceability.terms_offer = require('./contract-cgv').termsOffer();
    const approval = require('./advance-school-approval').stampSnapshot(data);
    if (approval) data.document.advance_school_approval = approval;
    assertContractFrameworkReady(data);
    return data;
}

async function loadRenewalContext(db, email, nextPack, now) {
    const flow = require('../admin-contracts')._workflow;
    const queryEmail = email.replace(/[\\%_]/g, '\\$&');
    const [user, registrations, evaluation, settingsState] = await Promise.all([
        read(db.from('users').select('*').ilike('email', queryEmail).maybeSingle()),
        read(db.from('inscription_notifications').select('id,user_email,pack,status,contract_student_details')
            .ilike('user_email', queryEmail).order('created_at', { ascending: false }).limit(100)),
        read(db.from('student_evaluations').select('*').ilike('student_email', queryEmail)
            .order('evaluated_at', { ascending: false }).order('created_at', { ascending: false }).limit(1).maybeSingle()),
        flow.loadSettings(db)
    ]);
    if (!user || user.is_admin || user.is_moniteur) throw preparationError('PROFESSIONAL_RENEWAL_REVIEW_REQUIRED');
    const registration = (registrations || []).find(row => flow.resolveRegisteredQualification(user, row).registration_id === row.id);
    const qualification = flow.resolveRegisteredQualification(user, registration);
    const payerDetails = { ...user.contract_student_details, ...registration?.contract_student_details,
        contract_framework: qualification.framework, professional_purpose: qualification.professional_purpose };
    if (!isOnlineSelfFunded({ contract_student_details: payerDetails })) throw preparationError('PROFESSIONAL_RENEWAL_REVIEW_REQUIRED');
    if (!confirmedTeacherEvaluation(evaluation, now)
        || evaluation.transmission !== (nextPack.transmission === 'auto' ? 'automatic' : 'manual')) {
        throw preparationError('VALIDATED_EVALUATION_REQUIRED');
    }
    return { user, evaluation, details: payerDetails, settings: settingsState.settings };
}

async function prepareProfessionalRenewal(db, email, nextPack, { now = new Date() } = {}) {
    email = normalizedEmail(email);
    const amountCents = getPurchaseBaseAmount({ hours: nextPack.courses, transmission: nextPack.transmission }, nextPack.id, { offerAt: now });
    if (!nextPack.id.startsWith('tarif-') || !Number.isSafeInteger(amountCents) || amountCents <= 0 || nextPack.courses < 4) {
        throw preparationError('PROFESSIONAL_RENEWAL_REVIEW_REQUIRED');
    }
    const { user, evaluation, details, settings } = await loadRenewalContext(db, email, nextPack, now);
    const purchase = buildContractPurchaseSnapshot({ packId: nextPack.id, hours: nextPack.courses, transmission: nextPack.transmission,
        baseAmountCents: amountCents, totalDueCents: amountCents, quotedAt: now.toISOString() });
    const renewal = await read(db.rpc('prepare_professional_pack_renewal', { p_email: email, p_pack_id: nextPack.id,
        p_pack_label: nextPack.label, p_amount_cents: amountCents, p_courses: nextPack.courses, p_transmission: nextPack.transmission,
        p_evaluation_id: evaluation.id, p_purchase_snapshot: purchase }));
    assertRenewalSnapshot(renewal, user, evaluation, nextPack);
    if (renewal.courses !== nextPack.courses || renewal.transmission !== nextPack.transmission) {
        throw preparationError('CONTRACT_RENEWAL_CHANGED');
    }
    const key = `professional-renewal:${renewal.id}`;
    const attach = async (row) => {
        if (!row?.storage_path || !row.pdf_sha256) throw preparationError('CONTRACT_PDF_UNAVAILABLE');
        await read(db.rpc('attach_professional_pack_renewal_contract', { p_renewal_id: renewal.id, p_contract_id: row.id }));
        return { ok: true, professional_contract: true, contract_id: row.id, contract_url: CONTRACT_URL };
    };
    const loadExisting = () => read(db.from('student_contracts').select('id,storage_path,pdf_sha256').eq('workflow_key', key).maybeSingle());
    const existing = await loadExisting();
    if (existing) return attach(existing);
    if (renewal.contract_id) throw preparationError('CONTRACT_PDF_UNAVAILABLE');

    const id = randomUUID();
    const reference = `AEB-${parisDate(now).replaceAll('-', '')}-${id.slice(0, 8).toUpperCase()}`;
    const data = buildProfessionalRenewalData(user, settings, evaluation, renewal, renewal.learner_details || details, { now, reference });
    const pdf = await require('./contract-pdf').buildContractPdf(data);
    const path = `students/${user.id}/professional-renewal/${renewal.id}/${id}.pdf`;
    const bucket = db.storage.from('student-contracts');
    const upload = await bucket.upload(path, pdf, { contentType: 'application/pdf', upsert: false });
    if (upload.error) throw upload.error;
    const row = { id, student_email: email, student_id: String(user.id), evaluation_id: evaluation.id,
        workflow_key: key, contract_reference: reference, pdf_sha256: sha256(pdf), storage_path: path,
        label: `Nouveau contrat de formation professionnelle · ${data.training.pack_label}`,
        file_name: `Contrat_Breteuil_${reference}.pdf`, file_url: '', contract_data: data,
        status: 'available', issued_at: now.toISOString(), issued_by: evaluation.created_by };
    const inserted = await db.from('student_contracts').insert(row).select('id,storage_path,pdf_sha256').single();
    if (!inserted.error) return attach(inserted.data);
    const winner = await loadExisting();
    if (winner?.id !== id) await bucket.remove([path]);
    if (winner) return attach(winner);
    throw inserted.error;
}

module.exports = { buildProfessionalRenewalData, prepareProfessionalRenewal, professionalPackCapabilities, professionalRenewalFailure };

'use strict';

const { randomUUID } = require('node:crypto');
const { buildContractPurchaseSnapshot } = require('./contract-purchase-snapshot');
const { normalizeContractRegistrationDetails } = require('./contract-registration-details');
const { contractFramework, assertContractFrameworkReady } = require('./contract-framework');
const { confirmedTeacherEvaluation } = require('./teacher-evaluation-pdf');
const { digitalEvaluationReady, attachDigitalEvaluationPdf } = require('./digital-starting-evaluation');
const { normalizedEmail, parisDate, preparationError, read, sha256 } = require('./contract-workflow-common');
const { acceptedTermsSnapshot } = require('./contract-cgv');

const PAYMENT_LABELS = {
    cash: 'Espèces', cheque: 'Chèque', virement: 'Virement', stripe_checkout: 'Carte bancaire',
    stripe_card_installment: 'Carte bancaire en deux fois', paypal: 'PayPal'
};
const money = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

function buildPackChangeContractData(context, school, evaluation, requirement, plan, { now, reference, termsAcceptance }) {
    const details = normalizeContractRegistrationDetails({ contract_student_details: requirement.learner_details });
    const framework = contractFramework({ contract_student_details: details });
    // Qualification, an old enrolment price or the current catalogue do not prove new payment terms.
    if (framework?.purpose !== 'personal' || framework.payer !== 'student' || framework.conclusion_mode !== 'distance') {
        throw preparationError('PACK_CONTRACT_REVIEW_REQUIRED', ['Cadre et conditions du nouveau forfait à confirmer avec l’agence']);
    }
    const digital = digitalEvaluationReady(evaluation, now);
    if ((!confirmedTeacherEvaluation(evaluation, now) && !digital)
        || normalizedEmail(evaluation.student_email) !== normalizedEmail(context.user.email)
        || evaluation.transmission !== (requirement.transmission === 'auto' ? 'automatic' : 'manual')) {
        throw preparationError('VALIDATED_EVALUATION_REQUIRED');
    }
    if (requirement.lesson_unit_minutes !== 45) {
        throw preparationError('PACK_CONTRACT_REVIEW_REQUIRED', ['Durée des prestations à confirmer pour le changement de l’ancien forfait']);
    }
    const total = requirement.total_cents;
    const baseCents = requirement.base_amount_cents ?? total;
    const installments = requirement.payment_method === 'stripe_card_installment';
    const amount = installments ? plan?.total_amount_cents : total;
    if (amount !== total || (installments && baseCents >= total)) {
        throw preparationError('CONTRACT_PAYMENT_SCHEDULE_REQUIRED');
    }
    const snapshot = buildContractPurchaseSnapshot({
        packId: requirement.pack_id, hours: requirement.courses, transmission: requirement.transmission,
        baseAmountCents: baseCents, totalDueCents: total,
        lessonUnitMinutes: requirement.lesson_unit_minutes, quotedAt: requirement.quoted_at || requirement.created_at
    });
    const user = { ...context.user, forfait: requirement.pack_id, contract_student_details: details,
        contract_purchase_snapshot: snapshot, active_lesson_contract_id: requirement.lesson_contract_id };
    const registration = { id: requirement.id, user_email: user.email, pack: requirement.pack_id, pack_label: requirement.pack_label,
        status: 'approved', payment_method: requirement.payment_method, amount_paid: requirement.paid_cents / 100,
        contract_student_details: details, contract_purchase_snapshot: snapshot };
    const data = require('./evaluation-contract-workflow').buildAutomaticContractData({
        ...context, user, registration, invoice: null, firstLesson: null
    }, school, evaluation, { now, reference, installmentPlan: installments ? plan : null, digitalOnboarding: digital });
    data.document.signature_channel = 'online';
    data.document.manually_attributed = true;
    data.traceability.registration_origin = 'pack_change';
    data.traceability.registration_id = '';
    data.traceability.pack_requirement_id = requirement.id;
    const approval = require('./advance-school-approval').stampSnapshot(data);
    if (approval) data.document.advance_school_approval = approval;
    if (termsAcceptance) data.traceability.terms_acceptance = termsAcceptance;
    data.payment.method = PAYMENT_LABELS[requirement.payment_method] || data.payment.method;
    if (!installments) {
        data.payment.paid_cents = requirement.paid_cents;
        const remaining = total - requirement.paid_cents;
        data.payment.schedule = remaining ? `Montant enregistré à la préparation : ${money.format(requirement.paid_cents / 100)}. Solde : ${money.format(remaining / 100)}.`
            : 'Forfait réglé.';
        if (requirement.second_due_on && remaining) {
            data.payment.plan = 'installments';
            data.payment.schedule += ` Deuxième échéance le ${new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' })
                .format(new Date(requirement.second_due_on + 'T12:00:00Z'))}.`;
        }
    }
    assertContractFrameworkReady(data);
    return data;
}

async function paidOrderTerms(db, requirement, email) {
    const table = requirement.order_id ? 'pack_purchase_orders' : 'student_pack_change_orders';
    const id = requirement.order_id || requirement.operation_id;
    if (!id) return null;
    const result = await db.from(table).select('terms_acceptance').eq('id', id).eq('user_email', email)
        .eq('status', 'active').maybeSingle();
    // Public and local functions can be built before the additive migration.
    // Legacy orders still prepare normally without a guessed CGV attachment.
    if (['42703', '42P01', 'PGRST204', 'PGRST205'].includes(result.error?.code)) return null;
    if (result.error) throw result.error;
    return acceptedTermsSnapshot(result.data?.terms_acceptance);
}

async function ensurePackChangeContract(db, job, { now, deadlineAt }) {
    if (deadlineAt && Date.now() > deadlineAt - 5000) throw Error('CONTRACT_PREPARATION_TIMEOUT');
    const email = normalizedEmail(job.student_email);
    const flow = require('../admin-contracts')._workflow;
    const [{ settings }, context, requirement] = await Promise.all([
        flow.loadSettings(db), flow.loadStudentContext(db, email),
        read(db.from('pack_contract_requirements').select('*').eq('id', job.pack_requirement_id).is('superseded_at', null).maybeSingle())
    ]);
    if (!requirement || requirement.student_id !== String(context.user.id)
        || requirement.pack_id !== context.user.forfait
        || (requirement.lesson_contract_id || null) !== (context.user.active_lesson_contract_id || null)) {
        throw preparationError('CONTRACT_CHANGED');
    }
    const evaluation = context.officialEvaluation;
    if (evaluation?.id !== job.evaluation_id) throw preparationError('EVALUATION_CHANGED');
    const key = `pack-change:${requirement.id}:evaluation:${evaluation.id}`;
    const loadExisting = () => read(db.from('student_contracts').select('id,contract_reference,pdf_sha256,storage_path')
        .eq('workflow_key', key).maybeSingle());
    const result = row => ({ ready: true, contract_id: row.id, reference: row.contract_reference,
        student_name: context.user.prenom, signature_channel: 'online', pack_change: true });
    const existing = await loadExisting();
    if (existing) {
        if (!existing.storage_path || !existing.pdf_sha256) throw preparationError('CONTRACT_PDF_UNAVAILABLE');
        return result(existing);
    }

    const plan = requirement.payment_method === 'stripe_card_installment' ? await read(db.from('installment_plans')
        .select('total_amount_cents,installment_amounts_cents,paid_installments,status')
        .eq('initial_payment_intent_id', requirement.payment_reference).maybeSingle()) : null;
    const id = randomUUID();
    const reference = `AEB-${parisDate(now).replaceAll('-', '')}-${id.slice(0, 8).toUpperCase()}`;
    const termsAcceptance = await paidOrderTerms(db, requirement, email);
    const data = buildPackChangeContractData(context, settings, evaluation, requirement, plan, { now, reference, termsAcceptance });
    let pdf = await require('./contract-model-pdf').buildIndividualContractPdf(data);
    if (data.document.digital_assessment_contract) pdf = await attachDigitalEvaluationPdf(db, pdf, evaluation);
    const path = `students/${context.user.id}/pack-change/${requirement.id}/${id}.pdf`;
    const bucket = db.storage.from('student-contracts');
    const upload = await bucket.upload(path, pdf, { contentType: 'application/pdf', upsert: false });
    if (upload.error) throw upload.error;
    const row = {
        id, student_email: email, student_id: String(context.user.id), evaluation_id: evaluation.id,
        workflow_key: key, contract_reference: reference, pdf_sha256: sha256(pdf), storage_path: path,
        label: `Nouveau contrat · ${data.training.pack_label}`, file_name: `Contrat_Breteuil_${reference}.pdf`, file_url: '',
        contract_data: data, status: 'available', issued_at: now.toISOString(), issued_by: evaluation.created_by || null
    };
    const inserted = await db.from('student_contracts').insert(row).select('id,contract_reference').single();
    if (!inserted.error) return result(inserted.data);
    const winner = await loadExisting();
    if (winner ? winner.id !== id : /^(22|23|42)/.test(inserted.error.code || '')) await bucket.remove([path]);
    if (winner) return result(winner);
    throw inserted.error;
}

module.exports = { buildPackChangeContractData, ensurePackChangeContract };

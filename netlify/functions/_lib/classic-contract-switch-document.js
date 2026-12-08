'use strict';

const { randomUUID } = require('node:crypto');
const { normalizedEmail, parisDate, preparationError, read, sha256 } = require('./contract-workflow-common');
const { assertContractFrameworkReady, frameworkState } = require('./contract-framework');

const ORIGIN = 'classic_contract_switch';
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function isClassicContractSwitch(row) {
    return row?.contract_data?.traceability?.registration_origin === ORIGIN
        && UUID.test(row.contract_data.traceability.classic_contract_switch_id || '');
}

function assertSettlement(switchRecord, original) {
    const { id, email, original_contract_id, lesson_contract_id, total_cents, paid_cents, remaining_cents } = switchRecord;
    const source = original?.contract_data;
    const items = source?.pricing?.items;
    if (!UUID.test(id || '') || !UUID.test(lesson_contract_id || '') || !UUID.test(original_contract_id || '')
        || original?.id !== original_contract_id || !normalizedEmail(email) || normalizedEmail(original.student_email) !== normalizedEmail(email)
        || normalizedEmail(source?.student?.email) !== normalizedEmail(email)
        || frameworkState(source).kind !== 'self_funded_professional'
        || ![total_cents, paid_cents, remaining_cents].every(Number.isSafeInteger) || total_cents <= 0 || paid_cents < 0
        || remaining_cents < 0 || paid_cents + remaining_cents !== total_cents
        || Number(source.pricing?.total_cents) !== total_cents
        || Number(source.payment?.total_due_cents ?? source.pricing?.total_cents) !== total_cents
        || !Array.isArray(items) || items.some(item => !Number.isSafeInteger(item.total_cents) || item.total_cents < 0)
        || items.reduce((sum,item) => sum + item.total_cents,0) !== total_cents
        || Number(source.payment?.installment_fee_cents || 0) !== 0) {
        throw preparationError('CLASSIC_SWITCH_CONTRACT_CHANGED');
    }
}

function evaluationData(evaluation, original, now) {
    const digital = require('./digital-starting-evaluation');
    const transmission = original.contract_data?.training?.transmission;
    if (!evaluation?.id || normalizedEmail(evaluation.student_email) !== normalizedEmail(original.student_email)
        || evaluation.transmission !== transmission) throw preparationError('VALIDATED_EVALUATION_REQUIRED');
    if (digital.digitalEvaluationReady(evaluation, now)) return digital.contractEvaluation(evaluation);
    if (!require('./teacher-evaluation-pdf').confirmedTeacherEvaluation(evaluation, now)) {
        throw preparationError('VALIDATED_EVALUATION_REQUIRED');
    }
    return {
        source: 'teacher_assessment',
        date: evaluation.evaluated_at,
        method: evaluation.method,
        evaluator_name: evaluation.evaluator_name,
        authorization_number: evaluation.authorization_number,
        authorization_date: evaluation.authorization_date,
        estimated_hours: String(evaluation.recommended_hours),
        score_total: evaluation.score_total,
        score_max: evaluation.score_max,
        answers: evaluation.answers,
        evaluation_notes: evaluation.notes,
        sheet_attached: true
    };
}

function buildClassicContractSwitchData(switchRecord, original, school, evaluation, { now, reference }) {
    assertSettlement(switchRecord, original);
    const date = parisDate(now);
    const source = original.contract_data;
    const duration = Number(source.training?.duration_months);
    const courses = Number(source.training?.practical_lessons);
    if (!Number.isSafeInteger(duration) || duration < 1 || duration > 60 || !Number.isSafeInteger(courses) || courses < 1
        || source.training?.includes_practical !== true || !source.training?.pack_id || !original.contract_reference) {
        throw preparationError('CLASSIC_SWITCH_CONTRACT_CHANGED');
    }

    const endDate = require('../student-contract-decision')._test.addMonths(date, duration);
    const student = { ...source.student, professional_purpose: { professional_need: false } };
    student.is_minor = /^\d{4}-\d{2}-\d{2}$/.test(student.birth_date || '')
        && !require('../student-contract-decision')._test.isAdult(student.birth_date, date);
    if (student.is_minor) {
        if (!student.legal_representative || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(student.parent_email || '')
            || normalizedEmail(student.parent_email) === normalizedEmail(student.email)) {
            throw preparationError('LEGAL_REPRESENTATIVE_REQUIRED');
        }
    } else {
        for (const field of ['legal_representative', 'parent_email', 'parent_address', 'parent_phone']) delete student[field];
    }

    const pricing = { ...source.pricing };
    delete pricing.professional_payment_schedule_version;
    const currentEvaluation = evaluationData(evaluation, original, now);
    const data = {
        framework: { purpose: 'personal', payer: 'student', conclusion_mode: 'distance' },
        document: {
            reference, created_at: now.toISOString(), signing_city: 'Marseille', signing_date: date, model_version: 'B-2024',
            signature_channel: 'online', signature_pending: true, remote_contract: true, conclusion_mode: 'distance',
            consumer_early_start_version: require('./consumer-early-start').WORDING_VERSION, program_attached: true,
            ...(currentEvaluation.source === 'digital_assessment' ? { digital_assessment_contract: true } : {})
        },
        school,
        student,
        evaluation: currentEvaluation,
        training: { ...source.training, start_date: date, end_date: endDate },
        pricing,
        payment: {
            method: 'Carte bancaire dans l’espace élève',
            plan: 'single',
            schedule: switchRecord.remaining_cents > 0
                ? 'Solde restant réglé en un versement après la signature du nouveau contrat.'
                : 'Solde intégralement couvert par les encaissements vérifiés.',
            paid_cents: switchRecord.paid_cents,
            installment_fee_cents: 0,
            total_due_cents: switchRecord.total_cents
        },
        mandates: { ...source.mandates },
        traceability: {
            registration_origin: ORIGIN, classic_contract_switch_id: switchRecord.id,
            previous_lesson_contract_id: switchRecord.lesson_contract_id, previous_student_contract_id: original.id,
            previous_contract_reference: original.contract_reference,
            terms_offer: require('./contract-cgv').termsOffer()
        }
    };
    data.document.advance_school_approval = require('./advance-school-approval').stampSnapshot(data);
    assertContractFrameworkReady(data);
    const missing = require('./contract-pdf').validateContractData(data);
    if (missing.length) throw preparationError('CONTRACT_FIELDS_INCOMPLETE', missing);
    if (!data.document.advance_school_approval) throw preparationError('CONTRACT_ADVANCE_APPROVAL_NOT_AVAILABLE');
    return data;
}

async function prepareClassicContractSwitchDocument(db, switchRecord, { now = new Date() } = {}) {
    if (!['approved', 'activated'].includes(switchRecord?.state) || !UUID.test(switchRecord.id || '')) {
        throw preparationError('CLASSIC_SWITCH_CONTRACT_CHANGED');
    }
    const key = `classic-switch:${switchRecord.id}`;
    const loadExisting = () => read(db.from('student_contracts').select('id,storage_path,pdf_sha256')
        .eq('workflow_key', key).maybeSingle());
    const existing = await loadExisting();
    if (existing) {
        if (!existing.storage_path || !existing.pdf_sha256) throw preparationError('CONTRACT_PDF_UNAVAILABLE');
        return existing;
    }
    if (switchRecord.state !== 'approved' || switchRecord.new_contract_id) throw preparationError('CLASSIC_SWITCH_CONTRACT_CHANGED');

    const email = normalizedEmail(switchRecord.email);
    const original = await read(db.from('student_contracts').select('*').eq('id',switchRecord.original_contract_id).maybeSingle());
    assertSettlement(switchRecord,original);
    const transmission = original.contract_data.training?.transmission;
    if (!['manual','automatic'].includes(transmission)) throw preparationError('CLASSIC_SWITCH_CONTRACT_CHANGED');
    const [user, evaluation, school] = await Promise.all([
        read(db.from('users').select('id,email,account_deleted_at').eq('email', email).maybeSingle()),
        read(db.from('student_evaluations').select('*').eq('student_email', email).eq('transmission',transmission)
            .order('evaluated_at', { ascending: false }).order('created_at', { ascending: false })
            .order('id', { ascending: false }).limit(1).maybeSingle()),
        require('../admin-contracts')._workflow.loadSettings(db)
    ]);
    if (!user || user.account_deleted_at || !original || String(original.student_id) !== String(user.id)) {
        throw preparationError('CLASSIC_SWITCH_CONTRACT_CHANGED');
    }

    const id = randomUUID();
    const reference = `AEB-${parisDate(now).replaceAll('-', '')}-${id.slice(0, 8).toUpperCase()}`;
    const data = buildClassicContractSwitchData(switchRecord, original, school.settings, evaluation, { now, reference });
    let pdf = await require('./contract-model-pdf').buildIndividualContractPdf(data);
    if (data.evaluation.source === 'digital_assessment') {
        pdf = await require('./digital-starting-evaluation').attachDigitalEvaluationPdf(db, pdf, evaluation);
    }
    const bucket = db.storage.from('student-contracts');
    const path = `students/${user.id}/classic-switch/${switchRecord.id}/${id}.pdf`;
    const upload = await bucket.upload(path, pdf, { contentType: 'application/pdf', upsert: false });
    if (upload.error) throw upload.error;
    const insert = await db.from('student_contracts').insert({
        id, student_email: email, student_id: String(user.id), evaluation_id: evaluation.id,
        workflow_key: key, contract_reference: reference, pdf_sha256: sha256(pdf), storage_path: path,
        label: `Formation classique · ${data.training.pack_label}`,
        file_name: `Contrat_Breteuil_${reference}.pdf`, file_url: '', contract_data: data,
        status: 'available', issued_at: now.toISOString(), issued_by: switchRecord.approved_by
    }).select('id,storage_path,pdf_sha256').single();
    if (!insert.error) return insert.data;
    const winner = await loadExisting();
    // An ambiguous database response can follow a successful commit. Preserve a potentially linked PDF.
    if (winner ? winner.id !== id : /^(22|23|42)/.test(insert.error.code || '')) await bucket.remove([path]);
    if (winner?.storage_path && winner.pdf_sha256) return winner;
    throw insert.error;
}

async function classicContractSwitchStatus(db, email, switchId = null, action = 'status') {
    const { data, error } = await db.rpc('manage_classic_contract_switch', {
        p_action: action, p_actor_email: normalizedEmail(email), p_switch_id: switchId, p_data: {}
    });
    if (['PGRST202', '42883'].includes(error?.code)) return null;
    if (error) throw error;
    return data && Object.hasOwn(data,'switch') ? data.switch : data ?? null;
}

function isAttachedClassicContract(row, switchRecord) {
    return isClassicContractSwitch(row) && switchRecord?.id === row.contract_data.traceability.classic_contract_switch_id
        && switchRecord.new_contract_id === row.id;
}

module.exports = {
    isClassicContractSwitch, isAttachedClassicContract, classicContractSwitchStatus,
    prepareClassicContractSwitchDocument, buildClassicContractSwitchData
};

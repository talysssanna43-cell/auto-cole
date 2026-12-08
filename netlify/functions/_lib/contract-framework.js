'use strict';

const values = {
    purpose: ['personal', 'professional'],
    payer: ['student', 'relative', 'employer', 'organization', 'mixed'],
    conclusion_mode: ['agency', 'distance', 'off_premises'],
    funder_type: ['employer', 'opco', 'cpf', 'france_travail', 'other']
};
const labels = {
    purpose: { personal: 'Permis B classique', professional: 'Formation professionnelle' },
    payer: { student: 'Élève', relative: 'Proche', employer: 'Employeur', organization: 'Organisme', mixed: 'Financement mixte' },
    conclusion_mode: { agency: 'À l’agence', distance: 'À distance / en ligne', off_premises: 'Hors établissement' },
    funder_type: { employer: 'Employeur', opco: 'OPCO', cpf: 'CPF', france_travail: 'France Travail', other: 'Autre financeur' }
};
const clean = (value, length = 1200) => typeof value === 'string'
    ? value.replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, length) : '';

const conventionMinuteFields = {
    practical_minutes: 'durée de la formation pratique',
    road_minutes: 'durée sur voies ouvertes à la circulation',
    distance_minutes: 'durée de l’enseignement à distance',
    other_in_person_minutes: 'durée des autres enseignements en présentiel',
    supervised_simulator_minutes: 'durée sur simulateur avec enseignant'
};
const minuteValue = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 60000;

function teachingMinutes(framework) {
    const { practical_minutes, distance_minutes, other_in_person_minutes } = framework;
    if (![practical_minutes, distance_minutes, other_in_person_minutes].every(minuteValue)) return null;
    return practical_minutes + distance_minutes + other_in_person_minutes;
}

function applyCourseDurations(training, framework) {
    const courses = Number(training?.practical_lessons);
    if (!framework || !['employer', 'organization', 'mixed'].includes(framework.payer) || framework.funder_type === 'cpf'
        || training?.convention_per_course !== true || training.includes_practical !== true || Number(training.lesson_unit_minutes) !== 45
        || !Number.isSafeInteger(courses) || courses < 1 || courses > 100) return framework;
    const derived = { ...framework, practical_minutes: courses * 45, distance_minutes: courses * 15, other_in_person_minutes: 0,
        distance_teaching_percent: 25 };
    delete derived.practice_included_in_price;
    if (!derived.practice_exception && !(derived.supervised_simulator_minutes > 0)) delete derived.practice_explanation;
    return derived;
}

function conventionTraining(data, framework) {
    const { practical_minutes: practical, road_minutes: road, supervised_simulator_minutes: simulator = 0 } = framework;
    const includedMinutes = Number(data.training?.practical_lessons) * Number(data.training?.lesson_unit_minutes);
    const packMinutes = data.training?.includes_practical === true && Number.isSafeInteger(includedMinutes) && includedMinutes > 0
        ? includedMinutes : null;
    const total = teachingMinutes(framework);
    const automatic = data.training?.transmission === 'automatic';
    const minimumPractice = automatic ? 780 : 1200;
    const minimumRoad = automatic ? 600 : 900;
    const minimumRoadWithSimulator = automatic ? 420 : 600;
    const missing = [];
    for (const [field, label] of Object.entries(conventionMinuteFields)) {
        if (field !== 'supervised_simulator_minutes' && !minuteValue(framework[field])) missing.push(label);
    }
    if (missing.length) return { missing, total_minutes: total, pack_minutes: packMinutes };
    const exception = framework.practice_exception === 'other_licence';
    if (practical <= 0) missing.push('la formation pratique doit avoir une durée positive');
    if (framework.distance_minutes > 0 && !framework.distance_delivery) {
        missing.push('préciser les activités à distance, leur durée, l’assistance et l’évaluation des acquis');
    }
    if (road + simulator > practical) missing.push('la durée cumulée sur route et simulateur dépasse la formation pratique');
    if (!exception) {
        if (practical < minimumPractice) missing.push(`prévoir au moins ${minimumPractice / 60} h de formation pratique`);
        if (road < minimumRoadWithSimulator || road + simulator < minimumRoad) {
            missing.push(`prévoir ${minimumRoad / 60} h sur voies ouvertes, avec réduction possible jusqu’à ${minimumRoadWithSimulator / 60} h couverte par le simulateur supervisé`);
        }
    }
    const evaluatedHours = Number(data.evaluation?.estimated_hours);
    if (Number.isFinite(evaluatedHours) && evaluatedHours * 60 > practical) {
        missing.push('le programme pratique est inférieur au volume prévisionnel de l’évaluation');
    }
    if (packMinutes === null) missing.push('la formule confirmée doit comprendre des cours de conduite');
    else if (packMinutes > practical) missing.push('le programme pratique doit couvrir les cours compris dans le forfait');
    if (packMinutes > 0 && practical > packMinutes && framework.practice_included_in_price !== true) {
        missing.push('confirmer que le prix total couvre les heures pratiques complémentaires');
    }
    if ((exception || simulator > 0 || (packMinutes > 0 && practical > packMinutes)) && !framework.practice_explanation) {
        missing.push('préciser le complément pratique et son règlement, le simulateur supervisé ou le justificatif de dispense selon le cas');
    }
    return { missing, total_minutes: total, pack_minutes: packMinutes };
}

function normalizeContractFramework(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const result = {};
    for (const [key, allowed] of Object.entries(values)) if (allowed.includes(value[key])) result[key] = value[key];
    const fields = result.payer === 'relative' ? ['funder_name', 'address', 'contact']
        : ['employer', 'organization', 'mixed'].includes(result.payer)
            ? ['funder_name', 'address', 'contact', 'agreement_reference', 'payment_terms'] : [];
    if (result.payer === 'employer') result.funder_type = 'employer';
    else if (!['organization', 'mixed'].includes(result.payer)) delete result.funder_type;
    for (const key of fields) {
        const text = clean(value[key], { funder_name: 180, address: 500, contact: 250, agreement_reference: 180 }[key] || 1200);
        if (text) result[key] = text;
    }
    if (fields.includes('agreement_reference') && Number.isSafeInteger(value.coverage_amount_cents) && value.coverage_amount_cents >= 0) {
        result.coverage_amount_cents = value.coverage_amount_cents;
    }
    if (fields.includes('agreement_reference') && result.funder_type !== 'cpf') {
        if (typeof value.buyer_is_funder === 'boolean') result.buyer_is_funder = value.buyer_is_funder;
        const buyerFields = result.buyer_is_funder === false
            ? [['buyer_name', 180], ['buyer_address', 500], ['buyer_representative', 180]]
            : [['buyer_representative', 180]];
        for (const [key, length] of buyerFields) {
            const entry = clean(value[key], length);
            if (entry) result[key] = entry;
        }
        for (const key of Object.keys(conventionMinuteFields)) {
            if (minuteValue(value[key])) result[key] = value[key];
        }
        if (value.practice_exception === 'other_licence') result.practice_exception = value.practice_exception;
        if (typeof value.practice_included_in_price === 'boolean') result.practice_included_in_price = value.practice_included_in_price;
        const explanation = clean(value.practice_explanation);
        if (explanation) result.practice_explanation = explanation;
        const distanceDelivery = clean(value.distance_delivery);
        if (distanceDelivery) result.distance_delivery = distanceDelivery;
        const total = teachingMinutes(result);
        if (total > 0) {
            result.distance_teaching_percent = Math.round(result.distance_minutes * 10000 / total) / 100;
        } else if (!Object.keys(conventionMinuteFields).some(key => key in result)) {
            const percent = value.distance_teaching_percent;
            if (typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 100) {
                result.distance_teaching_percent = Math.round(percent * 100) / 100;
            }
        }
    }
    return Object.keys(result).length ? result : null;
}

function contractFramework(data) {
    // A saved professional-purpose boolean, a payment method or a remote-contract
    // checkbox alone never supplies the three explicit qualification decisions.
    return normalizeContractFramework(data?.framework || data?.contract_framework
        || data?.contract_student_details?.contract_framework || data?.student?.framework);
}

function frameworkState(data = {}) {
    let framework = contractFramework(data);
    const missing = [];
    let trainingProgram = null;
    if (!framework?.purpose) missing.push('Cadre du contrat : permis B classique ou formation professionnelle');
    if (!framework?.payer) missing.push('Cadre du contrat : personne ou organisme qui paie');
    if (!framework?.conclusion_mode) missing.push('Cadre du contrat : mode de conclusion');
    let kind = 'unclassified', label = 'Cadre à préciser', instruction = 'Précise le parcours, le payeur et le mode de conclusion avant de préparer le document à signer.';
    if (!missing.length && framework.purpose === 'personal' && ['student', 'relative'].includes(framework.payer)) {
        kind = 'personal_driving'; label = 'Permis B classique · contrat de conduite';
        instruction = 'Contrat de conduite et règles de consommation correspondant au mode de conclusion.';
        if (framework.payer === 'relative' && !framework.funder_name) missing.push('Cadre du contrat : nom du proche qui paie');
    } else if (!missing.length && framework.purpose === 'professional' && framework.payer === 'student') {
        kind = 'self_funded_professional'; label = 'Formation professionnelle · contrat individuel autofinancé';
        instruction = 'Objectif professionnel réel, délai sans paiement, premier versement plafonné puis solde lié à la formation dispensée.';
    } else if (!missing.length && ['employer', 'organization', 'mixed'].includes(framework.payer)) {
        kind = 'funded_professional'; label = framework.payer === 'mixed' ? 'Formation professionnelle · financement mixte' : 'Formation professionnelle · financement employeur ou organisme';
        instruction = framework.funder_type === 'cpf'
            ? 'Dossier et conditions Mon Compte Formation. Participation et reste à charge éventuels se règlent uniquement dans le parcours de la plateforme.'
            : framework.payer === 'mixed'
            ? 'Convention avec le financeur et contrat individuel distinct pour la part financée personnellement par l’élève. Aucun prélèvement élève par défaut.'
            : 'Convention ou dossier du dispositif de financement, avec accord du financeur. Aucun paiement élève demandé par défaut.';
        for (const [key, title] of Object.entries({ funder_type: 'dispositif du financeur', funder_name: 'nom du financeur', address: 'adresse du financeur', contact: 'contact du financeur', agreement_reference: 'référence de l’accord de prise en charge', payment_terms: 'modalités de facturation et de paiement' })) {
            if (!framework[key]) missing.push(`Financement : ${title}`);
        }
        if (!Number.isSafeInteger(framework.coverage_amount_cents) || framework.coverage_amount_cents <= 0) missing.push('Financement : montant confirmé de la prise en charge');
        if (framework.funder_type && framework.funder_type !== 'cpf') {
            framework = applyCourseDurations(data.training, framework);
            if (typeof framework.buyer_is_funder !== 'boolean') missing.push('Financement : préciser si le financeur est l’acheteur de la formation');
            if (framework.buyer_is_funder === false) {
                if (!framework.buyer_name) missing.push('Financement : nom de l’acheteur de la formation');
                if (!framework.buyer_address) missing.push('Financement : adresse de l’acheteur de la formation');
            }
            if (!framework.buyer_representative) missing.push('Financement : représentant habilité de l’acheteur');
            trainingProgram = conventionTraining(data, framework);
            missing.push(...trainingProgram.missing.map(label => `Financement : ${label}`));
        }
        if (framework.purpose !== 'professional') missing.push('Financement : objectif professionnel ou modalités du dispositif à confirmer avec l’agence');
        const total = Number(data?.payment?.total_due_cents ?? data?.pricing?.total_cents);
        if (Number.isSafeInteger(total) && Number.isSafeInteger(framework.coverage_amount_cents) && framework.coverage_amount_cents > total) missing.push('Financement : la prise en charge dépasse le prix convenu');
        if (framework.payer === 'mixed' && Number.isSafeInteger(total) && framework.coverage_amount_cents >= total) missing.push('Financement mixte : part personnelle de l’élève à préciser');
        if (framework.payer !== 'mixed' && Number.isSafeInteger(total) && Number.isSafeInteger(framework.coverage_amount_cents) && framework.coverage_amount_cents < total) missing.push('Financement : préciser le financement mixte et la part personnelle restante');
    } else if (!missing.length) {
        missing.push('Cadre du contrat : objectif et payeur à requalifier avec l’agence');
        instruction = 'Cette combinaison nécessite une qualification par l’agence avant de proposer un contrat ou un paiement.';
    }
    const mode = framework?.conclusion_mode;
    const rules = kind === 'self_funded_professional'
        ? { withdrawal_days: mode === 'agency' ? 10 : 14, withdrawal_basis: mode === 'agency' ? 'labour_code' : 'additional_contractual_protection', statutory_minimum_days: 10, payment_wait_days: mode === 'agency' ? 10 : 14, max_initial_percent: 30, balance_progress_based: true }
        : kind === 'personal_driving'
            ? { withdrawal_days: mode === 'agency' ? 0 : 14, withdrawal_basis: mode === 'agency' ? 'no_general_cooling_period' : 'consumer_code', payment_wait_days: mode === 'off_premises' ? 7 : 0, max_initial_percent: null, balance_progress_based: false }
            : { withdrawal_days: null, payment_wait_days: null, max_initial_percent: null, balance_progress_based: false };
    const agreementRequired = kind === 'funded_professional';
    const studentShare = agreementRequired && Number.isSafeInteger(Number(data?.pricing?.total_cents)) && Number.isSafeInteger(framework?.coverage_amount_cents)
        ? Math.max(0, Number(data.pricing.total_cents) - framework.coverage_amount_cents) : null;
    return {
        framework, kind, label, instruction, missing, rules, training_program: trainingProgram,
        conclusion_label: labels.conclusion_mode[mode] || 'À préciser',
        payer_label: labels.payer[framework?.payer] || 'À préciser',
        purpose_label: labels.purpose[framework?.purpose] || 'À préciser',
        signature: agreementRequired ? 'financeur_et_auto_ecole_selon_accord' : 'eleve_et_auto_ecole',
        payment: kind === 'personal_driving' ? 'consumer' : kind === 'self_funded_professional' ? 'professional_progress' : 'funding_agreement',
        requires_funding_agreement: agreementRequired,
        requires_individual_student_contract: agreementRequired && framework.payer === 'mixed' && framework.funder_type !== 'cpf',
        student_share_cents: studentShare,
        can_prepare: missing.length === 0,
        // Existing two-party pupil signature and generic checkout cannot stand in
        // for an employer/OPCO/CPF agreement. Keep the prepared convention a draft.
        can_attribute: missing.length === 0 && !agreementRequired,
        document_title: kind === 'personal_driving' ? 'Contrat d’enseignement à la conduite'
            : kind === 'self_funded_professional' ? 'Contrat individuel de formation professionnelle'
                : kind === 'funded_professional' ? 'Dossier formation financée — contrat B et projet convention' : 'Dossier contractuel à qualifier'
    };
}

function assertContractFrameworkReady(data, { allowFundingDocuments = false } = {}) {
    const state = frameworkState(data);
    if (state.missing.length) throw Object.assign(new Error('CONTRACT_FRAMEWORK_REQUIRED'), { code: 'CONTRACT_FRAMEWORK_REQUIRED', missing: state.missing, details: state.missing });
    if (state.requires_funding_agreement && !allowFundingDocuments) {
        const missing = ['Le dossier doit être finalisé avec les documents signés et l’accord du financeur.'];
        throw Object.assign(new Error('CONTRACT_FUNDER_WORKFLOW_REQUIRED'), { code: 'CONTRACT_FUNDER_WORKFLOW_REQUIRED', missing, details: missing });
    }
    return state;
}

function assertStandardPaymentAllowed(data) {
    const state = frameworkState(data);
    if (state.requires_funding_agreement) throw Object.assign(new Error('CONTRACT_FUNDER_WORKFLOW_REQUIRED'), { code: 'CONTRACT_FUNDER_WORKFLOW_REQUIRED' });
    assertContractFrameworkReady(data, { allowFundingDocuments: true });
    if (state.kind === 'self_funded_professional') throw Object.assign(new Error('PROFESSIONAL_CONTRACT_PAYMENT_REQUIRED'), { code: 'PROFESSIONAL_CONTRACT_PAYMENT_REQUIRED' });
    if (state.rules.payment_wait_days > 0) throw Object.assign(new Error('OFF_PREMISES_PAYMENT_WAIT_REQUIRED'), { code: 'OFF_PREMISES_PAYMENT_WAIT_REQUIRED' });
    return state;
}

function needsContractReview(data, { publicRegistration = false } = {}) {
    const framework = contractFramework(data);
    if (!framework?.purpose || !framework.payer || !framework.conclusion_mode) return false;
    return framework.purpose === 'professional' || !['student', 'relative'].includes(framework.payer)
        || framework.conclusion_mode === 'off_premises' || (publicRegistration && framework.conclusion_mode === 'agency');
}

module.exports = { normalizeContractFramework, contractFramework, frameworkState, assertContractFrameworkReady,
    assertStandardPaymentAllowed, needsContractReview, applyCourseDurations, conventionMinuteFields, labels };

function clean(value, limit = 1200) {
    return typeof value === 'string' ? value.replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
}

function normalizeProfessionalPurpose(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.professional_need !== 'boolean') return null;
    if (value.professional_need === false) return { professional_need: false };
    return { professional_need: true, project: clean(value.project), permit_role: clean(value.permit_role),
        ...(typeof value.self_funded === 'boolean' ? { self_funded: value.self_funded } : {}) };
}

function professionalPurpose(data) {
    const state = require('./contract-framework').frameworkState(data);
    if (!['self_funded_professional', 'funded_professional'].includes(state.kind)) return null;
    const value = normalizeProfessionalPurpose(data?.student?.professional_purpose || data?.contract_student_details?.professional_purpose
        || data?.professional_purpose) || {};
    return { ...value, professional_need: true, self_funded: state.kind === 'self_funded_professional' };
}

function isSelfFundedProfessional(data) {
    return require('./contract-framework').frameworkState(data).kind === 'self_funded_professional';
}

const PROFESSIONAL_PAYMENT_SCHEDULE_VERSION = 'prepaid-blocks-v1';
const PROFESSIONAL_CONTRACT_TERMS_VERSION = '2026-11-14-professional';
const MIN_PREPAID_COURSES = 4;

function professionalPaymentSchedule(data) {
    if (!isSelfFundedProfessional(data)) return null;
    const total = Number(data.payment?.total_due_cents ?? data.pricing?.total_cents);
    const courses = Number(data.training?.practical_lessons);
    if (!Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(courses) || courses < 1) return null;
    const withdrawalDays = require('./contract-framework').frameworkState(data).rules.withdrawal_days;
    const first = Number(BigInt(total) * 30n / 100n);
    const second = Math.floor((total - first) / 2);
    const final = total - first - second;
    const version = data.pricing?.professional_payment_schedule_version;
    if (version === PROFESSIONAL_PAYMENT_SCHEDULE_VERSION) {
        if (courses < MIN_PREPAID_COURSES || Number(data.training?.lesson_unit_minutes) !== 45
            || total !== Number(data.pricing?.total_cents) || Number(data.payment?.installment_fee_cents || 0) !== 0
            || [first, second, final].some(amount => amount <= 0)) return null;
        const coveredBy = amount => Number(BigInt(amount) * BigInt(courses) / BigInt(total));
        const firstCap = coveredBy(first);
        const secondCap = coveredBy(first + second);
        if (firstCap === 0 || secondCap <= firstCap || courses <= secondCap) return null;
        return { withdrawal_days: withdrawalDays, total_cents: total, version, stages: [
            { amount_cents: first, completed_courses: 0, unlocked_courses: firstCap, label: 'Premier versement (30 % maximum)' },
            { amount_cents: second, completed_courses: firstCap, unlocked_courses: secondCap, label: 'Deuxième versement' },
            { amount_cents: final, completed_courses: secondCap, unlocked_courses: courses, label: 'Dernier versement' }
        ] };
    }
    if (version != null) return null;
    const stages = [{ amount_cents: first, completed_courses: 0, label: 'Premier versement (30 % maximum) après la fin du délai de rétractation' }];
    if (courses > 1) stages.push({ amount_cents: second, completed_courses: Math.ceil(courses / 2), label: 'Versement à mi-parcours' });
    stages.push({ amount_cents: courses > 1 ? final : total - first, completed_courses: courses,
        label: 'Solde en fin de formation' });
    return { withdrawal_days: withdrawalDays, total_cents: total, stages };
}

function professionalPaymentStageTerms(stage) {
    const { completed_courses: completed, unlocked_courses: unlocked } = stage;
    const due = completed ? `après ${completed} cours effectivement réalisés` : '';
    if (unlocked == null) return due;
    const count = unlocked - completed;
    const access = `permet de réserver ${count} cours après confirmation du paiement`;
    return [due || 'après la fin du délai de rétractation', access].join(' · ');
}

function outdatedUnsignedProfessionalSchedule(contract, decision) {
    const data = contract?.contract_data;
    return contract?.status === 'available' && !contract.school_signed_at && !decision
        && isSelfFundedProfessional(data) && data.framework?.conclusion_mode === 'distance'
        && data.document?.signature_channel !== 'verified_copy'
        && (data.pricing?.professional_payment_schedule_version !== PROFESSIONAL_PAYMENT_SCHEDULE_VERSION
            || data.document?.professional_terms_version !== PROFESSIONAL_CONTRACT_TERMS_VERSION);
}

async function findPreparedContract(db, key) {
    const { read } = require('./contract-workflow-common');
    const lookup = value => read(db.from('student_contracts').select('*').eq('workflow_key', value).maybeSingle());
    const initial = await lookup(key);
    if (!outdatedUnsignedProfessionalSchedule(initial, null)) return { key, contract: initial };
    const previousVersionKey = `${key}:${PROFESSIONAL_PAYMENT_SCHEDULE_VERSION}`;
    const previouslyReissued = await lookup(previousVersionKey);
    for (const [candidateKey, contract] of [[key, initial], [previousVersionKey, previouslyReissued]]) {
        if (!contract) continue;
        const decision = await read(db.from('student_contract_decisions').select('decision').eq('contract_id', contract.id).maybeSingle());
        if (!outdatedUnsignedProfessionalSchedule(contract, decision)) return { key: candidateKey, contract };
    }
    const revisedKey = `${key}:${PROFESSIONAL_CONTRACT_TERMS_VERSION}`;
    return { key: revisedKey, contract: await lookup(revisedKey) };
}

function professionalContractMissing(data) {
    const purpose = professionalPurpose(data);
    if (purpose?.professional_need !== true) return [];
    const missing = [];
    if (!purpose.project) missing.push('Objectif professionnel : projet concret');
    if (!purpose.permit_role) missing.push('Objectif professionnel : rôle du permis dans ce projet');
    if (!clean(data.training?.trainer_references)) missing.push('Formation professionnelle : références des personnes chargées de dispenser la formation');
    if (!isSelfFundedProfessional(data)) return missing;
    if (data.payment?.plan !== 'installments') missing.push('Formation autofinancée : versements échelonnés liés à l’avancement');
    if (!professionalPaymentSchedule(data)) {
        const courses = Number(data.training?.practical_lessons);
        missing.push(data.pricing?.professional_payment_schedule_version === PROFESSIONAL_PAYMENT_SCHEDULE_VERSION && courses < MIN_PREPAID_COURSES
            ? 'Formation autofinancée : ce forfait doit comprendre au moins quatre cours pour cet échéancier'
            : 'Formation autofinancée : vérifier le prix et le nombre de cours couverts par chaque versement');
    }
    if (data.payment?.professional_schedule_confirmed !== true) missing.push('Formation autofinancée : échéancier lié à l’avancement à valider');
    if (Number(data.payment?.paid_cents || 0) > 0) missing.push('Formation autofinancée : règlement antérieur à vérifier avant signature, historique conservé');
    return missing;
}

function assertStandardCheckoutAllowed(details, { requireFramework = false } = {}) {
    const { contractFramework, assertStandardPaymentAllowed } = require('./contract-framework');
    if (!requireFramework && !contractFramework(details) && !hasProfessionalPurpose(details)) return null;
    return assertStandardPaymentAllowed(details);
}

async function loadStudentCheckoutContext(db, email, profile) {
    const address = String(email || '').trim().toLowerCase();
    if (!profile) {
        const result = await db.from('users').select('forfait,active_lesson_contract_id,contract_student_details').eq('email', address).maybeSingle();
        if (result.error) throw result.error;
        if (!result.data) throw Error('STUDENT_NOT_FOUND');
        profile = result.data;
    }
    const result = await db.from('student_contracts').select('id,contract_data')
        .eq('student_email', address)
        .order('created_at', { ascending: false }).limit(20);
    if (result.error) {
        if (['42P01', 'PGRST205'].includes(result.error.code)) return { address, profile, current: null };
        throw result.error;
    }
    const rows = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];
    const currentId = String(profile?.active_lesson_contract_id || '');
    const currentPack = String(profile?.forfait || '');
    const switchedContractId = profile?.contract_student_details?.classic_contract_id;
    const { isClassicContractSwitch } = require('./classic-contract-switch-document');
    const replacement = rows.find(row => isClassicContractSwitch(row) && row.id === switchedContractId
        && row.contract_data.traceability.previous_lesson_contract_id === currentId
        && row.contract_data.training?.pack_id === currentPack);
    if (replacement) return { address, profile, current: replacement };
    const legacyRows = rows.filter(row => row.contract_data?.traceability?.registration_origin !== 'professional_pack_renewal'
        && !isClassicContractSwitch(row));
    const current = legacyRows.find(row => currentId && row.contract_data?.traceability?.lesson_contract_id === currentId)
        || legacyRows.find(row => !row.contract_data?.traceability?.lesson_contract_id && currentPack
            && row.contract_data?.training?.pack_id === currentPack)
        || (!currentId && !currentPack ? legacyRows[0] : null);
    return { address, profile, current };
}

function studentPaymentDetails(profile, current) {
    const { contractFramework } = require('./contract-framework');
    // An older unsigned PDF without the three decisions cannot erase a saved regime.
    if (current && contractFramework(current.contract_data)) return current.contract_data;
    if (current) assertStandardCheckoutAllowed(current.contract_data);
    return profile;
}

async function assertStudentStandardCheckoutAllowed(db, email, profile) {
    const { profile: storedProfile, current } = await loadStudentCheckoutContext(db, email, profile);
    return assertStandardCheckoutAllowed(studentPaymentDetails(storedProfile, current));
}

function hasProfessionalPurpose(data) {
    return data?.professional_purpose?.professional_need === true
        || data?.contract_student_details?.professional_purpose?.professional_need === true
        || data?.student?.professional_purpose?.professional_need === true;
}

function requiresProfessionalPackReview(data) {
    return require('./contract-framework').contractFramework(data)?.purpose === 'professional' || hasProfessionalPurpose(data);
}

async function assertServiceCheckoutAllowed(db, email) {
    const { address, profile, current: legacyCurrent } = await loadStudentCheckoutContext(db, email);
    let current = legacyCurrent;
    if (profile.active_lesson_contract_id && (requiresProfessionalPackReview(profile) || requiresProfessionalPackReview(legacyCurrent?.contract_data))) {
        const active = await db.rpc('active_professional_contract_for_service', { p_email: address });
        if (active.error && !['42883', 'PGRST202'].includes(active.error.code)) throw active.error;
        if (active.data) current = active.data;
        else if (!active.error && isSelfFundedProfessional(legacyCurrent?.contract_data)) {
            // Data exists for a different lesson account. Its past payments cannot cover the current one.
            throw Error('PROFESSIONAL_CONTRACT_PAYMENT_REQUIRED');
        }
    }
    if (requiresProfessionalPackReview(profile) && !isSelfFundedProfessional(current?.contract_data)) {
        assertStandardCheckoutAllowed(profile, { requireFramework: true });
    }
    const details = studentPaymentDetails(profile, current);
    if (current?.id && isSelfFundedProfessional(details)) {
        const { contractPaymentRpc } = require('./professional-contract-stripe');
        const { parisDate } = require('./contract-workflow-common');
        const status = await contractPaymentRpc(db, current.id, address, 'status');
        if (status.active === true && /^\d{4}-\d{2}-\d{2}$/.test(status.payment_from)
            && status.payment_from <= parisDate()) return;
    }
    assertStandardCheckoutAllowed(details, { requireFramework: requiresProfessionalPackReview(details) });
}

const PROFESSIONAL_PAYMENT_METHODS = 'Carte bancaire dans l’espace élève ou règlement en agence par chèque ou en espèces';
const PROFESSIONAL_PAYMENT_INSTRUCTIONS = 'Chaque versement peut être réglé par carte bancaire depuis « Mon contrat » dans l’espace élève, ou en agence par chèque ou en espèces, dès que l’échéance est ouverte. Une facture est disponible après confirmation de l’encaissement.';
const PAYMENT_MESSAGE = 'Après la signature du contrat par les deux parties et la fin du délai de rétractation, le premier versement (30 % maximum) peut être réglé par carte dans « Mon contrat » ou en agence par chèque ou en espèces. Les échéances suivantes sont précisées dans ton contrat.';

function professionalTrainingSections(data) {
    const purpose = professionalPurpose(data);
    if (purpose?.professional_need !== true) return [];
    const sections = [
        ['Projet professionnel', purpose.project], ['Rôle du permis dans ce projet', purpose.permit_role],
        ['Programme', 'Maîtriser le véhicule dans un trafic faible ou nul, appréhender la route et circuler dans des conditions normales, circuler dans des conditions difficiles et partager la route, pratiquer une conduite autonome, sûre et économique. Le programme REMC est adapté aux acquis constatés et au projet décrit.'],
        ['Organisation et moyens', clean(data.training?.delivery_method)],
        ['Prérequis', 'Âge réglementaire du parcours choisi, compréhension des consignes de sécurité et conditions administratives et médicales applicables au permis B. Évaluation préalable annexée au contrat.'],
        ['Effectif', data.training?.practical_format === 'individual' ? 'Un élève par leçon pratique. Accès individuel à la formation théorique lorsqu’elle est incluse.' : 'Effectifs précisés dans les modalités de formation.'],
        ['Contrôle des acquis et sanction', 'Suivi des savoir-faire dans le livret d’apprentissage et bilans pédagogiques au fil des cours. Remise d’une attestation de formation et présentation aux épreuves réglementaires selon le parcours. La délivrance du permis dépend de la réussite aux épreuves officielles.'],
        ['Formateurs', clean(data.training?.trainer_references)]
    ];
    if (!isSelfFundedProfessional(data)) return sections;
    const days = require('./contract-framework').frameworkState(data).rules.withdrawal_days;
    sections.push(['Contrat individuel autofinancé', 'Le contrat est conclu avant l’inscription définitive et tout règlement des frais de cette action. Les articles L6353-3 à L6353-7 du Code du travail s’appliquent. Les modalités spécifiques de rétractation, de versement et d’arrêt de cette action prévalent sur les options générales de paiement et les clauses incompatibles des CGV.'],
        ['Rétractation et paiement', `Le délai retenu est de ${days} jours après la conclusion par les deux parties. Si le dernier jour est un samedi, un dimanche ou un jour férié, le délai se termine au prochain jour ouvrable à minuit. ${days === 14 ? 'Le minimum de dix jours du Code du travail est porté contractuellement à quatorze jours pour ce contrat conclu à distance ou hors établissement, sans présumer la qualité de consommateur du stagiaire.' : 'Le délai de dix jours prévu par le Code du travail s’applique à ce contrat conclu à l’agence.'} Aucune somme ne peut être exigée pendant ce délai. La rétractation peut être notifiée par lettre recommandée avec avis de réception. Le contrat accepte aussi une déclaration écrite non équivoque par courriel. Les protections impératives plus favorables éventuellement applicables sont préservées.`],
        ['Premier versement et solde', data.pricing?.professional_payment_schedule_version === PROFESSIONAL_PAYMENT_SCHEDULE_VERSION
            ? 'Le premier versement devient exigible après la fin du délai de rétractation. Il est plafonné à 30 % du prix convenu. Chaque versement suivant devient exigible après la réalisation des cours couverts par le précédent. Les cours de chaque groupe peuvent être réservés dès la confirmation de son paiement. Les montants et les nombres de cours figurent dans l’échéancier.'
            : 'Le premier versement devient exigible après la fin du délai de rétractation. Il est plafonné à 30 % du prix convenu et se règle par carte dans l’espace élève. Le solde se règle par étapes, après les cours effectivement réalisés selon l’échéancier.'],
        ['Arrêt anticipé ou abandon', 'L’élève informe l’auto-école par écrit. Un décompte daté indique les prestations effectivement dispensées, leur valeur contractuelle, les sommes encaissées et le solde ou remboursement dû. En cas de force majeure dûment reconnue, seules les prestations effectivement dispensées sont rémunérées à due proportion de leur valeur prévue au contrat. Les autres frais éventuels doivent être prévus, justifiés et respecter les règles impératives.']);
    return sections;
}

module.exports = { normalizeProfessionalPurpose, professionalPurpose, isSelfFundedProfessional,
    PROFESSIONAL_PAYMENT_METHODS, PROFESSIONAL_PAYMENT_INSTRUCTIONS, PROFESSIONAL_PAYMENT_SCHEDULE_VERSION, PROFESSIONAL_CONTRACT_TERMS_VERSION, professionalPaymentSchedule, professionalPaymentStageTerms,
    outdatedUnsignedProfessionalSchedule, findPreparedContract,
    professionalContractMissing, professionalTrainingSections, assertStandardCheckoutAllowed,
    assertStudentStandardCheckoutAllowed, assertServiceCheckoutAllowed, loadStudentCheckoutContext, requiresProfessionalPackReview, PAYMENT_MESSAGE };

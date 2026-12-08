function object(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function text(value, limit) {
    return typeof value === 'string' ? value.replace(/[<>\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
}
function explicitTrue(value) { return value === true || value === 'true' || value === 'on'; }

// Only these contract identity fields are retained. Passwords, health answers,
// documents and arbitrary form properties must never enter this JSON column.
function normalizeContractRegistrationDetails(input = {}) {
    input = object(input);
    const nested = object(input.contract_student_details);
    const source = Object.keys(nested).length ? nested : input;
    const representative = object(source.legal_representative);
    const birthPlace = text(source.birth_place ?? input.lieuNaissance ?? input.birthPlace, 160);
    const sameAddress = explicitTrue(representative.address_same_as_student ?? input.parentAdresseIdentique);
    const values = {
        first_name: text(representative.first_name ?? input.parentPrenom ?? input.parent_prenom, 100),
        last_name: text(representative.last_name ?? input.parentNom ?? input.parent_nom, 100),
        address: text(sameAddress ? input.adresse ?? representative.address : representative.address ?? input.parentAdresse, 300),
        postal_code: text(sameAddress ? input.codePostal ?? input.code_postal ?? representative.postal_code : representative.postal_code ?? input.parentCodePostal, 20),
        city: text(sameAddress ? input.ville ?? representative.city : representative.city ?? input.parentVille, 100),
        telephone: text(representative.telephone ?? input.parentTelephone, 30),
        email: text(representative.email ?? input.parentEmail, 254).toLowerCase()
    };
    const details = birthPlace ? { birth_place: birthPlace } : {};
    const purpose = require('./professional-training-contract').normalizeProfessionalPurpose(source.professional_purpose);
    if (purpose) details.professional_purpose = purpose;
    const framework = require('./contract-framework').normalizeContractFramework(source.contract_framework || source.framework);
    if (framework) details.contract_framework = framework;
    const parent = Object.fromEntries(Object.entries(values).filter(([, value]) => value));
    if (Object.keys(parent).length || sameAddress) details.legal_representative = {
        ...parent, ...(sameAddress ? { address_same_as_student: true } : {})
    };
    return details;
}

function validBirthDate(value, now = new Date()) {
    const day = typeof value === 'string' ? value.trim() : '';
    const date = new Date(`${day}T12:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return false;
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const part = key => parts.find(item => item.type === key)?.value;
    return day <= `${part('year')}-${part('month')}-${part('day')}`;
}
function isMinor(value, now = new Date()) {
    if (!validBirthDate(value, now)) return null;
    const birth = String(value).trim();
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const part = key => parts.find(item => item.type === key)?.value;
    let age = Number(part('year')) - Number(birth.slice(0, 4));
    if (`${part('month')}-${part('day')}` < birth.slice(5)) age--;
    return age < 18;
}
function isCategoryBRegistration(packId) {
    const pack = String(packId || '').trim().toLowerCase();
    return pack.startsWith('tarif-') || pack.startsWith('heure-conduite')
        || ['boite-auto', '20h', 'chill', 'zen', 'premium', 'aac', 'supervisee', 'accelere', 'heures-conduite'].includes(pack);
}
function assertContractRegistrationDetails(input, { required = false, online = false, now = new Date() } = {}) {
    const details = normalizeContractRegistrationDetails(input);
    const framework = details.contract_framework;
    // New registrations offer two conclusion modes. Historical contracts and
    // already initiated payment records still use the full framework vocabulary.
    if (framework?.conclusion_mode === 'off_premises') {
        throw Object.assign(Error('REGISTRATION_CONCLUSION_MODE_UNSUPPORTED'), {
            code: 'REGISTRATION_CONCLUSION_MODE_UNSUPPORTED', missing: ['conclusion_mode']
        });
    }
    if (online) {
        const payer = framework?.payer;
        if (['employer', 'organization', 'mixed'].includes(payer)) {
            const code = 'PUBLIC_REGISTRATION_FUNDER_INQUIRY_REQUIRED';
            throw Object.assign(Error(code), { code });
        }
        if (framework?.conclusion_mode === 'agency') {
            throw Object.assign(Error('ONLINE_CONCLUSION_MODE_REQUIRED'), { code: 'ONLINE_CONCLUSION_MODE_REQUIRED' });
        }
        // Private help from a relative is arranged by the student. Keep the
        // student's route and omit the relative's identity from public intake.
        details.contract_framework = {
            ...(framework?.purpose ? { purpose: framework.purpose } : {}),
            ...(payer ? { payer: 'student' } : {}),
            conclusion_mode: 'distance'
        };
    }
    if (!required) return details;
    const birthDate = input?.dateNaissance ?? input?.date_nais;
    const missing = [];
    if (!details.birth_place) missing.push('student.birth_place');
    if (!validBirthDate(birthDate, now)) missing.push('student.birth_date');
    if (isMinor(birthDate, now) === true) {
        const parent = details.legal_representative || {};
        const studentEmail = text(input.email ?? input.user_email, 254).toLowerCase();
        for (const key of ['first_name', 'last_name', 'address', 'postal_code', 'city', 'telephone', 'email']) {
            if (!parent[key]) missing.push('legal_representative.' + key);
        }
        if (parent.email && (parent.email === studentEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parent.email))) missing.push('legal_representative.email');
        if (parent.telephone && parent.telephone.replace(/\D/g, '').length < 8) missing.push('legal_representative.telephone');
    }
    if (missing.length) throw Object.assign(new Error('CONTRACT_REGISTRATION_DETAILS_REQUIRED'), {
        code: 'CONTRACT_REGISTRATION_DETAILS_REQUIRED', missing: [...new Set(missing)]
    });
    return details;
}

function studentRegistrationQualification(details) {
    const { contractFramework, normalizeContractFramework } = require('./contract-framework');
    const framework = contractFramework(details);
    const missing = [];
    if (!framework?.purpose) missing.push('purpose');
    if (!framework?.payer) missing.push('payer');
    if (!framework?.conclusion_mode) missing.push('conclusion_mode');
    if (framework?.payer && framework.payer !== 'student' && !framework.funder_name) missing.push('funder_name');
    const purpose = details.professional_purpose;
    if (framework?.purpose === 'professional' && (purpose?.professional_need !== true || !purpose.project || !purpose.permit_role)) {
        missing.push('professional_purpose');
    }
    if (missing.length) throw Object.assign(Error('CONTRACT_FRAMEWORK_REQUIRED'), { code: 'CONTRACT_FRAMEWORK_REQUIRED', missing });
    // Registration answers do not verify a funding agreement or a concluded contract.
    const { purpose: objective, payer, conclusion_mode, funder_name, funder_type } = framework;
    return {
        ...details,
        contract_framework: normalizeContractFramework({ purpose: objective, payer, conclusion_mode, funder_name, funder_type }),
        professional_purpose: objective === 'professional' ? { ...purpose, self_funded: payer === 'student' } : { professional_need: false },
        contract_intake: { source: 'student_registration', version: 1 }
    };
}

module.exports = { studentRegistrationQualification, assertContractRegistrationDetails, isCategoryBRegistration, isMinor, normalizeContractRegistrationDetails, validBirthDate };

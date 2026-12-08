const {
    assertSessionActive,
    getBearerToken,
    getEnv,
    getSupabaseAdmin,
    hashPassword,
    verifyPassword,
    verifySession
} = require('./_lib/auth');
const { isMissingCodeAccessStorage, oneYearAfter } = require('./_lib/code-access');
const { sanitizeDocuments } = require('./_lib/documents');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { normalizeRegistrationDiscovery, assertRegistrationDiscoveryStorage, registrationDiscoveryResponse } = require('./_lib/registration-discovery');
const { assertContractRegistrationDetails, isCategoryBRegistration, normalizeContractRegistrationDetails, studentRegistrationQualification } = require('./_lib/contract-registration-details');
const { normalizeRegistrationNeph } = require('./_lib/registration-neph');
const { hasPartnerMemberEmail } = require('./_lib/registration-email-access');
const { frameworkState, needsContractReview } = require('./_lib/contract-framework');
const { getOfficialHours, getPackDefinition, getPurchaseBaseAmount, isExpressEligible, isExpressPack, normalizeTransmission } = require('./_lib/catalog');
const { buildContractPurchaseSnapshot } = require('./_lib/contract-purchase-snapshot');
const { professionalPaymentSchedule, PROFESSIONAL_PAYMENT_SCHEDULE_VERSION } = require('./_lib/professional-training-contract');

function text(value, maxLength = 200) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, maxLength);
}

function normalizeEmail(value) {
    return text(value, 254).toLowerCase();
}

function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function normalizeGenre(value) {
    return ['homme', 'femme', 'autre'].includes(value) ? value : null;
}

async function hasMatchingStudentSession(supabase, event, email) {
    const token = getBearerToken(event);
    if (!token) return false;
    try {
        const session = verifySession(token, ['student']);
        await assertSessionActive(session, supabase);
        return normalizeEmail(session.email) === email;
    } catch (error) {
        return false;
    }
}

async function resumeFreeCodeRegistration(supabase, event, email, password, profile) {
    const [userResult, notificationResult] = await Promise.all([
        supabase.from('users')
            .select('id,password_hash,prenom,nom,telephone,date_nais,genre,adresse,code_postal,ville,numero_neph,contract_student_details')
            .eq('email', email)
            .maybeSingle(),
        supabase.from('inscription_notifications')
            .select('id,status,pack,payment_method')
            .eq('user_email', email)
            .eq('pack', 'code')
            .eq('payment_method', 'free')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle()
    ]);
    if (userResult.error) throw userResult.error;
    if (notificationResult.error) throw notificationResult.error;
    if (!userResult.data) return null;
    const authorized = verifyPassword(password, userResult.data.password_hash)
        || await hasMatchingStudentSession(supabase, event, email);
    if (!authorized) return null;
    let notificationId = notificationResult.data?.id || null;
    if (!notificationId) {
        const documents = profile.documents || null;
        const inserted = await supabase.from('inscription_notifications').insert({
            user_email: email,
            user_name: `${userResult.data.prenom || profile.prenom} ${userResult.data.nom || profile.nom}`.trim(),
            user_prenom: userResult.data.prenom || profile.prenom,
            user_nom: userResult.data.nom || profile.nom,
            user_telephone: userResult.data.telephone || profile.telephone,
            user_date_naissance: userResult.data.date_nais || profile.date_nais,
            genre: userResult.data.genre || profile.genre,
            user_adresse: userResult.data.adresse || profile.adresse,
            user_code_postal: userResult.data.code_postal || profile.code_postal,
            user_ville: userResult.data.ville || profile.ville,
            numero_neph: userResult.data.numero_neph || profile.numero_neph,
            contract_student_details: normalizeContractRegistrationDetails(userResult.data.contract_student_details),
            pack: 'code',
            pack_label: 'Code seulement',
            hours_purchased: 0,
            amount_paid: 0,
            lesson_unit_minutes: 45,
            transmission_type: null,
            payment_method: 'free',
            status: 'approved',
            code_obtained: false,
            documents,
            documents_count: documents ? Object.keys(documents).length : 0,
            parent_prenom: profile.parent_prenom,
            parent_nom: profile.parent_nom,
            is_heberge: profile.is_heberge,
            permis_invalide: profile.permis_invalide,
            notes_admin: profile.notes_admin,
            ...normalizeRegistrationDiscovery(profile)
        }).select('id').single();
        if (inserted.error) throw inserted.error;
        notificationId = inserted.data.id;
    }
    return {
        ok: true,
        resumed: true,
        user_id: userResult.data.id,
        notification_id: notificationId
    };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    const body = parseJsonBody(event);
    if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });

    const email = normalizeEmail(body.email);
    const limit = await consumeRateLimit(event, {
        scope: 'registration-request-ingress',
        limit: 60,
        windowMs: 60 * 60 * 1000
    });
    if (!limit.allowed) {
        return response(429, { ok: false, error: 'TOO_MANY_REQUESTS', retryAfter: limit.retryAfter }, {
            'Retry-After': String(limit.retryAfter)
        });
    }

    const password = String(body.password || '');
    if (!isValidEmail(email) || !text(body.prenom, 100) || !text(body.nom, 100) || !text(body.telephone, 30)) {
        return response(400, { ok: false, error: 'INVALID_STUDENT_DATA' });
    }
    if (password.length < 8 || password.length > 128) {
        return response(400, { ok: false, error: 'INVALID_PASSWORD' });
    }
    const codeObtained = String(body.codeObtained || 'non').trim().toLowerCase();
    if (!['oui', 'non'].includes(codeObtained)) {
        return response(400, { ok: false, error: 'CODE_STATUS_REQUIRED' });
    }
    const requestedPack = text(body.pack, 100).toLowerCase();
    const requestedReview = body.contract_review === true;
    if (requestedReview && !require('./_lib/legal-acceptance').acceptedTerms(body)) {
        return response(400, { ok: false, error: 'TERMS_ACCEPTANCE_REQUIRED', message: 'Consulte et accepte les CGV avant de confirmer ton inscription.' });
    }
    const express = isExpressPack(requestedPack);
    if (express && !requestedReview) return response(403, { error: 'EXPRESS_APPROVAL_REQUIRED', message: 'Ce pack Express exige une demande acceptée avant de poursuivre.' });
    const freeCode = ['code', 'code-etudiant', 'code-classique'].includes(requestedPack);

    const profile = {
        prenom: text(body.prenom, 100),
        nom: text(body.nom, 100),
        email,
        telephone: text(body.telephone, 30),
        date_nais: text(body.dateNaissance, 20) || null,
        genre: normalizeGenre(body.genre),
        adresse: text(body.adresse, 300),
        code_postal: text(body.codePostal, 20),
        ville: text(body.ville, 100),
        numero_neph: text(body.numeroNeph, 30) || null,
        code_obtained: freeCode ? false : codeObtained === 'oui',
        pack: freeCode ? 'code' : null,
        pack_label: freeCode ? 'Code seulement' : null,
        hours_purchased: 0,
        hours_completed_initial: 0,
        lesson_unit_minutes: 45,
        transmission_type: null,
        payment_method: freeCode ? 'free' : 'none',
        parent_prenom: text(body.parentPrenom, 100) || null,
        parent_nom: text(body.parentNom, 100) || null,
        is_heberge: ['oui', 'non'].includes(body.heberge) ? body.heberge : null,
        permis_invalide: ['oui', 'non'].includes(body.permisInvalide) ? body.permisInvalide : null,
        notes_admin: text(body.commentaireInscription, 2000) || null,
        documents: sanitizeDocuments(body.documents)
    };

    try {
        profile.numero_neph = normalizeRegistrationNeph(body.numeroNeph, profile.code_obtained);
        const isCategoryB = isCategoryBRegistration(requestedPack);
        profile.contract_student_details = assertContractRegistrationDetails(body, {
            required: getEnv('STUDENT_CONTRACT_WORKFLOW_ENABLED') === 'true' && isCategoryB,
            online: isCategoryB
        });
        if (requestedReview) {
            profile.contract_student_details = studentRegistrationQualification(profile.contract_student_details);
            if (!isCategoryB || !needsContractReview(profile)) {
                return response(400, { ok: false, error: 'CONTRACT_FRAMEWORK_REQUIRED', message: 'Vérifie le projet et le mode de financement de cette demande.' });
            }
            const selfFundedProfessional = frameworkState(profile).kind === 'self_funded_professional';
            if (express && selfFundedProfessional) {
                return response(409, { ok: false, error: 'EXPRESS_PROFESSIONAL_REVIEW_REQUIRED',
                    message: 'Contacte l’agence pour vérifier les dates du Permis Express avec le délai de rétractation et les versements de la formation professionnelle.' });
            }
            const pack = getPackDefinition(requestedPack);
            const transmission = normalizeTransmission(body.transmission);
            const hours = body.hours == null ? pack?.hours : Number(body.hours);
            if ((!pack && requestedPack !== 'heures-conduite') || !Number.isInteger(hours) || hours < 1 || hours > 40
                || !getOfficialHours(requestedPack, { hours }).includes(hours)
                || (pack && !pack.transmissions.includes(transmission))) {
                return response(400, { ok: false, error: 'INVALID_PACK', message: 'Le forfait ou la transmission de la demande est invalide.' });
            }
            const offerAt = new Date();
            const total = getPurchaseBaseAmount({ hours, transmission }, requestedPack, { offerAt });
            if (!Number.isInteger(total) || total <= 0) return response(400, { ok: false, error: 'INVALID_PACK' });
            if (Object.hasOwn(body, 'expected_amount_cents') && body.expected_amount_cents !== total) {
                return response(409, { ok: false, error: 'REGISTRATION_PRICE_CHANGED', amount_cents: total,
                    message: 'Le prix du forfait a changé. Vérifie le nouveau montant avant de confirmer.' });
            }
            if (selfFundedProfessional && !professionalPaymentSchedule({
                ...profile,
                pricing: { total_cents: total, professional_payment_schedule_version: PROFESSIONAL_PAYMENT_SCHEDULE_VERSION },
                training: { practical_lessons: hours, lesson_unit_minutes: 45 }
            })) {
                return response(400, { ok: false, error: 'CONTRACT_PAYMENT_SCHEDULE_UNAVAILABLE',
                    message: 'Ce forfait ne peut pas être réparti en trois versements couvrant chacun au moins un cours. Choisis un forfait plus long.' });
            }
            const { label } = require('./_lib/pack-change').getPack(requestedPack) || {};
            Object.assign(profile, {
                pack: requestedPack, pack_label: label || (requestedPack === 'heures-conduite' ? 'Cours de conduite' : requestedPack),
                transmission_type: transmission, payment_method: 'contract_review',
                contract_purchase_snapshot: buildContractPurchaseSnapshot({
                    packId: requestedPack, hours, transmission, baseAmountCents: total, totalDueCents: total, quotedAt: offerAt.toISOString()
                })
            });
        }
        profile.contract_student_details = require('./_lib/public-form-consent').registrationCommunicationPreferences(profile.contract_student_details, body);
        if (requestedReview) profile.contract_student_details.terms_acceptance = require('./_lib/contract-cgv').newTermsAcceptance();
        const supabase = getSupabaseAdmin();
        if (express && (!isExpressEligible(profile) || !await require('./_lib/express-approval').checkApproval(supabase, body, requestedPack, email))) {
            return response(403, { ok: false, error: 'EXPRESS_APPROVAL_REQUIRED', message: 'Utilise le lien Express approuvé pour cette adresse et ce forfait.' });
        }
        const discovery = normalizeRegistrationDiscovery(body);
        Object.assign(profile, discovery);
        await assertRegistrationDiscoveryStorage(supabase, discovery);
        if (!await hasMatchingStudentSession(supabase, event, email)) {
            const verification = await require('./_lib/registration-email-verification').verifyRegistrationEmail(supabase, event, body, email);
            if (verification) return verification;
        }
        const verifiedLimit = await consumeRateLimit(event,{scope:'registration-request',identifier:email,limit:12,windowMs:3600000});
        if (!verifiedLimit.allowed) return response(429,{ok:false,error:'TOO_MANY_REQUESTS'});
        if (await hasPartnerMemberEmail(supabase, email)) return response(409, { ok: false, error: 'ACCOUNT_EXISTS' });
        let data;
        try {
            const registration = await supabase.rpc('create_registration_account', {
                p_data: profile,
                p_password_hash: hashPassword(password),
                p_allow_existing: false
            });
            if (registration.error) throw registration.error;
            data = registration.data;
        } catch (registrationError) {
            if (!freeCode || !/ACCOUNT_EXISTS/i.test(String(registrationError.message || ''))) {
                throw registrationError;
            }
            data = await resumeFreeCodeRegistration(supabase, event, email, password, profile);
            if (!data) throw registrationError;
        }
        const notificationId = data?.notification_id || data?.[0]?.notification_id;
        if (notificationId) {
            const notificationUpdate = freeCode
                ? { code_obtained: false, status: 'approved', ...discovery }
                : { code_obtained: profile.code_obtained, ...discovery };
            if (freeCode && body.code_customer_offer_notice_version === 'code-customer-offers-v1-20261116'
                && typeof body.code_customer_offer_consent === 'boolean') {
                notificationUpdate.code_customer_offer_consent = body.code_customer_offer_consent;
                notificationUpdate.code_customer_offer_notice_version = 'code-customer-offers-v1-20261116';
            }
            if (!data?.resumed && Object.keys(profile.contract_student_details).length) {
                notificationUpdate.contract_student_details = profile.contract_student_details;
            }
            if (requestedReview) notificationUpdate.contract_purchase_snapshot = profile.contract_purchase_snapshot;
            const update = await supabase.from('inscription_notifications')
                .update(notificationUpdate)
                .eq('id', notificationId);
            if (update.error) throw update.error;
        }
        if (freeCode) {
            try {
                const existingAccess = await supabase.from('student_code_access')
                    .select('id')
                    .eq('student_email', email)
                    .maybeSingle();
                if (existingAccess.error) throw existingAccess.error;
                if (!existingAccess.data) {
                    const now = new Date().toISOString();
                    const queued = await supabase.from('student_code_access').insert({
                        student_email: email,
                        student_name: `${profile.prenom} ${profile.nom}`.trim(),
                        status: 'pending',
                        source: 'manual_cash',
                        source_notification_id: notificationId ? String(notificationId) : null,
                        source_pack: 'code',
                        amount_paid: 0,
                        payment_verified_at: now,
                        expires_at: oneYearAfter(now),
                        updated_at: now
                    });
                    if (queued.error && queued.error.code !== '23505') throw queued.error;
                }
            } catch (codeAccessError) {
                if (!isMissingCodeAccessStorage(codeAccessError)) throw codeAccessError;
                console.warn('create-registration-request: code access storage unavailable');
            }
        }
        return response(200, { ok: true, result: data, ...(requestedReview ? { contract_review_required: true } : {}) });
    } catch (error) {
        if (error.message === 'EMAIL_VERIFICATION_UNAVAILABLE') return response(503, { ok: false, error: 'REGISTRATION_UNAVAILABLE' });
        if (error.message === 'EMAIL_ALREADY_USED') return response(409, { ok: false, error: 'ACCOUNT_EXISTS' });
        const frameworkFailure = require('./_lib/contract-framework-errors').contractFrameworkFailure(error);
        if (frameworkFailure) return response(400, frameworkFailure);
        if (error.code === 'INVALID_NEPH') return response(400, { ok: false, error: error.code, message: 'Indique ton numéro NEPH à 12 chiffres puisque tu as déjà obtenu le code.' });
        if (error.code === 'CONTRACT_REGISTRATION_DETAILS_REQUIRED') return response(400, {
            ok: false, error: error.code, missing: error.missing,
            message: 'Complète les informations nécessaires au contrat de formation.'
        });
        const discoveryResponse = registrationDiscoveryResponse(error);
        if (discoveryResponse) return discoveryResponse;
        const known = ['ACCOUNT_EXISTS', 'REGISTRATION_ALREADY_PENDING'];
        console.error('create-registration-request:', error.message);
        return response(400, {
            ok: false,
            error: known.includes(error.message) ? error.message : 'REGISTRATION_FAILED'
        });
    }
};

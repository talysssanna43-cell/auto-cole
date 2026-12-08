const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { getPack, PACKS } = require('./_lib/pack-change');
const { TARIF_PACK_PRICES_CENTS, isExpressPack, isExpressEligible } = require('./_lib/catalog');
const { loadContext, proposal, signQuote, verifyQuote, availableOffers, CUSTOM_COURSE_PACK } = require('./_lib/admin-pack-change');
const { assertCashRegistrationInput, assertAgencyReceiptReference, cashInstallmentErrorResponse, publicCashPlan } = require('./_lib/agency-cash-installments');
const { prepareProfessionalRenewal, professionalPackCapabilities, professionalRenewalFailure } = require('./_lib/professional-pack-renewal');

async function recordingCapabilities(supabase) {
    const capability = await supabase.rpc('admin_flexible_pack_change_capabilities');
    if (capability.error) {
        if (['42883', 'PGRST202'].includes(capability.error.code)) return {};
        throw Error('PACK_CHANGE_CAPABILITIES_UNAVAILABLE');
    }
    const data = capability.data;
    if (data?.automatic_balance !== true || data?.version !== '20261007-auto-balance' || data?.admin_flexible_packs !== true) return {};
    return { automatic: true, cashInstallments: data.cash_installments === true,
        manualInstallments: data.agency_manual_installments === true, agencyFollowup: data.agency_payment_followup === true,
        customCourseVolume: data.custom_course_volume === true };
}

async function legacyProfileRecordingAvailable(supabase) {
    const { data, error } = await supabase.rpc('admin_legacy_profile_change_capabilities');
    if (error && ['42883', 'PGRST202'].includes(error.code)) return false;
    if (error) throw Error('PACK_CHANGE_CAPABILITIES_UNAVAILABLE');
    return data?.legacy_profile_metadata === true && data?.version === '20261012';
}

function catalogOffers(context, compatibleOffers, canOverrideCourseVolume) {
    const compatible = new Set(compatibleOffers.map(pack => pack.id));
    const ids = new Set([...Object.keys(PACKS).filter(id => id.startsWith('tarif-')),
        ...Object.entries(TARIF_PACK_PRICES_CENTS).flatMap(([base, prices]) => Object.keys(prices).map(count => `tarif-${base}-${count}`))]);
    return [...ids].map(getPack).filter(pack => pack && pack.courses > 0 && pack.transmission !== 'none').map(pack => {
        let reason = null;
        if (!compatible.has(pack.id)) {
            if (isExpressPack(pack.id) && !isExpressEligible(context.user)) reason = 'EXPRESS_ELIGIBILITY_REQUIRED';
            else if (context.mode !== 'renewal' && /^tarif-(?:chill|premium|accelere)(?:-auto)?-\d+$/.test(pack.id)) reason = 'PACK_UNCHANGED';
            else reason = 'PACK_TIER_CHANGE_NOT_ALLOWED';
        }
        return { ...pack, available: compatible.has(pack.id), unavailable_reason: reason,
            custom_course_volume_available: canOverrideCourseVolume && CUSTOM_COURSE_PACK.test(pack.id) };
    });
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = verifySession(getBearerToken(event), ['admin']);
        await assertSessionActive(session, supabase);
        const body = event.httpMethod === 'GET' ? event.queryStringParameters || {} : parseJsonBody(event);
        if (event.httpMethod === 'GET') {
            if (!body.email) return response(400, { ok: false, error: 'EMAIL_REQUIRED' });
            const context = await loadContext(supabase, body.email);
            const installation = await supabase.from('admin_pack_change_operations').select('id').limit(1);
            const missing = ['42P01', 'PGRST205'].includes(installation.error?.code);
            if (installation.error && !missing) throw installation.error;
            const capabilities = missing ? {} : await recordingCapabilities(supabase);
            const professional = await professionalPackCapabilities(supabase, null, context.user.email);
            const automaticAvailable = capabilities.automatic === true
                && (!context.profileMetadataBefore || await legacyProfileRecordingAvailable(supabase));
            const canOverrideCourseVolume = automaticAvailable && !context.profileMetadataBefore && professional.allowsCustomCourseVolume === true
                && context.state.lesson_unit_minutes === 45 && capabilities.customCourseVolume === true;
            const compatibleOffers = availableOffers(context);
            return response(200, { ok: true, student: context.user, state: context.state, mode: context.mode,
                offers: compatibleOffers, catalog_offers: catalogOffers(context, compatibleOffers, canOverrideCourseVolume),
                base_courses: context.baseCourses, base_courses_known: context.baseCoursesKnown !== false && Number.isSafeInteger(context.baseCourses) && context.baseCourses > 0,
                previous_paid_cents: context.previousPaidCents,
                prior_payment_known: context.priorPaymentKnown === true,
                minimum_prior_paid_cents: context.verifiedPreviousPaidCents || 0,
                recording_available: !missing, automatic_recording_available: automaticAvailable,
                cash_installments_available: automaticAvailable && capabilities.cashInstallments === true,
                agency_manual_installments_available: automaticAvailable && capabilities.manualInstallments === true,
                agency_payment_followup_available: automaticAvailable && capabilities.agencyFollowup === true,
                profile_metadata_required: Boolean(context.profileMetadataBefore),
                professional_pack_review: professional.review, professional_pack_renewal_available: professional.available,
                professional_pack_renewal_reason: professional.reason || null,
                professional_pack_renewal_contract_id: professional.contractId || null,
                professional_pack_renewal_state: professional.state || null });
        }
        if (body?.action === 'prepare_professional_contract') {
            const pack = getPack(body.new_pack);
            if (!body.email || !pack || isExpressPack(pack.id)) return response(400, { ok: false, error: 'INVALID_PACK' });
            return response(202, await prepareProfessionalRenewal(supabase, body.email, pack));
        }
        if (body?.action === 'quote') {
            const context = await loadContext(supabase, body.email);
            const professional = await professionalPackCapabilities(supabase, null, context.user.email, { evaluate: false });
            if (professional.review) return response(409, { ok: false, error: 'PROFESSIONAL_RENEWAL_REVIEW_REQUIRED',
                message: 'Prépare le contrat de formation ou vérifie la demande avec l’élève avant tout règlement.' });
            if ((Object.hasOwn(body, 'custom_course_count') || Object.hasOwn(body, 'keep_catalog_price_confirmed'))
                && (!professional.allowsCustomCourseVolume || !(await recordingCapabilities(supabase)).customCourseVolume)) {
                throw Error('CUSTOM_COURSE_VOLUME_UNAVAILABLE');
            }
            const quote = proposal(context, body);
            return response(200, { ok: true, quote, token: signQuote(quote, session.email) });
        }
        if (body?.action === 'commit' && body.confirmed === true) {
            const quote = verifyQuote(body.quote_token, session.email);
            const professional = await professionalPackCapabilities(supabase, null, quote.email, { evaluate: false });
            if (professional.review) return response(409, { ok: false, error: 'PROFESSIONAL_RENEWAL_REVIEW_REQUIRED',
                message: 'Prépare le contrat de formation ou vérifie la demande avec l’élève avant tout règlement.' });
            if (quote.version !== '20261007-auto-balance' || quote.balance_policy !== 'admin-flexible-v2' || quote.credit_policy !== 'account-driving-credit-v1') {
                return response(409, { ok: false, error: 'QUOTE_EXPIRED' });
            }
            const paid = Number(body.amount_paid_cents);
            const reference = String(body.payment_reference || '').trim().slice(0, 200);
            const split = Object.hasOwn(body, 'cash_installment');
            const manualSplit = split && body.payment_method !== 'cash';
            const pending = body.payment_confirmation === 'pending';
            if (!Number.isSafeInteger(paid) || !['cash', 'cheque', 'virement'].includes(body.payment_method)
                || (!pending && reference.length < 3) || (split && pending)) {
                return response(400, { ok: false, error: 'PAYMENT_CONFIRMATION_REQUIRED' });
            }
            let firstPaidOn = null;
            if (split || pending) {
                if (quote.mode !== 'renewal' || quote.amount_due_cents <= 0) {
                    return response(409, { ok: false, error: 'AGENCY_PAYMENT_REQUIRES_RENEWAL' });
                }
                if (split) {
                    const plan = assertCashRegistrationInput({ ...body.cash_installment, request_id: quote.request_id }, quote.amount_due_cents);
                    if (manualSplit) assertAgencyReceiptReference(body.payment_reference);
                    if (paid !== plan.firstAmountCents) {
                        return response(400, { ok: false, error: 'INVALID_CASH_INSTALLMENT' });
                    }
                    firstPaidOn = plan.firstPaidOn;
                } else if (body.payment_method === 'cash' || body.amount_paid_cents !== 0) {
                    return response(400, { ok: false, error: 'PAYMENT_CONFIRMATION_REQUIRED' });
                }
            } else if (paid !== quote.amount_due_cents) {
                return response(400, { ok: false, error: 'PAYMENT_CONFIRMATION_REQUIRED' });
            }
            const capabilities = await recordingCapabilities(supabase);
            if (!capabilities.automatic) return response(409, { ok: false, error: 'AUTOMATIC_PACK_CHANGE_NOT_INSTALLED' });
            if (quote.admin_course_override && (!professional.allowsCustomCourseVolume || !capabilities.customCourseVolume)) {
                throw Error('CUSTOM_COURSE_VOLUME_UNAVAILABLE');
            }
            if (quote.profile_metadata_before && !await legacyProfileRecordingAvailable(supabase)) {
                return response(409, { ok: false, error: 'LEGACY_PROFILE_UPDATE_NOT_INSTALLED' });
            }
            if (split && !capabilities.cashInstallments) return response(409, { ok: false, error: 'CASH_INSTALLMENTS_NOT_INSTALLED' });
            if (manualSplit && !capabilities.manualInstallments) return response(409, { ok: false, error: 'CASH_INSTALLMENTS_NOT_INSTALLED' });
            if (pending && !capabilities.agencyFollowup) return response(409, { ok: false, error: 'AGENCY_PAYMENT_FOLLOWUP_NOT_INSTALLED' });
            const procedure = split || pending ? 'admin_change_student_pack_agency_atomic'
                : quote.profile_metadata_before ? 'admin_change_legacy_student_pack_atomic' : 'admin_change_student_pack_flexible_atomic';
            if (quote.amount_due_cents > 0) {
                await require('./_lib/professional-training-contract').assertStudentStandardCheckoutAllowed(supabase, quote.email);
            }
            const args = { p_actor: session.email, p_quote: quote,
                p_paid_cents: paid, p_payment_method: body.payment_method, p_payment_reference: reference,
                ...(split || pending ? { p_kind: split ? 'cash_installment' : 'pending', p_first_paid_on: firstPaidOn } : {}) };
            const needsLegacyContract = quote.mode === 'amendment' && Number(quote.new_lesson_unit_minutes) === 120;
            const result = needsLegacyContract ? await supabase.rpc(procedure, args)
                : await require('./_lib/pack-contract-rpc').packContractRpc(supabase, procedure, args);
            if (result.error) throw result.error;
            if (!result.data?.ok) throw Error('PACK_CHANGE_FAILED');
            return response(200, { ...result.data, ...(needsLegacyContract ? { contract_manual_review: true } : {}),
                ...(split ? { cash_installment: publicCashPlan(result.data.cash_installment, result.data.student?.email) } : {}) });
        }
        if (!body?.email || !getPack(body.new_pack)) return response(400, { ok: false, error: 'INVALID_CHANGE_FORFAIT_DATA' });
        // This old endpoint has no contract reconciliation or payment evidence.
        // Never let it overwrite a balance or issue an invoice for assumed money.
        return response(409, { ok: false, error: 'QUOTE_REQUIRED',
            message: "Choisis le nouveau pack puis confirme la différence à régler pour enregistrer le changement." });
    } catch (error) {
        const renewalFailure = error.code !== '42883' && professionalRenewalFailure(error);
        if (renewalFailure && !['CONTRACT_CHANGED', 'PACK_CHECKOUT_ALREADY_OPEN'].includes(error.message)) {
            return response(renewalFailure.status, renewalFailure.body);
        }
        const frameworkFailure = require('./_lib/contract-framework-errors').contractFrameworkFailure(error);
        if (frameworkFailure) return response(409, frameworkFailure);
        console.error('admin-change-forfait:', error.message);
        const cashFailure = cashInstallmentErrorResponse(error);
        if (cashFailure) return cashFailure;
        if (error.message === 'PACK_CHANGE_CAPABILITIES_UNAVAILABLE') return response(503, { ok: false, error: error.message });
        const auth = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'].includes(error.message);
        const mapped = /STALE_PRIOR_PAYMENT_SOURCE/.test(error.message) ? 'PRIOR_PAYMENT_MISMATCH'
            : /PACK_BALANCE_CHANGE_NOT_ALLOWED/.test(error.message) ? 'STALE_PACK_CHANGE'
            : /PACK_CHANGE_VERSION_REQUIRED/.test(error.message) ? 'QUOTE_EXPIRED' : error.message;
        const code = String(mapped || '').match(/STUDENT_NOT_FOUND|LESSON_FORMAT_REQUIRED|CONTRACT_BALANCE_MISMATCH|PACK_TOO_SMALL|FUTURE_TRANSMISSION_REQUIRES_REVIEW|PRIOR_PAYMENT_DECLARATION_REQUIRED|PRIOR_PAYMENT_MISMATCH|INVALID_PRIOR_INVOICES|INVALID_PRIOR_PAYMENT|UNSUPPORTED_PACK_CHANGE_INPUT|INVALID_PACK|INVALID_REQUEST_ID|PACK_UNCHANGED|INVALID_QUOTE|QUOTE_EXPIRED|STALE_PACK_CHANGE|PACK_CHECKOUT_ALREADY_OPEN|SESSION_HISTORY_REQUIRES_REVIEW|REQUEST_ID_REUSED|AGENCY_PAYMENT_REQUIRES_RENEWAL|CASH_INSTALLMENT_ALREADY_OPEN|CUSTOM_COURSE_VOLUME_UNAVAILABLE|INVALID_CUSTOM_COURSE_COUNT|CATALOG_PRICE_CONFIRMATION_REQUIRED/)?.[0];
        return response(auth ? 401 : 409, { ok: false, error: auth ? 'AUTH_REQUIRED' : code || 'PACK_CHANGE_UNAVAILABLE' });
    }
};

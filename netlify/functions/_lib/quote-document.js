const { getBaseAmount } = require('./catalog');
const { getOffer, getPriceCents } = require('../../../assets/js/seasonal-pack-offer');
const { quotePackDetails } = require('./quote-pack-details');

const QUOTE_DOCUMENT_VERSION = '2026-12-03-estimate-v2';
const APPROVED_QUOTE_VERSION = '2026-12-03-approved-quote-v1';
const PARTNER_THEORY_EXAM_CENTS = 3000;
const PARTNER_CODE_PREPARATION_CENTS = 600;
const MAX_QUOTE_AMOUNT_CENTS = 999999999;
const FINANCED_QUOTE_DISCLOSURE = 'Tarif organisme sans réduction promotionnelle.';
const PARTNER_TRAINING_DECLARATION = Object.freeze({ number: '93132583613', region: 'Provence-Alpes-Côte d’Azur' });
const issuer = Object.freeze({
    name: 'AUTO ECOLE BRETEUIL', legalForm: 'SARL', capital: '7 622,45 EUR',
    address: '1A rue Édouard Delanglade, 13006 Marseille', siren: '398 665 596',
    siret: '398 665 596 00027', rcs: 'RCS Marseille 398 665 596', vat: 'FR89398665596',
    approval: 'E1501300290', phone: '04 91 53 36 98', email: 'breteuilautoecole@gmail.com'
});

function validatePartnerExamBundle(bundle, amountCents, additionalCents = 0) {
    const hasPreparation = bundle != null && Object.hasOwn(bundle, 'preparationCents');
    const preparationCents = hasPreparation ? bundle.preparationCents : 0;
    if (!bundle || bundle.version !== 1 || !['with_code', 'without_code'].includes(bundle.codeOption)
        || ![bundle.baseCents, bundle.accompanimentCents, bundle.theoryCents].every(cents => Number.isSafeInteger(cents) && cents >= 0)
        || bundle.theoryCents !== (bundle.codeOption === 'with_code' ? PARTNER_THEORY_EXAM_CENTS : 0)
        || (hasPreparation && preparationCents !== (bundle.codeOption === 'with_code' ? PARTNER_CODE_PREPARATION_CENTS : 0))
        || !Number.isSafeInteger(amountCents)
        || amountCents !== bundle.baseCents + bundle.accompanimentCents + bundle.theoryCents + preparationCents + additionalCents) {
        throw Error('INVALID_QUOTE_EXAM_BUNDLE');
    }
    return {
        version: 1, codeOption: bundle.codeOption, baseCents: bundle.baseCents,
        accompanimentCents: bundle.accompanimentCents, theoryCents: bundle.theoryCents,
        ...(hasPreparation ? { preparationCents } : {})
    };
}

function validatePartnerAdditionalLessons(lessons) {
    if (lessons === undefined) return null;
    if (!lessons || !Number.isSafeInteger(lessons.baseCourses) || lessons.baseCourses < 1
        || !Number.isSafeInteger(lessons.additionalCourses) || lessons.additionalCourses < 1
        || !Number.isSafeInteger(lessons.totalCourses) || lessons.totalCourses !== lessons.baseCourses + lessons.additionalCourses
        || !Number.isSafeInteger(lessons.unitCents) || lessons.unitCents < 1
        || !Number.isSafeInteger(lessons.amountCents) || lessons.amountCents > MAX_QUOTE_AMOUNT_CENTS
        || lessons.amountCents !== lessons.additionalCourses * lessons.unitCents) {
        throw Error('INVALID_QUOTE_ADDITIONAL_LESSONS');
    }
    const {baseCourses,additionalCourses,totalCourses,unitCents,amountCents} = lessons;
    return {baseCourses,additionalCourses,totalCourses,unitCents,amountCents};
}

function freezeQuoteDocument(quote, now = new Date()) {
    const date = new Date(now);
    if (!Number.isFinite(date.getTime())) throw Error('INVALID_QUOTE_DATE');
    const regular = quote.financedTraining ? null : getBaseAmount({ hours: quote.hours, transmission: quote.transmission }, quote.packId);
    const seasonal = quote.financedTraining ? null : getPriceCents(quote.packId, date);
    const offer = seasonal != null && seasonal < regular ? getOffer(date) : null;
    const lessons = validatePartnerAdditionalLessons(quote.partnerAdditionalLessons);
    if (lessons && (quote.partnerExamBundle === undefined || lessons.baseCourses !== quote.hours)) {
        throw Error('INVALID_QUOTE_ADDITIONAL_LESSONS');
    }
    const snapshot = {
        ...quote,
        ...(quote.partnerExamBundle !== undefined
            ? { partnerExamBundle: validatePartnerExamBundle(quote.partnerExamBundle, quote.amountCents, lessons?.amountCents) } : {}),
        ...(lessons ? { partnerAdditionalLessons: lessons } : {}),
        documentVersion: QUOTE_DOCUMENT_VERSION,
        createdAt: date.toISOString(),
        validUntil: null,
        issuer: {
            ...issuer,
            ...(quote.partnerRequest?.version === 1 ? { trainingDeclaration: PARTNER_TRAINING_DECLARATION } : {})
        },
        packDetails: quotePackDetails(quote),
        pricingTerms: {
            kind: 'estimate', observedAt: date.toISOString(),
            ...(offer ? { campaign: offer.id, promotionEndsAt: new Date(offer.endsAt).toISOString() } : {})
        }
    };
    snapshot.pricingTerms.disclosure = quoteValidityText(snapshot);
    return snapshot;
}

function quoteValidityText(quote) {
    if (quote.documentVersion === APPROVED_QUOTE_VERSION) return quote.pricingTerms.disclosure;
    if (quote.documentVersion !== QUOTE_DOCUMENT_VERSION) {
        const end = new Date(quote.validUntil);
        return Number.isFinite(end.getTime()) ? `Devis estimatif valable jusqu’au ${end.toLocaleDateString('fr-FR')}.` : 'Estimation à confirmer auprès de l’agence.';
    }
    if (typeof quote.pricingTerms.disclosure === 'string') return quote.pricingTerms.disclosure;
    const observed = new Date(quote.pricingTerms.observedAt).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
    let text = `Estimation au tarif constaté le ${observed}. Le montant et les conditions du devis définitif sont à confirmer auprès de l’agence avant l’inscription. Ce document ne vaut ni inscription ni contrat de formation.`;
    if (quote.financedTraining) text += ` ${FINANCED_QUOTE_DISCLOSURE}`;
    if (quote.pricingTerms.promotionEndsAt) {
        const lastInstant = new Date(new Date(quote.pricingTerms.promotionEndsAt).getTime() - 1000);
        const end = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'medium' }).format(lastInstant);
        text += ` Le tarif promotionnel affiché s’applique jusqu’au ${end} (heure de Paris), sous réserve de disponibilité. Après cette limite, le tarif en vigueur est recalculé avant confirmation.`;
    }
    return text;
}

module.exports = {
    QUOTE_DOCUMENT_VERSION, APPROVED_QUOTE_VERSION, PARTNER_THEORY_EXAM_CENTS, PARTNER_CODE_PREPARATION_CENTS, MAX_QUOTE_AMOUNT_CENTS, PARTNER_TRAINING_DECLARATION, FINANCED_QUOTE_DISCLOSURE,
    freezeQuoteDocument, quoteValidityText, validatePartnerExamBundle, validatePartnerAdditionalLessons
};

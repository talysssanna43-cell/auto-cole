const { CGV_VERSION: TERMS_VERSION, termsOffer, acceptedTermsSnapshot } = require('./contract-cgv');
function acceptedTerms(payload) {
    return payload?.cgvAccepted === true && payload?.cgvVersion === TERMS_VERSION;
}
function termsMetadata() {
    // Stripe's immutable creation timestamp dates this acceptance; retries retain identical metadata.
    return { cgv_version: TERMS_VERSION, cgv_sha256: termsOffer().sha256, cgv_accepted: 'true' };
}
function packOrderTermsParameters() {
    const offer = termsOffer();
    return { p_terms_version: offer.version, p_terms_sha256: offer.sha256 };
}

function packOrderTermsMetadata(order) {
    // Preserve the payment-provider payload for an already-open legacy order.
    if (order.terms_acceptance === null) return { cgv_version: '2026-09-09', cgv_accepted: 'true' };
    const proof = acceptedTermsSnapshot(order.terms_acceptance);
    if (proof?.version !== TERMS_VERSION) throw Error('INVALID_PACK_TERMS');
    return termsMetadata();
}

module.exports = { TERMS_VERSION, acceptedTerms, termsMetadata, packOrderTermsParameters, packOrderTermsMetadata };

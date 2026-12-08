const OPTIONAL_COLUMNS = ['checkin_eligible', 'prospect_followup_consent', 'prospect_offer_consent'];

function missingColumn(error, column) {
    if (!error || !['PGRST204', '42703'].includes(error.code)) return false;
    const detail = [error.message, error.details].filter(Boolean).join(' ');
    if (error.code === 'PGRST204') {
        return new RegExp(`Could not find the ['"]${column}['"] column(?:\\s+of\\s+['"]contact_requests['"]|(?!\\s+of\\s))`, 'i').test(detail);
    }
    return new RegExp(`column\\s+["']?${column}["']?(?:\\s+of relation\\s+["']contact_requests["'])?\\s+does not exist`, 'i').test(detail);
}

async function storeContactRequest(db, request) {
    let payload = request;
    for (let i = 0; i <= OPTIONAL_COLUMNS.length; i++) {
        const result = await db.from('contact_requests').insert(payload);
        if (!result.error) return result;
        // A known missing-column error definitively rejects the insert. A network,
        // provider or constraint failure may have saved it and must never be retried.
        const column = OPTIONAL_COLUMNS.find(name => Object.hasOwn(payload, name) && missingColumn(result.error, name));
        if (!column) return result;
        const { [column]: _missing, ...legacyPayload } = payload;
        payload = legacyPayload;
    }
    throw Error('CONTACT_SCHEMA_RETRY_EXHAUSTED');
}

module.exports = {
    storeContactRequest,
    missingFollowupConsentColumn: error => missingColumn(error, 'prospect_followup_consent'),
    missingCheckinEligibleColumn: error => missingColumn(error, 'checkin_eligible')
};

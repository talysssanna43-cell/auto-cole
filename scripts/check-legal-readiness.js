const fs = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, '../seo/legal-readiness.json');
function blockers(config) {
    const missing = [];
    for (const field of ['name', 'address', 'website', 'membershipEvidence']) {
        if (!config.mediator?.[field]?.trim()) missing.push('mediator.' + field);
    }
    for (const field of ['companyAndApprovalEvidence', 'hostingPhoneEvidence', 'processorAgreementsAndTransferReview',
        'retentionAndRightsProcedureValidated', 'analyticsContainerReview', 'consumerContractAndEarlyPerformanceReview',
        'durableTermsDeliveryVerified', 'isolatedNoticeDeliveryTest']) {
        if (!config[field]?.trim()) missing.push(field);
    }
    return missing;
}
if (require.main === module) {
    // Compliance certification is separate from shipping an operational bug fix.
    const strict = process.argv.includes('--publication');
    const missing = blockers(JSON.parse(fs.readFileSync(file, 'utf8')));
    if (missing.length) {
        console.log('Legal compliance NOT established. Outstanding evidence:\n- ' + missing.join('\n- '));
        if (!strict) console.log('Advisory only: this build is not a compliance certification.');
        if (strict) process.exitCode = 1;
    } else console.log('Legal checklist evidence recorded. This check is not a legal certification or deployment authorization.');
}
module.exports = { blockers };

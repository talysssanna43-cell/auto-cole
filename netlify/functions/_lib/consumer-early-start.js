'use strict';

const { frameworkState } = require('./contract-framework');
const WORDING_VERSION = '2026-11-13-consumer-early-start-v1';
const CURRENT_WORDING_VERSION = '2026-12-01-consumer-early-start-v2';

function consumerEarlyStartOptions(data, version = CURRENT_WORDING_VERSION) {
    const state = frameworkState(data);
    if (state.kind !== 'personal_driving' || state.framework?.conclusion_mode !== 'distance'
        || data?.document?.consumer_early_start_version !== WORDING_VERSION
        || data?.document?.signature_channel === 'verified_copy' || data?.document?.internal_funding_draft === true) return null;
    const minor = data.student?.is_minor === true;
    const acknowledgement = 'Je reconnais que le droit de rétractation sera perdu lorsque la prestation aura été entièrement exécutée. Si la rétractation intervient avant l’exécution complète, le montant dû peut être proportionnel au service déjà fourni, dans les conditions légales.';
    const signerRole = minor ? 'legal_representative' : 'student';
    if (version === WORDING_VERSION) {
        return {
            version, signer_role: signerRole,
            request: minor
                ? 'En tant que représentant légal, je demande expressément que la formation de l’élève commence avant la fin du délai de rétractation.'
                : 'Je demande expressément que ma formation commence avant la fin du délai de rétractation.',
            acknowledgement
        };
    }
    if (version !== CURRENT_WORDING_VERSION) return null;
    return {
        version, signer_role: signerRole,
        request: minor
            ? 'Je veux que l’élève commence dès maintenant'
            : 'Je veux commencer dès maintenant',
        acknowledgement: `Cette demande permet de commencer les cours avant la fin du délai de rétractation. ${acknowledgement}`
    };
}

function consumerEarlyStartEvidence(data, input, { decidedAt, documentHash, studentName }) {
    const request = input.early_start_requested;
    const acknowledgement = input.full_performance_acknowledged;
    const version = input.early_start_wording_version;
    if ((request == null || request === false) && (acknowledgement == null || acknowledgement === false) && version == null) return null;
    const options = consumerEarlyStartOptions(data, version);
    if (!options || input.decision !== 'accepted' || request !== true || acknowledgement !== true || version !== options.version) {
        throw Object.assign(new Error('INVALID_EARLY_START_CONSENT'), { code: 'INVALID_EARLY_START_CONSENT' });
    }
    return {
        requested: true,
        full_performance_acknowledged: true,
        // The booking guard compares this value to the version on the signed contract.
        wording_version: WORDING_VERSION,
        ...(version !== WORDING_VERSION ? { request_wording_version: version } : {}),
        request_text: options.request,
        acknowledgement_text: options.acknowledgement,
        signer_role: options.signer_role,
        signer_name: options.signer_role === 'legal_representative' ? data.student.legal_representative : studentName,
        requested_at: decidedAt,
        document_sha256: documentHash
    };
}

module.exports = { WORDING_VERSION, consumerEarlyStartOptions, consumerEarlyStartEvidence };

'use strict';

const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const CGV_VERSION = '2026-11-21';
const archives = Object.freeze({
    '2026-11-21': {
        sha256: '7ce83f1d977bbc4e123f4fd8ceae451a9137acb9e57db7563368a355d5a893b4',
        title: 'CGV du 21 novembre 2026',
        file: 'cgv-breteuil-2026-11-21.pdf'
    }
});

function archiveFor(value) {
    const archive = Object.hasOwn(archives, value?.version) ? archives[value.version] : null;
    return archive && archive.sha256 === value.sha256 ? archive : null;
}

function termsOffer() {
    return { version: CGV_VERSION, sha256: archives[CGV_VERSION].sha256 };
}

function publicTerms(value) {
    const archive = archiveFor(value);
    return archive ? {
        version: value.version, sha256: archive.sha256, title: archive.title, url: '/assets/legal/' + archive.file
    } : null;
}

function acceptedTermsSnapshot(value) {
    if (!archiveFor(value) || typeof value.accepted_at !== 'string'
        || !/^\d{4}-\d\d-\d\dT/.test(value.accepted_at) || !Number.isFinite(Date.parse(value.accepted_at))) return null;
    return { version: value.version, sha256: value.sha256, accepted_at: new Date(value.accepted_at).toISOString() };
}

function newTermsAcceptance(now = new Date()) {
    return { ...termsOffer(), accepted_at: new Date(now).toISOString() };
}

function signatureTermsAcceptance(offer, body, now) {
    if (!offer) return null;
    if (!archiveFor(offer) || body?.terms_confirmed !== true || body.terms_version !== offer.version
        || body.terms_sha256 !== offer.sha256) throw Error('CONTRACT_TERMS_ACCEPTANCE_REQUIRED');
    return { version: offer.version, sha256: offer.sha256, accepted_at: new Date(now).toISOString() };
}

function contractTermsForSigner(row, completed = false) {
    const trace = row?.contract_data?.traceability;
    const accepted = publicTerms(trace?.terms_acceptance);
    if (accepted) return accepted;
    const offered = publicTerms(trace?.terms_offer);
    return offered ? { ...offered, requires_acceptance: !completed } : null;
}

function contractCgvAttachment(value) {
    if (!acceptedTermsSnapshot(value)) return null;
    const archive = archiveFor(value);
    const pdf = readFileSync(join(__dirname, '../../../assets/legal', archive.file));
    if (createHash('sha256').update(pdf).digest('hex') !== archive.sha256) throw Error('CONTRACT_CGV_INTEGRITY_FAILED');
    return { filename: 'CGV_Breteuil_' + value.version + '.pdf', content: pdf.toString('base64') };
}

module.exports = { CGV_VERSION, termsOffer, publicTerms, acceptedTermsSnapshot, newTermsAcceptance,
    signatureTermsAcceptance, contractTermsForSigner, contractCgvAttachment };

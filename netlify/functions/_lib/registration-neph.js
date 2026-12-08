// NEPH is supplied instead of an ANTS registration dossier by a candidate
// who declares an already obtained road-code examination. It is never a file key.
function normalizeRegistrationNeph(value, codeObtained) {
    const neph = String(value || '').replace(/[<>]/g, '').replace(/\s/g, '').slice(0, 30);
    if (codeObtained === true && !/^\d{12}$/.test(neph)) {
        const error = new Error('INVALID_NEPH');
        error.code = 'INVALID_NEPH';
        throw error;
    }
    return neph || null;
}

module.exports = { normalizeRegistrationNeph };

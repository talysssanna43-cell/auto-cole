(function () {
    'use strict';

    const MAX_BYTES = 20_000_000;
    const ALLOWED_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

    function failure(code) {
        const error = new Error(code);
        error.code = code;
        return error;
    }

    function detectedType(bytes) {
        if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) return 'application/pdf';
        if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
        if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value)) return 'image/png';
        if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
        return '';
    }

    async function prepare(file) {
        if (!file || !Number.isFinite(file.size) || file.size < 0) throw failure('DOCUMENT_READ_FAILED');
        if (file.size > MAX_BYTES) throw failure('DOCUMENT_TOO_LARGE');
        if (file.size === 0) throw failure('DOCUMENT_UNSUPPORTED_TYPE');

        const type = String(file.type || '').trim().toLowerCase();
        if (ALLOWED_TYPES.has(type)) return file;
        if (type && type !== 'image/jpg' && type !== 'application/octet-stream') throw failure('DOCUMENT_UNSUPPORTED_TYPE');

        let bytes;
        try {
            bytes = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
        } catch {
            throw failure('DOCUMENT_READ_FAILED');
        }
        const normalizedType = detectedType(bytes);
        if (!normalizedType) throw failure('DOCUMENT_UNSUPPORTED_TYPE');

        try {
            const name = String(file.name || 'document');
            if (typeof File === 'function') {
                return new File([file], name, { type: normalizedType, lastModified: file.lastModified || Date.now() });
            }
            const normalized = new Blob([file], { type: normalizedType });
            Object.defineProperty(normalized, 'name', { value: name, enumerable: true });
            return normalized;
        } catch {
            throw failure('DOCUMENT_READ_FAILED');
        }
    }

    window.BreteuilDocumentFile = Object.freeze({ prepare, MAX_BYTES });
}());

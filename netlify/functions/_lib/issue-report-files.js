'use strict';

const { TextDecoder } = require('node:util');

const MAX_FILE_BYTES = 3 * 1024 * 1024;
const types = {
    'image/jpeg': ['jpg', 'jpeg'], 'image/png': ['png'], 'image/webp': ['webp'],
    'image/gif': ['gif'], 'application/pdf': ['pdf'], 'text/plain': ['txt']
};
const utf8 = new TextDecoder('utf-8', { fatal: true });
const invalid = () => new Error('INVALID_ATTACHMENT');

function fileType(bytes, name) {
    const starts = text => bytes.subarray(0, text.length).equals(Buffer.from(text, 'ascii'));
    if (starts('%PDF-') && /^%PDF-[12]\.\d/.test(bytes.subarray(0, 8).toString('ascii'))) return 'application/pdf';
    if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
        && bytes.toString('ascii', 12, 16) === 'IHDR') return 'image/png';
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes.length >= 14 && (starts('GIF87a') || starts('GIF89a'))) return 'image/gif';
    if (bytes.length >= 20 && starts('RIFF') && bytes.toString('ascii', 8, 12) === 'WEBP'
        && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16))) return 'image/webp';
    if (/\.txt$/i.test(name)) {
        try {
            const text = utf8.decode(bytes);
            if (!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return 'text/plain';
        } catch {
            return null;
        }
    }
    return null;
}

function attachment(value) {
    if (value == null) return null;
    if (typeof value.name !== 'string' || !value.name.isWellFormed() || typeof value.data !== 'string'
        || (value.type != null && typeof value.type !== 'string')) throw invalid();
    const name = value.name.trim().normalize('NFC');
    if (!name || name.length > 120 || /[\x00-\x1f\x7f/\\]/.test(name)) throw invalid();

    const url = /^data:([^;,]+);base64,/i.exec(value.data);
    const data = url ? value.data.slice(url[0].length) : value.data;
    if (data.length > Math.ceil(MAX_FILE_BYTES / 3) * 4) throw new Error('ATTACHMENT_TOO_LARGE');
    if (!data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw invalid();
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length > MAX_FILE_BYTES) throw new Error('ATTACHMENT_TOO_LARGE');
    if (bytes.toString('base64') !== data) throw invalid();

    const actual = fileType(bytes, name);
    const normalizeType = type => String(type || '').toLowerCase().replace(/^image\/jpg$/, 'image/jpeg');
    const declared = [normalizeType(value.type), normalizeType(url?.[1])].filter(type => type && type !== 'application/octet-stream');
    if (!actual || declared.some(type => type !== actual)) throw invalid();
    if (!types[actual].includes(name.split('.').pop().toLowerCase())) throw invalid();
    return { name, type: actual, data };
}

function privateFile(row) {
    if (!Object.hasOwn(types, row.type)) throw invalid();
    const name = row.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const utfName = encodeURIComponent(row.name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16)}`);
    const disposition = row.type === 'text/plain' ? 'attachment' : 'inline';
    return {
        statusCode: 200,
        headers: {
            'Content-Type': row.type,
            'Content-Disposition': `${disposition}; filename="${name}"; filename*=UTF-8''${utfName}`,
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "sandbox; default-src 'none'; frame-ancestors 'self'"
        },
        isBase64Encoded: true,
        body: row.data
    };
}

module.exports = { attachment, privateFile, MAX_FILE_BYTES };

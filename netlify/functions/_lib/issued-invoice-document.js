const { createHash } = require('node:crypto');

function verifiedDocument(document) {
    if (!document || typeof document.pdf_base64 !== 'string' || typeof document.pdf_sha256 !== 'string') {
        throw Error('ISSUED_INVOICE_DOCUMENT_INVALID');
    }
    const pdf = Buffer.from(document.pdf_base64, 'base64');
    if (pdf.subarray(0, 5).toString('ascii') !== '%PDF-'
        || createHash('sha256').update(pdf).digest('hex') !== document.pdf_sha256) {
        throw Error('ISSUED_INVOICE_DOCUMENT_INVALID');
    }
    return pdf;
}

async function issuedInvoicePdf(db, invoice) {
    const { createInvoicePdf } = require('./invoice-pdf');
    if (invoice?.issuance_snapshot?.version !== 1) return createInvoicePdf(invoice);
    if (!db?.rpc || !invoice.id) throw Error('ISSUED_INVOICE_STORAGE_REQUIRED');
    const stored = await db.rpc('get_issued_invoice_document', { p_invoice_id: invoice.id });
    if (stored.error) throw stored.error;
    if (stored.data) return verifiedDocument(stored.data);
    const pdf = createInvoicePdf(invoice);
    const saved = await db.rpc('store_issued_invoice_document', {
        p_invoice_id: invoice.id, p_pdf_base64: pdf.toString('base64'),
        p_pdf_sha256: createHash('sha256').update(pdf).digest('hex')
    });
    if (saved.error) throw saved.error;
    return verifiedDocument(saved.data);
}

module.exports = { issuedInvoicePdf };

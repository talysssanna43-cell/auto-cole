const {
    assertSessionActive,
    getBearerToken,
    getSupabaseAdmin,
    verifySession
} = require('./_lib/auth');
const { issuedInvoicePdf } = require('./_lib/issued-invoice-document');
const { targetEmail, pattern } = require('./_lib/invoice-access');
const { handleOptions, response } = require('./_lib/http');

function filePart(value) {
    return String(value || 'facture')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9_-]+/gi, '_')
        .replace(/^_+|_+$/g, '') || 'facture';
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['student', 'admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);
        const email = targetEmail(session, event.queryStringParameters || {});
        const invoiceId = String(event.queryStringParameters?.id || '').trim();
        if (!invoiceId) return response(400, { ok: false, error: 'MISSING_INVOICE_ID' });

        const { data: invoice, error: invoiceError } = await supabase
            .from('invoices').select('*').eq('id', invoiceId)
            .ilike('user_email', pattern(email)).maybeSingle();
        if (invoiceError) throw invoiceError;
        if (!invoice) return response(404, { ok: false, error: 'INVOICE_NOT_FOUND' });
        const pdf = await issuedInvoicePdf(supabase, invoice);
        const fileName = `Facture_${filePart(invoice.invoice_number || invoice.id)}.pdf`;
        return response(200, { ok: true, fileName, pdfBase64: pdf.toString('base64') });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : error.message === 'EMAIL_REQUIRED' ? 400 : 500;
        console.error('student-invoice-pdf:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : status === 400 ? 'EMAIL_REQUIRED' : 'PDF_UNAVAILABLE' });
    }
};

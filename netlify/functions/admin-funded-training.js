'use strict';

const { getSupabaseAdmin, getBearerToken, verifySession, assertSessionActive } = require('./_lib/auth');
const { handleOptions, response, parseJsonBody } = require('./_lib/http');
const { id, mutation, fundingQuotes, fundingAction } = require('./_lib/funded-training');
const { fundedTrainingPdf } = require('./_lib/funded-training-pdf');
const { read } = require('./_lib/partner-portal');

const AUTH_ERRORS = new Set(['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED']);

async function getQuote(db, quoteId) {
    const [quote] = await fundingQuotes(db, quoteId);
    if (!quote) throw Error('FUNDED_TRAINING_QUOTE_NOT_FOUND');
    return quote;
}

async function getData(db, actor, query) {
    if (query.document === 'agreement') {
        const result = await fundingAction(db, actor, 'get_agreement', { case_id: id(query.case_id) });
        const agreement = result.agreement;
        if (typeof agreement?.base64 !== 'string') throw Error('FUNDED_TRAINING_AGREEMENT_NOT_FOUND');
        return { ok: true, filename: agreement.name, pdf: agreement.base64 };
    }
    if (query.document || query.bill_id) {
        if (!['invoice', 'presence', 'certificate'].includes(query.document)) throw Error('INVALID_FUNDED_TRAINING_INPUT');
        const { bill } = await fundingAction(db, actor, 'get_bill', { bill_id: id(query.bill_id) });
        const pdf = await fundedTrainingPdf(query.document, bill);
        const filename = { invoice: 'projet-facture', presence: 'releve-presence', certificate: 'certificat-realisation' }[query.document];
        return { ok: true, filename: `${filename}-${bill.id}.pdf`, pdf: pdf.toString('base64') };
    }
    if (query.case_id) {
        const payload = { case_id: id(query.case_id) };
        await fundingAction(db, actor, 'refresh_due', payload);
        return fundingAction(db, actor, 'get_case', payload);
    }
    if (query.quote_id) {
        const quoteId = id(query.quote_id);
        const [quote, existing] = await Promise.all([
            getQuote(db, quoteId),
            read(db.from('funded_training_cases').select('id').eq('quote_request_id', quoteId).maybeSingle())
        ]);
        return { ok: true, quote, case_id: existing?.id || null };
    }
    const [listing, quotes] = await Promise.all([fundingAction(db, actor, 'list_cases'), fundingQuotes(db)]);
    return { ok: true, cases: listing.cases, quotes };
}

exports.handler = async event => {
    const options = handleOptions(event); if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const session = verifySession(getBearerToken(event), ['admin']), db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        let data;
        if (event.httpMethod === 'GET') {
            data = await getData(db, session.email, event.queryStringParameters || {});
        } else {
            const body = parseJsonBody(event);
            let studentId;
            if (body?.action === 'create_case') {
                const quote = await getQuote(db, body.quote_request_id);
                if (!quote.student_id) throw Error('FUNDED_TRAINING_STUDENT_NOT_LINKED');
                studentId = quote.student_id;
            }
            data = await fundingAction(db, session.email, body?.action, mutation(body, studentId));
        }
        return response(200, data);
    } catch (error) {
        const code = error?.message || '';
        if (AUTH_ERRORS.has(code)) return response(403, { ok: false, error: 'AUTH_REQUIRED' });
        if (['42P01', 'PGRST202', 'PGRST205'].includes(error?.code)) {
            return response(424, { ok: false, error: 'FUNDED_TRAINING_MIGRATION_REQUIRED' });
        }
        if (/^(?:INVALID_FUNDED_TRAINING|FUNDED_TRAINING|FUNDING)_[A-Z0-9_]+$/.test(code)
            && code !== 'FUNDED_TRAINING_UNAVAILABLE') {
            const status = code.endsWith('_NOT_FOUND') ? 404 : code.startsWith('INVALID_') ? 400 : 409;
            return response(status, { ok: false, error: code });
        }
        return response(503, { ok: false, error: 'FUNDED_TRAINING_UNAVAILABLE' });
    }
};

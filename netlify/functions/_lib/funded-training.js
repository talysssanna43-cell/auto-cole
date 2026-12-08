'use strict';

const { UUID, clean, read } = require('./partner-portal');
const { validCalendarDate } = require('./partner-training-program');

const CHANNELS = new Set(['opco', 'employer', 'aif', 'cpf', 'other', 'student']);
const PORTAL_STATUSES = new Set(['submitted', 'received', 'suspended', 'rejected', 'payment_ordered']);
const DOCUMENT_MAX_BYTES = 1_500_000;

function invalid(code = 'INVALID_FUNDED_TRAINING_INPUT') {
    throw Error(code);
}

function id(value) {
    if (typeof value !== 'string' || !UUID.test(value)) invalid();
    return value;
}

function text(value, limit, required = true) {
    if (typeof value !== 'string' && (value != null || required)) invalid();
    const result = clean(value, limit + 1);
    if (result.length > limit || (required && !result)) invalid();
    return result;
}

function date(value) {
    if (!validCalendarDate(value)) invalid();
    return value;
}

function integer(value, minimum, maximum = 100_000_000) {
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) invalid();
    return value;
}

function entries(items, maximum, map) {
    if (!Array.isArray(items) || !items.length || items.length > maximum || items.some(item => !item || typeof item !== 'object')) invalid();
    return items.map(map);
}

function agreementDocument(document) {
    const base64 = document?.base64;
    if (typeof base64 !== 'string' || base64.length > 4 * Math.ceil(DOCUMENT_MAX_BYTES / 3)
        || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) invalid('INVALID_FUNDED_TRAINING_AGREEMENT');
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length > DOCUMENT_MAX_BYTES || bytes.toString('base64') !== base64
        || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') invalid('INVALID_FUNDED_TRAINING_AGREEMENT');
    const name = text(document.name, 160);
    if (!/\.pdf$/i.test(name) || /[/\\\u0000-\u001f]/.test(name)) invalid('INVALID_FUNDED_TRAINING_AGREEMENT');
    return { name, base64 };
}

function creation(body, studentId) {
    return {
        id: id(body.id),
        quote_request_id: id(body.quote_request_id),
        student_id: integer(studentId, 1, Number.MAX_SAFE_INTEGER),
        starts_on: date(body.starts_on),
        ends_on: date(body.ends_on),
        accepted_on: date(body.accepted_on),
        agreement_reference: text(body.agreement_reference, 240),
        agreement_document: agreementDocument(body.agreement_document),
        payers: entries(body.payers, 10, payer => {
            if (!CHANNELS.has(payer.channel)) invalid();
            return {
                id: id(payer.id),
                name: text(payer.name, 180),
                address: text(payer.address, 500),
                identifier: text(payer.identifier, 80, false),
                channel: payer.channel,
                commitment_cents: integer(payer.commitment_cents, 1),
                milestones: entries(payer.milestones, 30, milestone => ({
                    id: id(milestone.id),
                    label: text(milestone.label, 150),
                    due_on: date(milestone.due_on),
                    amount_cents: integer(milestone.amount_cents, 1),
                    driving_minutes: integer(milestone.driving_minutes, 0, 100_000),
                    remote_minutes: integer(milestone.remote_minutes, 0, 100_000)
                }))
            };
        })
    };
}

function mutation(body, studentId) {
    switch (body?.action) {
    case 'create_case':
        return creation(body, studentId);
    case 'prepare_bill':
        return { milestone_id: id(body.milestone_id) };
    case 'record_issue':
        return { bill_id: id(body.bill_id), issued_on: date(body.issued_on), invoice_number: text(body.invoice_number, 100) };
    case 'record_portal_status': {
        const status = { available: 'received', payment_order: 'payment_ordered' }[body.status] || body.status;
        if (!PORTAL_STATUSES.has(status)) invalid();
        return {
            bill_id: id(body.bill_id), request_id: id(body.request_id), status,
            reference: text(body.reference, 180), reported_on: date(body.reported_on), notes: text(body.notes, 1000, false)
        };
    }
    case 'record_bank_payment':
        return {
            bill_id: id(body.bill_id), request_id: id(body.request_id), reference: text(body.reference, 180),
            received_on: date(body.received_on), amount_cents: integer(body.amount_cents, 1),
            ...(body.bank_total_cents != null && { bank_total_cents: integer(body.bank_total_cents, body.amount_cents) })
        };
    default:
        invalid();
    }
}

function freezeQuoteSummary(row, organizations, candidates) {
    const quote = row.approved_quote;
    const organization = organizations.get(row.organization_id);
    const candidate = candidates.get(row.candidate_id);
    if (!organization || !candidate || candidate.organization_id !== row.organization_id) invalid('FUNDED_TRAINING_QUOTE_SOURCE_MISMATCH');
    const program = quote.trainingProgram;
    const studentId = Number(candidate.student_id);
    return {
        id: row.id,
        reference: row.approved_reference,
        candidate_name: [candidate.prenom, candidate.nom].filter(Boolean).join(' '),
        organization_name: organization.name,
        student_id: Number.isSafeInteger(studentId) && studentId > 0 ? studentId : null,
        amount_cents: quote.amountCents,
        pack_label: quote.offerName || quote.packId,
        valid_until: quote.validUntil,
        starts_on: program.starts_on,
        ends_on: program.ends_on,
        onsite_minutes: program.onsite_minutes,
        remote_minutes: program.remote_minutes,
        buyer: quote.buyer,
        program
    };
}

async function fundingQuotes(db, quoteId) {
    let query = db.from('partner_quote_requests')
        .select('id,approved_reference,organization_id,candidate_id,approved_quote').eq('status', 'approved');
    if (quoteId) query = query.eq('id', id(quoteId));
    else query = query.order('reviewed_at', { ascending: false }).order('id').limit(80);
    const rows = (await read(query) || []).filter(row => row.approved_quote?.trainingProgram
        && Number.isSafeInteger(row.approved_quote.amountCents) && row.approved_quote.amountCents > 0);
    if (!rows.length) return [];
    const [organizations, candidates] = await Promise.all([
        read(db.from('partner_organizations').select('id,name').in('id', [...new Set(rows.map(row => row.organization_id))])),
        read(db.from('partner_candidates').select('id,organization_id,prenom,nom,student_id').in('id', [...new Set(rows.map(row => row.candidate_id))]))
    ]);
    const entriesById = values => new Map((values || []).map(value => [value.id, value]));
    const byOrganization = entriesById(organizations), byCandidate = entriesById(candidates);
    return rows.map(row => freezeQuoteSummary(row, byOrganization, byCandidate));
}

async function fundingAction(db, actor, action, payload = {}) {
    const data = await read(db.rpc('manage_funded_training', { p_action: action, p_actor: actor, p_payload: payload }));
    if (data?.ok !== true) throw Error(data?.error || 'FUNDED_TRAINING_UNAVAILABLE');
    return data;
}

module.exports = { id, mutation, fundingQuotes, fundingAction };

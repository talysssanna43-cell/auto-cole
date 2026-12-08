const { getSupabaseAdmin } = require('./_lib/auth');
const { parseJsonBody, response } = require('./_lib/http');
const { approvalPhrase, fileUrl, read, readPdf } = require('./_lib/contract-workflow-common');
const { INVITATION_TOKEN, matchesInvitationToken } = require('./_lib/minor-contract-invitation');
const { consumerEarlyStartOptions } = require('./_lib/consumer-early-start');
const { optionalStatus, optionsFor, recordRequest, requestFailure } = require('./_lib/post-signature-early-start');
const { finishManagedMinorContract, matchesMinorPupilSignature, managedContractError, managedAcceptanceError } = require('./_lib/managed-contract-signature');

const invalidInvitation = () => response(404, { ok: false, error: 'INVITATION_INVALID' });

async function handleInvitation(db, body, now = new Date().toISOString()) {
    if (!body || !['inspect', 'sign', 'request_early_start'].includes(body.action)) return response(400, { ok: false, error: 'INVALID_REQUEST' });
    if (typeof body.token !== 'string' || !INVITATION_TOKEN.test(body.token)) return invalidInvitation();
    const [id] = body.token.split('.');
    const invitation = await read(db.from('minor_contract_signature_requests').select('*').eq('id', id).maybeSingle());
    if (!matchesInvitationToken(invitation, body.token)) return invalidInvitation();

    const row = await read(db.from('student_contracts').select('*').eq('id', invitation.contract_id).maybeSingle());
    const student = row?.contract_data?.student;
    if (!matchesMinorPupilSignature(row, invitation) || !['available', 'accepted_online'].includes(row.status)) return invalidInvitation();
    const account = await read(db.from('users').select('id,account_deleted_at')
        .ilike('email', invitation.student_email.replace(/[\\%_]/g, '\\$&')).maybeSingle());
    if (!account || account.account_deleted_at || !row.student_id || String(account.id) !== String(row.student_id)) return invalidInvitation();
    const decision = await read(db.from('student_contract_decisions').select('decision,signed_pdf_path,signed_pdf_sha256')
        .eq('contract_id', row.id).maybeSingle());
    const completed = Boolean(invitation.completed_at);
    if (completed ? decision?.decision !== 'accepted' : Boolean(decision)) return invalidInvitation();

    if (body.action === 'request_early_start') {
        if (!completed) return invalidInvitation();
        try {
            return response(200, await recordRequest(db, row.student_email, body, 'legal_representative', row.id));
        } catch (error) {
            return response(...requestFailure(error));
        }
    }
    if (!completed && body.action === 'sign') return finishManagedMinorContract(db, row, invitation, body, now);
    if (!completed) {
        const failure = await managedContractError(db, row, now) || await managedAcceptanceError(db, row, now);
        if (failure) return failure;
    }
    const path = completed ? row.school_signed_pdf_path || decision.signed_pdf_path : row.storage_path;
    const digest = completed ? row.school_signed_pdf_sha256 || decision.signed_pdf_sha256 : invitation.document_sha256;
    await readPdf(db, path, digest);
    const url = await fileUrl(db, path);
    if (!/^https:\/\//i.test(url)) return response(503, { ok: false, error: 'CONTRACT_PDF_UNAVAILABLE' });
    const schoolSignedAt = completed && row.school_signature_method !== 'automatic_school_stamp'
        && row.school_signature_evidence?.signature_method !== 'automatic_school_stamp' ? row.school_signed_at || null : null;
    const earlyStartState = schoolSignedAt ? await optionalStatus(db, row.student_email) : null;
    return response(200, { ok: true, fully_signed: Boolean(schoolSignedAt), school_signed_at: schoolSignedAt, contract: {
        label: String(row.label || 'Contrat de formation').slice(0, 160),
        reference: String(row.contract_reference || '').slice(0, 100),
        file_url: url,
        document_sha256: digest,
        representative_name: student.legal_representative,
        expected_phrase: approvalPhrase(now),
        status: completed ? 'completed' : 'pending',
        representative_signed_at: invitation.completed_at || null,
        school_signed_at: schoolSignedAt,
        terms: require('./_lib/contract-cgv').contractTermsForSigner(row, completed),
        early_start_options: completed ? null : consumerEarlyStartOptions(row.contract_data),
        ...(schoolSignedAt ? {
            post_signature_early_start: optionsFor(earlyStartState, row.id),
            early_start_requested_at: earlyStartState?.contract_id === row.id ? earlyStartState.requested_at || null : null
        } : {})
    } });
}

exports.handler = async event => {
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    if ((event.body?.length || 0) > 4096) return response(400, { ok: false, error: 'INVALID_REQUEST' });
    const body = parseJsonBody(event);
    try {
        return await handleInvitation(getSupabaseAdmin(), body && {
            ...body, user_agent: event.headers?.['user-agent'] || event.headers?.['User-Agent'] || ''
        });
    } catch (error) {
        if (error.code === 'CONTRACT_CHANGED') return invalidInvitation();
        if (error.code === 'PGRST205' || error.code === '42P01') return response(503, { ok: false, error: 'MINOR_SIGNATURE_NOT_INSTALLED' });
        console.error('representative-contract-signature: request failed');
        return response(503, { ok: false, error: 'REPRESENTATIVE_SIGNATURE_UNAVAILABLE' });
    }
};

exports._test = { handleInvitation };

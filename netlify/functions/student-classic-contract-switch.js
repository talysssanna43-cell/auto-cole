'use strict';

const Stripe = require('stripe');
const { assertSessionActive, getBearerToken, getEnv, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { switchRpc, switchError, reasonText, checkoutOrigin, createCheckout, refreshCheckout,
    verifyPreviousReceipts, verifyAndPrepareSwitch, verificationFeedback } = require('./_lib/classic-contract-switch');

const PERSONAL_CHOICES = new Set(['selection_error', 'purpose_changed']);

function studentView(status) {
    const item = status.switch;
    return { ok: true, eligible: status.eligible === true, switch: item ? {
        id: item.id, state: item.state, original_contract_id: item.original_contract_id,
        new_contract_id: item.new_contract_id, total_cents: item.total_cents, paid_cents: item.paid_cents,
        remaining_cents: item.remaining_cents, signed: item.signed === true, can_pay: item.can_pay === true,
        reason: item.reason, decline_reason: item.decline_reason, payment_available_on: item.payment_available_on,
        personal_choice: item.personal_choice, approval_source: item.approval_source,
        verification_message: item.verification_message, verification_retryable: item.verification_retryable
    } : null };
}

function studentStripe(event, key) {
    if (!key) return null;
    const requestOrigin = event.headers?.origin || event.headers?.Origin || event.rawUrl || '';
    const requestHost = event.headers?.host || event.headers?.Host || '';
    if ((/^https?:\/\/(?:localhost|127\.0\.0\.1)(?=[:/]|$)/i.test(requestOrigin)
        || /^(?:localhost|127\.0\.0\.1)(?=:|$)/i.test(requestHost)) && !/^(?:sk|rk)_test_/.test(key)) return null;
    return new Stripe(key, { timeout: 5000, maxNetworkRetries: 0 });
}

async function automaticVerification(db, stripe, email, status, prepareDocument) {
    try {
        return await verifyAndPrepareSwitch(db, stripe, email, status, prepareDocument);
    } catch (error) {
        const verification = verificationFeedback(error);
        const refreshed = await switchRpc(db, 'status', email);
        if (refreshed.switch?.id !== status.switch?.id) return refreshed;
        return { ...refreshed, switch: { ...refreshed.switch, verification_message: verification.message,
            verification_retryable: verification.retryable } };
    }
}

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const db = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student']), db);
        const email = String(session.email).trim().toLowerCase();
        const key = getEnv('STRIPE_SECRET_KEY');
        const stripe = studentStripe(event, key);
        const prepareDocument = (...args) => require('./_lib/classic-contract-switch-document').prepareClassicContractSwitchDocument(...args);
        if (event.httpMethod === 'GET') {
            let status = await switchRpc(db, 'status', email);
            const current = status.switch;
            if (current?.state === 'approved' && current.checkout_session_id && stripe) {
                status = await refreshCheckout(db, stripe, current, email);
            } else if (current?.state === 'approved' && current.signed === true && current.remaining_cents === 0) {
                try {
                    const receipts = current.approval_source === 'automatic'
                        ? await verifyPreviousReceipts(db, stripe, current.id, email) : undefined;
                    await switchRpc(db, 'activate', email, current.id, receipts ? { receipts } : {});
                    status = await switchRpc(db, 'status', email);
                } catch (error) {
                    const verification = verificationFeedback(error);
                    status = { ...status, switch: { ...current, verification_message: verification.message,
                        verification_retryable: verification.retryable } };
                }
            }
            return response(200, studentView(status));
        }

        const body = parseJsonBody(event);
        if (!['request', 'verify', 'cancel', 'checkout'].includes(body?.action)) return response(400, { ok: false, error: 'INVALID_ACTION' });
        const rate = await consumeRateLimit({ ...event, headers: event.headers || {} }, {
            scope: `student-classic-switch:${body.action}`, identifier: email, limit: 8, windowMs: 60_000
        });
        if (!rate.allowed) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS' }, { 'Retry-After': String(rate.retryAfter) });
        if (body.action === 'request') {
            const reason = reasonText(body.reason);
            if (body.confirmed !== true || !PERSONAL_CHOICES.has(body.personal_choice) || reason.length < 5 || reason.length > 1000) {
                return response(400, { ok: false, error: 'INVALID_REQUEST', message: 'Indique la raison du changement de parcours et confirme ta demande.' });
            }
            const requested = await switchRpc(db, 'request', email, null, { reason, confirmed: true, personal_choice: body.personal_choice });
            return response(200, studentView(await automaticVerification(db, stripe, email, requested, prepareDocument)));
        }

        const status = await switchRpc(db, 'status', email);
        if (body.action === 'verify') return response(200, studentView(await automaticVerification(db, stripe, email, status, prepareDocument)));
        if (!status.switch?.id) return response(409, { ok: false, error: 'CLASSIC_SWITCH_NOT_READY' });
        if (body.action === 'cancel') {
            await switchRpc(db, 'cancel', email, status.switch.id);
            return response(200, studentView(await switchRpc(db, 'status', email)));
        }
        let receipts;
        if (status.switch.state === 'approved' && status.switch.approval_source === 'automatic') {
            receipts = await verifyPreviousReceipts(db, stripe, status.switch.id, email);
            if (status.switch.remaining_cents === 0) {
                const result = await switchRpc(db, 'activate', email, status.switch.id, { receipts });
                return response(200, { ok: true, confirmed: result.state === 'activated' });
            }
        }
        if (!stripe) return response(503, { ok: false, error: 'CLASSIC_SWITCH_UNAVAILABLE' });
        const result = await createCheckout(db, stripe, { id: status.switch.id, email, origin: checkoutOrigin(event, key), receipts });
        return response(200, { ok: true, ...result });
    } catch (error) {
        return switchError(error);
    }
};

exports._test = { studentView, studentStripe, automaticVerification };

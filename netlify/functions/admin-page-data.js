const {
    assertSessionActive,
    getBearerToken,
    getEnv,
    getSupabaseAdmin,
    verifySession
} = require('./_lib/auth');
const {
    enforceCodeAccessExpiry,
    isMissingCodeAccessStorage,
    normalizeEmail,
    queueVerifiedPaymentAccesses,
    resolveCodeAccessWindow
} = require('./_lib/code-access');
const { sendResendEmail } = require('./_lib/exam-email');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const Stripe = require('stripe');
const { listRegistrationReviews } = require('./_lib/registration-review');
const { isSupportTicket, countUnseenSupport, matchSnapshot, markSupportSeen } = require('./_lib/admin-support');

function clean(value, max = 120) {
    return String(value || '').trim().slice(0, max);
}

async function contractRefundEvidence(ticket, body, stripeFactory = (key) => new Stripe(key)) {
    if (ticket.metadata?.kind !== 'contract_refund_review' || body.status !== 'resolved') return null;
    const outcome = clean(body.refund_outcome, 30) || clean(ticket.metadata.refund_outcome, 30);
    if (!['refunded', 'not_due'].includes(outcome)) throw new Error('REFUND_OUTCOME_REQUIRED');
    if (outcome === 'not_due') {
        const reason = clean(body.refund_reason, 1000) || clean(ticket.metadata.refund_reason, 1000);
        if (reason.length < 30) throw new Error('REFUND_REASON_REQUIRED');
        return { ...ticket.metadata, refund_outcome: outcome, payment_status: 'refund_not_due',
            refund_reason: reason, refund_reviewed_at: new Date().toISOString() };
    }
    const reference = clean(body.refund_reference, 180) || clean(ticket.metadata.refund_reference, 180);
    const amount = Number(body.refund_amount ?? ticket.metadata.refund_amount);
    const recordedPayment = Number(ticket.metadata.amount_paid || 0);
    if (!reference || !Number.isFinite(amount) || amount <= 0
        || (recordedPayment > 0 && Math.round(amount * 100) > Math.round(recordedPayment * 100))) {
        throw new Error('REFUND_EVIDENCE_REQUIRED');
    }
    const paymentReference = clean(ticket.metadata.payment_reference, 180);
    if (paymentReference) {
        if (!/^re_[A-Za-z0-9]+$/.test(reference)) throw new Error('REFUND_EVIDENCE_REQUIRED');
        const key = getEnv('STRIPE_SECRET_KEY');
        if (!key) throw new Error('REFUND_VERIFICATION_UNAVAILABLE');
        const refund = await stripeFactory(key).refunds.retrieve(reference);
        if (refund.status !== 'succeeded' || refund.payment_intent !== paymentReference || refund.amount !== Math.round(amount * 100)) {
            throw new Error('REFUND_NOT_VERIFIED');
        }
    }
    return { ...ticket.metadata, refund_outcome: outcome, payment_status: 'refunded', refund_reference: reference,
        refund_amount: amount, refund_reviewed_at: new Date().toISOString() };
}

function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
}

async function notifyStudentSupportReply(ticket, adminResponse) {
    const siteUrl = String(getEnv('URL') || getEnv('SITE_URL') || 'https://autoecolebreteuil.com').replace(/\/$/, '');
    await sendResendEmail({
        to: ticket.user_email,
        subject: `Réponse de l'Auto-Ecole Breteuil - ${ticket.subject || 'Votre demande'}`,
        html: `<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#17172d;line-height:1.6"><h1 style="font-size:24px">L'équipe vous a répondu</h1><p>Bonjour ${escapeHtml(ticket.user_name || '')},</p><p><strong>${escapeHtml(ticket.subject || 'Votre demande')}</strong></p><div style="padding:16px;border-left:4px solid #ed267d;background:#fff4f9;white-space:pre-wrap">${escapeHtml(adminResponse)}</div><p>La réponse et le statut de votre demande restent disponibles dans votre espace élève.</p><p><a href="${escapeHtml(siteUrl)}/espace-eleve.html#mon-parcours-support" style="display:inline-block;background:#ed267d;color:#fff;text-decoration:none;padding:12px 18px;font-weight:700">Voir ma demande</a></p></div>`
    });
}

async function requireAdmin(event, { verify = verifySession, getDb = getSupabaseAdmin, active = assertSessionActive } = {}) {
    const session = verify(getBearerToken(event), ['admin','secretary']);
    const supabase = getDb();
    await active(session, supabase);
    return { session, supabase };
}

function partnerEmailStorageMissing(error) {
    return ['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error?.code)
        && /partner_lead_email|set_partner_lead_email_pause/i.test(error.message || '');
}

async function contactRowsWithPartnerEmail(supabase, rows) {
    const safeRows = rows.map(({ lead_email_consent_ref: _proof, ...row }) => row);
    const ids = rows.filter(row => ['pagesjaunes', 'permifast'].includes(row.lead_source)).map(row => row.id);
    if (!ids.length) return safeRows;
    const pauses = new Map();
    const queueByContact = new Map();
    for (let i = 0; i < ids.length; i += 100) {
        const batch = ids.slice(i, i + 100);
        const [pauseResult, emailResult] = await Promise.all([
            supabase.from('partner_lead_email_pauses').select('contact_id,paused_until').in('contact_id', batch),
            supabase.from('partner_lead_emails').select('contact_id,step,status,sent_at').in('contact_id', batch)
        ]);
        if (partnerEmailStorageMissing(pauseResult.error) || partnerEmailStorageMissing(emailResult.error)) return safeRows;
        if (pauseResult.error || emailResult.error) throw pauseResult.error || emailResult.error;
        for (const pause of pauseResult.data || []) pauses.set(pause.contact_id, pause.paused_until);
        for (const entry of emailResult.data || []) {
            if (!queueByContact.has(entry.contact_id)) queueByContact.set(entry.contact_id, []);
            queueByContact.get(entry.contact_id).push({ step: entry.step, status: entry.status, sent_at: entry.sent_at });
        }
    }
    return safeRows.map(row => ['pagesjaunes', 'permifast'].includes(row.lead_source)
        ? { ...row, lead_paused_until: pauses.get(row.id) || null, lead_email_steps: queueByContact.get(row.id) || [] }
        : row);
}

function tableFor(resource) {
    return {
        support: 'support_tickets',
        availability: 'support_tickets',
        reviews: 'reviews',
        contact: 'contact_requests',
        code: 'student_code_access',
        registrations: 'inscription_notifications'
    }[resource] || '';
}

const { NOTIFICATION_START } = require('./_lib/notification-start');

async function listRows(supabase, resource) {
    if (resource === 'registrations') {
        return listRegistrationReviews(supabase);
    }

    if (resource === 'support') {
        const result = await supabase
            .from('support_tickets')
            .select('*')
            .or('category.is.null,category.neq.availability')
            .gte('created_at', NOTIFICATION_START)
            .order('created_at', { ascending: false });
        if (result.error) return result;
        return { ...result, data: (result.data || []).filter(isSupportTicket) };
    }

    if (resource === 'availability') {
        const tickets = await supabase.from('support_tickets').select('*')
            .eq('category', 'availability').eq('status', 'pending')
            .gte('updated_at', NOTIFICATION_START)
            .order('updated_at', { ascending: false });
        if (tickets.error) return tickets;
        const emails = [...new Set((tickets.data || []).map((row) => row.user_email))];
        const passed = new Set();
        for (let i = 0; i < emails.length; i += 100) {
            const results = await supabase.from('exam_results').select('student_email')
                .in('student_email', emails.slice(i, i + 100)).eq('result', 'passed');
            if (results.error) throw results.error;
            (results.data || []).forEach((row) => passed.add(row.student_email.toLowerCase()));
        }
        const { validWeek } = require('./_lib/weekly-availability');
        return { data: (tickets.data || []).filter((row) => !passed.has(row.user_email.toLowerCase())
            && (row.metadata?.availability_weeks || []).some((week) => validWeek(week))), error: null };
    }

    if (resource === 'reviews') {
        return supabase
            .from('reviews')
            .select('*')
            .order('created_at', { ascending: false });
    }

    if (resource === 'contact') {
        return supabase
            .from('contact_requests')
            .select('*')
            .order('created_at', { ascending: false });
    }

    if (resource === 'code') {
        const registrations = await supabase
            .from('inscription_notifications')
            .select('id,created_at,user_email,user_name,user_prenom,user_nom,user_telephone,pack,pack_label,payment_method,amount_paid,stripe_payment_intent_id,status,code_obtained')
            .order('created_at', { ascending: false })
            .limit(500);
        if (registrations.error) return registrations;
        try {
            await queueVerifiedPaymentAccesses(supabase, registrations.data || []);
        } catch (error) {
            if (!isMissingCodeAccessStorage(error)) throw error;
            return { data: null, error };
        }
        const accesses = await supabase
            .from('student_code_access')
            .select('*')
            .order('created_at', { ascending: false });
        if (accesses.error) return accesses;
        const byId = new Map((registrations.data || []).map((item) => [String(item.id), item]));
        const byEmail = new Map();
        for (const item of registrations.data || []) {
            const email = normalizeEmail(item.user_email);
            if (email && !byEmail.has(email)) byEmail.set(email, item);
        }
        const normalizedAccesses = [];
        for (const access of accesses.data || []) {
            normalizedAccesses.push(await enforceCodeAccessExpiry(supabase, access));
        }
        return {
            data: normalizedAccesses.map((access) => {
                const registration = byId.get(String(access.source_notification_id || '')) || byEmail.get(normalizeEmail(access.student_email)) || {};
                return {
                    ...access,
                    user_email: access.student_email,
                    user_name: access.student_name || registration.user_name || '',
                    user_prenom: registration.user_prenom || '',
                    user_nom: registration.user_nom || '',
                    user_telephone: registration.user_telephone || '',
                    pack: access.source_pack || registration.pack || '',
                    pack_label: registration.pack_label || access.source_pack || '',
                    payment_method: registration.payment_method || access.source,
                    amount_paid: access.amount_paid ?? registration.amount_paid ?? null
                };
            }),
            error: null
        };
    }

    throw new Error('INVALID_RESOURCE');
}

async function countCodeRequests(supabase) {
    const result = await supabase
        .from('student_code_access')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending');
    if (result.error && isMissingCodeAccessStorage(result.error)) return 0;
    if (result.error) throw result.error;
    return Number(result.count || 0);
}

async function updateRow(supabase, resource, id, body, session, notifyReply = notifyStudentSupportReply) {
    const table = tableFor(resource);
    if (!table || !id) throw new Error('INVALID_REQUEST');

    if (resource === 'registrations') {
        if (body.acknowledged !== true || !body.created_at) throw new Error('INVALID_REQUEST');
        return supabase.from(table)
            .update({ admin_reviewed_at: new Date().toISOString(), admin_reviewed_by: session.email })
            .eq('id', id)
            .eq('created_at', body.created_at)
            .is('admin_reviewed_at', null)
            .select()
            .maybeSingle();
    }

    if (resource === 'availability') {
        if (body.status !== 'resolved' || !body.updated_at) throw new Error('INVALID_REQUEST');
        // Do not acknowledge a newer declaration submitted while the admin was reading.
        return supabase.from(table)
            .update({ status: 'resolved', resolved_at: new Date().toISOString() })
            .eq('id', id).eq('category', 'availability')
            .eq('updated_at', body.updated_at).select().maybeSingle();
    }

    if (resource === 'support') {
        let status = ['pending', 'resolved'].includes(body.status) ? body.status : null;
        if (!status) throw new Error('INVALID_STATUS');
        const current = await supabase.from(table).select('*').eq('id', id).maybeSingle();
        if (current.error) return current;
        if (!isSupportTicket(current.data)) throw new Error('INVALID_REQUEST');

        if(session.app_role==='secretary'&&current.data.metadata?.kind==='contract_refund_review')throw new Error('FORBIDDEN');
        const responseIncluded = Object.prototype.hasOwnProperty.call(body, 'admin_response');
        const adminResponse = responseIncluded ? clean(body.admin_response, 4000) : clean(current.data.admin_response, 4000);
        if (responseIncluded && adminResponse) status = 'resolved';
        if (status === 'resolved' && !adminResponse) throw new Error('SUPPORT_RESPONSE_REQUIRED');
        const refundMetadata = await contractRefundEvidence(current.data, { ...body, status });
        const responseChanged = responseIncluded && adminResponse && adminResponse !== clean(current.data.admin_response, 4000);
        const now = new Date().toISOString();
        const update = {
            status,
            resolved_at: status === 'resolved' ? now : null,
            updated_at: now
        };
        if (refundMetadata) update.metadata = refundMetadata;
        if (responseIncluded) {
            update.admin_response = adminResponse || null;
            update.responded_at = adminResponse ? now : null;
            update.responded_by = adminResponse ? session.email : null;
            if (responseChanged) update.response_email_sent_at = null;
        }

        let updateQuery = supabase
            .from(table)
            .update(update)
            .eq('id', id);
        // Refund metadata must retain a Vue acknowledgement recorded while
        // the administrator was reviewing this request, and vice versa.
        if (refundMetadata) updateQuery = matchSnapshot(updateQuery, current.data);
        const result = await updateQuery
            .select()
            .maybeSingle();
        if (!result.error && !result.data) throw new Error('SUPPORT_REQUEST_CHANGED');
        if (result.error || !responseChanged) return result;

        const emailSent = await notifyReply(result.data, adminResponse).then(() => true).catch((error) => {
            console.error('admin support reply email:', error.message);
            return false;
        });
        if (emailSent) {
            const sentAt = new Date().toISOString();
            await supabase.from(table).update({ response_email_sent_at: sentAt }).eq('id', id);
            result.data.response_email_sent_at = sentAt;
        }
        return { ...result, emailSent };
    }

    if (resource === 'reviews') {
        const status = ['pending', 'published', 'rejected'].includes(body.status) ? body.status : null;
        if (!status) throw new Error('INVALID_STATUS');
        return supabase
            .from(table)
            .update({ status })
            .eq('id', id)
            .select()
            .maybeSingle();
    }

    if (resource === 'contact') {
        const status = ['nouveau', 'en_cours', 'resolu'].includes(body.status) ? body.status : null;
        if (!status) throw new Error('INVALID_STATUS');
        const result = await supabase
            .from(table)
            .update({ status, updated_at: new Date().toISOString() })
            .eq('id', id)
            .select()
            .maybeSingle();

        if (!result.error || !String(result.error.message || '').toLowerCase().includes('updated_at')) {
            return result;
        }

        return supabase
            .from(table)
            .update({ status })
            .eq('id', id)
            .select()
            .maybeSingle();
    }

    if (resource === 'code') {
        const status = ['pending', 'active', 'suspended', 'expired'].includes(body.status) ? body.status : null;
        if (!status) throw new Error('INVALID_STATUS');
        if (status === 'active' && body.external_account_confirmed !== true) throw new Error('EXTERNAL_ACCOUNT_NOT_CONFIRMED');
        const update = {
            status,
            updated_at: new Date().toISOString()
        };
        if (status === 'active') {
            const current = await supabase.from(table).select('*').eq('id', id).maybeSingle();
            if (current.error) return current;
            if (!current.data) throw new Error('INVALID_REQUEST');
            const accessWindow = await resolveCodeAccessWindow(supabase, current.data);
            if (new Date(accessWindow.expiresAt).getTime() <= Date.now()) throw new Error('CODE_ACCESS_PERIOD_ENDED');
            update.activated_at = new Date().toISOString();
            update.activated_by = session.email;
            update.expires_at = accessWindow.expiresAt;
            if (!current.data.source_notification_id && accessWindow.sourceNotificationId) {
                update.source_notification_id = accessWindow.sourceNotificationId;
            }
        }
        return supabase
            .from(table)
            .update(update)
            .eq('id', id)
            .select()
            .maybeSingle();
    }

    throw new Error('INVALID_RESOURCE');
}

async function deleteRow(supabase, resource, id) {
    const table = tableFor(resource);
    if (!table || !id || resource === 'code') throw new Error('INVALID_REQUEST');
    if (resource === 'support') {
        const current = await supabase.from(table).select('id,category,source_reference,metadata').eq('id', id).maybeSingle();
        if (current.error) return current;
        if (!isSupportTicket(current.data)) throw new Error('INVALID_REQUEST');
    }
    return supabase.from(table).delete().eq('id', id);
}

function createHandler(dependencies = {}) {
return async (event) => {
    const options = handleOptions(event);
    if (options) return options;

    try {
        const { session, supabase } = await requireAdmin(event, dependencies);
        const params = event.queryStringParameters || {};
        const resource = clean(params.resource, 30);
        const accessBody = event.httpMethod==='POST' ? parseJsonBody(event) : null;
        require('./_lib/staff-access').assertPageDataAccess(session,resource,event.httpMethod,accessBody?.action);
        if(session.app_role==='secretary'&&accessBody&&Object.keys(accessBody).some(key=>!['action','id','status','admin_response','updated_at'].includes(key)))throw new Error('FORBIDDEN');

        if (event.httpMethod === 'GET') {
            if (resource === 'code-count') {
                return response(200, { ok: true, count: await countCodeRequests(supabase) });
            }
            const { data, error } = await listRows(supabase, resource);
            if (error) throw error;
            const items = resource === 'contact' ? await contactRowsWithPartnerEmail(supabase, data || []) : data || [];
            return response(200, { ok: true, items,
                ...(resource === 'support' ? { unseen_count: countUnseenSupport(data) } : {}) });
        }

        if (event.httpMethod === 'POST') {
            const body = parseJsonBody(event);
            if (!body) return response(400, { ok: false, error: 'INVALID_BODY' });
            const action = clean(body.action, 30);
            const id = clean(body.id, 80);

            if (resource === 'contact' && action === 'partner_pause') {
                if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) || typeof body.paused !== 'boolean') {
                    return response(400, { ok: false, error: 'INVALID_REQUEST' });
                }
                const { data, error } = await supabase.rpc('set_partner_lead_email_pause', { p_contact_id: id, p_paused: body.paused });
                if (partnerEmailStorageMissing(error)) return response(409, { ok: false, error: 'PARTNER_EMAILS_NOT_READY' });
                if (error) throw error;
                if (data !== true) return response(404, { ok: false, error: 'PARTNER_REQUEST_NOT_FOUND' });
                return response(200, { ok: true });
            }

            if (resource === 'support' && action === 'mark_seen') {
                const { data, error } = await markSupportSeen(supabase, id, body, session);
                if (error) throw error;
                let unseenCount = null;
                try {
                    const listing = await listRows(supabase, 'support');
                    if (listing.error) throw listing.error;
                    unseenCount = countUnseenSupport(listing.data);
                } catch {
                    // Vue is already saved. A secondary count failure must not
                    // tell the administrator that the acknowledgement failed.
                    console.error('admin support unseen count unavailable');
                }
                return response(200, { ok: true, item: data, unseen_count: unseenCount });
            }

            if (action === 'update') {
                const { data, error, emailSent } = await updateRow(supabase, resource, id, body, session, dependencies.notifyReply);
                if (error) throw error;
                return response(200, { ok: true, item: data || null, email_sent: Boolean(emailSent) });
            }

            if (resource === 'code' && action === 'activate_manual') {
                const email = normalizeEmail(body.email);
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return response(400, { ok: false, error: 'INVALID_EMAIL' });
                if (body.payment_confirmed !== true || body.external_account_confirmed !== true) {
                    return response(400, { ok: false, error: 'MANUAL_CONFIRMATIONS_REQUIRED' });
                }
                const now = new Date().toISOString();
                const accessWindow = await resolveCodeAccessWindow(supabase, {
                    student_email: email,
                    student_name: clean(body.student_name, 180),
                    source_pack: clean(body.pack, 120),
                    amount_paid: Math.max(0, Number(body.amount_paid || 0)) || null,
                    payment_verified_at: now,
                    created_at: now
                }, now);
                if (new Date(accessWindow.expiresAt).getTime() <= Date.now()) {
                    return response(400, { ok: false, error: 'CODE_ACCESS_PERIOD_ENDED' });
                }
                const payload = {
                    student_email: email,
                    student_name: clean(body.student_name, 180) || accessWindow.studentName,
                    status: 'active',
                    source: 'manual_cash',
                    source_notification_id: accessWindow.sourceNotificationId,
                    source_pack: clean(body.pack, 120) || accessWindow.sourcePack || 'Activation au bureau',
                    amount_paid: Math.max(0, Number(body.amount_paid || 0)) || accessWindow.amountPaid,
                    payment_verified_at: accessWindow.enrollmentAt,
                    activated_at: now,
                    expires_at: accessWindow.expiresAt,
                    activated_by: session.email,
                    updated_at: now
                };
                const result = await supabase.from('student_code_access')
                    .upsert(payload, { onConflict: 'student_email' })
                    .select()
                    .single();
                if (result.error) throw result.error;
                return response(201, { ok: true, item: result.data });
            }

            if (action === 'delete') {
                const { error } = await deleteRow(supabase, resource, id);
                if (error) throw error;
                return response(200, { ok: true });
            }

            return response(400, { ok: false, error: 'INVALID_ACTION' });
        }

        return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const invalid = ['INVALID_REQUEST', 'INVALID_STATUS', 'INVALID_ENROLLMENT_DATE', 'EXTERNAL_ACCOUNT_NOT_CONFIRMED', 'CODE_ACCESS_PERIOD_ENDED', 'SUPPORT_RESPONSE_REQUIRED', 'REFUND_OUTCOME_REQUIRED', 'REFUND_REASON_REQUIRED', 'REFUND_EVIDENCE_REQUIRED', 'REFUND_NOT_VERIFIED', 'REFUND_VERIFICATION_UNAVAILABLE'].includes(error.message);
        const conflict = error.message === 'SUPPORT_REQUEST_CHANGED';
        const status = authErrors.includes(error.message) ? 401 : conflict ? 409 : invalid ? 400 : 500;
        console.error('admin-page-data:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED'
            : conflict ? 'SUPPORT_REQUEST_CHANGED' : 'ADMIN_PAGE_DATA_FAILED' });
    }
};
}

exports.handler = createHandler();
exports._test = { contractRefundEvidence, createHandler, listRows, updateRow, deleteRow };

const { getSupabaseAdmin, getBearerToken, verifySession, assertSessionActive, getEnv } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { approvalToken } = require('./_lib/express-approval');
const { clean, escapeHtml } = require('./_lib/student-requests');
const { sendResendEmail } = require('./_lib/exam-email');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { message: 'Methode non autorisee.' });
    try {
        const db = getSupabaseAdmin();
        const session = verifySession(getBearerToken(event), ['admin']);
        await assertSessionActive(session, db);
        const b = parseJsonBody(event) || {};
        if (!['approved', 'rejected', 'resend'].includes(b.decision)) return response(400, { message: 'Decision invalide.' });
        const found = await db.from('support_tickets').select('*').eq('id', b.id).maybeSingle();
        if (found.error) throw found.error;
        let ticket = found.data;
        if (ticket?.metadata?.kind !== 'express_request') return response(404, { message: 'Demande introuvable.' });
        if (b.decision !== 'resend') {
            if (ticket.metadata.express_status !== 'pending') return response(409, { message: 'Cette demande a deja ete traitee.' });
            if (!clean(b.message)) return response(400, { message: 'Indiquez votre reponse au candidat.' });
            const approved = b.decision === 'approved';
            const start = /^\d{4}-\d{2}-\d{2}$/.test(b.startDate || '') ? Date.parse(`${b.startDate}T23:59:59+02:00`) : NaN;
            const exam = /^\d{4}-\d{2}-\d{2}$/.test(b.examDate || '') ? Date.parse(`${b.examDate}T23:59:59+02:00`) : NaN;
            if (approved && (!Number.isFinite(start) || start < Date.now() || !(exam >= start) || !clean(b.center)))
                return response(400, { message: 'Renseignez les dates futures confirmees et le centre d’examen.' });
            const now = new Date().toISOString();
            const metadata = { ...ticket.metadata, express_status: b.decision, approved_at: now, decided_by: session.email,
                start_date: approved ? b.startDate : null, exam_date: approved ? b.examDate : null, center: approved ? clean(b.center, 200) : null,
                expires_at: approved ? new Date(Math.min(Date.now() + 7 * 86400000, start)).toISOString() : null };
            const result = await db.from('support_tickets').update({ metadata, status: 'resolved', admin_response: clean(b.message), responded_at: now, updated_at: now })
                .eq('id', ticket.id).eq('metadata->>express_status', 'pending').select('*').maybeSingle();
            if (result.error) throw result.error;
            if (!result.data) return response(409, { message: 'Decision deja enregistree. Actualisez.' });
            ticket = result.data;
        }
        const m = ticket.metadata;
        if (!['approved', 'rejected'].includes(m.express_status)) return response(400, { message: 'Aucune decision a envoyer.' });
        const approved = m.express_status === 'approved';
        if (approved && Date.parse(m.expires_at) <= Date.now()) return response(409, { message: 'Le lien a expire. Revoir le calendrier avec le candidat.' });
        const base = String(getEnv('URL', ['SITE_URL']) || 'https://autoecolebreteuil.com').replace(/\/$/, '');
        const query = new URLSearchParams({ pack: m.pack_id, transmission: m.pack_id.includes('-auto-') ? 'auto' : 'manual', expressRequest: String(ticket.id), expressToken: approved ? approvalToken(ticket) : '' });
        const link = `${base}/inscription.html?${query}`;
        const existingLink = `${base}/espace-eleve.html?${query}#mon-parcours-profile`;
        let emailSent = false;
        try {
            await sendResendEmail({ to: ticket.user_email, subject: `Auto-Ecole Breteuil - Demande Express ${approved ? 'acceptee' : 'non retenue'}`,
                html: `<p>Bonjour ${escapeHtml(ticket.user_name)},</p><p style="white-space:pre-wrap">${escapeHtml(ticket.admin_response)}</p>${approved ? `<p>Debut : ${escapeHtml(m.start_date)}. Examen : ${escapeHtml(m.exam_date)}. Centre : ${escapeHtml(m.center)}.</p><p>Nouvel eleve : <a href="${escapeHtml(link)}">Finaliser mon inscription et payer mon pack</a>.</p><p>Deja eleve : <a href="${escapeHtml(existingLink)}">Me connecter et payer dans mon espace eleve</a>.</p><p>Liens personnels valables jusqu’au ${escapeHtml(new Date(m.expires_at).toLocaleString('fr-FR', { timeZone:'Europe/Paris' }))}. Utilisez cette meme adresse e-mail. Pour une nouvelle inscription, les identifiants sont actives apres paiement confirme.</p>` : '<p>Aucun paiement n’est demande.</p>'}` });
            emailSent = true;
        } catch (error) { console.error('express decision email:', error.message); }
        return response(200, { ok: true, emailSent });
    } catch (error) {
        console.error('admin-express-decision:', error.message);
        return response(403, { message: 'Action impossible. Verifiez votre session administrateur puis reessayez.' });
    }
};

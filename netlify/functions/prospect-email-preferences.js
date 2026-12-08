const { getSupabaseAdmin } = require('./_lib/auth');

function page(message, form = '') {
    return '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Préférences email — Auto-École Breteuil</title><body style="font:16px/1.6 Arial,sans-serif;background:#f5f5f7;color:#1a1a2e;padding:24px"><main style="max-width:540px;padding:28px;margin:40px auto;background:#fff;border-radius:20px"><h1 style="font-size:25px">Tes préférences email</h1><p>' + message + '</p>' + form + '<p>L’équipe de l’Auto-École Breteuil</p></main></body></html>';
}
const html = body => ({ statusCode: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' }, body });
function createHandler({ getDb = getSupabaseAdmin } = {}) {
    return async event => {
        if (!['GET', 'POST'].includes(event.httpMethod)) return { statusCode: 405, body: 'Method not allowed' };
        const token = String(event.queryStringParameters?.token || '');
        const offer = event.queryStringParameters?.scope === 'offre';
        const partner = event.queryStringParameters?.scope === 'partenaire';
        const codeCustomer = event.queryStringParameters?.scope === 'client-code';
        if (!/^[a-f0-9]{32}$/.test(token)) return html(page('Ce lien est invalide. Tu peux contacter l’équipe au 04 91 53 36 98.'));
        if (event.httpMethod === 'GET') return html(page(codeCustomer
            ? 'Tu peux arrêter les offres de conduite envoyées chaque semaine pendant ta préparation du code.' : partner
            ? 'Tu peux arrêter les relances par e-mail sur les packs permis après ta demande.' : offer
            ? 'Tu peux arrêter les offres de packs permis envoyées par e-mail.'
            : 'Tu peux arrêter les emails de conseils envoyés après une demande de contact. Cela ne change pas ta demande de rappel ni tes messages de suivi de formation.',
            '<form method="post"><button type="submit" style="border:0;border-radius:24px;padding:14px 22px;background:#f00078;color:white;font-weight:bold;cursor:pointer">'
            + (partner ? 'Arrêter les relances' : offer || codeCustomer ? 'Ne plus recevoir ces offres' : 'Ne plus recevoir ces conseils') + '</button></form>'));
        try {
            const procedure = codeCustomer ? 'unsubscribe_code_customer_offer'
                : partner ? 'unsubscribe_partner_lead_email' : offer ? 'unsubscribe_prospect_offer' : 'unsubscribe_prospect_followup';
            const { error } = await getDb().rpc(procedure, { p_token: token }).abortSignal(AbortSignal.timeout(5000));
            if (error) throw error;
            // Same response for every opaque token; never expose whether an email exists.
            return html(page(codeCustomer ? 'Ton désabonnement des offres hebdomadaires de conduite est enregistré.'
                : partner ? 'Ton choix est enregistré. Tu ne recevras plus de relances pour cette demande.' : offer
                ? 'Ton désabonnement des offres de packs permis est enregistré.'
                : 'C’est enregistré : tu ne recevras plus ces emails de conseils. Ton éventuelle demande de rappel reste prise en compte.'));
        } catch (_) { return { ...html(page('L’enregistrement est momentanément indisponible. Réessaie ou contacte l’équipe au 04 91 53 36 98.')), statusCode: 503 }; }
    };
}
exports.handler = createHandler();
exports._test = { createHandler };

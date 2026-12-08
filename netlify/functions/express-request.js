const { randomUUID } = require('crypto');
const { getSupabaseAdmin } = require('./_lib/auth');
const { getPackDefinition, isExpressPack, isExpressEligible } = require('./_lib/catalog');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { clean, createStudentRequest } = require('./_lib/student-requests');

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { message: 'Methode non autorisee.' });
    if (!(await consumeRateLimit(event, { scope: 'express-request', limit: 5, windowMs: 3600000 })).allowed)
        return response(429, { message: 'Trop de demandes. Reessayez plus tard ou appelez l’agence.' });
    const b = parseJsonBody(event) || {};
    const email = clean(b.email, 254).toLowerCase();
    const pack = isExpressPack(b.packId) && getPackDefinition(b.packId);
    const fields = ['prenom', 'nom', 'telephone', 'departure', 'dates', 'experience', 'examWish'];
    if (!pack || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || fields.some(k => !clean(b[k]))
        || !isExpressEligible({ date_nais: b.birthdate, code_obtained: b.codeObtained === true }) || b.consent !== true)
        return response(400, { message: 'Completez vos coordonnees, vos disponibilites et les confirmations (18 ans et code obtenu).' });
    try {
        const details = fields.map(k => `${({ prenom:'Prenom', nom:'Nom', telephone:'Telephone', departure:'Ville', dates:'Disponibilites', experience:'Experience', examWish:'Examen souhaite' })[k]} : ${clean(b[k], 1000)}`).join('\n')
            + `\nDate de naissance : ${clean(b.birthdate, 20)}\nCode de la route obtenu : oui`;
        const result = await createStudentRequest({
            supabase: getSupabaseAdmin(), session: { email }, userName: clean(`${b.prenom} ${b.nom}`, 200), category: 'exam',
            subject: `Permis Express - ${pack.hours} cours - ${pack.transmissions[0]}`,
            message: `${details}\nTarif : ${pack.amounts[0] / 100} EUR\nAucun paiement ni compte cree. Recontacter le candidat avant decision.`,
            metadata: { kind: 'express_request', express_status: 'pending', pack_id: b.packId, consent_at: new Date().toISOString() },
            sourceReference: `express:${randomUUID()}`
        });
        return response(201, { ok: true, reference: result.ticket.id });
    } catch (error) {
        console.error('express-request:', error.message);
        return response(503, { message: 'Demande non enregistree. Reessayez ou contactez l’agence.' });
    }
};

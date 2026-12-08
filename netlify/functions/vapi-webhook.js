const { getEnv, safeEqualText } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const {
    TARIF_PACK_PRICES_CENTS,
    PACK_PRICES_CENTS,
    getHourlyPriceCents
} = require('./_lib/catalog');
const {
    BUSINESS,
    KNOWLEDGE_UPDATED_AT,
    RECOMMENDATION_GUIDE,
    selectEssentials
} = require('./_lib/emma-knowledge');
const { handleStudentTool } = require('./_lib/vapi-student-tools');
const { fetchPublicKnowledge } = require('./_lib/emma-live-sources');
const { sendEscalation, replayInterruptedEscalations } = require('./_lib/emma-escalation');

function text(value, maxLength) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, maxLength);
}

function getHeader(headers, name) {
    const lowerName = name.toLowerCase();
    return Object.entries(headers || {}).find(([key]) => key.toLowerCase() === lowerName)?.[1] || '';
}

function getToolCalls(message) {
    if (Array.isArray(message?.toolCallList)) return message.toolCallList;
    if (!Array.isArray(message?.toolWithToolCallList)) return [];
    return message.toolWithToolCallList.map((entry) => entry.toolCall || entry).filter(Boolean);
}

function getToolName(call) {
    return call?.name || call?.function?.name || call?.tool?.name || '';
}

function getToolArguments(call) {
    const raw = call?.arguments || call?.parameters || call?.function?.arguments || call?.function?.parameters || {};
    if (typeof raw === 'string') {
        try {
            return JSON.parse(raw);
        } catch (error) {
            return {};
        }
    }
    return raw && typeof raw === 'object' ? raw : {};
}

function pricesInEuros(priceMap) {
    return Object.fromEntries(
        Object.entries(priceMap || {}).map(([hours, cents]) => [hours, Number(cents) / 100])
    );
}

function selectedPricesInEuros(priceMap, hoursList) {
    return Object.fromEntries(
        hoursList
            .filter((hours) => priceMap?.[hours])
            .map((hours) => [hours, Number(priceMap[hours]) / 100])
    );
}

function publicPricing() {
    return {
        source: 'catalogue serveur utilise pour la validation des paiements',
        manual: {
            chill: pricesInEuros(TARIF_PACK_PRICES_CENTS.chill),
            premium: pricesInEuros(TARIF_PACK_PRICES_CENTS.premium),
            accelere: pricesInEuros(TARIF_PACK_PRICES_CENTS.accelere),
            lesson: getHourlyPriceCents('manual') / 100
        },
        automatic: {
            chill: pricesInEuros(TARIF_PACK_PRICES_CENTS['chill-auto']),
            premium: pricesInEuros(TARIF_PACK_PRICES_CENTS['premium-auto']),
            accelere: pricesInEuros(TARIF_PACK_PRICES_CENTS['accelere-auto']),
            lesson: getHourlyPriceCents('auto') / 100
        },
        accompaniedDriving: {
            manual: selectedPricesInEuros(TARIF_PACK_PRICES_CENTS.aac, [20]),
            automatic: selectedPricesInEuros(TARIF_PACK_PRICES_CENTS['aac-auto'], [13])
        },
        supervisedDriving: {
            manual: selectedPricesInEuros(TARIF_PACK_PRICES_CENTS.supervisee, [20]),
            automatic: selectedPricesInEuros(TARIF_PACK_PRICES_CENTS['supervisee-auto'], [13])
        },
        code: {
            onlineAccess: PACK_PRICES_CENTS.code / 100
        },
        youngPermitAm: PACK_PRICES_CENTS.am / 100,
        options: {
            priorOrEducationalAppointment: PACK_PRICES_CENTS['carte-rdv'] / 100,
            practicalExamSupportManual: PACK_PRICES_CENTS['carte-accompagnement-manual'] / 100,
            practicalExamSupportAutomatic: PACK_PRICES_CENTS['carte-accompagnement-auto'] / 100
        }
    };
}

async function businessInfo(args) {
    const topic = text(args.topic || args.sujet || '', 100).toLowerCase();
    const liveSources = await fetchPublicKnowledge(topic);
    const pricing = publicPricing();
    const publicTariffsChecked = liveSources.documents.some((document) => /\/tarifs(?:\.html)?$/.test(document.url));
    pricing.freshness = {
        source: 'catalogue de cette version du serveur, utilise pour valider les paiements',
        publicWebsiteChecked: publicTariffsChecked,
        publicSourceStatus: liveSources.status,
        guidance: publicTariffsChecked
            ? 'Prix du catalogue serveur prioritaires sur les prix promotionnels ou anciens montants figurant dans le texte des pages. Si une page differe, signaler que l equipe doit confirmer le prix applicable.'
            : 'La page tarifs n a pas ete consultee avec succes pour cette demande. Ces montants sont ceux du catalogue deploye, pas des tarifs reverifies sur le site aujourd hui. Le preciser si un prix est demande; appeler get_business_info avec le sujet tarifs si utile et ne pas garantir une promotion ni les services manquants.'
    };
    return {
        ok: true,
        answerStatus: liveSources.status === 'fresh' ? 'verified_public_sources' : 'limited_public_sources',
        knowledgeUpdatedAt: KNOWLEDGE_UPDATED_AT,
        knowledgeUpdatedAtMeaning: 'Version des regles de conseil, pas date de verification du site. Voir liveSources.retrievedAt et le statut de chaque document.',
        business: BUSINESS,
        topic,
        pricing,
        liveSources,
        essentials: {
            address: BUSINESS.address,
            phone: BUSINESS.phone,
            email: BUSINESS.email,
            ...selectEssentials(topic)
        },
        recommendationGuide: RECOMMENDATION_GUIDE
    };
}

function failedToolResult(name) {
    const actionMessages = {
        identifier_eleve: 'La recherche du dossier est indisponible. Ce resultat ne signifie pas que l eleve est absent de la base. Ne pas modifier ses coordonnees au hasard. Proposer une demande de rappel avec son accord.',
        verifier_code: 'La verification du code est indisponible. Ne pas annoncer que le code est incorrect ni que l identite est validee; ne pas acceder au dossier.',
        consulter_solde_et_planning: 'La consultation du solde et du planning est indisponible. Ne pas inventer de solde ou de cours.',
        rechercher_creneaux: 'La recherche de disponibilites est indisponible. Ne pas annoncer qu il n existe aucun creneau.',
        reserver_cours: 'Le resultat de la reservation est inconnu. Ne pas confirmer ni annoncer un refus certain. Verifier le planning authentifie avant une nouvelle tentative et reutiliser la meme demande idempotente; sinon faire verifier par l equipe.',
        deplacer_cours: 'Le resultat du deplacement est inconnu. Ne pas confirmer une modification, une annulation ou une perte de cours. Verifier le planning authentifie avant de recommencer; sinon faire verifier par l equipe.',
        annuler_cours: 'Le resultat de l annulation est inconnu. Ne pas confirmer l annulation ou une restitution de credit. Verifier le planning authentifie avant de recommencer; sinon faire verifier par l equipe.',
        collect_lead: 'L envoi du recapitulatif et son enregistrement ne sont pas confirmes. Ne dis pas que la gerante est prevenue. Donne le contact du bureau.',
        get_business_info: 'Les informations publiques ne peuvent pas etre verifiees pour le moment. Ne pas inventer de tarifs, horaires, conditions ou services actuels.'
    };
    return {
        ok: false,
        error: 'TOOL_FAILED',
        action: name,
        outcome: ['reserver_cours', 'deplacer_cours', 'annuler_cours', 'collect_lead'].includes(name) ? 'unknown' : 'unavailable',
        message: actionMessages[name] || 'Cet outil est indisponible. Ne pas annoncer que l action a ete realisee; expliquer la limite et proposer une aide adaptee.'
    };
}

function toolResult(toolCallId, name, result) {
    return {
        toolCallId,
        name,
        result: typeof result === 'string' ? result : JSON.stringify(result)
    };
}

async function handleToolCalls(message, event) {
    const results = [];
    for (const call of getToolCalls(message)) {
        const id = call.id || call.toolCallId;
        const name = getToolName(call);
        const args = getToolArguments(call);
        try {
            if (name === 'collect_lead') {
                results.push(toolResult(id, name, await sendEscalation(args, message)));
            } else if (name === 'get_business_info') {
                results.push(toolResult(id, name, await businessInfo(args)));
            } else {
                const studentResult = await handleStudentTool(name, args, message, event);
                results.push(toolResult(id, name, studentResult || { ok: false, error: `UNKNOWN_TOOL:${name}` }));
            }
        } catch (error) {
            console.error('vapi-webhook tool error:', error.message);
            results.push(toolResult(id, name, failedToolResult(name)));
        }
    }
    return response(200, { results });
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    const secret = getEnv('VAPI_WEBHOOK_SECRET');
    if (!secret) return response(503, { ok: false, error: 'VAPI_WEBHOOK_NOT_CONFIGURED' });
    {
        const receivedHeader = getHeader(event.headers, 'x-vapi-secret');
        const authorization = getHeader(event.headers, 'authorization');
        const bearerMatch = /^Bearer\s+(.+)$/i.exec(String(authorization || '').trim());
        const receivedBearer = bearerMatch ? bearerMatch[1].trim() : '';
        if (!safeEqualText(receivedHeader, secret) && !safeEqualText(receivedBearer, secret)) {
            return response(401, { ok: false, error: 'INVALID_VAPI_SECRET' });
        }
    }

    const body = parseJsonBody(event);
    if (!body?.message && body?.topic) {
        return response(200, await businessInfo(body));
    }
    if (!body?.message) return response(400, { ok: false, error: 'INVALID_BODY' });

    if (body.message.type === 'tool-calls') {
        return handleToolCalls(body.message, event);
    }

    if (body.message.type === 'end-of-call-report') {
        try {
            const replayed = await replayInterruptedEscalations(body.message);
            console.info('Vapi end-of-call-report:', body.message.call?.id || 'unknown-call',
                'consented handoff attempts:', replayed.attempted, 'provider accepted:', replayed.accepted);
        } catch (error) {
            console.error('Vapi end-of-call-report handoff unavailable:', error?.message || 'unknown');
        }
    }

    return response(200, { ok: true });
};

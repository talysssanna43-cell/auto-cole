const DEFAULT_SITE_URL = 'https://autoecolebreteuil.com';

function env(name, fallback = '') {
    return process.env[name] || fallback;
}

function publicFunctionUrl(path) {
    const siteUrl = env('URL', DEFAULT_SITE_URL).replace(/\/$/, '');
    return `${siteUrl}/.netlify/functions/${path}`;
}

function buildFirstMessage() {
    const agentName = env('VAPI_AGENT_NAME', 'Emma');
    return `Bonjour, vous etes bien chez Auto-Ecole Breteuil. Je suis ${agentName}, l'assistante de l'equipe. Personne n'a pu repondre immediatement. Comment puis-je vous aider ?`;
}

const { buildSystemPrompt } = require("./emma-system-prompt");

function buildAssistantConfig() {
    const webhookUrl = env('VAPI_WEBHOOK_URL', publicFunctionUrl('vapi-webhook'));
    const humanTransferNumber = env('VAPI_TRANSFER_PHONE_E164');
    const tools = [
        {
            type: 'function',
            function: {
                name: 'get_business_info',
                description: "Recupere les informations officielles de l'auto-ecole pour repondre aux questions courantes.",
                parameters: {
                    type: 'object',
                    properties: {
                        topic: {
                            type: 'string',
                            description: 'Sujet demande: horaires, tarifs, cours a l unite, contenu des packs, code, inscription, permis manuel, permis automatique, accelere, financement, documents, annulation ou adresse.'
                        }
                    }
                }
            },
            server: { url: webhookUrl }
        },
        {
            type: 'function',
            function: {
                name: 'collect_lead',
                description: "Transmet par email a la gerante une demande non resolue detaillee, et l'enregistre dans l'administration. Recueillir l'accord et les precisions utiles avant l'appel. Utiliser le meme requestId pour retenter la meme demande. Le serveur recupere les coordonnees officielles avec identityToken/sessionToken; sans dossier, indique l'identite declaree. Verifier separement emailStatus et requestStored: ne jamais annoncer un email envoye avant acceptation du fournisseur.",
                parameters: {
                    type: 'object',
                    properties: {
                        prenom: { type: 'string' },
                        nom: { type: 'string' },
                        nomComplet: { type: 'string' },
                        telephone: { type: 'string', description: "Numero de contact confirme par l'appelant, utile meme si dossier inconnu." },
                        email: { type: 'string', description: "Adresse de reponse declaree par l'appelant; ne pas la deviner. Les coordonnees officielles du dossier sont ajoutees par le serveur si accessible." },
                        identityToken: { type: 'string', description: "Jeton de reconnaissance de cet appel, seulement si aucun sessionToken n'est disponible." },
                        sessionToken: { type: 'string', description: 'Jeton de consultation ou de verification de cet appel.' },
                        requestId: { type: 'string', description: 'Identifiant court stable du besoin dans cet appel, ex demande-1. Conserver exactement le meme identifiant lors de toute nouvelle tentative.' },
                        consentementTransmission: { type: 'boolean', description: 'True apres accord pour transmettre la demande detaillee a la gerante.' },
                        sujet: {
                            type: 'string',
                            enum: ['inscription', 'tarifs', 'planning', 'cpf', 'reclamation', 'autre']
                        },
                        motif: { type: 'string', description: "Pourquoi la personne a appele, precisement. Ne pas ecrire seulement rappeler l'eleve." },
                        resultatSouhaite: { type: 'string', description: "Action ou reponse exacte attendue de la gerante, sans promettre qu'elle sera acceptee." },
                        raisonBlocage: { type: 'string', description: "Pourquoi Emma n'a pas pu aboutir: panne, aucun creneau compatible, verification impossible, decision humaine, etc. Distinguer fait et hypothese." },
                        detailsDemande: {
                            type: 'object',
                            properties: Object.fromEntries(['dates', 'horaires', 'moniteur', 'coursConcerne', 'disponibilites', 'contraintes', 'referencePaiementOuDocument'].map(key => [key, {type: 'string'}])),
                            additionalProperties: false,
                            description: "Elements concrets obtenus du correspondant: dates completes, cours concerne, horaires acceptables, moniteur et reference utile. Aucun code, mot de passe, donnee bancaire ou date de naissance."
                        },
                        actionsTentees: { type: 'array', items: {type: 'object', properties: {action: {type: 'string'}, resultat: {type: 'string'}}, required: ['action', 'resultat'], additionalProperties: false}, description: "Ce qui a reellement ete tente et son resultat, y compris les actions reussies. Pas de jeton ni copie brute des outils." },
                        informationsManquantes: {type: 'array', items: {type: 'string'}, description: "Ce qui reste a confirmer; ne pas inventer pour completer."},
                        urgence: {type: 'string', enum: ['non_precisee', 'normale', 'urgente']},
                        motifUrgence: {type: 'string', description: "Motif et echeance fournis par l'appelant uniquement."},
                        canalReponse: {type: 'string', enum: ['email', 'telephone', 'aucun', 'non_precise'], description: "Preference exprimee. Privilegier une reponse email si souhaitee et adresse confirmee; ne pas imposer un rappel."},
                        creneauRappel: { type: 'string' }
                    },
                    required: ['requestId', 'consentementTransmission', 'motif', 'resultatSouhaite', 'raisonBlocage'],
                    additionalProperties: false
                }
            },
            server: { url: webhookUrl },
            messages: [
                { type: 'request-start', content: 'Je prepare votre transmission, un instant.' }
            ]
        },
        {
            type: 'function',
            function: {
                name: 'identifier_eleve',
                description: "Recherche le numero de telephone dans la base, sans envoyer de code. Sans telephone fourni, utilise le numero appelant disponible. Un dossier unique renvoie seulement identityToken; recueillir le nom/prenom declare puis verifier la date de naissance sans reveler le nom officiel. Numero inconnu: recueillir l'identite declaree et transmettre la demande. Numero partage: demander l'email exact. Lire ok et recoveryAction; une reconnaissance n'autorise aucune consultation du compte.",
                parameters: {
                    type: 'object',
                    properties: {
                        telephone: { type: 'string', description: "Numero enregistre confirme par l'eleve si necessaire. Omettre lors de la premiere recherche avec le numero appelant disponible. Ne pas utiliser le numero du standard ou le mobile de transfert a sa place." },
                        email: { type: 'string', description: "Email exact du compte pour departager un numero partage, uniquement si demande par l'outil. Ne jamais le deviner." }
                    }
                }
            },
            server: { url: webhookUrl },
            messages: [
                { type: 'request-start', content: 'Je recherche votre dossier, un instant.' },
                { type: 'request-failed', content: "La recherche est indisponible. Je peux transmettre les details de votre demande a la gerante." }
            ]
        },
        {
            type: 'function',
            function: {
                name: 'verifier_date_naissance',
                description: "Compare strictement la date de naissance dictee au dossier correspondant a identityToken, apres recueil du nom et prenom declares. Ne renvoie jamais la date attendue. En cas de succes, ouvre une session de consultation seulement: pas de reservation ni de modification avec ce jeton.",
                parameters: {
                    type: 'object',
                    properties: {
                        identityToken: { type: 'string', description: "Jeton secret renvoye par identifier_eleve pour cet appel. Ne jamais le prononcer." },
                        identityConfirmed: { type: 'boolean', description: "True seulement apres recueil du nom et prenom declares, sans proposer le nom officiel." },
                        dateNaissance: { type: 'string', description: "Date complete dictee par l'eleve, AAAA-MM-JJ ou JJ/MM/AAAA. Ne jamais proposer ou deviner la date." }
                    },
                    required: ['identityToken', 'identityConfirmed', 'dateNaissance'],
                    additionalProperties: false
                }
            },
            server: { url: webhookUrl }
        },
        {
            type: 'function',
            function: {
                name: 'demander_code_verification',
                description: "Envoie un code au contact deja enregistre pour autoriser une reservation ou si la verification de naissance n'est pas possible. Utiliser le jeton du dossier reconnu ou la session de consultation actuelle. Ne promettre un envoi qu'apres succes et annoncer le canal retourne.",
                parameters: {
                    type: 'object',
                    properties: {
                        identityToken: { type: 'string', description: "Jeton de reconnaissance renvoye par identifier_eleve si aucune session n'est encore ouverte." },
                        sessionToken: { type: 'string', description: "Jeton de consultation renvoye par verifier_date_naissance, si deja verifie." },
                        identityConfirmed: { type: 'boolean', description: "True uniquement apres recueil du nom et prenom declares." }
                    },
                    required: ['identityConfirmed'],
                    additionalProperties: false
                }
            },
            server: { url: webhookUrl }
        },
        {
            type: 'function',
            function: {
                name: 'verifier_code',
                description: "Verifie le code a six chiffres, ouvre un acces temporaire au dossier et renvoie le prenom et le nom officiels de la base dans officialIdentity.",
                parameters: {
                    type: 'object',
                    properties: {
                        challengeId: { type: 'string', description: 'Identifiant technique renvoye par demander_code_verification.' },
                        code: { type: 'string', description: "Code a six chiffres dicte par l'eleve." }
                    },
                    required: ['challengeId', 'code']
                }
            },
            server: { url: webhookUrl }
        },
        {
            type: 'function',
            function: {
                name: 'consulter_solde_et_planning',
                description: "Consulte le pack, le solde restant et les prochains cours de l'eleve authentifie.",
                parameters: {
                    type: 'object',
                    properties: {
                        sessionToken: { type: 'string', description: 'Jeton secret de consultation renvoye par verifier_date_naissance ou verifier_code. Ne jamais le prononcer.' }
                    },
                    required: ['sessionToken']
                }
            },
            server: { url: webhookUrl }
        },
        {
            type: 'function',
            function: {
                name: 'rechercher_creneaux',
                description: "Recherche des creneaux de conduite reels et compatibles pour l'eleve authentifie.",
                parameters: {
                    type: 'object',
                    properties: {
                        sessionToken: { type: 'string', description: 'Jeton secret de consultation renvoye par verifier_date_naissance ou verifier_code.' },
                        dateFrom: { type: 'string', description: 'Premiere date recherchee au format AAAA-MM-JJ.' },
                        days: { type: 'integer', minimum: 1, maximum: 31, description: 'Nombre de jours a parcourir.' },
                        timeFrom: { type: 'string', description: "Heure locale minimale de debut souhaitee, HH:MM, Europe/Paris. Exemple 17:00 pour apres 17h." },
                        timeTo: { type: 'string', description: "Heure locale maximale de fin souhaitee, HH:MM, Europe/Paris." },
                        instructor: { type: 'string', description: 'Prenom du moniteur demande, uniquement si eleve le precise.' }
                    },
                    required: ['sessionToken']
                }
            },
            server: { url: webhookUrl },
            messages: [{ type: 'request-start', content: 'Je consulte les creneaux disponibles, un instant.' }]
        },
        {
            type: 'function',
            function: {
                name: 'reserver_cours',
                description: "Reserve definitivement le creneau choisi et le comptabilise dans le pack. Exige une session issue de verifier_code, pas seulement de la date de naissance. Ne jamais appeler avant la confirmation orale explicite de l'eleve.",
                parameters: {
                    type: 'object',
                    properties: {
                        sessionToken: { type: 'string', description: 'Jeton technique secret renvoye par verifier_code.' },
                        startAt: { type: 'string', description: 'Debut ISO exact renvoye par rechercher_creneaux.' },
                        endAt: { type: 'string', description: 'Fin ISO exacte renvoyee par rechercher_creneaux.' },
                        instructor: { type: 'string', description: 'Prenom exact du moniteur renvoye par rechercher_creneaux.' },
                        confirmed: { type: 'boolean', description: "True seulement apres que l'eleve a confirme explicitement le jour, l'heure et le moniteur." }
                    },
                    required: ['sessionToken', 'startAt', 'endAt', 'instructor', 'confirmed']
                }
            },
            server: { url: webhookUrl },
            messages: [
                { type: 'request-start', content: 'Je finalise votre reservation.' },
                { type: 'request-failed', content: "La reservation n'a pas abouti. Je ne vous confirme aucun cours pour le moment." }
            ]
        },
        { type: 'endCall' }
    ];

    if (humanTransferNumber) {
        tools.push({
            type: 'transferCall',
            function: { name: 'transfer_to_human' },
            destinations: [
                {
                    type: 'number',
                    number: humanTransferNumber,
                    message: "Je vous mets en relation avec l'equipe. Merci de patienter."
                }
            ],
            messages: [
                { type: 'request-start', content: "Je vous transfere vers l'equipe. Merci de patienter." },
                { type: 'request-failed', content: "Je n'arrive pas a joindre l'equipe. Je peux prendre votre nom et votre telephone pour un rappel." }
            ]
        });
    }

    for (const tool of tools) {
        if (tool.type === 'function') {
            tool.async = false;
            tool.server.timeoutSeconds = 30;
        }
    }

    return {
        name: env('VAPI_AGENT_NAME', 'Emma'),
        firstMessage: buildFirstMessage(),
        firstMessageInterruptionsEnabled: true,
        transcriber: {
            provider: 'deepgram',
            language: 'fr'
        },
        voice: {
            provider: env('VAPI_VOICE_PROVIDER', '11labs'),
            voiceId: env('VAPI_VOICE_ID', '21m00Tcm4TlvDq8ikWAM')
        },
        model: {
            provider: 'openai',
            model: env('VAPI_MODEL', 'gpt-4.1-mini'),
            temperature: 0.2,
            maxTokens: 1400,
            messages: [
                {
                    role: 'system',
                    content: buildSystemPrompt()
                }
            ],
            tools
        },
        server: {
            url: webhookUrl,
            timeoutSeconds: 30
        },
        serverMessages: ['tool-calls', 'end-of-call-report']
    };
}

module.exports = {
    buildAssistantConfig,
    buildFirstMessage,
    buildSystemPrompt
};

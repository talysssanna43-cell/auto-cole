const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.VAPI_WEBHOOK_SECRET = 'test-secret';

const nodeFetchPath = require.resolve('node-fetch');
const originalFetch = require(nodeFetchPath);
const sourceFetches = [];
let sourceUnavailable = false;
require.cache[nodeFetchPath].exports = async (url, options) => {
    assert.equal(new URL(url).origin, 'https://autoecolebreteuil.com');
    assert.equal(options.method, 'GET');
    sourceFetches.push(url);
    if (sourceUnavailable) return new originalFetch.Response('Usage exceeded', { status: 503 });
    return new originalFetch.Response('<html><head><title>Informations publiques actuelles</title></head><body><main><h1>Auto-Ecole Breteuil</h1><p>Les horaires et services de cette page sont lus a nouveau pendant chaque demande. Nouveau renseignement public de test.</p></main></body></html>', { headers: { 'content-type': 'text/html' } });
};
test.beforeEach(() => { sourceFetches.length = 0; sourceUnavailable = false; });
test.after(() => { require.cache[nodeFetchPath].exports = originalFetch; });

const insertedRows = [];
const { handler } = require('../netlify/functions/vapi-webhook');
const { buildFirstMessage, buildSystemPrompt } = require('../scripts/vapi-assistant-config');
const escalation = require('../netlify/functions/_lib/emma-escalation');

require.cache[require.resolve('../netlify/functions/_lib/auth')].exports.getSupabaseAdmin = () => ({
    from(table) {
        assert.equal(table, 'contact_requests');
        return {
            insert(row) {
                insertedRows.push(row);
                return Promise.resolve({ error: null });
            }
        };
    }
});

function post(body, headers = { 'x-vapi-secret': 'test-secret' }) {
    return handler({
        httpMethod: 'POST',
        headers,
        body: JSON.stringify(body)
    });
}

test('rejects requests with an invalid Vapi secret', async () => {
    const result = await post({ message: { type: 'tool-calls', toolCallList: [] } }, { 'x-vapi-secret': 'wrong' });
    assert.equal(result.statusCode, 401);
});

test('accepts the bearer credential configured in Vapi', async () => {
    const result = await post(
        { message: { type: 'tool-calls', toolCallList: [] } },
        { authorization: 'Bearer test-secret' }
    );
    assert.equal(result.statusCode, 200);
});

test('returns business info for Vapi tool calls', async () => {
    const result = await post({
        message: {
            type: 'tool-calls',
            toolCallList: [
                {
                    id: 'call-1',
                    name: 'get_business_info',
                    arguments: { topic: 'tarifs' }
                }
            ]
        }
    });

    assert.equal(result.statusCode, 200);
    const body = JSON.parse(result.body);
    assert.equal(body.results[0].toolCallId, 'call-1');
    assert.match(body.results[0].result, /Auto-Ecole Breteuil/);
    const businessInfo = JSON.parse(body.results[0].result);
    assert.equal(businessInfo.pricing.manual.chill['20'], 799);
    assert.equal(businessInfo.pricing.manual.lesson, 50);
    assert.equal(businessInfo.pricing.automatic.lesson, 60);
    assert.match(businessInfo.essentials.youngPack, /permis AM pour la conduite d un quadricycle leger/i);
    assert.match(businessInfo.essentials.youngPack, /Pack Young/i);
    assert.doesNotMatch(businessInfo.essentials.youngPack, /350 euros/i);
    assert.equal(businessInfo.pricing.youngPermitAm, 350);
    assert.match(businessInfo.essentials.packFamilies, /Chill est la formule economique/i);
    assert.match(businessInfo.essentials.lessonMinimums, /Ne pas confondre minimum reglementaire en heures et pack commercial en cours/i);
    assert.ok(Array.isArray(businessInfo.recommendationGuide.discoveryQuestions));
    assert.match(businessInfo.recommendationGuide.routes.fewLessonsNewCustomer, /pack de 5 cours/i);
    assert.equal(businessInfo.liveSources.status, 'fresh');
    assert.ok(businessInfo.liveSources.retrievedAt);
    assert.equal(businessInfo.liveSources.documents[0].url, 'https://autoecolebreteuil.com/tarifs.html');
    assert.match(businessInfo.liveSources.documents[0].text, /Nouveau renseignement public de test/);
});

test('retrieves the current public financing page without duplicating a dated CPF rule', async () => {
    const result = await post({
        message: {
            type: 'tool-calls',
            toolCallList: [
                {
                    id: 'call-financing',
                    name: 'get_business_info',
                    arguments: { topic: 'financement CPF' }
                }
            ]
        }
    });

    const body = JSON.parse(result.body);
    const businessInfo = JSON.parse(body.results[0].result);
    assert.match(businessInfo.essentials.financing, /page financement actuelle/i);
    assert.doesNotMatch(businessInfo.essentials.financing, /20 fevrier 2026|900 euros/i);
    assert.ok(sourceFetches.includes('https://autoecolebreteuil.com/financement-permis.html'));
});

test('supports the direct request format used by the Vapi tool tester', async () => {
    const result = await handler({
        httpMethod: 'POST',
        headers: { 'x-vapi-secret': 'test-secret' },
        body: JSON.stringify({ topic: 'Pack Young et CPF' })
    });

    assert.equal(result.statusCode, 200);
    const businessInfo = JSON.parse(result.body);
    assert.equal(businessInfo.ok, true);
    assert.equal(businessInfo.pricing.youngPermitAm, 350);
    assert.match(businessInfo.essentials.financing, /page financement actuelle/i);
    assert.equal(businessInfo.liveSources.status, 'fresh');
});

test('reads public data on every request and reports an outage without claiming current prices', async () => {
    const contact = JSON.parse((await post({ topic: 'contact' })).body);
    assert.equal(contact.liveSources.status, 'fresh');
    assert.equal(contact.pricing.freshness.publicWebsiteChecked, false);
    await post({ topic: 'contact' });
    assert.equal(sourceFetches.length, 2);
    sourceUnavailable = true;
    const result = await post({ topic: 'tarifs' });
    const info = JSON.parse(result.body);
    assert.equal(info.liveSources.status, 'unavailable');
    assert.equal(info.liveSources.retrievedAt, null);
    assert.equal(info.pricing.freshness.publicWebsiteChecked, false);
    assert.match(info.pricing.freshness.guidance, /pas des tarifs reverifies sur le site aujourd hui/i);
    assert.equal(info.liveSources.failures[0].error, 'SOURCE_HTTP_503');
    assert.equal(info.answerStatus, 'limited_public_sources');
});

test('emails and stores an actionable request from collect_lead with consent', async (t) => {
    const auth = require('../netlify/functions/_lib/auth');
    const mailer = require('../netlify/functions/_lib/exam-email');
    const originalAdmin = auth.getSupabaseAdmin;
    const sent = [];
    t.after(() => { auth.getSupabaseAdmin = originalAdmin; });
    t.mock.method(mailer, 'sendResendEmail', async (payload) => { sent.push(payload); return { id: 'test-provider-id' }; });
    auth.getSupabaseAdmin = () => ({
        from(table) {
            if (table !== 'contact_requests') throw new Error('No student database in this test');
            return {
                select() { return { like() { return { limit: async () => ({ data: [], error: null }) }; } }; },
                insert(row) { insertedRows.push(row); return { select() { return { single: async () => ({ data: { id: 1, message: row.message }, error: null }) }; } }; },
                update() { return { eq: async () => ({ error: null }) }; }
            };
        }
    });
    const result = await post({
        message: {
            type: 'tool-calls',
            call: { id: 'vapi-call-123' },
            toolCallList: [
                {
                    id: 'call-2',
                    name: 'collect_lead',
                    arguments: {
                        requestId: 'demande-1',
                        consentementTransmission: true,
                        prenom: 'Test',
                        nom: 'Dupont',
                        telephone: '06 12 34 56 78',
                        sujet: 'inscription',
                        motif: 'Souhaite des infos sur le permis B automatique',
                        resultatSouhaite: 'Recevoir un devis pour le pack de 5 cours',
                        raisonBlocage: 'Un tarif personnalise necessite l equipe',
                        detailsDemande: { horaires: 'Mardi apres-midi' }
                    }
                }
            ]
        }
    });

    assert.equal(result.statusCode, 200);
    assert.equal(insertedRows.at(-1).prenom, 'Test');
    assert.equal(insertedRows.at(-1).sujet, 'inscription');
    assert.equal(insertedRows.at(-1).telephone, '06 12 34 56 78');
    const saved = JSON.parse(JSON.parse(result.body).results[0].result);
    assert.equal(saved.ok, true);
    assert.equal(saved.emailStatus, 'provider_accepted');
    assert.equal(saved.requestStored, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'breteuilautoecole@gmail.com');
    assert.match(sent[0].html, /Recevoir un devis pour le pack de 5 cours/);
    assert.match(sent[0].html, /Mardi apres-midi/);
});

test('no escalation email is sent without explicit consent, and verification secrets stay out of reports', async (t) => {
    const mailer = require('../netlify/functions/_lib/exam-email');
    t.mock.method(mailer, 'sendResendEmail', async () => assert.fail('no email without consent'));
    const refused = await escalation.sendEscalation({
        requestId: 'demande-1', consentementTransmission: false,
        motif: 'Planning', resultatSouhaite: 'Une place', raisonBlocage: 'Panne'
    }, { call: { id: 'consent-test' } });
    assert.equal(refused.error, 'TRANSMISSION_CONSENT_REQUIRED');
    const report = escalation._test.reportFrom({
        prenom: 'Alice', nom: 'Martin', motif: 'Besoin de cours', resultatSouhaite: 'Un cours',
        raisonBlocage: 'Code de verification: 123456',
        detailsDemande: { contraintes: 'date de naissance: 05/04/2001' },
        sessionToken: 'read_secret-test'
    }, { call: { id: 'privacy-test' } });
    const lines = escalation._test.reportLines(report, 'privacy-test').join('\n');
    assert.doesNotMatch(lines, /123456|05\/04\/2001|read_secret-test/);
});

test('an identification infrastructure error is not reported as a failed callback or missing student', async () => {
    const result = await post({ message: {
        type: 'tool-calls', call: { id: 'identification-outage-test' },
        toolCallList: [{ id: 'identify-failed', name: 'identifier_eleve', arguments: { telephone: '0612345678' } }]
    } });
    const failure = JSON.parse(JSON.parse(result.body).results[0].result);
    assert.equal(failure.ok, false);
    assert.equal(failure.error, 'TOOL_FAILED');
    assert.equal(failure.action, 'identifier_eleve');
    assert.equal(failure.outcome, 'unavailable');
    assert.match(failure.message, /ne signifie pas que l eleve est absent/i);
    assert.doesNotMatch(failure.message, /demande n a pas pu etre enregistree/i);
});

test('the phone prompt is transparent and requires live business data', () => {
    assert.match(buildFirstMessage(), /l'assistante de l'equipe/i);
    assert.doesNotMatch(buildFirstMessage(), /assistante virtuelle/i);
    assert.match(buildFirstMessage(), /Emma/);
    assert.match(buildSystemPrompt(), /appelle get_business_info avant de repondre/i);
    assert.match(buildSystemPrompt(), /avant la reussite de verifier_date_naissance ou verifier_code/i);
    assert.match(buildSystemPrompt(), /confirmation explicite/i);
    assert.match(buildSystemPrompt(), /ne confirme jamais oralement une reservation avant que reserver_cours ait renvoye ok=true/i);
    assert.match(buildSystemPrompt(), /cours a l'unite sont reserves aux eleves qui ont deja achete un pack/i);
    assert.match(buildSystemPrompt(), /pack de 5 cours/i);
    assert.match(buildSystemPrompt(), /AM pour voiture sans permis \/ quadricycle leger/i);
    assert.match(buildSystemPrompt(), /Pack Young/i);
    assert.match(buildSystemPrompt(), /Une demande de planning n'est pas une demande d'achat/i);
    assert.match(buildSystemPrompt(), /cours commerciaux et les heures de conduite effective/i);
    assert.match(buildSystemPrompt(), /N'utilise aucun tarif memorise/i);
    assert.match(buildSystemPrompt(), /Ne promets jamais une date d'examen/i);
    assert.match(buildSystemPrompt(), /ne recherche jamais par le nom ou le prenom entendu/i);
    assert.match(buildSystemPrompt(), /utilise exactement officialIdentity\.firstName et officialIdentity\.lastName/i);
    assert.match(buildSystemPrompt(), /Ne modifie jamais une adresse email, un numero, un nom ou un prenom/i);
});

test('public source pages do not promise a guaranteed exam date and state current CPF limits', () => {
    const projectRoot = path.join(__dirname, '..');
    const financing = fs.readFileSync(path.join(projectRoot, 'financement-permis.html'), 'utf8');

    assert.match(financing, /20 février 2026/i);
    assert.match(financing, /900&nbsp;€/i);
});

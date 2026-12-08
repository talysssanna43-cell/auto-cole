const { test } = require('node:test');
const assert = require('node:assert/strict');
const { _test: submit } = require('../netlify/functions/submit-candidature');
const { _test: admin } = require('../netlify/functions/admin-candidatures');
const { recruitmentEmail, notifyRecruitment } = require('../netlify/functions/_lib/recruitment-email');

const document = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');
const application = { prenom: 'Marie', nom: 'Exemple', email: 'candidat@recette.invalid', telephone: '0600000000',
    poste: 'Moniteur', disponibilites: 'Lundi', message: 'Bonjour', cv: document, lettre: null };
const event = (payload = application) => ({ httpMethod: 'POST', headers: {}, body: JSON.stringify(payload) });
const result = response => JSON.parse(response.body);

function submitHarness({ failSave = false, failMail = false, failReceipt = false, limited = false } = {}) {
    const records = [], emails = [], receipts = [], steps = [];
    const handler = submit.createHandler({
        rateLimit: () => ({ allowed: !limited, retryAfter: 30 }),
        getDb: () => ({ from(table) {
            assert.equal(table, 'candidatures');
            return { insert(value) {
                records.push(value); steps.push('save');
                return { select: () => ({ single: async () => ({ data: { id: 'application-1', created_at: '2026-10-12T08:00:00Z' },
                    error: failSave ? { message: 'Database unavailable' } : null }) }) };
            } };
        } }),
        notify: async value => { emails.push(value); steps.push('mail'); if (failMail) throw Error('Provider unavailable'); return { id: 'mock-email' }; },
        receipt: async (db,value) => { receipts.push(value); if (failReceipt) throw Error('Provider unavailable'); return { sent: true }; }
    });
    return { handler, records, emails, receipts, steps };
}

test('un dépôt valide est enregistré avant sa notification et transmet ses documents', async () => {
    const h = submitHarness(); const response = await h.handler(event({ ...application, lettre: document }));
    assert.equal(response.statusCode, 200); assert.equal(result(response).notification_email_sent, true);
    assert.deepEqual(h.steps, ['save', 'mail']); assert.equal(h.records.length, 1);
    assert.equal(h.emails[0].id, 'application-1'); assert.equal(h.emails[0].cv_url, document);
    assert.equal(h.emails[0].lettre_url, document); assert.equal(h.records[0].status, 'nouveau');
});

test('une panne mail conserve la candidature et confirme son enregistrement', async () => {
    const h = submitHarness({ failMail: true }); const response = await h.handler(event());
    assert.equal(response.statusCode, 200); assert.equal(result(response).ok, true);
    assert.equal(result(response).notification_email_sent, false); assert.equal(h.records.length, 1);
});

test('un échec Supabase ne déclenche aucun mail ni fausse confirmation', async () => {
    const h = submitHarness({ failSave: true }); const response = await h.handler(event());
    assert.equal(result(response).ok, false); assert.equal(h.emails.length, 0);
});

test('les candidatures incomplètes et documents invalides ne sont pas enregistrés', async () => {
    for (const fields of [{ cv: null }, { email: 'incorrect' }, { cv: 'data:text/html;base64,PGh0bWw+' },
        { cv: 'data:application/pdf;base64,%%%%' }, { cv: 'data:application/pdf;base64,AAA' },
        { cv: 'data:application/pdf;base64,' + Buffer.alloc(1_500_001).toString('base64') }]) {
        const h = submitHarness(); const response = await h.handler(event({ ...application, ...fields }));
        assert.equal(response.statusCode, 400); assert.equal(h.records.length, 0); assert.equal(h.emails.length, 0);
    }
});

test('la limite anti-abus et les méthodes non autorisées n’enregistrent aucun dossier', async () => {
    const h = submitHarness({ limited: true });
    assert.equal((await h.handler(event())).statusCode, 429);
    assert.equal((await h.handler({ httpMethod: 'GET', headers: {} })).statusCode, 405);
    assert.equal(h.records.length, 0);
});

test('le mail vise l’agence, permet de répondre au candidat et joint les fichiers réels', () => {
    const before = process.env.ADMIN_EMAIL; process.env.ADMIN_EMAIL = 'agence@recette.invalid';
    try {
        const payload = recruitmentEmail({ ...application, id: 'application-1', cv_url: document, lettre_url: document });
        assert.equal(payload.to, 'agence@recette.invalid'); assert.equal(payload.replyTo, application.email);
        assert.equal(payload.attachments.length, 2); assert.equal(payload.attachments[0].filename, 'CV.pdf');
        assert.equal(Buffer.from(payload.attachments[0].content, 'base64').toString(), '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
        assert.match(payload.html, /admin-candidatures\.html/); assert.match(payload.subject, /Marie Exemple/);
        assert.equal(payload.idempotencyKey, 'recruitment/application-1');
    } finally { if (before === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = before; }
});

test('les réponses libres sont échappées dans le mail et un accusé fournisseur est obligatoire', async () => {
    const payload = recruitmentEmail({ ...application, id: '1', cv_url: document,
        disponibilites: '<img src=x onerror=alert(1)>', message: '<script>bad()</script>' });
    assert.doesNotMatch(payload.html, /<img|<script/); assert.match(payload.html, /&lt;script&gt;/);
    await assert.rejects(notifyRecruitment({ ...application, id: '1', cv_url: document }, async () => ({})), /EMAIL_PROVIDER_ACK_MISSING/);
});

function adminHarness({ role = 'admin', disabled = false, data = [{ id: '1', prenom: 'Marie', status: 'nouveau' }], dbError = null, countError = null } = {}) {
    const queries = [], actions = []; let dbCalls = 0, activeCalls = 0;
    const handler = admin.createHandler({
        verify(token, roles) {
            assert.deepEqual(roles, ['admin']);
            if (!token || role !== 'admin') throw Error('FORBIDDEN'); return { email: 'admin@recette.invalid' };
        },
        active: async () => { activeCalls++; if (disabled) throw Error('ACCOUNT_DISABLED'); },
        getDb: () => { dbCalls++; return { from(table) {
            assert.equal(table, 'candidatures'); const query = { table, filters: [] }; queries.push(query);
            const chain = {
                select(fields, options) { query.fields = fields; query.options = options; return chain; },
                order() { return chain; }, range(start, end) { query.range = [start, end]; return chain; },
                eq(key, value) { query.filters.push([key, value]); return chain; },
                contains(key, value) { query.filters.push([key, value]); return chain; },
                delete() { query.deleted = true; actions.push('delete'); return chain; },
                update(values) { query.values = values; actions.push('update'); return chain; },
                maybeSingle: async () => {
                    const id = query.filters.find(([key]) => key === 'id')?.[1];
                    const row = data.find(item => !id || item.id === id);
                    if (row && query.values && !dbError) Object.assign(row, query.values);
                    if (row && query.deleted && !dbError) data.splice(data.indexOf(row), 1);
                    return { data: row || null, error: dbError };
                },
                then(resolve, reject) {
                    const count = data.filter(item => query.filters.every(([key, value]) => item[key] === value)).length;
                    return Promise.resolve({ data, count, error: dbError || countError }).then(resolve, reject);
                }
            }; return chain;
        } }; }
    });
    return { handler, queries, actions, dbCalls: () => dbCalls, activeCalls: () => activeCalls };
}
const adminEvent = (params = {}, overrides = {}) => ({ httpMethod: 'GET', headers: { authorization: 'Bearer mock-admin' },
    queryStringParameters: params, ...overrides });

test('un visiteur, élève ou moniteur ne peut pas lire les candidatures', async () => {
    for (const role of ['visitor', 'student', 'instructor']) {
        const h = adminHarness({ role });
        assert.equal((await h.handler(adminEvent())).statusCode, 401); assert.equal(h.dbCalls(), 0);
    }
});

test('un compte admin désactivé ne peut pas lire les candidatures', async () => {
    const h = adminHarness({ disabled: true });
    assert.equal((await h.handler(adminEvent())).statusCode, 401); assert.equal(h.queries.length, 0);
});

test('la liste admin utilise l’accès vérifié et ne charge pas les CV', async () => {
    const h = adminHarness(); const response = await h.handler(adminEvent({ offset: '50' }));
    assert.equal(response.statusCode, 200); assert.equal(result(response).count, 1); assert.equal(h.activeCalls(), 1);
    assert.doesNotMatch(h.queries[0].fields, /cv_url|lettre_url/); assert.deepEqual(h.queries[0].range, [50, 99]);
});

test('le badge utilise un comptage exact sans télécharger les dossiers', async () => {
    const h = adminHarness(); const response = await h.handler(adminEvent({ count: '1' }));
    assert.equal(result(response).count, 1); assert.deepEqual(h.queries[0].options, { count: 'exact', head: true });
    assert.deepEqual(h.queries[0].filters, [['status', 'nouveau']]);
});

test('Vue enregistre un état partagé sans supprimer le dossier ni ses documents', async () => {
    const data = [{ id: '1', status: 'nouveau', cv_url: document }, { id: '2', status: 'nouveau' }, { id: '3', status: 'vu' }];
    const h = adminHarness({ data });
    const response = await h.handler(adminEvent({}, { httpMethod: 'POST', body: JSON.stringify({ action: 'mark_seen', id: '1' }) }));
    assert.equal(response.statusCode, 200); assert.equal(result(response).item.status, 'vu');
    assert.equal(result(response).unseen_count, 1); assert.equal(data.length, 3); assert.equal(data[0].cv_url, document);
    assert.deepEqual(h.actions, ['update']); assert.deepEqual(h.queries[0].values, { status: 'vu' });
    assert.deepEqual(h.queries[0].filters, [['id', '1']]);
    const repeated = await h.handler(adminEvent({}, { httpMethod: 'POST', body: JSON.stringify({ action: 'mark_seen', id: '1' }) }));
    assert.equal(result(repeated).unseen_count, 1, 'Un second clic ne retire pas une autre notification');
    const list = await h.handler(adminEvent());
    assert.equal(result(list).count, 3); assert.equal(result(list).items[0].status, 'vu');
});

test('le compteur ignore les dossiers déjà vus tandis que le total conserve tous les dossiers', async () => {
    const h = adminHarness({ data: [{ id: '1', status: 'vu' }, { id: '2', status: 'vu' }] });
    assert.equal(result(await h.handler(adminEvent({ count: '1' }))).count, 0);
    assert.equal(result(await h.handler(adminEvent())).count, 2);
});

test('Vue reste réservé aux admins et un échec de sauvegarde ne confirme pas le marquage', async () => {
    const post = adminEvent({}, { httpMethod: 'POST', body: JSON.stringify({ action: 'mark_seen', id: '1' }) });
    const instructor = adminHarness({ role: 'instructor' });
    assert.equal((await instructor.handler(post)).statusCode, 401); assert.equal(instructor.actions.length, 0);
    const data = [{ id: '1', status: 'nouveau' }], h = adminHarness({ data, dbError: { message: 'unavailable' } });
    assert.equal((await h.handler(post)).statusCode, 500); assert.equal(data[0].status, 'nouveau');
    assert.equal((await adminHarness({ data: [] }).handler(post)).statusCode, 404);
});

test('les documents sont lus pour un seul identifiant et restent réservés aux admins', async () => {
    const h = adminHarness({ data: [{ id: '1', cv_url: document }] });
    const response = await h.handler(adminEvent({ documents: '1', id: '1' }));
    assert.equal(result(response).item.cv_url, document); assert.deepEqual(h.queries[0].filters, [['id', '1']]);
    assert.equal((await h.handler(adminEvent({ documents: '1', id: '<invalid>' }))).statusCode, 400);
});

test('le filtre admin accepte le nouveau poste de communication', async () => {
    const h = adminHarness();
    const response = await h.handler(adminEvent({ poste: 'Communication et réseaux' }));
    assert.equal(response.statusCode, 200);
    assert.deepEqual(h.queries[0].filters, [['poste', 'Communication et réseaux']]);
});

test('une suppression validée ne vise que la candidature demandée', async () => {
    const h = adminHarness();
    const response = await h.handler(adminEvent({}, { httpMethod: 'POST', body: JSON.stringify({ action: 'delete', id: '1' }) }));
    assert.equal(result(response).ok, true); assert.deepEqual(h.actions, ['delete']);
    assert.equal(result(response).unseen_count, 0);
    assert.deepEqual(h.queries[0].filters, [['id', '1']]);
});

test('supprimer une candidature vue ne retire pas les notifications des candidatures non vues', async () => {
    const data = [{ id: '1', status: 'vu' }, { id: '2', status: 'nouveau' }, { id: '3', status: 'nouveau' }];
    const h = adminHarness({ data });
    const response = await h.handler(adminEvent({}, { httpMethod: 'POST', body: JSON.stringify({ action: 'delete', id: '1' }) }));
    assert.equal(result(response).unseen_count, 2);
    assert.deepEqual(data.map(item => item.id), ['2', '3']);
});

test('une panne de comptage ne transforme pas une suppression enregistrée en échec', async () => {
    const data = [{ id: '1', status: 'nouveau' }];
    const h = adminHarness({ data, countError: { message: 'count unavailable' } });
    const response = await h.handler(adminEvent({}, { httpMethod: 'POST', body: JSON.stringify({ action: 'delete', id: '1' }) }));
    assert.equal(response.statusCode, 200); assert.equal(result(response).unseen_count, null);
    assert.equal(data.length, 0);
});

test('erreurs serveur, dossier absent et pagination invalide ne sont pas affichés comme une liste vide', async () => {
    assert.equal((await adminHarness({ dbError: { message: 'unavailable' } }).handler(adminEvent())).statusCode, 500);
    assert.equal((await adminHarness({ data: [] }).handler(adminEvent({ documents: '1', id: 'missing' }))).statusCode, 404);
    const h = adminHarness();
    assert.equal((await h.handler(adminEvent({ offset: '-1' }))).statusCode, 400); assert.equal(h.queries.length, 0);
});

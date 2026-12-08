const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { parseHTML } = require('linkedom');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
function functionSource(file, name) {
    const source = read(file), start = source.indexOf('function ' + name + '(');
    assert.ok(start >= 0);
    return source.slice(start, source.indexOf('\n}', start) + 2);
}

test('opening a selected pupil keeps ordinary input text and never remounts names, packs or contacts as markup', async () => {
    const source = read('assets/js/admin-planning.js');
    const tree = require('acorn').parse(source, { ecmaVersion: 'latest' });
    const { document } = parseHTML('<html><body><input id="studentSearchInput"><div id="studentModal"><div id="studentDetails"></div></div></body></html>');
    const context = vm.createContext({ document, console: { log() {}, error() {} }, hideSuggestions() {},
        displayStudentDetails: async () => {}, formatStudentBalance: () => '0h',
        isCourseBasedStudent: () => false, renderAdminPedagogicalHistory() {} });
    context.window = context; context.evaluationProfile = { mount() {} };
    vm.runInContext('let lessonStudentModalSequence = 0;', context);
    for (const name of ['escapeHtml', 'safePhoneHref', 'selectStudent', 'showStudent']) {
        const node = tree.body.find(item => item.id?.name === name ||
            (item.expression?.left?.object?.name === 'window' && item.expression.left.property.name === name));
        assert.ok(node, name);
        vm.runInContext(source.slice(node.start, node.end), context);
    }
    for (const phone of ['+33 (6) 12.34.56.78', '" data-review="phone']) {
        const student = { prenom: '<em data-review="name">Camille</em>', nom: "O'Connor & Fils",
            pack: '<span data-review="pack">Standard</span>', email: "o'connor&quot;@example.invalid", telephone: phone };
        await context.selectStudent(student);
        assert.equal(document.querySelector('input').value, `${student.prenom} ${student.nom}`);
        await context.showStudent(student);
        assert.equal(document.querySelector('[data-review]'), null);
        assert.match(document.getElementById('studentDetails').textContent, /<em/);
        const links = [...document.querySelectorAll('#studentDetails a')];
        assert.equal(links[0].getAttribute('href'), phone.startsWith('+') ? 'tel:+33612345678' : '#');
        assert.equal(decodeURIComponent(links[1].getAttribute('href').slice(7)), student.email);
    }
});

test('real registration rendering treats apostrophes, HTML entities and markup as data, including event arguments', async () => {
    const source = read('assets/js/admin-planning.js');
    for (const email of ["o'connor@example.invalid", "a');unexpected();//@example.invalid", 'a&quot;@example.invalid']) {
        const { document } = parseHTML('<html><body><div id="inscriptionList"></div></body></html>');
        const calls = [];
        const context = vm.createContext({ document, window: {}, Date,
            getAdminAuthHeaders: () => ({}), registrationDiscoveryHtml: () => '',
            console: { error() {} }, fetch: async () => ({ ok: true, json: async () => ({ ok: true, items: [{
                id: "id'\"&quot;", created_at: '2025-01-01', user_email: email, user_name: '<img src=x>', documents_count: 1 }] }) }),
            viewInscriptionDocuments: (...args) => calls.push(args), acknowledgeRegistration: (...args) => calls.push(args) });
        vm.runInContext(functionSource('assets/js/admin-planning.js', 'escapeHtml'), context);
        vm.runInContext(source.slice(source.indexOf('let inscriptionNotificationsSequence ='), source.indexOf('window.acknowledgeRegistration =')), context);
        await context.window.loadInscriptionNotifications();
        assert.equal(document.querySelector('img'), null);
        const view = document.querySelector('.btn-inscription-view');
        vm.runInContext(view.getAttribute('onclick'), context);
        assert.deepEqual(calls, [[email]]);
        assert.match(document.querySelector('.inscription-user-name').textContent, /<img/);
    }
});

test('expense details keep normal labels and attachments without mounting markup or active URL protocols', () => {
    const context = vm.createContext({ URL, formatDate: value => value, signedEuro: value => value });
    for (const name of ['escapeAccountingHtml', 'expenseAttachmentLink', 'expenseDetailRowsHtml'])
        vm.runInContext(functionSource('assets/js/admin-comptabilite.js', name), context);
    for (const attachment of ['javascript:unexpected()', 'https://example.invalid/invoice.pdf', 'data:image/jpeg;base64,YQ==']) {
        const html = context.expenseDetailRowsHtml([{ date: '2025-01-01', type: '<img src=x>', label: "O'Connor <b>invoice</b>",
            source: '<svg onload=unexpected()>', amount: 10, attachment }]);
        const { document } = parseHTML('<html><body><table>' + html + '</table></body></html>');
        assert.equal(document.querySelector('img,svg,b'), null);
        assert.match(document.body.textContent, /O'Connor/);
        assert.equal(document.querySelector('a') !== null, !attachment.startsWith('javascript:'));
    }
});

test('email relays reject public credentials before parsing content or contacting the provider', async () => {
    const { authorizeEmailService } = await import(pathToFileURL(path.join(root, 'supabase/functions/_shared/email-service-auth.ts')).href);
    const secret = 'isolated-service-token-'.repeat(3);
    for (const [method, headers, configured, expected] of [
        ['POST', { authorization: 'Bearer public-anon-key' }, secret, 401],
        ['POST', { 'x-email-service-token': secret + 'x' }, secret, 401],
        ['POST', { 'x-email-service-token': secret }, undefined, 503],
        ['GET', { 'x-email-service-token': secret }, secret, 405],
        ['POST', { 'x-email-service-token': secret }, secret, null]
    ]) {
        const response = await authorizeEmailService(new Request('https://example.invalid', { method, headers }), configured);
        assert.equal(response?.status || null, expected);
    }
    for (const name of ['send-email', 'send-inscription-email', 'send-devis-email', 'send-candidature-email']) {
        const source = read(`supabase/functions/${name}/index.ts`);
        assert.ok(source.indexOf('if (denied) return denied') < source.indexOf('await req.json()'));
    }
    assert.doesNotMatch(read('assets/js/inscription.js'), /functions\.invoke\('send-email'/);
});

test('retired payment, OAuth and SQL entrypoints fail closed without credentials or mutations', () => {
    assert.doesNotMatch(read('api/create-checkout-session.php'), /sk_live_|Stripe|curl_exec/);
    assert.match(read('api/create-checkout-session.php'), /http_response_code\(410\)/);
    const routes = [];
    const source = read('api/server.js');
    const start = source.indexOf("app.get(['/api/google/oauth/start'");
    vm.runInNewContext(source.slice(start, source.indexOf('\n', start)), { app: { get(paths, handler) { routes.push({ paths, handler }); } } });
    let status;
    routes[0].handler({ query: { code: 'untrusted' } }, { status(value) { status = value; return this; }, json() {} });
    assert.equal(status, 410); assert.equal(routes[0].paths.length, 3);
    assert.equal(source.includes("app.get('/api/google/oauth/callback'"), false);
    for (const file of ['fix-book-slot.sql', 'supabase-slots-rls-fix.sql', 'credit-referral-manual.sql', 'sql/fix-victor-missing-hour.sql', 'sql/restore-victor-session-22-avril.sql']) {
        assert.match(read(file), /RAISE EXCEPTION/);
        assert.doesNotMatch(read(file), /GRANT|CREATE POLICY|INSERT INTO|UPDATE public|@[a-z]/i);
    }
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { parseHTML } = require('linkedom');

function apiFixture(authError) {
    const file = path.join(__dirname, '../netlify/functions/instructor-expenses.js');
    const original = createRequire(file);
    const writes = [];
    const db = { from(table) {
        if (table === 'instructors') return {select(){return this;},ilike(){return this;},async maybeSingle(){return {data:{id:'teacher',prenom:'Moniteur test'}};}};
        assert.equal(table, 'expenses');
        const query = {
            insert(row) { writes.push(row); return query; },
            select() { return query; },
            async single() { return { data: { id: 'expense', ...writes.at(-1) }, error: null }; }
        };
        return query;
    } };
    const context = { exports: {}, Buffer, console: { error() {} }, require(id) {
        if (id === './_lib/auth') return {
            getSupabaseAdmin: () => db, getBearerToken: () => '',
            verifySession(_, roles) {
                assert.deepEqual(Array.from(roles), ['instructor']);
                if (authError) throw Error(authError);
                return { email:'teacher@example.invalid', profile: { instructor_name: 'Stale label' } };
            },
            assertSessionActive: async () => {}
        };
        return original(id);
    } };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
    return { writes, async call(body) {
        const result = await context.exports.handler({
            httpMethod: 'POST', body: JSON.stringify({
                kind: 'fuel', plate: 'AA-123-BB', date: '2026-11-06', amount: 47.5, ...body
            })
        });
        return { status: result.statusCode, ...JSON.parse(result.body) };
    } };
}

test('instructor photo and corrected ticket fields are stored as one expense under the authenticated author', async () => {
    const fixture = apiFixture();
    const photo = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64');
    const result = await fixture.call({
        attachmentDataUrl: photo, vendor: 'Station test', reference: 'TK-0042', amount: 48.25,
        instructor_name: 'Untrusted author'
    });
    assert.equal(result.status, 200);
    assert.equal(fixture.writes.length, 1);
    assert.equal(fixture.writes[0].instructor_name, 'Moniteur test');
    assert.equal(fixture.writes[0].photo_url, photo);
    assert.equal(fixture.writes[0].montant, 48.25);
    assert.match(fixture.writes[0].motif, /Fournisseur: Station test/);
    assert.match(fixture.writes[0].motif, /Reference: TK-0042/);
    const linked = apiFixture();
    assert.equal((await linked.call({ photo_url: 'https://example.test/ticket.jpg' })).status, 200);
    assert.equal(linked.writes[0].photo_url, 'https://example.test/ticket.jpg');
});

test('invalid or oversized attachments, invalid dates and unauthorized submissions never write expenses', async () => {
    for (const body of [
        { attachmentDataUrl: 'data:text/html;base64,PGh0bWw+' },
        { attachmentDataUrl: 'data:image/jpeg;base64,PGh0bWw+' },
        { attachmentDataUrl: 'data:image/jpeg;base64,/9j/4AA' },
        { attachmentDataUrl: { value: 'invalid' } },
        { attachmentDataUrl: 'x'.repeat(1200001) },
        { date: '2026-02-30' }
    ]) {
        const fixture = apiFixture();
        assert.equal((await fixture.call(body)).status, 400);
        assert.equal(fixture.writes.length, 0);
    }
    const forbidden = apiFixture('FORBIDDEN');
    assert.equal((await forbidden.call({})).status, 401);
    assert.equal(forbidden.writes.length, 0);
});

function uiFixture(fetch) {
    const html = fs.readFileSync(path.join(__dirname, '../espace-moniteur.html'), 'utf8');
    const { window } = parseHTML(html);
    const document = window.document;
    for (const select of document.querySelectorAll('select')) Object.defineProperty(select, 'value', { value: '', writable: true });
    document.addEventListener = () => {};
    const form = document.getElementById('expenseForm');
    form.reset = () => {
        for (const field of form.querySelectorAll('input,select,textarea')) field.value = '';
    };
    const context = vm.createContext({
        document, window: { location: {}, authSession: { getToken: () => 'test-session' } },
        sessionStorage: { getItem: () => null },
        localStorage: { getItem: () => null },
        fetch, console: { error() {} }, URL, Intl, Date
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/espace-moniteur.js'), 'utf8'), context);
    vm.runInContext('refreshInstructorExpenses = async function () {};', context);
    return { context, document, form };
}

test('the normal instructor entry point connects the shared photo reader before submission', async () => {
    const { window: dom } = parseHTML(fs.readFileSync(path.join(__dirname, '../espace-moniteur.html'), 'utf8'));
    const document = dom.document;
    Object.defineProperty(document, 'hidden', { value: true });
    const connections = [];
    const context = {
        document, location: { href: 'http://localhost/espace-moniteur.html', search: '' },
        authSession: { getToken: () => 'fixture' },
        sessionStorage: { getItem: key => key === 'instructorSession' ? JSON.stringify({ prenom: 'Moniteur' }) : null },
        localStorage: { getItem: () => null, setItem() {} },
        AdminExpenseReceipt: { connect(form, today) { connections.push({ form, today }); return {}; } },
        console: { log() {}, error() {} }, setInterval() {}, setTimeout() {}, URL, URLSearchParams,
        fetch: async () => ({ ok: true, json: async () => ({ ok: true, expenses: [] }) })
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/espace-moniteur.js'), 'utf8'), context);
    assert.equal(connections.length, 1);
    assert.equal(connections[0].form.id, 'expenseForm');
    assert.match(connections[0].today(), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(document.getElementById('expenseCamera').getAttribute('capture'), 'environment');
    assert.equal(document.getElementById('expenseReference').getAttribute('type'), 'text');
});

test('a photo prefills the instructor form locally and the corrected values and photo are sent on explicit submit', async () => {
    const { window: dom } = parseHTML(fs.readFileSync(path.join(__dirname, '../espace-moniteur.html'), 'utf8'));
    const document = dom.document;
    Object.defineProperty(document, 'hidden', { value: true });
    const form = document.getElementById('expenseForm');
    for (const select of document.querySelectorAll('select')) Object.defineProperty(select, 'value', { value: '', writable: true });
    form.reset = () => {
        form.dispatchEvent(new dom.Event('reset'));
        for (const field of form.querySelectorAll('input,select,textarea')) field.value = '';
    };
    const jpeg = new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });
    const createElement = document.createElement.bind(document);
    document.createElement = name => name === 'canvas' ? {
        getContext: () => ({ fillRect() {}, drawImage() {} }),
        toBlob(callback) { callback(jpeg); }
    } : createElement(name);
    class TestImage {
        constructor() { this.naturalWidth = 800; this.naturalHeight = 1200; }
        set src(value) { queueMicrotask(() => this.onload()); }
    }
    class TestFileReader {
        async readAsDataURL(blob) {
            this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
            this.onload();
        }
    }
    const writes = [];
    const context = {
        document, location: { href: 'http://localhost/espace-moniteur.html', search: '' },
        authSession: { getToken: () => 'fixture' },
        sessionStorage: { getItem: key => key === 'instructorSession' ? JSON.stringify({ prenom: 'Moniteur' }) : null },
        localStorage: { getItem: () => null, setItem() {} },
        ExpenseReceiptParser: require('../assets/js/expense-receipt-parser'),
        ExpenseReceiptOcr: { recognize: async () => ({ text: 'STATION TEST SARL\n1 RUE DU TEST\nDATE: 05/11/2026\nTICKET N° TK0042\nTOTAL TTC 47,50 EUR' }) },
        console: { log() {}, error() {} }, setInterval() {}, setTimeout() {}, URL, URLSearchParams,
        Image: TestImage, FileReader: TestFileReader, AbortController,
        fetch: async (url, options = {}) => {
            if (options.method === 'POST') writes.push(JSON.parse(options.body));
            return { ok: true, json: async () => ({ ok: true, expenses: [] }) };
        }
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/admin-expense-receipt.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/espace-moniteur.js'), 'utf8'), context);
    const vendor = document.getElementById('expenseVendor');
    vendor.value = 'Fournisseur corrigé';
    vendor.dispatchEvent(new dom.Event('input', { bubbles: true }));
    const camera = document.getElementById('expenseCamera');
    Object.defineProperty(camera, 'files', { value: [jpeg] });
    camera.dispatchEvent(new dom.Event('change'));
    for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(document.getElementById('expenseAmount').value, '47.50');
    assert.equal(document.getElementById('expenseDate').value, '2026-11-05');
    assert.equal(document.getElementById('expenseReference').value, 'TK0042');
    assert.equal(vendor.value, 'Fournisseur corrigé');
    assert.equal(writes.length, 0);
    assert.equal(document.getElementById('expenseReceiptPreviewPanel').hidden, false);
    document.getElementById('expensePlate').value = 'AA-123-BB';
    document.getElementById('expenseKind').value = 'fuel';
    document.getElementById('expenseAmount').value = '48.25';
    await context.submitInstructorExpense({ preventDefault() {}, currentTarget: form });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].amount, 48.25);
    assert.equal(writes[0].reference, 'TK0042');
    assert.equal(writes[0].vendor, 'Fournisseur corrigé');
    assert.equal(writes[0].attachmentDataUrl, 'data:image/jpeg;base64,/9j/4A==');
    assert.equal(document.getElementById('expenseReceiptPreviewPanel').hidden, true);
});

test('the instructor waits for OCR and submits corrected values once, preserving the form on refusal', async () => {
    const requests = [];
    let finish;
    const fixture = uiFixture(async (url, options) => {
        requests.push({ url, options });
        return new Promise(resolve => { finish = resolve; });
    });
    const { context, document, form } = fixture;
    document.getElementById('expenseKind').value = 'fuel';
    document.getElementById('expensePlate').value = 'AA-123-BB';
    document.getElementById('expenseDate').value = '2026-11-06';
    document.getElementById('expenseAmount').value = '48.25';
    document.getElementById('expenseReference').value = 'TK-corrected';
    vm.runInContext(`instructorExpenseReceipt = {
        isBusy: () => true, isBlocked: () => false, readDataUrl: async () => 'data:image/jpeg;base64,/9j/4A=='
    };`, context);
    const event = { preventDefault() {}, currentTarget: form };
    await context.submitInstructorExpense(event);
    assert.equal(requests.length, 0);
    vm.runInContext('instructorExpenseReceipt.isBusy = () => false;', context);
    const first = context.submitInstructorExpense(event);
    await Promise.resolve();
    await context.submitInstructorExpense(event);
    assert.equal(requests.length, 1);
    const payload = JSON.parse(requests[0].options.body);
    assert.equal(payload.amount, 48.25);
    assert.equal(payload.reference, 'TK-corrected');
    assert.equal(payload.attachmentDataUrl, 'data:image/jpeg;base64,/9j/4A==');
    finish({ ok: false, json: async () => ({ ok: false, error: 'INVALID_ATTACHMENT' }) });
    await first;
    assert.equal(document.getElementById('expenseReference').value, 'TK-corrected');
    assert.equal(form.querySelector('button[type="submit"]').disabled, false);
    assert.match(document.getElementById('expenseFeedback').textContent, /justificatif/);
});

test('receipt history renders exact cents, escaped OCR text and only safe attachment links', () => {
    const { context, document } = uiFixture();
    context.renderInstructorExpenses([{
        montant: 47.5, date: '2026-11-06', motif: 'Ticket essence | Fournisseur: <img src=x>',
        photo_url: 'javascript:alert(1)'
    }]);
    const history = document.getElementById('expenseHistory');
    assert.equal(history.querySelector('img'), null);
    assert.equal(history.querySelector('a'), null);
    assert.match(history.textContent, /47,50/);
    assert.match(history.textContent, /<img src=x>/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

function harness(fetch) {
    const html = fs.readFileSync(path.join(__dirname, '../admin-comptabilite.html'), 'utf8');
    const source = fs.readFileSync(path.join(__dirname, '../assets/js/admin-comptabilite.js'), 'utf8');
    const { window } = parseHTML(html);
    const document = window.document;
    for (const select of document.querySelectorAll('select')) Object.defineProperty(select, 'value', { value: '', writable: true });
    const form = document.getElementById('accountingExpenseForm');
    form.reset = () => { for (const element of form.querySelectorAll('input,select,textarea')) element.value = ''; };
    const context = vm.createContext({ document, window: { authSession: { getToken: () => 'fixture' } }, fetch, console: { log() {}, error() {} }, Intl, Date, Set });
    vm.runInContext(source, context);
    vm.runInContext('loadAccounting = async function () {};', context);
    return { context, document, form, set(id, value) { document.getElementById(id).value = value; }, state() { return vm.runInContext('accountingState', context); } };
}
const vehicles = [
    { id: 'active', name: 'Boîte auto n°1', registration: 'AA-000-AA', active_from: '2026-01-01', is_active: true },
    { id: 'old', name: '<img src=x onerror=alert(1)>', active_from: '2025-01-01', retired_on: '2026-10-01', is_active: false }
];
function response(payload, status = 200) { return { ok: status === 200, async json() { return payload; } }; }

test('accounting vehicle registry keeps archived invoices selectable and escapes names as text', async () => {
    const calls = [];
    const h = harness(async (url, options) => { calls.push({ url, options }); return response({ ok: true, vehicles }); });
    await h.context.loadExpenseVehicles();
    const select = h.document.getElementById('expenseVehicle');
    assert.equal(select.querySelectorAll('option').length, 3);
    assert.equal(select.querySelectorAll('img').length, 0);
    assert.match(select.textContent, /retiré/);
    assert.match(select.textContent, /<img/);
    assert.equal(calls[0].options.cache, 'no-store');
    assert.equal(calls[0].options.headers.Authorization, 'Bearer fixture');
});

test('vehicle allocation is optional; typed invoices need explicit valid kind and accept late retired-vehicle invoices', async () => {
    const h = harness(async () => response({ ok: true, vehicles }));
    await h.context.loadExpenseVehicles();
    assert.deepEqual(JSON.parse(JSON.stringify(h.context.expenseVehiclePayload())), {});
    h.set('expenseVehicle', 'old');
    h.set('expenseDate', '2026-09-30');
    h.context.updateExpenseVehicleChoice();
    assert.equal(h.document.getElementById('expenseVehicleCostKind').required, true);
    assert.throws(() => h.context.expenseVehiclePayload(), /INVALID_VEHICLE_COST_KIND/);
    h.set('expenseVehicleCostKind', 'insurance');
    assert.deepEqual(JSON.parse(JSON.stringify(h.context.expenseVehiclePayload())), { vehicle_id: 'old', vehicle_cost_kind: 'insurance' });
    h.set('expenseDate', '2026-10-01');
    assert.equal(h.context.expenseVehiclePayload().vehicle_id, 'old');
    h.set('expenseDate', '2026-12-31');
    assert.equal(h.context.expenseVehiclePayload().vehicle_id, 'old');
    h.set('expenseVehicle', '');
    h.context.updateExpenseVehicleChoice();
    assert.equal(h.document.getElementById('expenseVehicleCostKind').disabled, true);
    assert.equal(h.document.getElementById('expenseVehicleCostKind').value, '');
});

test('registry read failure preserves the selected invoice vehicle instead of silently detaching it', async () => {
    let fail = false;
    const h = harness(async () => { if (fail) throw Error('network'); return response({ ok: true, vehicles }); });
    await h.context.loadExpenseVehicles();
    h.set('expenseVehicle', 'active');
    h.set('expenseVehicleCostKind', 'energy');
    fail = true;
    await h.context.loadExpenseVehicles();
    assert.equal(h.document.getElementById('expenseVehicle').value, 'active');
    assert.equal(h.document.getElementById('expenseVehicleCostKind').value, 'energy');
    assert.match(h.document.getElementById('expenseVehicleStatus').textContent, /Impossible de charger/);
    assert.equal(h.document.getElementById('refreshExpenseVehicles').hidden, false);
});

test('invoice save includes vehicle fields only when chosen and blocks duplicate submit with input retained on refusal', async () => {
    let finish, requests = [];
    const h = harness(async (url, options) => {
        if (url.endsWith('admin-vehicles')) return response({ ok: true, vehicles });
        requests.push(JSON.parse(options.body));
        return new Promise(resolve => { finish = resolve; });
    });
    await h.context.loadExpenseVehicles();
    h.set('expenseVehicle', 'active'); h.set('expenseVehicleCostKind', 'energy');
    h.set('expenseDate', '2026-10-01'); h.set('expenseLabel', 'Carburant'); h.set('expenseCategory', 'Vehicules'); h.set('expenseAmount', '70');
    const event = { preventDefault() {}, currentTarget: h.form };
    const first = h.context.submitAccountingExpense(event);
    const second = h.context.submitAccountingExpense(event);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].vehicle_id, 'active');
    assert.equal(requests[0].vehicle_cost_kind, 'energy');
    assert.equal(h.form.querySelector('button[type="submit"]').disabled, true);
    finish(response({ ok: false, error: 'VEHICLE_INACTIVE_ON_EXPENSE_DATE' }, 409));
    await Promise.all([first, second]);
    assert.equal(h.document.getElementById('expenseLabel').value, 'Carburant');
    assert.equal(h.document.getElementById('expenseVehicle').value, 'active');
    assert.match(h.document.getElementById('expenseFormFeedback').textContent, /date de cette facture/);
    assert.equal(h.form.querySelector('button[type="submit"]').disabled, false);
});

test('ordinary nonvehicle invoice request has no allocation or invented vehicle cost kind', async () => {
    let data;
    const h = harness(async (url, options) => { data = JSON.parse(options.body); return response({ ok: true }); });
    h.set('expenseLabel', 'Loyer'); h.set('expenseCategory', 'Local'); h.set('expenseAmount', '800'); h.set('expenseDate', '2026-10-01');
    await h.context.submitAccountingExpense({ preventDefault() {}, currentTarget: h.form });
    assert.equal(data.category, 'Local');
    assert.equal(data.vehicle_id, undefined);
    assert.equal(data.vehicle_cost_kind, undefined);
});

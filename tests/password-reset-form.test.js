const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

// No account, email provider or database is used. All requests are intercepted.
const html = fs.readFileSync(path.join(__dirname, '../reset-password.html'), 'utf8');
const script = fs.readFileSync(path.join(__dirname, '../assets/js/reset-password.js'), 'utf8');
function fixture(search = '', reply = async () => ({ ok: true, json: async () => ({ ok: true }) }), protocol = 'http:') {
    const { document } = parseHTML(html);
    const requests = [], redirects = [], timers = [];
    const form = document.getElementById('resetForm');
    const button = form.querySelector('button[type="submit"]');
    let submit, loaded;
    document.addEventListener = (name, handler) => { if (name === 'DOMContentLoaded') loaded = handler; };
    form.addEventListener = (name, handler) => { if (name === 'submit') submit = handler; };
    form.reset = () => document.querySelectorAll('input').forEach(input => { input.value = ''; });
    const context = vm.createContext({ document, URLSearchParams,
        window: { location: { search, protocol, replace: url => redirects.push(url) } },
        fetch: async (url, options) => {
            requests.push({ url, method: options.method, body: JSON.parse(options.body) });
            return reply();
        },
        setTimeout: (handler, delay) => { timers.push({ handler, delay }); }
    });
    vm.runInContext(script, context);
    loaded();
    const input = id => document.getElementById(id);
    const passwords = (first = 'Isolated123!', second = first) => {
        input('newPassword').value = first;
        input('confirmPassword').value = second;
    };
    return { document, button, requests, redirects, timers, input, passwords,
        submit: () => submit({ preventDefault() {} }) };
}

test('Link request validates only the visible email and sends its normalized value', async () => {
    const f = fixture();
    assert.equal(f.input('email').disabled, false);
    assert.equal(f.input('email').required, true);
    assert.equal(f.input('emailGroup').hidden, false);
    assert.equal(f.input('passwordFields').hidden, true);
    for (const id of ['newPassword', 'confirmPassword']) {
        assert.equal(f.input(id).disabled, true);
        assert.equal(f.input(id).required, false);
    }
    assert.equal(f.input('resetForm').hasAttribute('novalidate'), false);
    f.input('email').value = '  Student@Example.Invalid  ';
    await f.submit();
    assert.deepEqual(f.requests, [{ url: '/.netlify/functions/request-password-reset',
        method: 'POST', body: { email: 'student@example.invalid' } }]);
    assert.match(f.input('successMessage').textContent, /Si un compte correspond/);
    assert.equal(f.redirects.length, 0);
});

test('Email link mode removes hidden email validation and saves token plus password only', async () => {
    const f = fixture('?token=isolated-link');
    assert.equal(f.input('email').value, '');
    assert.equal(f.input('email').disabled, true);
    assert.equal(f.input('email').required, false);
    assert.equal(f.input('emailGroup').hidden, true);
    assert.equal(f.input('passwordFields').hidden, false);
    for (const id of ['newPassword', 'confirmPassword']) {
        assert.equal(f.input(id).disabled, false);
        assert.equal(f.input(id).required, true);
        assert.equal(f.input(id).getAttribute('minlength'), '10');
        assert.equal(f.input(id).getAttribute('maxlength'), '128');
    }
    assert.equal(f.document.querySelector('.reset-header h1').textContent, 'Nouveau mot de passe');
    f.passwords();
    await f.submit();
    assert.deepEqual(f.requests, [{ url: '/.netlify/functions/confirm-password-reset',
        method: 'POST', body: { token: 'isolated-link', password: 'Isolated123!' } }]);
    assert.match(f.input('successMessage').textContent, /mot de passe a été modifié/);
    assert.equal(f.input('errorMessage').style.display, 'none');
    assert.equal(f.timers.length, 1);
    f.timers[0].handler();
    assert.deepEqual(f.redirects, ['connexion.html']);
});

test('Mismatched confirmation never sends a request and lets the user correct it', async () => {
    const f = fixture('?token=isolated-link');
    f.passwords('Isolated123!', 'Different456!');
    await f.submit();
    assert.equal(f.requests.length, 0);
    assert.match(f.input('errorMessage').textContent, /ne correspondent pas/);
    assert.equal(f.button.disabled, false);
    assert.equal(f.input('newPassword').value, 'Isolated123!');
});

test('Expired link, invalid password and server outage have distinct messages and retain the form', async () => {
    for (const [error, message] of [
        ['RESET_LINK_INVALID', /invalide ou a expiré/],
        ['INVALID_RESET_REQUEST', /entre 10 et 128 caractères/],
        ['RESET_UNAVAILABLE', /service est momentanément indisponible/]
    ]) {
        const f = fixture('?token=isolated-link', async () => ({ ok: false, json: async () => ({ ok: false, error }) }));
        f.passwords();
        await f.submit();
        assert.match(f.input('errorMessage').textContent, message);
        assert.equal(f.input('successMessage').style.display, 'none');
        assert.equal(f.input('newPassword').value, 'Isolated123!');
        assert.equal(f.timers.length, 0);
        assert.equal(f.button.disabled, false);
    }
});

test('Malformed success response cannot claim the password was changed', async () => {
    const f = fixture('?token=isolated-link', async () => ({ ok: true, json: async () => { throw new Error('Invalid JSON'); } }));
    f.passwords();
    await f.submit();
    assert.match(f.input('errorMessage').textContent, /serveur n’a pas confirmé/);
    assert.equal(f.input('successMessage').style.display, 'none');
    assert.equal(f.timers.length, 0);
});

test('Two submissions during the same pending save make one request', async () => {
    let resolve;
    const pending = new Promise(done => { resolve = done; });
    const f = fixture('?token=isolated-link', () => pending);
    f.passwords();
    const first = f.submit();
    await f.submit();
    assert.equal(f.requests.length, 1);
    assert.equal(f.button.disabled, true);
    resolve({ ok: true, json: async () => ({ ok: true }) });
    await first;
    assert.equal(f.timers.length, 1);
});

test('Opening the file directly prevents server calls and links to HTTP without losing the reset token', async () => {
    for (const search of ['', '?token=isolated-link']) {
        const f = fixture(search, undefined, 'file:');
        assert.equal(f.button.disabled, true);
        assert.match(f.input('errorMessage').textContent, /serveur local/);
        assert.equal(f.input('errorMessage').querySelector('a').getAttribute('href'),
            'http://localhost:8899/reset-password.html' + search.replace('?token=', '#token='));
        await f.submit();
        assert.equal(f.requests.length, 0);
    }
});

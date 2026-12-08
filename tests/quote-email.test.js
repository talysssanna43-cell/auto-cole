const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {
    adminQuoteEmailHtml,
    buildQuotePdf,
    clientQuoteEmailHtml,
    quoteFileName
} = require('../netlify/functions/_lib/quote-pdf');
const { _test } = require('../netlify/functions/submit-quote');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { parseHTML } = require('linkedom');
const { PDFDocument } = require('pdf-lib');
const { extractPdfText } = require('./helpers/pdf-text.cjs');

function validPayload(overrides = {}) {
    return {
        prenom: 'Naila',
        nom: 'Test',
        age: 18,
        nationalite: 'Française',
        email: 'naila@example.com',
        telephone: '06 12 34 56 78',
        financement: 'CPF',
        organisme: 'Mon Compte Formation',
        organisme_email: '',
        pack_id: 'tarif-chill-20',
        code_option: 'with_code',
        amount: 119600,
        hours: 20,
        transmission: 'manual',
        disponibilite: 'Flexible',
        objectif: 'Budget',
        message: 'Je souhaite commencer rapidement.',
        ...overrides
    };
}

function validQuote(overrides = {}) {
    const quote = _test.normalizeQuoteRequest(validPayload(overrides));
    assert.equal(_test.validateQuoteRequest(quote), '');
    return quote;
}

test('le PDF du devis contient une référence et un montant validés', () => {
    const quote = validQuote();
    const pdf = buildQuotePdf(quote);
    const source = extractPdfText(pdf);

    assert.equal(pdf.subarray(0, 8).toString(), '%PDF-1.4');
    assert.ok(pdf.length > 2000);
    assert.match(source, new RegExp(quote.reference));
    assert.match(source, /1\s196,00 €/);
    assert.match(source.replace(/\s+/g,' '), /sans réduction/i);
    assert.match(source, /TOTAL DU PACK TTC/);
    assert.equal(quoteFileName(quote.reference), `Devis_Auto_Ecole_Breteuil_${quote.reference}.pdf`);
});

test('les e-mails client et admin annoncent et joignent le même devis', () => {
    const quote = validQuote();
    quote.prenom = '<Naila>';
    const clientHtml = clientQuoteEmailHtml(quote);
    const adminHtml = adminQuoteEmailHtml(quote);

    assert.match(clientHtml, /joint à cet e-mail au format PDF/);
    assert.match(clientHtml, /1196,00 EUR TTC/);
    assert.match(adminHtml, /Le PDF envoyé au client est également joint/);
    assert.doesNotMatch(clientHtml, /<Naila>/);
    assert.match(clientHtml, /&lt;Naila&gt;/);
});

test('une offre ou un prix modifié dans le navigateur est refusé', () => {
    const alteredPrice = _test.normalizeQuoteRequest(validPayload({ amount: 100 }));
    const alteredTransmission = _test.normalizeQuoteRequest(validPayload({ transmission: 'auto' }));

    assert.equal(_test.validateQuoteRequest(alteredPrice), 'INVALID_OFFER');
    assert.equal(_test.validateQuoteRequest(alteredTransmission), 'INVALID_OFFER');
    for (const [tier, previousQuoteTotal] of [['chill', 169600], ['premium', 189600], ['accelere', 209600]]) {
        const retiredPack = _test.normalizeQuoteRequest(validPayload({
            pack_id: `tarif-${tier}-30`, hours: 30, amount: previousQuoteTotal
        }));
        assert.equal(_test.validateQuoteRequest(retiredPack), 'INVALID_OFFER');
    }
});

test('le tarif organisme reste identique pendant et après une promotion publique', () => {
    for (const date of ['2026-12-01T00:00:00+01:00', '2027-01-06T00:00:00+01:00']) {
        const pricing = { offerAt: new Date(date) };
        const directPurchase = _test.normalizeQuoteRequest(validPayload({ pack_id: 'tarif-accelere-20', amount: 89900 }));
        assert.equal(_test.validateQuoteRequest(directPurchase, pricing), 'INVALID_OFFER');
        const funded = _test.normalizeQuoteRequest(validPayload({ pack_id: 'tarif-accelere-20', amount: 169600 }));
        assert.equal(_test.validateQuoteRequest(funded, pricing), '');
        assert.equal(funded.partnerExamBundle.baseCents, 159500);
        assert.equal(funded.pricingTerms.promotionEndsAt, undefined);
    }
});

test('le devis public demande le statut du code et envoie le montant organisme affiché', async () => {
    const source = fs.readFileSync(require.resolve('../devis.html'), 'utf8');
    const { document, window } = parseHTML(source);
    const script = Array.from(document.querySelectorAll('script')).find(node => node.textContent.includes('function updateQuotePrice'));
    const form = document.querySelector('.quote-form');
    const pack = document.getElementById('forfait');
    const code = document.getElementById('quoteCode');
    const status = document.getElementById('quoteTrainingPrice');
    const calls = [];
    let selectedOptions = [];
    let codeValue = '';
    class QuoteFormData {
        get(name) { return form.querySelector('[name="' + name + '"]')?.value || ''; }
    }
    Object.defineProperty(pack, 'selectedOptions', { get: () => selectedOptions });
    Object.defineProperty(code, 'value', { get: () => codeValue, set: value => { codeValue = value; } });
    form.querySelectorAll('[required]').forEach(input => { input.checkValidity = () => true; });
    const browser = {
        AEBFinancedPackPrices: require('../assets/js/financed-pack-prices'),
        location: { search: '' },
        scrollTo() {},
        addEventListener() {}
    };
    vm.runInNewContext(script.textContent, {
        document, window: browser, Intl, URLSearchParams, FormData: QuoteFormData, console,
        fetch: async (url, request) => {
            calls.push(JSON.parse(request.body));
            return { ok: true, json: async () => ({ ok: true, reference: 'DEVIS-TEST' }) };
        }
    });
    const advance = () => Array.from(form.querySelectorAll('[data-next-step]')).forEach(button =>
        button.dispatchEvent(new window.Event('click')));
    const send = () => form.dispatchEvent(new window.Event('submit', { cancelable: true }));

    const selected = pack.querySelector('[data-pack-id="tarif-accelere-20"]');
    const financedOptions = Array.from(pack.querySelectorAll('[data-financed-transmission] option'));
    assert.equal(financedOptions.length,20);
    assert.ok(financedOptions.every(option => !option.dataset.packId.endsWith('-30')));
    assert.equal(selected.dataset.price, '1595');
    assert.equal(code.disabled, true);
    selectedOptions = [selected];
    pack.dispatchEvent(new window.Event('change'));
    assert.equal(code.disabled, false);
    assert.equal(code.required, true);
    send();
    assert.equal(calls.length, 0);
    code.value = 'with_code';
    code.dispatchEvent(new window.Event('change'));
    assert.match(status.textContent, /sans réduction · 1\s696\s€ TTC, accompagnement et examen du code inclus/);
    code.value = 'without_code';
    code.dispatchEvent(new window.Event('change'));
    assert.match(status.textContent, /1\s660\s€ TTC, accompagnement inclus/);
    document.getElementById('message').value = 'Texte conservé';
    advance();
    send();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].amount, 166000);
    assert.equal(calls[0].code_option, 'without_code');
    assert.equal(calls[0].message, 'Texte conservé');
    assert.match(browser.location.href, /DEVIS-TEST$/);
});

test('le formulaire passe uniquement par la fonction serveur de devis PDF', () => {
    const source = fs.readFileSync(require.resolve('../devis.html'), 'utf8');
    const functionSource = fs.readFileSync(require.resolve('../netlify/functions/submit-quote.js'), 'utf8');

    assert.match(source, /fetch\('\/.netlify\/functions\/submit-quote'/);
    assert.doesNotMatch(source, /formsubmit\.co/);
    assert.doesNotMatch(source, /\.from\('demandes_devis'\)/);
    assert.match(functionSource, /validatePurchase\(/);
    assert.match(functionSource, /attachments:\s*\[pdfAttachment\]/);
});

test('chaque formule du formulaire reçoit son contenu depuis le serveur, jamais depuis le navigateur', () => {
    const { document } = parseHTML(fs.readFileSync(require.resolve('../devis.html'), 'utf8'));
    for (const option of document.querySelectorAll('option[data-pack-id]')) {
        const training = option.parentElement.hasAttribute('data-financed-training');
        const base = Number(option.dataset.price);
        const accompaniment = option.dataset.transmission === 'auto' ? 80 : 65;
        const amount = training ? base + accompaniment + 36 : base;
        const quote = validQuote({ pack_id: option.dataset.packId, hours: Number(option.dataset.hours),
            amount: Math.round(amount * 100), transmission: option.dataset.transmission,
            packDetails: { included: ['Prestation inventée'], amountCents: 1 } });
        assert.ok(quote.packDetails.included.length, option.dataset.packId);
        assert.equal(quote.packDetails.included.includes('Prestation inventée'), false);
        if (quote.hours && quote.packId !== 'am') assert.ok(quote.packDetails.included.some(text => text.startsWith(`${quote.hours} cours de conduite de 45 minutes, soit `)));
        const source=extractPdfText(buildQuotePdf(quote));
        assert.equal((source.match(/TOTAL DU PACK TTC/g)||[]).length,1);
        assert.ok(source.replace(/\s+/g,'').includes(`${(quote.amountCents/100).toFixed(2).replace('.', ',')}€`));
    }
});

test('les six packs permis B détaillent conduite effective, préparation, code et conditions du calendrier', () => {
    const definitions = [['chill',20,119600,'manual'],['premium',20,139600,'manual'],['accelere',20,169600,'manual'],
        ['chill-auto',13,101100,'auto'],['premium-auto',13,121100,'auto'],['accelere-auto',13,141100,'auto']];
    definitions.forEach(([family,hours,amount,transmission]) => {
        const quote = validQuote({pack_id:`tarif-${family}-${hours}`,hours,amount,transmission});
        const actual = quote.packDetails;
        assert.ok(actual.included.some(text=>text.startsWith(`${hours} cours de conduite de 45 minutes`)),family);
        assert.ok(actual.included.includes('Évaluation initiale'));
        assert.ok(actual.included.some(text=>text.includes('Code en ligne')&&text.includes('un an')));
        assert.ok(actual.conditions.some(text=>text.includes('15 minutes')&&text.includes('ne constituent pas du temps de conduite effective')));
        assert.ok(actual.included.some(text=>text.includes('ETG')));
        assert.ok(actual.included.some(text=>text.includes('accompagnement à l’épreuve pratique')));
        if(family.startsWith('accelere')){
            assert.ok(actual.included.includes('Planning de formation accélérée en 30 jours'));
            assert.ok(actual.included.includes('Cours de conduite disponibles le samedi'));
            assert.ok(actual.conditions.some(text=>text.includes('places attribuées par l’administration')));
        }else{
            assert.ok(actual.notIncluded.includes('Planning de formation accélérée en 30 jours'));
            if(family.startsWith('premium'))assert.ok(actual.conditions.some(text=>text.includes('sous 30 jours après validation du niveau et du dossier')));
            else assert.ok(actual.notIncluded.includes('Demande de convocation à l’examen sous 30 jours'));
        }
    });
});

test('les packs accompagnés et supervisés conservent coach, livret et rendez-vous dans les deux transmissions', () => {
    for(const [family,age] of [['aac',15],['supervisee',18]])for(const [suffix,hours,amount,transmission] of [['',20,99000,'manual'],['-auto',13,75500,'auto']]){
        const quote=validQuote({pack_id:`tarif-${family}${suffix}-${hours}`,hours,amount,transmission});
        assert.ok(quote.packDetails.included.includes('Suivi de formation par un coach'));
        assert.ok(quote.packDetails.included.includes('Livret d’apprentissage en ligne'));
        assert.ok(quote.packDetails.included.some(text=>text.startsWith('Rendez-vous préalable')));
        assert.ok(quote.packDetails.conditions.some(text=>text.includes(`dès ${age} ans`)));
    }
});

test('les demandes longues passent sur plusieurs pages sans perdre le détail du pack ni la fin du message', async () => {
    const quote=validQuote({pack_id:'tarif-aac-auto-13',hours:13,amount:75500,transmission:'auto',
        prenom:'W'.repeat(100),nom:'W'.repeat(100),organisme:'W'.repeat(180),message:'W'.repeat(1150)+' FIN_DU_MESSAGE'});
    const pdf=buildQuotePdf(quote),parsed=await PDFDocument.load(pdf),source=extractPdfText(pdf);
    assert.ok(parsed.getPageCount()>1);
    assert.match(source,/FIN_DU_MESSAGE/);
    assert.match(source,/Livret d’apprentissage en ligne/);
    assert.match(source,/Rendez-vous préalable à la conduite accompagnée/);
    assert.equal((source.match(/755,00 €/g)||[]).length,1);
    for(const page of parsed.getPages()){assert.equal(page.getWidth(),595);assert.equal(page.getHeight(),842);}
});

test('la demande conserve le descriptif et les deux destinataires reçoivent le même PDF sans envoi réel', async () => {
    const filename=require.resolve('../netlify/functions/submit-quote'),original=createRequire(filename),inserts=[],emails=[];
    const context=vm.createContext({exports:{},Buffer,console:{error(){}},require(id){
        if(id==='./_lib/auth')return {getEnv:()=>null,getSupabaseAdmin:()=>({from(table){assert.equal(table,'demandes_devis');return {insert:async row=>{inserts.push(row);return {error:null};}};}})};
        if(id==='./_lib/exam-email')return {sendResendEmail:async email=>{emails.push(email);return {id:'synthetic-email'};}};
        if(id==='./_lib/rate-limit')return {consumeRateLimit:()=>({allowed:true})};
        return original(id);
    }});
    vm.runInContext(fs.readFileSync(filename,'utf8'),context);
    const output=await context.exports.handler({httpMethod:'POST',headers:{},body:JSON.stringify(validPayload({pack_id:'tarif-premium-auto-13',hours:13,amount:121100,transmission:'auto'}))});
    assert.equal(output.statusCode,200);assert.equal(inserts.length,1);assert.equal(emails.length,2);
    assert.match(inserts[0].message,/13 cours de conduite/);assert.match(inserts[0].message,/Évaluation initiale/);
    assert.equal(emails[0].attachments[0].content,emails[1].attachments[0].content);
    for(const email of emails){assert.match(email.html,/13 cours de conduite/);assert.match(email.html,/Évaluation initiale/);assert.match(email.html,/Non inclus/);assert.equal((email.html.match(/1211,00 EUR TTC/g)||[]).length,1);}
});

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

const sources = ['accelerated-tariffs-hero', 'permit-tariffs-hero', 'aac-tariffs-hero', 'overview-tariffs-hero'];
const variants = {
    overview: '',
    'permis-manual': '?formation=permis&transmission=manual',
    'permis-auto': '?formation=permis&transmission=auto',
    aac: '?formation=aac&transmission=manual',
    accelere: '?formation=accelere&transmission=manual'
};
const selector = `(function(){var p=new URLSearchParams(window.location.search),f=p.get('formation');document.documentElement.dataset.tariffsHero=f==='permis'?'permis-'+(p.get('transmission')==='auto'?'auto':'manual'):f==='aac'||f==='accelere'?f:'overview';})();`;

function renderVariant(root, key, search) {
    const { document } = parseHTML('<html><head></head><body><section class="hero"></section></body></html>');
    const window = { location: new URL('https://autoecolebreteuil.com/tarifs.html' + search) };
    const context = vm.createContext({ document, window, URLSearchParams });
    for (const source of sources) {
        vm.runInContext(fs.readFileSync(path.join(root, 'assets/js/' + source + '.js'), 'utf8'), context, { timeout: 1000 });
    }
    const hero = document.querySelector('.accelerated-hero');
    if (!hero) throw Error('Missing initial tariffs hero: ' + key);
    hero.setAttribute('data-tariffs-hero', key);
    return hero.outerHTML;
}

function build(root = path.resolve(__dirname, '..')) {
    const filename = path.join(root, 'tarifs.html');
    const original = fs.readFileSync(filename, 'utf8');
    const rendered = Object.fromEntries(Object.entries(variants).map(([key, search]) => [key, renderVariant(root, key, search)]));
    const runtime = fs.readFileSync(path.join(root, 'assets/js/tariffs-initial-render.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
    const alternatives = Object.fromEntries(Object.entries(rendered).filter(([key]) => key !== 'overview'));
    const block = '<!-- tariffs-initial:start -->\n' + rendered.overview + '\n'
        + '<script type="application/json" data-tariffs-templates>'
        + JSON.stringify(alternatives).replace(/</g, '\\u003c') + '</script>'
        + '\n<script data-tariffs-initial-render>\n' + runtime + '\n</script>\n<!-- tariffs-initial:end -->';
    let html;
    if (original.includes('<!-- tariffs-initial:start -->')) {
        html = original.replace(/<!-- tariffs-initial:start -->[\s\S]*?<!-- tariffs-initial:end -->/, block);
    } else {
        html = original.replace(/<section class="hero">[\s\S]*?<\/section>/, block);
        if (html === original) throw Error('Initial tariffs hero insertion point missing');
    }
    for (const source of sources) {
        html = html.replace(new RegExp('\\s*<script\\b[^>]*\\/' + source + '\\.js[^>]*><\\/script>', 'g'), '');
    }
    html = html.replace(/\s*<script data-tariffs-initial-state>[\s\S]*?<\/script>/g, '')
        .replace(/\s*<style data-tariffs-initial-state>[\s\S]*?<\/style>/g, '');
    html = html.replace(/\s*<\/head>/i, '\n    <script data-tariffs-initial-state>' + selector + '</script>\n'
        + '    <style data-tariffs-initial-state>html[data-tariffs-hero]:not([data-tariffs-hero="overview"]) [data-tariffs-hero="overview"]{display:none}</style>\n</head>');
    html = html.replace(/<body([^>]*)>/, (_, attrs) => {
        const { document } = parseHTML('<html><head></head><body' + attrs + '></body></html>');
        document.body.classList.add('tariffs-overview-page');
        return document.body.outerHTML.replace(/<\/body>$/, '');
    });
    if (html !== original) fs.writeFileSync(filename, html);
    return { changed: html !== original, variants: Object.keys(variants).length };
}

if (require.main === module) console.log(JSON.stringify(build(process.argv[2] && path.resolve(process.argv[2]))));
module.exports = { build, renderVariant, selector };

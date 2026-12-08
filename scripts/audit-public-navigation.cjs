// Read-only audit of public pages, links and local assets. No account or payment requests.
const fs = require('node:fs');
const path = require('node:path');
const { parseHTML } = require('linkedom');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const config = JSON.parse(fs.readFileSync(path.join(root, 'seo/pages.json'), 'utf8'));
const origin = new URL(config.site.baseUrl).origin;
const pages = [...new Set([...config.pages, ...(config.publishedArticles || [])]
    .map(page => page.file).concat(['connexion.html', 'inscription.html']))];
const documents = new Map(), broken = [], dynamicFragments = [], external = new Set(), checked = new Set();
function documentFor(file) {
    if (!documents.has(file)) documents.set(file, parseHTML(fs.readFileSync(path.join(root, file), 'utf8')).document);
    return documents.get(file);
}
function inspect(from, reference, kind) {
    if (!reference || /^(?:mailto:|tel:|javascript:|data:|blob:)/i.test(reference) || reference === '#') return;
    let url;
    try { url = new URL(reference, `${origin}/${from}`); } catch { broken.push({ from, reference, kind, reason: 'Invalid URL' }); return; }
    if (url.origin !== origin) { if (kind === 'link') external.add(url.href); return; }
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith('/.netlify/functions/')) return;
    const file = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '');
    const filename = path.resolve(root, file);
    const key = `${from}|${url.pathname}${url.hash}|${kind}`;
    if (checked.has(key)) return;
    checked.add(key);
    if (!filename.startsWith(root + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) {
        broken.push({ from, reference, kind, reason: 'Missing target' }); return;
    }
    if (kind === 'link' && url.hash && file.endsWith('.html')) {
        const id = decodeURIComponent(url.hash.slice(1));
        if (!documentFor(file).getElementById(id)) {
            // Some sections are deliberately created or selected by page scripts.
            const target = documentFor(file);
            const scripts = [...target.querySelectorAll('script')].map(script => {
                const source = script.getAttribute('src');
                if (!source) return script.textContent;
                const scriptFile = path.resolve(root, new URL(source, `${origin}/${file}`).pathname.slice(1));
                return scriptFile.startsWith(root + path.sep) && fs.existsSync(scriptFile) ? fs.readFileSync(scriptFile, 'utf8') : '';
            }).join('\n');
            const item = { from, reference, kind, reason: 'Fragment absent from HTML' };
            if (scripts.includes(id)) dynamicFragments.push(item); else broken.push(item);
        }
    }
}
for (const file of pages) {
    const document = documentFor(file);
    for (const link of document.querySelectorAll('a[href]')) inspect(file, link.getAttribute('href'), 'link');
    for (const node of document.querySelectorAll('script[src], link[rel="stylesheet"][href], img[src], source[src], video[src]')) {
        inspect(file, node.getAttribute('src') || node.getAttribute('href'), 'asset');
    }
    for (const node of document.querySelectorAll('[srcset]')) {
        for (const item of node.getAttribute('srcset').split(',')) inspect(file, item.trim().split(/\s/)[0], 'asset');
    }
}
// The shared menu and footer are also user-visible navigation.
const footer = fs.readFileSync(path.join(root, 'assets/js/site-footer.js'), 'utf8');
for (const match of footer.matchAll(/<a\b[^>]*href=["']([^"']+)["']/g)) inspect('index.html', match[1], 'link');
console.log(JSON.stringify({ pages: pages.length, checked: checked.size, broken, dynamicFragments, external: [...external].sort() }, null, 2));
process.exitCode = broken.length ? 1 : 0;

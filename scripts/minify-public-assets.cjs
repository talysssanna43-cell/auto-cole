const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseHTML } = require('linkedom');
const CleanCSS = require('clean-css');
const { minify } = require('terser');

const hash = content => crypto.createHash('sha256').update(content).digest('hex');
const escapeAttribute = value => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

async function build(root = path.resolve(__dirname, '..')) {
    const config = JSON.parse(fs.readFileSync(path.join(root, 'seo/pages.json'), 'utf8'));
    const origin = new URL(config.site.baseUrl).origin;
    // Pages outside the SEO catalog also need current versions of shared scripts.
    const otherPages = [
        '404.html', 'connexion.html', 'devis-envoye.html', 'inscription.html', 'inscription-success.html',
        'parrainage.html', 'recrutement-merci.html', 'reservation.html', 'reset-password.html', 'tarifs-new.html'
    ].filter(page => fs.existsSync(path.join(root, page)));
    const pages = [...new Set(config.pages.map(page => page.file).concat(otherPages))];
    const assets = new Map();
    const pendingPages = new Map();
    const performance = path.join(root, 'assets/performance');

    async function compile(reference, page) {
        const url = new URL(reference, origin + '/' + page);
        if (url.origin !== origin || !/^\/assets\/(?:js|css)\/[^?#]+\.(?:js|css)$/.test(url.pathname)) return null;
        if (assets.has(url.pathname)) return assets.get(url.pathname);
        const filename = path.resolve(root, '.' + url.pathname);
        if (!filename.startsWith(path.resolve(root) + path.sep)) throw Error('Asset outside site root');
        const source = fs.readFileSync(filename, 'utf8');
        let output;
        if (url.pathname.endsWith('.js')) {
            output = (await minify(source, {
                compress: false, mangle: false,
                format: { comments: /@license|@preserve|^!/, ascii_only: true }
            })).code;
        } else {
            // The final hash directory has the same depth as this rebasing target.
            const result = new CleanCSS({
                level: 0, inline: ['none'], rebase: true,
                rebaseTo: path.join(performance, 'min-placeholder')
            }).minify({ [filename]: { styles: source } });
            if (result.errors.length) throw Error(result.errors.join('\n'));
            output = result.styles;
        }
        const outputHash = hash(output);
        const target = `/assets/performance/min-${outputHash.slice(0, 12)}/${path.basename(filename)}`;
        const entry = {
            source: url.pathname, sourceHash: hash(source), target, outputHash,
            sourceBytes: Buffer.byteLength(source), outputBytes: Buffer.byteLength(output), output
        };
        assets.set(url.pathname, entry);
        return entry;
    }

    for (const page of pages) {
        const filename = path.join(root, page);
        const original = fs.readFileSync(filename, 'utf8');
        let cursor = 0;
        let updated = '';
        for (const match of original.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
            const { document } = parseHTML(match[0]);
            const node = document.querySelector('script,link');
            const attribute = node?.tagName === 'SCRIPT' ? 'src' : 'href';
            if (!node || !node.hasAttribute(attribute) || (node.tagName === 'LINK' && node.getAttribute('rel') !== 'stylesheet')) continue;
            const reference = node.getAttribute('data-minify-source') || node.getAttribute(attribute);
            const asset = await compile(reference, page);
            if (!asset) continue;
            const attributePattern = new RegExp(`(\\b${attribute}\\s*=\\s*)(["'])(.*?)\\2`, 'i');
            let tag = match[0].replace(attributePattern, `$1"${escapeAttribute(asset.target)}"`);
            if (!node.hasAttribute('data-minify-source')) {
                tag = tag.replace(/\s*\/?\s*>$/, ` data-minify-source="${escapeAttribute(reference)}">`);
            }
            updated += original.slice(cursor, match.index) + tag;
            cursor = match.index + match[0].length;
        }
        updated += original.slice(cursor);
        if (updated !== original) pendingPages.set(filename, updated);
    }

    // Compile everything before changing references, so a syntax error leaves HTML intact.
    for (const asset of assets.values()) {
        const filename = path.join(root, asset.target);
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        if (!fs.existsSync(filename) || fs.readFileSync(filename, 'utf8') !== asset.output) {
            fs.writeFileSync(filename, asset.output);
        }
    }
    for (const [filename, html] of pendingPages) fs.writeFileSync(filename, html);
    fs.mkdirSync(performance, { recursive: true });
    const entries = [...assets.values()].map(({ output, ...entry }) => entry);
    const manifest = { pages, assets: entries };
    fs.writeFileSync(path.join(performance, 'minification-manifest.json'), JSON.stringify(manifest, null, 2));
    return {
        pagesChanged: pendingPages.size, files: entries.length,
        sourceBytes: entries.reduce((sum, entry) => sum + entry.sourceBytes, 0),
        outputBytes: entries.reduce((sum, entry) => sum + entry.outputBytes, 0)
    };
}

if (require.main === module) {
    build(process.argv[2] && path.resolve(process.argv[2]))
        .then(result => console.log(JSON.stringify(result)))
        .catch(error => { console.error(error); process.exitCode = 1; });
}
module.exports = { build };

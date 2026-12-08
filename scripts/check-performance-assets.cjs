// Check the actual static directory, including generated image/font dependencies.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const checked = new Set();
function check(reference) {
    const relative = reference.replace(/^\//, '').split(/[?#]/)[0];
    if (checked.has(relative)) return;
    checked.add(relative);
    const filename = path.join(root, relative);
    if (!fs.existsSync(filename)) throw Error(`Performance dependency missing: ${relative}`);
    const expected = /-([a-f0-9]{12})\.(?:webp|png|woff2|css)$/.exec(relative)?.[1]
        || /\/min-([a-f0-9]{12})\/[^/]+\.(?:js|css)$/.exec(relative)?.[1];
    if (expected && crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex').slice(0, 12) !== expected) {
        throw Error(`Performance asset content differs from its URL: ${relative}`);
    }
    if (relative.endsWith('.css')) {
        for (const match of fs.readFileSync(filename, 'utf8').matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/g)) {
            const reference = match[1] ?? match[2] ?? match[3];
            if (/^(?:data:|https?:|\/\/|#)/i.test(reference)) continue;
            const url = new URL(reference, `https://autoecolebreteuil.com/${relative}`);
            check(url.pathname);
        }
    }
    if (relative.endsWith('/seasonal-pack-offer.js')) {
        for (const match of fs.readFileSync(filename, 'utf8').matchAll(/\/assets\/(?:campaigns\/pack-decorations\/[a-z-]+\.webp|seasonal-pack-decorations\.svg)/g)) {
            check(match[0]);
        }
    }
}
for (const filename of fs.readdirSync(root).filter(name => name.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(root, filename), 'utf8');
    const navigationSource = html.match(/data-navigation-source="([a-f0-9]{64})"/)?.[1];
    if (navigationSource && crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'assets/js/site-footer.js'))).digest('hex') !== navigationSource) {
        throw Error(`Navigation layout must be regenerated after changing site-footer.js: ${filename}`);
    }
    for (const match of html.matchAll(/\/?assets\/performance\/[a-zA-Z0-9._-]+\.(?:webp|png|woff2|css)/g)) check(match[0]);
    for (const match of html.matchAll(/\/?assets\/performance\/min-[a-f0-9]{12}\/[a-zA-Z0-9._-]+\.(?:js|css)/g)) check(match[0]);
    for (const reference of ['assets/vendor/supabase/supabase-2.43.4.js', 'assets/css/site-fonts.css', 'assets/js/stripe-loader.js', 'assets/js/inscription.js']) {
        if (html.includes(reference)) check(reference);
    }
}
for (const reference of ['assets/performance/Poppins-OFL.txt', 'assets/vendor/fontawesome/LICENSE.txt', 'assets/vendor/supabase/LICENSE']) check(reference);
const manifestPath = path.join(root, 'assets/performance/minification-manifest.json');
if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    for (const asset of manifest.assets) {
        const source = fs.readFileSync(path.join(root, asset.source));
        if (crypto.createHash('sha256').update(source).digest('hex') !== asset.sourceHash) {
            throw Error(`Minified asset must be regenerated: ${asset.source}`);
        }
        check(asset.target);
        if (crypto.createHash('sha256').update(fs.readFileSync(path.join(root, asset.target))).digest('hex') !== asset.outputHash) {
            throw Error(`Minified asset differs from manifest: ${asset.target}`);
        }
    }
}
console.log(`Performance assets and licenses verified: ${checked.size} dependencies.`);

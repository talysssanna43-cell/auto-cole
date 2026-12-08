const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

function renderStaticReviews(root) {
    const source = fs.readFileSync(path.join(root, 'assets/js/reviews.js'), 'utf8');
    const { document } = parseHTML('<!doctype html><html><body></body></html>');
    const context = vm.createContext({ document });
    vm.runInContext(source, context, { timeout: 1000 });
    return vm.runInContext(
        'GOOGLE_FALLBACK.reviews.map(review => renderReviewCard(review, { interactive: false })).join("")',
        context, { timeout: 1000 }
    ).replace(/[\t ]+$/gm, '');
}

function build(root = path.resolve(__dirname, '..')) {
    const filename = path.join(root, 'avis.html');
    const html = fs.readFileSync(filename, 'utf8');
    const marker = /<!-- STATIC-GOOGLE-REVIEWS:START -->[\s\S]*?<!-- STATIC-GOOGLE-REVIEWS:END -->/;
    if (!marker.test(html)) throw Error('Static Google review markers missing');
    const cards = renderStaticReviews(root);
    const updated = html.replace(marker, '<!-- STATIC-GOOGLE-REVIEWS:START -->\n' + cards + '\n                <!-- STATIC-GOOGLE-REVIEWS:END -->');
    if (updated !== html) fs.writeFileSync(filename, updated);
    return { cards: parseHTML(cards).document.querySelectorAll('.avis-card').length };
}

if (require.main === module) console.log(JSON.stringify(build(process.argv[2] && path.resolve(process.argv[2]))));
module.exports = { build, renderStaticReviews };

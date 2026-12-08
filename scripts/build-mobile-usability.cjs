const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const postcss = require('postcss');
const CleanCSS = require('clean-css');
const { parseHTML } = require('linkedom');

const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const excluded = /^(?:auto-|check-|debug-|fix-|force-|generate-|migrate-|setup-|sync-|test-|verify-|prototype-|apercu-|bilan-)/;
const mobileQuery = 'screen and (max-width: 768px), screen and (pointer: coarse) and (max-width: 1024px)';

function minimumFont(value) {
    const match = /^([\d.]+)(px|rem|em|%)$/i.exec(value.trim());
    if (match && Number(match[1]) > 0) return `max(14px, ${value.trim()})`;
    if (/^(?:clamp|calc|min|max|var)\(/i.test(value.trim())) return `max(14px, ${value.trim()})`;
    return null;
}

function fontFloors(source) {
    const output = postcss.root();
    const css = postcss.parse(source);
    css.walkRules(rule => {
        const declarations = [];
        rule.each(declaration => {
            if (declaration.type !== 'decl') return;
            let floor = declaration.prop === 'font-size' ? minimumFont(declaration.value) : null;
            if (declaration.prop === 'font') {
                const size = declaration.value.match(/(?:^|\s)([\d.]+(?:px|rem|em|%))(?=[\s/])/i)?.[1];
                if (size) floor = minimumFont(size);
            }
            if (floor) declarations.push(postcss.decl({ prop: 'font-size', value: floor, important: true }));
        });
        if (!declarations.length) return;
        // Keep the full typography cascade, including later larger headings.
        // Extra root specificity also survives older stylesheets linked in the body.
        const selectors = rule.selectors.map(selector => {
            const pseudo = selector.match(/(::[a-z-]+(?:\([^)]*\))?)$/i)?.[1] || '';
            const base = pseudo ? selector.slice(0, -pseudo.length) : selector;
            return `:root :is(${base})${pseudo}`;
        });
        let clone = postcss.rule({ selectors });
        clone.append(declarations);
        for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
            if (parent.type !== 'atrule' || !['media', 'supports', 'layer', 'container'].includes(parent.name)) return;
            const wrapper = postcss.atRule({ name: parent.name, params: parent.params });
            wrapper.append(clone);
            clone = wrapper;
        }
        output.append(clone);
    });
    return output.toString();
}

function build(root = path.resolve(__dirname, '..')) {
    const common = fs.readFileSync(path.join(root, 'assets/css/mobile-usability.css'), 'utf8');
    const configFile = path.join(root, 'seo/pages.json');
    const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
    const preserved = new Set((config.publishedArticles || []).map(page => page.file));
    const pages = fs.readdirSync(root).filter(name => name.endsWith('.html') && !excluded.test(name) && !preserved.has(name));
    const assets = new Set();
    let changed = 0;
    for (const name of pages) {
        const filename = path.join(root, name);
        const original = fs.readFileSync(filename, 'utf8');
        if (!/<meta\b[^>]*name=["']viewport["']/i.test(original) || !/<\/head>/i.test(original)) continue;
        const html = original.replace(/\s*<link\b[^>]*data-mobile-usability[^>]*>/gi, '');
        const { document } = parseHTML(html);
        const sources = [];
        for (const node of document.querySelectorAll('link[rel="stylesheet"], style')) {
            if (node.tagName === 'STYLE') { sources.push(node.textContent); continue; }
            const reference = node.getAttribute('data-minify-source') || node.getAttribute('href');
            if (!reference || /^(?:https?:)?\/\//.test(reference)) continue;
            const relative = reference.split(/[?#]/)[0].replace(/^\//, '');
            const cssPath = path.resolve(root, relative);
            if (!cssPath.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(cssPath)) continue;
            sources.push(fs.readFileSync(cssPath, 'utf8'));
        }
        // The assistant is loaded on demand and therefore has no initial stylesheet link.
        if (/site-assistant(?:\.js|\b)/.test(html)) sources.push(fs.readFileSync(path.join(root, 'assets/css/site-assistant.css'), 'utf8'));
        const floors = sources.map(fontFloors).filter(Boolean).join('\n');
        const css = common + (floors ? `\n@media ${mobileQuery} {\n${floors}\n}\n` : '');
        const result = new CleanCSS({ rebase: false }).minify(css);
        if (result.errors.length) throw Error(result.errors.join('\n'));
        const target = `/assets/performance/mobile-usability-${digest(result.styles).slice(0, 12)}.css`;
        const targetFile = path.join(root, target);
        fs.mkdirSync(path.dirname(targetFile), { recursive: true });
        fs.writeFileSync(targetFile, result.styles);
        assets.add(target);
        const updated = html.replace(/\s*<\/head>/i, `\n    <link data-mobile-usability rel="stylesheet" href="${target}">\n</head>`);
        if (updated !== original) { fs.writeFileSync(filename, updated); changed++; }
    }
    return { pages: pages.length, changed, stylesheets: assets.size };
}

if (require.main === module) console.log(JSON.stringify(build(process.argv[2] && path.resolve(process.argv[2]))));
module.exports = { build, minimumFont, fontFloors };

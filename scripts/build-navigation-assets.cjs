const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const postcss = require('postcss');
const CleanCSS = require('clean-css');
const { parseHTML } = require('linkedom');

function markupTemplate(source, name) {
    const template = source.slice(source.indexOf(`function ${name}()`)).match(/return `([\s\S]*?)`;/)?.[1];
    if (!template || template.includes('${')) throw Error(`Shared navigation template changed: ${name}`);
    return template;
}

function prepareNavigationMarkup(html, source) {
    const opening = /<(nav|header)\b[^>]*class="[^"]*\b(?:navbar|formation-nav)\b[^\"]*"[^>]*>/i.exec(html);
    if (!opening) return html;
    const tag = opening[1];
    const tags = new RegExp(`<\\/?${tag}\\b[^>]*>`, 'gi');
    tags.lastIndex = opening.index + opening[0].length;
    let depth = 1;
    let closing;
    while ((closing = tags.exec(html))) {
        depth += closing[0][1] === '/' ? -1 : 1;
        if (!depth) break;
    }
    if (depth) throw Error('Public navigation header has no closing tag');
    const end = tags.lastIndex;
    const { document } = parseHTML(`<html><head></head><body>${html.slice(opening.index, end)}</body></html>`);
    const header = document.body.firstElementChild;
    const classic = header.classList.contains('navbar');
    const links = header.querySelector(classic ? '.nav-menu' : '.formation-links');
    const inner = header.querySelector(classic ? '.nav-wrapper' : '.formation-nav-inner');
    if (!links || !inner) return html;

    header.classList.add('site-unified-navigation');
    header.dataset.navigationPrepared = 'true';
    links.innerHTML = markupTemplate(source, classic ? 'primaryNavigationMarkup' : 'formationNavigationMarkup');
    links.dataset.unifiedNavigation = 'true';
    const training = document.createElement(classic ? 'li' : 'div');
    training.className = 'site-training-menu';
    training.innerHTML = markupTemplate(source, 'trainingMenuMarkup');
    const tariffs = Array.from(links.children).find(item => {
        const link = classic ? item.querySelector(':scope > a[href]') : item;
        return link?.matches('a[href]') && link.getAttribute('href').split(/[?#]/)[0] === 'tarifs.html';
    });
    if (tariffs) tariffs.replaceWith(training);
    else links.appendChild(training);

    if (classic) {
        let toggle = inner.querySelector('.mobile-menu-toggle');
        if (!toggle) {
            toggle = document.createElement('button');
            toggle.className = 'mobile-menu-toggle';
            toggle.id = 'mobileMenuToggle';
            toggle.innerHTML = '<span></span><span></span><span></span>';
            inner.insertBefore(toggle, links);
        }
        toggle.type = 'button';
        toggle.setAttribute('aria-label', 'Ouvrir le menu');
        toggle.setAttribute('aria-expanded', 'false');
    } else {
        links.classList.add('site-enhanced-links');
        const brand = header.querySelector('.formation-brand');
        if (brand) {
            let image = brand.querySelector('picture') || brand.querySelector('img');
            if (!image) {
                image = document.createElement('img');
                image.src = 'assets/logo.png';
                image.alt = 'Auto-Ecole Breteuil';
                image.width = 332;
                image.height = 259;
            }
            const label = document.createElement('span');
            label.innerHTML = 'Auto-Ecole <strong>Breteuil</strong>';
            brand.replaceChildren(image, label);
        }
        const actions = inner.querySelector('.formation-nav-actions');
        if (actions) {
            const mobileActions = actions.cloneNode(true);
            mobileActions.className = 'site-mobile-nav-actions';
            mobileActions.removeAttribute('aria-hidden');
            links.appendChild(mobileActions);
        }
        let toggle = inner.querySelector('.site-formation-menu-toggle');
        if (!toggle) {
            toggle = document.createElement('button');
            toggle.className = 'site-formation-menu-toggle';
            toggle.innerHTML = '<i class="fas fa-bars" aria-hidden="true"></i>';
            inner.insertBefore(toggle, actions || null);
        }
        toggle.type = 'button';
        toggle.setAttribute('aria-label', 'Ouvrir le menu des formations');
        toggle.setAttribute('aria-expanded', 'false');
    }
    return html.slice(0, opening.index) + header.outerHTML + html.slice(end);
}

function build(root = path.resolve(__dirname, '..')) {
    const source = fs.readFileSync(path.join(root, 'assets/js/site-footer.js'), 'utf8');
    const sourceHash = crypto.createHash('sha256').update(source).digest('hex');
    const detector = source.match(/function isMobileNavigationDevice\(\) \{[\s\S]*?\n    \}/)?.[0];
    const template = source.slice(source.indexOf('function injectNavigationStyles(')).match(/style\.textContent = `([\s\S]*?)`;/)?.[1];
    if (!detector || !template) throw Error('Shared navigation source format changed');
    const styles = [false, true].map(mobile => {
        const replacements = {
            desktopHoverMedia: mobile ? '(min-width: 1681px)' : 'all',
            desktopZoomMedia: mobile ? 'not all' : '(max-width: 1680px)',
            mobileNavigationMedia: mobile ? '(max-width: 1680px)' : 'not all',
            compactPhoneMedia: mobile ? '(max-width: 560px)' : 'not all'
        };
        const css = postcss.parse(template.replace(/\$\{([a-zA-Z]+)\}/g, (_, key) => {
            if (!(key in replacements)) throw Error(`Unknown navigation placeholder: ${key}`);
            return replacements[key];
        }));
        css.walkRules(rule => {
            rule.selectors = rule.selectors.map(selector => `:where(html[data-site-mobile-navigation="${mobile}"]) ${selector}`);
        });
        return css.toString();
    }).join('\n');
    const result = new CleanCSS({ rebase: false }).minify(styles);
    if (result.errors.length) throw Error(result.errors.join('\n'));
    const stylesheet = `/assets/performance/navigation-${crypto.createHash('sha256').update(result.styles).digest('hex').slice(0, 12)}.css`;
    fs.mkdirSync(path.join(root, 'assets/performance'), { recursive: true });
    fs.writeFileSync(path.join(root, stylesheet), result.styles);
    const pages = new Set(JSON.parse(fs.readFileSync(path.join(root, 'seo/pages.json'), 'utf8')).pages
        .map(page => page.file).concat(['connexion.html', 'inscription.html']));
    const otherPages = fs.readdirSync(root).filter(file =>
        file.endsWith('.html') && !pages.has(file) && !/^(?:admin|espace-|moniteur-)/.test(file)
    );
    let changed = 0;
    for (const file of [...pages, ...otherPages]) {
        const filename = path.join(root, file);
        const original = fs.readFileSync(filename, 'utf8');
        const hasSharedHeader = /<(?:nav|header)\b[^>]*class="[^"]*\b(?:navbar|formation-nav)\b/.test(original);
        const hasArticleHeader = /<header\b[^>]*class="[^"]*\barticle-nav\b/.test(original);
        const hasSharedFooter = /<script\b[^>]*\bsrc="[^"]*\/site-footer\.js(?:\?[^"]*)?"/.test(original);
        if ((!hasSharedHeader && !hasArticleHeader) || (!pages.has(file) && !hasSharedFooter)) continue;

        let html = original;
        if (!/<script\b[^>]*\bdata-seasonal-offer-bar\b/.test(html)) {
            html = html.replace(/\s*<\/head>/i,
                '\n    <script data-seasonal-offer-bar src="/assets/js/seasonal-offer-bar.js?v=20261110" defer></script>\n</head>');
        }

        if (hasSharedHeader && pages.has(file)) {
            html = html.replace(/\s*<script\b[^>]*data-navigation-performance[^>]*>[\s\S]*?<\/script>/g, '')
                .replace(/\s*<link\b[^>]*data-navigation-performance[^>]*>/g, '')
                .replace(/\s*<link\b[^>]*data-site-mobile-nav[^>]*>/g, '');
            html = prepareNavigationMarkup(html, source);
            html = html.replace(/\s*<\/head>/i, `\n    <script data-navigation-performance>(function(){${detector}\n` +
                'document.documentElement.dataset.siteMobileNavigation=String(isMobileNavigationDevice());})();</script>\n' +
                `    <link data-navigation-performance data-navigation-source="${sourceHash}" rel="stylesheet" href="${stylesheet}">\n` +
                '    <link data-site-mobile-nav rel="stylesheet" href="/assets/css/site-mobile-nav.css?v=20261019b">\n</head>');
        }
        if (html !== original) { fs.writeFileSync(filename, html); changed++; }
    }
    return { changed, stylesheet, sourceHash };
}

if (require.main === module) console.log(JSON.stringify(build(process.argv[2] && path.resolve(process.argv[2]))));
module.exports = { build, prepareNavigationMarkup };

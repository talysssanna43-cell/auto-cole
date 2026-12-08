const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseHTML } = require('linkedom');

const root = path.resolve(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'seo', 'pages.json'), 'utf8'));
const publishedLegalPages = new Set(['cgv.html', 'confidentialite.html', 'mentions-legales.html', 'resiliation.html', 'retractation.html']);

function visibleText(html) {
    return html
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&eacute;/gi, 'é')
        .replace(/&egrave;/gi, 'è')
        .replace(/&agrave;/gi, 'à')
        .replace(/&ocirc;/gi, 'ô')
        .replace(/&icirc;/gi, 'î')
        .replace(/&amp;/gi, '&')
        .replace(/\s+/g, ' ')
        .trim();
}

test('chaque page SEO possède un titre, une description, une canonical et un seul H1', () => {
    const titles = new Set();
    const descriptions = new Set();
    for (const page of config.pages) {
        const html = fs.readFileSync(path.join(root, page.file), 'utf8');
        assert.equal((html.match(/<h1\b/gi) || []).length, 1, `${page.file}: H1`);
        assert.match(html, new RegExp(`<title>${page.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</title>`));
        const description = html.match(/<meta name="description" content="([^"]+)">/)?.[1];
        assert.ok(description && description.length <= 180, `${page.file}: description`);
        if (publishedLegalPages.has(page.file)) {
            // Keep the concise descriptions already published for legal services.
            assert.equal(page.descriptionPolicy, 'published-legal', page.file);
            assert.equal(description, page.description, `${page.file}: description légale modifiée`);
        } else {
            assert.equal(page.descriptionPolicy, undefined, page.file);
            assert.ok(description.length >= 80, `${page.file}: description commerciale trop courte`);
        }
        assert.match(html, new RegExp(`<link rel="canonical" href="${config.site.baseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
        assert.equal((html.match(/application\/ld\+json/gi) || []).length, 1, `${page.file}: JSON-LD`);
        assert.ok(!titles.has(page.title), `${page.file}: titre dupliqué`);
        assert.ok(!descriptions.has(description), `${page.file}: description dupliquée`);
        titles.add(page.title);
        descriptions.add(description);
    }
});

test('les données structurées locales sont valides sur toutes les pages', () => {
    for (const page of config.pages) {
        const html = fs.readFileSync(path.join(root, page.file), 'utf8');
        const source = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i)?.[1];
        assert.ok(source, `${page.file}: JSON-LD absent`);
        const schema = JSON.parse(source);
        const graph = schema['@graph'] || [];
        const business = graph.find((item) => [item['@type']].flat().includes('LocalBusiness'));
        assert.ok([business?.['@type']].flat().includes('Organization'), `${page.file}: Organization`);
        assert.equal(business?.telephone, config.site.telephone, `${page.file}: téléphone structuré`);
        assert.equal(business?.address?.streetAddress, config.site.streetAddress, `${page.file}: adresse structurée`);
        assert.equal(business?.address?.postalCode, config.site.postalCode, `${page.file}: code postal structuré`);
        const offers = business?.hasOfferCatalog?.itemListElement || [];
        assert.equal(offers.length, config.site.services.length, `${page.file}: catalogue de formations`);
        assert.deepEqual(
            offers.map((offer) => offer.itemOffered?.name),
            config.site.services.map((service) => service.name),
            `${page.file}: noms des formations`
        );
    }
});

test('les H1 reprennent les intentions de recherche définies', () => {
    for (const page of config.pages) {
        const html = fs.readFileSync(path.join(root, page.file), 'utf8');
        const h1 = visibleText((html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/i) || [''])[0]).toLocaleLowerCase('fr');
        for (const term of page.h1Includes) {
            assert.ok(h1.includes(term.toLocaleLowerCase('fr')), `${page.file}: H1 sans "${term}"`);
        }
    }
});

test('aucune URL de production ne dépend de l’ancien domaine inexistant', () => {
    const files = config.pages.map((page) => page.file).concat([
        'assets/js/site-footer.js',
        'scripts/vapi-assistant-config.js',
        'netlify/functions/vapi-webhook.js'
    ]);
    for (const file of files) {
        const content = fs.readFileSync(path.join(root, file), 'utf8');
        assert.doesNotMatch(content, /https:\/\/auto-ecole-breteuil\.fr/i, file);
    }
});

test('le sitemap ne contient que les URLs publiques configurées', () => {
    const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
    const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
    assert.deepEqual(urls, [...config.pages, ...(config.publishedArticles || [])].map((page) => `${config.site.baseUrl}${page.path}`));
    assert.doesNotMatch(sitemap, /admin-|espace-|connexion|test-/);
});

test('les variantes sans extension redirigent vers les URLs canoniques', () => {
    const netlify = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
    for (const page of config.pages) {
        if (page.path === '/') continue;
        const extensionless = page.path.replace(/\.html$/, '');
        const block = new RegExp(
            `\\[\\[redirects\\]\\]\\s+from = "${extensionless.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s+to = "${page.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s+status = 301\\s+force = true`
        );
        assert.match(netlify, block, `${extensionless}: redirection canonique absente`);
    }
});

test('les utilitaires SEO de l audit Semrush sont présents', () => {
    const login = fs.readFileSync(path.join(root, 'connexion.html'), 'utf8');
    const article = fs.readFileSync(path.join(root, 'boite-automatique-ou-manuelle.html'), 'utf8');
    const llms = fs.readFileSync(path.join(root, 'llms.txt'), 'utf8');
    assert.match(login, /<meta name="robots" content="index,follow">/);
    assert.match(login, /<link rel="canonical" href="https:\/\/autoecolebreteuil\.com\/connexion\.html">/);
    assert.doesNotMatch(article, /interieur\.gouv\.fr\/actualites\/communiques-de-presse/);
    assert.match(article, /securite-routiere\.gouv\.fr\/infolettres\/003eb5-infolettre-de-la-securite-routiere-272/);
    assert.match(llms, /^# Auto-Ecole Breteuil/m);
    assert.match(llms, /https:\/\/autoecolebreteuil\.com\/tarifs\.html/);
});

test('les pages sans pied statique proposent des liens utiles sans JavaScript', () => {
    for (const page of config.pages) {
        const html = fs.readFileSync(path.join(root, page.file), 'utf8');
        if (/<footer\b/i.test(html)) continue;
        assert.match(html, /<!-- AUTO-SEO:NOSCRIPT-START -->[\s\S]*<noscript>[\s\S]*aria-label="Liens utiles"/);
        for (const target of config.pages) {
            assert.match(html, new RegExp(`href="${target.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`), `${page.file}: lien absent vers ${target.path}`);
        }
    }
});

test('l’accueil répond aux informations locales essentielles', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const text = visibleText(html);
    for (const expected of [
        '1A rue Édouard Delanglade',
        '13006 Marseille',
        'Castellane',
        'Estrangin',
        'Vieux-Port',
        'Baille',
        'Joliette',
        'Notre-Dame-du-Mont',
        'Lun-Ven 17h-19h',
        'Lun-Sam 7h-19h',
        'boîte manuelle',
        'boîte automatique',
        'conduite accompagnée',
        'formation accélérée'
    ]) {
        assert.ok(text.toLocaleLowerCase('fr').includes(expected.toLocaleLowerCase('fr')), `accueil sans ${expected}`);
    }
    for (const href of ['tel:+33491533698', 'devis.html', 'inscription.html', 'tarifs.html', 'avis.html']) {
        assert.match(html, new RegExp(`href=["']${href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), `accueil sans lien ${href}`);
    }
});

test('les liens internes des pages SEO pointent vers des fichiers existants', () => {
    for (const page of config.pages) {
        const html = fs.readFileSync(path.join(root, page.file), 'utf8');
        const links = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi)].map((match) => match[1]);
        for (const href of links) {
            if (/^(?:https?:|mailto:|tel:|javascript:|#)/i.test(href)) continue;
            const pathname = href.split(/[?#]/)[0];
            if (!pathname || pathname.startsWith('/.netlify/')) continue;
            const target = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.replace(/^\//, ''));
            assert.ok(fs.existsSync(path.join(root, target)), `${page.file}: lien cassé vers ${href}`);
        }
    }
});

test('les pages privées restent hors index', () => {
    const robots = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
    const netlify = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
    for (const privatePath of ['/admin-', '/espace-', '/connexion-', '/inscription']) {
        assert.ok(!robots.includes(`Disallow: ${privatePath}`), `robots masque le noindex de ${privatePath}`);
    }
    assert.match(robots, new RegExp(`Sitemap: ${config.site.baseUrl}/sitemap\\.xml`));
    assert.match(netlify, /X-Robots-Tag\s*=\s*"noindex,[^"]*noarchive"/);
    assert.doesNotMatch(netlify, /for = "\/connexion(?:\*|\.html)"\s+\[headers\.values\]\s+X-Robots-Tag = "noindex/);
    for (const route of ['/connexion-*', '/reset-password.html', '/admin-*', '/espace-*']) {
        const rule = netlify.split('[[headers]]').find(block => block.includes(`for = "${route}"`));
        assert.match(rule || '', /X-Robots-Tag = "noindex, nofollow, noarchive"/, route);
    }
    for (const file of ['admin-inscription.html', 'espace-eleve.html', 'inscription.html']) {
        const html = fs.readFileSync(path.join(root, file), 'utf8');
        assert.match(html, /<meta name="robots" content="noindex,nofollow,noarchive">/, `${file}: noindex absent`);
    }
    for (const sourcePath of ['/scripts/*', '/seo/*', '/docs/*', '/netlify/*', '/netlify.toml', '/.env*']) {
        assert.ok(netlify.includes(`from = "${sourcePath}"`), `source technique exposée: ${sourcePath}`);
    }
});

test('la page Tarifs ne conserve aucun ancien pied de page dans son HTML', () => {
    const pricingPage = fs.readFileSync(path.join(root, 'tarifs.html'), 'utf8');
    assert.doesNotMatch(pricingPage, /<footer\b/i);
    assert.doesNotMatch(pricingPage, /04 91 37 28 28|contact@auto-ecole-breteuil\.fr/i);
    assert.match(pricingPage, /assets\/js\/site-footer\.js\?v=[^"']+/);
});

test('la preuve sociale Google reste cohérente dans les affichages de secours', () => {
    const homepage = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const reviewsPage = fs.readFileSync(path.join(root, 'avis.html'), 'utf8');
    const reviewsClient = fs.readFileSync(path.join(root, 'assets/js/reviews.js'), 'utf8');
    const reviewsFunction = fs.readFileSync(path.join(root, 'netlify/functions/google-reviews.js'), 'utf8');
    for (const [file, content] of [
        ['index.html', homepage],
        ['avis.html', reviewsPage]
    ]) {
        assert.match(content, /184 avis Google/, `${file}: nombre d'avis`);
        assert.match(content, /4,6/, `${file}: note Google`);
    }
    for (const [file, content] of [
        ['assets/js/reviews.js', reviewsClient],
        ['netlify/functions/google-reviews.js', reviewsFunction]
    ]) {
        assert.match(content, /rating:\s*4\.6/, `${file}: note de secours`);
        assert.match(content, /total:\s*184/, `${file}: nombre de secours`);
    }
});

test('la navigation publique regroupe clairement les formations au permis de conduire', () => {
    const navigation = fs.readFileSync(path.join(root, 'assets/js/site-footer.js'), 'utf8');
    assert.match(navigation, /Permis de conduire/);
    for (const destination of [
        'permis-boite-manuelle.html',
        'permis-boite-automatique.html',
        'permis-accelere.html',
        'conduite-accompagnee.html',
        'financement-permis.html',
        'devis.html',
        'tarifs.html',
    ]) {
        assert.match(navigation, new RegExp(destination.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `menu sans ${destination}`);
    }
    assert.match(navigation, /aria-expanded/);
    assert.match(navigation, /site-formation-menu-toggle/);
    assert.match(navigation, /normalizeClassicNavigation/);
    assert.match(navigation, /normalizeFormationNavigation/);
    for (const item of ['Accueil', 'Recrutement', 'Qui sommes-nous', 'Tarifs', 'Contact']) {
        const occurrences = navigation.match(new RegExp(`>${item}<`, 'g')) || [];
        assert.ok(occurrences.length >= 2, `navigation commune sans ${item}`);
    }
    assert.match(navigation, /cleanToggle\.setAttribute\('aria-expanded'/);
    assert.doesNotMatch(navigation, /stych\.fr/i);
});

test('toutes les pages publiques utilisent les proportions communes de l en-tete', () => {
    const navigation = fs.readFileSync(path.join(root, 'assets/js/site-footer.js'), 'utf8');
    assert.match(navigation, /min-height:\s*132px/);
    assert.match(navigation, /font-size:\s*1\.85rem/);
    assert.match(navigation, /font-size:\s*1\.55rem/);
    assert.match(navigation, /min-height:\s*80px/);
    assert.match(navigation, /padding-inline:\s*80px/);
    assert.match(navigation, /width:\s*225px/);
    assert.doesNotMatch(navigation, /min-width:\s*1401px/);
    assert.doesNotMatch(navigation, /min-width:\s*981px/);
    assert.match(navigation, /max-width:\s*1680px/);
    assert.match(navigation, /userAgentDataMobile/);
    assert.match(navigation, /mobileNavigationDevice/);
    assert.match(navigation, /compactTouchScreen/);
    assert.match(navigation, /compactTouchViewport/);
    assert.match(navigation, /isMobileNavigationDevice/);
    assert.match(navigation, /injectNavigationStyles\(true\)/);

    for (const file of [
        'connexion.html',
        'reset-password.html',
        'conseiller.html',
        'inscription-success.html',
        'recrutement-merci.html',
        '404.html'
    ]) {
        const html = fs.readFileSync(path.join(root, file), 'utf8');
        assert.ok(parseHTML(html).document.querySelector('.navbar, .formation-nav'), `${file}: en-tete absent`);
        const scripts = Array.from(parseHTML(html).document.querySelectorAll('script[src]'));
        const sharedNavigation = scripts.map((script) => new URL(script.getAttribute('data-minify-source') || script.getAttribute('src'), config.site.baseUrl + '/'))
            .find((url) => url.pathname === '/assets/js/site-footer.js');
        assert.ok(sharedNavigation?.searchParams.get('v'), `${file}: navigation commune versionnee absente`);
    }
});

test('les sous-liens de formation réutilisent les cartes existantes de la page tarifs', () => {
    const pricingPage = fs.readFileSync(path.join(root, 'tarifs.html'), 'utf8');
    assert.match(pricingPage, /data-transmission="manual"/);
    assert.match(pricingPage, /data-transmission="auto"/);
    assert.match(pricingPage, /const requestedParams = new URLSearchParams\(window\.location\.search\)/);
    assert.match(pricingPage, /requestedFormation === 'accelere'/);
    assert.match(pricingPage, /automaticAcceleratedCard/);
    for (const price of [799, 829, 965, 565, 599, 775, 889, 639]) {
        assert.match(pricingPage, new RegExp(`>${price}<`), `tarif ${price} absent`);
    }
});

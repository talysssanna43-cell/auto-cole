// Public knowledge only: never index student pages, source files or private records.
const fs = require('node:fs');
const path = require('node:path');
const { parseHTML } = require('linkedom');
const { TARIF_PACK_PRICES_CENTS, PACK_PRICES_CENTS, INSTALLMENT_SURCHARGE_PERCENT } = require('../netlify/functions/_lib/catalog');
const { curriculumFor, lessonPlanFor } = require('../netlify/functions/_lib/student-journey');
const defaultRoot = path.resolve(__dirname, '..');
const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
function build(root = defaultRoot) {
    const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
    const configFile = path.join(root, 'seo/pages.json');
    const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
    const preserved = new Set((config.publishedArticles || []).map(page => page.path));
    const paths = [...new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => {
        const url = new URL(m[1]);
        if (url.origin !== 'https://autoecolebreteuil.com') throw new Error('Unexpected sitemap origin');
        return url.pathname === '/' ? '/index.html' : url.pathname;
    }))];
    const records = [];
    const pages = [];
    for (const url of paths) {
        if (!/^\/[a-z0-9/-]+\.html$/.test(url) || /admin|espace-|evaluation|connexion|inscription-success/.test(url)) continue;
        const file = path.join(root, url.slice(1));
        if (!fs.existsSync(file)) continue;
        let html = fs.readFileSync(file, 'utf8');
        const { document } = parseHTML(html);
        const title = clean(document.querySelector('title')?.textContent).split('|')[0].trim();
        document.querySelectorAll('script,style,nav,header,footer,form,noscript,template,svg,[hidden],[aria-hidden="true"],.old-price').forEach(n => n.remove());
        // Upcoming offers must not leak into search before their release.
        const publicText = text => text.length > 35 && text.length < 1400 && !/séjour|sejour|hébergement|hotel|hôtel/i.test(text);
        const content = document.querySelector('main') || document.body;
        let heading = title;
        const seen = new Set();
        for (const node of content.querySelectorAll('h1,h2,h3,h4,p,li,summary')) {
            const text = clean(node.textContent);
            if (/^H[1-4]$/.test(node.tagName)) { heading = text; continue; }
            if (!publicText(text) || seen.has(text)) continue;
            seen.add(text);
            records.push({ title: heading || title, page: title, text, url });
        }
        pages.push({ title, url });
        if (preserved.has(url)) continue;
        const tag = '<script src="/assets/js/site-assistant-loader.js?v=20261013-exam65" defer></script>';
        if (!html.includes('/assets/js/site-assistant-loader.js')) {
            html = html.replace('</body>', `${tag}\n</body>`);
            fs.writeFileSync(file, html);
        } else {
            const updated=html.replace(/site-assistant-loader\.js\?v=[^"']+/g,'site-assistant-loader.js?v=20261013-exam65');
            if(updated!==html) fs.writeFileSync(file,updated);
        }
    }
    // Only the static explanation, never the personal referral dashboard.
    const referral = parseHTML(fs.readFileSync(path.join(root, 'parrainage.html'), 'utf8')).document.querySelector('.how-it-works');
    if (referral) records.push({ title: 'Comment fonctionne le parrainage ?', page: 'Parrainage', text: clean(referral.textContent), url: '/parrainage.html' });
    const packs = Object.entries(TARIF_PACK_PRICES_CENTS).filter(([family]) => family !== 'zen' && family !== 'zen-auto')
        .flatMap(([family, volumes]) => Object.entries(volumes).map(([courses, cents]) => ({ family, courses: Number(courses), cents })));
    // Public syllabus only. Never serialize lesson reports or a student's progress.
    const curriculum = Object.fromEntries(['manual','auto'].map(transmission => {
        const user = {transmission_type:transmission};
        const groups = curriculumFor(user).map(group => ({id:group.id,short:group.short,title:group.title,
            themes:group.objectives.map(objective => ({id:objective.id,title:objective.title}))}));
        const drivingThemeIds = [...new Set(lessonPlanFor(user).flatMap(lesson => lesson.objectiveIds))];
        const onlineThemeIds = groups.filter(group => group.id === 'c4').flatMap(group => group.themes.map(theme => theme.id));
        return [transmission,{groups,drivingThemeIds,onlineThemeIds}];
    }));
    const meetingPoint = records.find(record => record.url === '/tarifs.html' && /^Les rendez-vous de conduite se font/.test(record.text));
    if (!meetingPoint) throw new Error('Driving meeting point missing from the public FAQ');
    fs.mkdirSync(path.join(root, 'assets/data'), { recursive: true });
    // Fees confirmed by the owner. Accompaniment amounts share the checkout catalog.
    const examFees = {
        codeCents: 3000,
        manualAccompanimentCents: PACK_PRICES_CENTS['carte-accompagnement-manual'],
        autoAccompanimentCents: PACK_PRICES_CENTS['carte-accompagnement-auto'],
        expressAccompanimentIncluded: true,
        installmentSurchargePercent: INSTALLMENT_SURCHARGE_PERCENT
    };
    fs.writeFileSync(path.join(root, 'assets/data/site-assistant.json'), JSON.stringify({ version: 1, pages, records, packs, examFees, curriculum, meetingPoint }));
    const studentFile = path.join(root, 'espace-eleve.html');
    const student = fs.readFileSync(studentFile, 'utf8');
    // Student support lives in the portal. Neither floating widget may cover its controls.
    const updated = student.replace(/\s*<script\b[^>]*\bsrc=["'][^"']*\/(?:site-assistant(?:-loader)?|support-ticket)\.js(?:\?[^"']*)?["'][^>]*>\s*<\/script>/gi, '');
    if (updated !== student) fs.writeFileSync(studentFile, updated);
    console.log(`Assistant: ${pages.length} pages publiques, ${records.length} extraits, ${packs.length} offres.`);
    return { pages, records, packs, examFees, curriculum, meetingPoint };
}
if (require.main === module) build();
module.exports = { build };

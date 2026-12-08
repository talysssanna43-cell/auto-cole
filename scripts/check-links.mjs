import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fetch from 'node-fetch';
import { parseHTML } from 'linkedom';
import { marked } from 'marked';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const privatePaths = /^\/(?:\.netlify\/|admin(?:[-/.]|$)|espace[-/]|connexion(?:[./]|$)|inscription(?:[-./]|$)|reset-password|logout|api\/)/i;

export function skipReason(url, origin) {
    if (!['http:', 'https:'].includes(url.protocol)) return 'Non-HTTP reference';
    if (url.username || url.password) return 'URL contains credentials';
    if (/^(?:localhost|.*\.localhost|.*\.local|127\..*|0\..*|10\..*|192\.168\..*|169\.254\..*|172\.(?:1[6-9]|2\d|3[01])\..*|\[.*\])$/i.test(url.hostname)) return 'Non-public host';
    if ([...url.searchParams.keys()].some(key => /^(?:token|access_token|password|session|api_key|apikey|email)$/i.test(key))) return 'Sensitive query parameter';
    if (url.origin === origin && privatePaths.test(url.pathname)) return 'Private or transactional route';
    return null;
}

export function htmlReferences(html, baseUrl) {
    const document = parseHTML(html).document;
    let base = baseUrl;
    try { base = new URL(document.querySelector('base[href]')?.getAttribute('href') || baseUrl, baseUrl).href; } catch {}
    return [...document.querySelectorAll('a[href], img[src], script[src], link[rel="stylesheet"][href], source[src], video[src]')]
        .map(node => ({
            reference: node.getAttribute('href') || node.getAttribute('src'),
            kind: node.localName === 'a' ? 'link' : 'asset',
            base
        }));
}

export function markdownReferences(source) {
    // Parse Markdown rather than treating proposed URLs in code spans as published links.
    const references = [];
    marked.walkTokens(marked.lexer(source), token => {
        if (token.type === 'link' || token.type === 'image') {
            references.push({ reference: token.href, kind: token.type === 'image' ? 'asset' : 'link' });
        } else if (token.type === 'html') {
            references.push(...htmlReferences(token.text, 'https://markdown.invalid/'));
        }
    });
    return references;
}

export function classifyResponse(status, html = '') {
    if ([404, 410].includes(status)) return { outcome: 'broken', reason: `HTTP ${status}` };
    if (status >= 200 && status < 300) {
        const title = html ? parseHTML(html).document.querySelector('title')?.textContent || '' : '';
        if (/\b404\b|page\s+(?:not found|introuvable)|^not found$/i.test(title)) {
            return { outcome: 'broken', reason: 'Soft 404: error page returned with HTTP 200' };
        }
        return { outcome: 'ok' };
    }
    // A refusal, rate limit or temporary server failure does not prove the URL is gone.
    return { outcome: 'warning', reason: `HTTP ${status}: manual verification required` };
}

export async function inspectUrl(address, { origin, request = fetch, timeout = 12000, redirects = 8 } = {}) {
    let current = new URL(address);
    const chain = [];
    try {
        for (let hop = 0; hop <= redirects; hop++) {
            const skipped = skipReason(current, origin);
            if (skipped) return { outcome: 'skipped', reason: skipped, finalUrl: current.href, redirects: chain };
            const response = await request(current.href, {
                method: 'GET', redirect: 'manual', timeout, size: 2 * 1024 * 1024,
                headers: { 'User-Agent': 'Breteuil-LinkCheck/1.0 (public read-only link audit)', Accept: 'text/html,*/*;q=0.8' }
            });
            if ([301, 302, 303, 307, 308].includes(response.status)) {
                const location = response.headers.get('location');
                response.body?.destroy();
                if (!location) return { outcome: 'warning', status: response.status, reason: 'Redirect without Location', finalUrl: current.href, redirects: chain };
                const next = new URL(location, current);
                chain.push({ from: current.href, to: next.href, status: response.status });
                current = next;
                continue;
            }
            const contentType = response.headers.get('content-type') || '';
            const html = /text\/html|application\/xhtml\+xml/i.test(contentType) ? await response.text() : '';
            if (!html) response.body?.destroy();
            return { ...classifyResponse(response.status, html), status: response.status, finalUrl: current.href, redirects: chain, html };
        }
        return { outcome: 'warning', reason: 'Redirect loop or too many redirects', finalUrl: current.href, redirects: chain };
    } catch (error) {
        return { outcome: 'warning', reason: `Network check inconclusive: ${error.code || error.type || error.name}`, finalUrl: current.href, redirects: chain };
    }
}

export async function auditLinks({ config, editorial, request, maxUrls = 500, timeout = 12000, concurrency = 4, progress = () => {} }) {
    if (!Number.isInteger(maxUrls) || maxUrls < 1 || !Number.isInteger(concurrency) || concurrency < 1) throw Error('Audit limits must be positive integers');
    const origin = new URL(config.site.baseUrl).origin;
    const targets = new Map();
    const queue = [];
    const skipped = [];
    const invalidLinks = [];
    const localImages = [];
    const draftFiles = [];
    const livePages = [];
    const truncated = new Set();
    function add(reference, base, from, kind = 'link') {
        let url;
        try { url = new URL(reference, base); } catch { invalidLinks.push({ from, reference, reason: 'Invalid URL' }); return; }
        const reason = skipReason(url, origin);
        if (reason) { skipped.push({ from, reference, reason }); return; }
        const fragment = url.hash;
        url.hash = '';
        if (!targets.has(url.href)) {
            if (targets.size >= maxUrls) { truncated.add(url.href); return; }
            targets.set(url.href, { url: url.href, sources: [] });
            queue.push(url.href);
        }
        const target = targets.get(url.href);
        if (!target.sources.some(source => source.from === from && source.reference === reference)) target.sources.push({ from, reference, kind, fragment });
    }
    for (const page of [...config.pages, ...(config.publishedArticles || [])]) {
        add(page.path, origin, `configured public page: ${page.file}`);
    }
    if (editorial) {
        for (const name of fs.readdirSync(editorial).filter(file => /(?:-article|-google-business)\.md$/.test(file)).sort()) {
            const filename = path.join(editorial, name);
            draftFiles.push(name);
            for (const { reference, kind } of markdownReferences(fs.readFileSync(filename, 'utf8'))) {
                if (kind === 'asset' && !/^(?:https?:)?\/\//i.test(reference)) {
                    const target = path.resolve(editorial, reference.split(/[?#]/)[0]);
                    localImages.push({ from: name, reference, outcome: fs.existsSync(target) ? 'ok' : 'broken' });
                } else if (/^(?:https?:)?\/\//i.test(reference)) {
                    add(reference, origin, `draft: ${name}`, kind);
                } else if (reference.startsWith('/')) {
                    add(reference, origin, `draft: ${name}`, kind);
                }
            }
        }
    }
    let index = 0;
    let checked = 0;
    async function worker() {
        while (index < queue.length) {
            const url = queue[index++];
            const result = await inspectUrl(url, { origin, request, timeout });
            const html = result.html;
            delete result.html;
            Object.assign(targets.get(url), result);
            if (html && result.outcome === 'ok' && new URL(result.finalUrl).origin === origin) {
                livePages.push(result.finalUrl);
                for (const ref of htmlReferences(html, result.finalUrl)) add(ref.reference, ref.base, result.finalUrl, ref.kind);
            }
            checked++;
            if (checked % 25 === 0) progress({ checked, queued: queue.length });
        }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));
    const results = [...targets.values()].sort((a, b) => a.url.localeCompare(b.url));
    return {
        generatedAt: new Date().toISOString(), origin,
        scope: 'Configured public pages, their HTML links/assets and optional editorial Markdown. No accounts, forms or authenticated pages. JavaScript-only navigation and fragment existence are not certified.',
        summary: {
            urls: results.length, livePages: new Set(livePages).size, draftFiles: draftFiles.length,
            ok: results.filter(item => item.outcome === 'ok').length,
            broken: results.filter(item => item.outcome === 'broken').length + invalidLinks.length,
            warnings: results.filter(item => item.outcome === 'warning').length,
            skipped: skipped.length + results.filter(item => item.outcome === 'skipped').length,
            missingLocalImages: localImages.filter(item => item.outcome === 'broken').length,
            truncated: truncated.size
        },
        results, localImages, invalidLinks, skipped, uncheckedDueToLimit: [...truncated], draftFiles
    };
}

async function main() {
    const args = process.argv.slice(2);
    const supported = new Set(['--editorial', '--report', '--max-urls']);
    if (args.length % 2 || args.some((arg, index) => index % 2 === 0 && !supported.has(arg))) {
        throw Error('Usage: node scripts/check-links.mjs [--editorial directory] [--report file.json] [--max-urls number]');
    }
    const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
    const config = JSON.parse(fs.readFileSync(path.join(root, 'seo/pages.json'), 'utf8'));
    const report = await auditLinks({
        config, editorial: option('--editorial') && path.resolve(option('--editorial')),
        maxUrls: option('--max-urls') ? Number(option('--max-urls')) : 500,
        progress: ({ checked, queued }) => console.error(`Links checked: ${checked}/${queued}`)
    });
    const filename = option('--report');
    if (filename) {
        fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
        fs.writeFileSync(filename, JSON.stringify(report, null, 2) + '\n');
    }
    console.log(JSON.stringify(report.summary, null, 2));
    for (const result of report.results.filter(item => ['broken', 'warning'].includes(item.outcome))) {
        console.log(`${result.outcome.toUpperCase()}: ${result.url} (${result.reason})`);
        console.log(`  from: ${result.sources.map(source => source.from).join(', ')}`);
    }
    for (const item of report.invalidLinks) console.log(`BROKEN: ${item.reference} (${item.reason}) from: ${item.from}`);
    if (filename) console.log(`Report: ${path.resolve(filename)}`);
    // Inconclusive checks and a truncated crawl must never silently pass a release check.
    process.exitCode = report.summary.broken || report.summary.missingLocalImages ? 1
        : report.summary.warnings || report.summary.truncated ? 2 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(error => { console.error(error.message); process.exitCode = 2; });
}

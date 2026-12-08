const previewRoles = { student: 'eleve', instructor: 'moniteur', admin: 'admin' };
const label = 'Signaler un problème';
const icon = '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 11.2a7.8 7.8 0 0 1-7.8 7.8H9l-4.2 2 .8-4A7.8 7.8 0 0 1 11 3.4h1.7a7.8 7.8 0 0 1 7.8 7.8Z"/><path d="M12 7.9v3.7m0 3.1h.01"/></svg>';

export function mountIssueLauncher(role, openForm) {
    if (!Object.hasOwn(previewRoles, role) || document.querySelector('[data-issue-launcher]')) return;

    const launcher = document.createElement(openForm ? 'button' : 'a');
    launcher.className = 'breteuil-report-launcher';
    launcher.dataset.issueLauncher = '';
    launcher.setAttribute('aria-label', label);
    launcher.title = label;
    launcher.innerHTML = `${icon}<span>${label}</span>`;

    if (openForm) {
        launcher.type = 'button';
        launcher.addEventListener('click', openForm);
    } else {
        launcher.href = window.BreteuilUnifiedSitePreview
            ? `/__preview/signalements/${previewRoles[role]}?new=1`
            : '/signaler-un-probleme.html?new=1';
    }

    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = '/assets/css/issue-launcher.css?v=20261112';
    sheet.addEventListener('load', () => {
        if (document.querySelector('[data-issue-launcher]')) return;
        const contractActions = document.querySelector('.contract-actions');
        const mobileNav = document.querySelector('.aa-bottom, .sj-mobile-nav, .im-bottom, .student-bottom-links');
        if (typeof ResizeObserver === 'function' && (contractActions || mobileNav)) {
            const observer = new ResizeObserver(entries => {
                for (const { target } of entries) {
                    const property = target === contractActions ? '--breteuil-contract-actions-height' : '--breteuil-mobile-nav-height';
                    document.body.style.setProperty(property, `${Math.ceil(target.getBoundingClientRect().height)}px`);
                }
            });
            if (contractActions) observer.observe(contractActions);
            if (mobileNav) observer.observe(mobileNav);
        }
        document.body.append(launcher);
    }, { once: true });
    document.head.append(sheet);
}

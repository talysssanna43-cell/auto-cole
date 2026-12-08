(function protectCurrentPage() {
    const script = document.currentScript;
    const roles = (script?.dataset?.roles || '')
        .split(',')
        .map((role) => role.trim())
        .filter(Boolean);

    const localPreview = script?.dataset.localPreview;
    if (localPreview && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
        && new URLSearchParams(window.location.search).get(localPreview) === '1') return;

    function installAdminShell() {
        if (!roles.includes('admin')) return;
        // The app shell is styled before first paint; do not append the legacy
        // navigation stylesheet after it and override its responsive layout.
        if (document.body?.classList.contains('admin-app') || script?.dataset.shell === 'custom') return;
        document.body?.classList.add('admin-shell-ready');
        document.documentElement.dataset.adminPage = window.location.pathname.split('/').pop() || '';

        if (!document.getElementById('admin-system-css')) {
            const link = document.createElement('link');
            link.id = 'admin-system-css';
            link.rel = 'stylesheet';
            link.href = 'assets/css/admin-system.css?v=1';
            document.head.appendChild(link);
        }

        let tabs = document.querySelector('.topbar-tabs, .seo-tabs');
        if (!tabs) {
            const nav = document.createElement('nav');
            nav.className = 'admin-legacy-topbar';
            nav.setAttribute('aria-label', 'Navigation administration');
            nav.innerHTML = `<a class="admin-legacy-brand" href="admin-planning.html"><i class="fas fa-shield-halved"></i><span>Auto-Ecole Breteuil</span></a>
                <button class="admin-menu-toggle" id="adminMenuToggle" type="button" aria-label="Ouvrir le menu admin" aria-expanded="false"><span></span><span></span><span></span></button>
                <div class="admin-legacy-links" id="adminTabs">
                    <a href="admin-planning.html">Planning</a><a href="admin-candidatures.html">Candidatures</a>
                    <a href="admin-analytics.html">Analytics</a><a href="admin-comptabilite.html">Comptabilité</a>
                    <a href="admin-moniteurs.html">Moniteurs</a><a href="admin-support.html">Demandes</a>
                    <a href="admin-contact.html">Contact</a><a href="admin-partenaires.html">Partenaires</a>
                    <a href="admin-code-rousseau.html">Code Rousseau</a><a href="admin-reviews.html">Avis</a>
                </div>`;
            document.body?.insertBefore(nav, document.body.firstChild);
            tabs = nav.querySelector('.admin-legacy-links');
            const toggle = nav.querySelector('.admin-menu-toggle');
            toggle.dataset.adminMenuBound = 'true';
            toggle.addEventListener('click', () => {
                const open = tabs.classList.toggle('open');
                toggle.setAttribute('aria-expanded', String(open));
            });
            tabs.querySelectorAll('a').forEach((link) => link.addEventListener('click', () => {
                tabs.classList.remove('open');
                toggle.setAttribute('aria-expanded', 'false');
            }));
            document.addEventListener('click', (event) => {
                if (!nav.contains(event.target)) {
                    tabs.classList.remove('open');
                    toggle.setAttribute('aria-expanded', 'false');
                }
            });
            document.addEventListener('keydown', (event) => {
                if (event.key === 'Escape') {
                    tabs.classList.remove('open');
                    toggle.setAttribute('aria-expanded', 'false');
                }
            });
        }

        tabs?.querySelectorAll('a[href="admin-contracts.html"]').forEach(link => link.remove());
        const current = window.location.pathname.split('/').pop() || '';
        tabs?.querySelectorAll('a').forEach((link) => {
            const active = link.getAttribute('href') === current;
            link.classList.toggle('active', active);
            if (active) link.setAttribute('aria-current', 'page');
        });
    }
    function currentRelativePath() {
        if (window.location.protocol === 'file:') {
            const filename = decodeURIComponent(window.location.pathname.split(/[\\/]/).pop() || 'index.html');
            return `${filename}${window.location.search || ''}${window.location.hash || ''}`;
        }
        return `${window.location.pathname.replace(/^\//, '')}${window.location.search || ''}${window.location.hash || ''}`;
    }

    const redirectTarget = script?.dataset?.redirect || `connexion.html?redirect=${encodeURIComponent(currentRelativePath())}`;
    const redirect = window.location.protocol === 'file:'
        ? `http://localhost:8892/${redirectTarget}`
        : redirectTarget;

    document.documentElement.classList.add('auth-check-pending');
    const style = document.createElement('style');
    style.id = 'auth-guard-style';
    style.textContent = `.auth-check-pending body{visibility:hidden}
        .auth-check-pending::after{content:"Ouverture de ton espace…";position:fixed;inset:0;
            display:grid;place-items:center;background:#fff;color:#f00078;font:600 17px Arial,sans-serif;z-index:2147483647}`;
    document.head.appendChild(style);

    const initialToken = window.authSession?.getToken?.() || '';
    let initialAccess;
    window.pageAuthGuard = {
        async requireInitialRole(requestedRoles) {
            const allowed = Array.isArray(requestedRoles) ? requestedRoles : [requestedRoles];
            if (!initialToken || window.authSession?.getToken?.() !== initialToken) {
                return window.authSession?.requireRole(requestedRoles) || null;
            }
            const user = await initialAccess;
            if (window.authSession?.getToken?.() !== initialToken) return null;
            return user && allowed.includes(user.role) ? user : null;
        }
    };

    async function checkAccess() {
        try {
            installAdminShell();
            if (!window.authSession) throw new Error('AUTH_NOT_LOADED');
            const user = await window.authSession.requireRole(roles);
            if (!user) {
                window.location.replace(redirect);
                return null;
            }
            window.authenticatedUser = user;
            window.dispatchEvent(new CustomEvent('auth-session-ready', { detail: user }));
            document.documentElement.classList.remove('auth-check-pending');
            if (['student', 'instructor', 'admin'].includes(user.role)) {
                import('/assets/js/issue-launcher.js?v=20261112')
                    .then(({ mountIssueLauncher }) => mountIssueLauncher(user.role)).catch(() => {});
            }
            return user;
        } catch (error) {
            window.location.replace(redirect);
            return null;
        }
    }

    initialAccess = checkAccess();
})();

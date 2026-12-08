(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else {
        root.BreteuilDrivingNavigation = api;
        const mount = () => {
            const section = root.document?.body.dataset.studentSpace;
            if (section && !root.document.querySelector('.student-bottom-links')) root.document.body.insertAdjacentHTML('beforeend', api.bottomMarkup(section));
        };
        if (root.document?.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', mount, { once: true });
        else mount();
    }
})(typeof window === 'object' ? window : {}, function () {
    const planHashes = ['#tab-sessions', '#tab-planning', '#conduite-planifier'];
    function viewFromHash(hash) {
        return hash === '#conduite-historique' ? 'history' : planHashes.includes(hash) ? 'plan' : null;
    }
    function sessionGroup(status, attendanceStatus) {
        if (attendanceStatus === 'absent') return 'history';
        return ['upcoming', 'booked', 'pending'].includes(status) ? 'plan' : 'history';
    }
    function icon(name) {
        const paths = {
            overview: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"/>',
            sessions: '<path d="m5 8 2-5h10l2 5M3 9h18v9H3zM6 18v3m12-3v3M6 13h2m8 0h2"/>',
            documents: '<path d="M3 7V4h7l3 3h8v13H3z"/><path d="M3 10h18"/>',
            more: '<path d="M4 6h16M4 12h16M4 18h16"/>',
            resources: '<path d="M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3zM12 6v15"/>',
            messages: '<path d="M21 11a8 8 0 0 1-8 8H7l-5 3 1-6a8 8 0 0 1-1-4V5a3 3 0 0 1 3-3h13a3 3 0 0 1 3 3Z"/><path d="M7 8h9m-9 5h6"/>',
            exam: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="10" r="2"/><path d="M5 16v-1a3 3 0 0 1 6 0v1m4-7h3m-3 4h3"/>',
            evaluation: '<path d="M8 5H4v17h16V5h-4"/><rect x="8" y="2" width="8" height="6" rx="1"/><path d="m8 15 3 3 5-6"/>',
            contract: '<path d="M14 2H4v20h16V8zM14 2v6h6M8 13h6m-6 4h8"/>',
            purchases: '<path d="M5 2h14v20l-3-2-4 2-4-2-3 2zM8 7h8m-8 5h8m-8 5h4"/>',
            support: '<path d="m7 3 3 5-3 2a15 15 0 0 0 7 7l2-3 5 3-1 4C11 23 1 13 3 4z"/>',
            availability: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 3"/>',
            profile: '<circle cx="12" cy="7" r="4"/><path d="M4 22v-3a8 8 0 0 1 16 0v3"/>',
            parent: '<circle cx="8" cy="7" r="3"/><circle cx="17" cy="9" r="2"/><path d="M2 21v-3a6 6 0 0 1 12 0v3m1-7a5 5 0 0 1 7 5v2"/>',
            referral: '<path d="M3 9h18v4H3zm2 4v9h14v-9M12 9v13"/><path d="M12 9S4 7 5 4s7-1 7 5Zm0 0s8-2 7-5-7-1-7 5Z"/>',
            logout: '<path d="M9 3H3v18h6m5-15 6 6-6 6M7 12h13"/>',
            'driving-log': '<path d="M8 2 3 22m13-20 5 20M12 3v3m0 5v3m0 5v3"/>'
        };
        return `<svg class="student-line-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name] || paths.documents}</svg>`;
    }
    function markup(view) {
        return `<nav class="student-pill-nav" aria-label="Conduite"><a href="livret-apprentissage.html">Cours théoriques</a><a href="#conduite-planifier" data-driving-view="plan"${view === 'plan' ? ' class="active" aria-current="page"' : ''}>Planifier</a><a href="#conduite-historique" data-driving-view="history"${view === 'history' ? ' class="active" aria-current="page"' : ''}>Historique</a></nav>`;
    }
    function bottomMarkup(section) {
        return `<nav class="student-bottom-links" aria-label="Navigation de l’espace élève"><a href="espace-eleve.html#mon-parcours">${icon('overview')}<span>Accueil</span></a><a href="espace-eleve.html#conduite-planifier"${section === 'conduite' ? ' aria-current="page"' : ''}>${icon('sessions')}<span>Conduite</span></a><a href="espace-eleve.html#mon-parcours-documents"${section === 'documents' ? ' aria-current="page"' : ''}>${icon('documents')}<span>Documents</span></a><a href="espace-eleve.html#menu"${section === 'code' ? ' aria-current="page"' : ''}>${icon('more')}<span>Menu</span></a></nav>`;
    }
    return { viewFromHash, sessionGroup, markup, bottomMarkup, icon };
});

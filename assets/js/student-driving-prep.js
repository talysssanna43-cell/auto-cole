(function () {
    function setActiveTab(tab) {
        document.querySelectorAll('.tab-btn').forEach((button) => button.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach((content) => content.classList.remove('active'));
        document.querySelector(`.tab-btn[data-tab="${tab}"]`)?.classList.add('active');
        document.getElementById(`${tab}Tab`)?.classList.add('active');
        if (tab === 'prep') loadPrepSummary();
    }

    function ensurePrepTab() {
        const tabs = document.querySelector('.tabs-navigation');
        if (tabs && !document.querySelector('[data-tab="prep"]')) {
            const button = document.createElement('button');
            button.className = 'tab-btn';
            button.type = 'button';
            button.dataset.tab = 'prep';
            button.innerHTML = '<i class="fas fa-graduation-cap"></i> Apprentissage';
            const invoices = tabs.querySelector('[data-tab="invoices"]');
            tabs.insertBefore(button, invoices || tabs.firstElementChild);
            button.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopImmediatePropagation();
                setActiveTab('prep');
                history.replaceState(null, '', '#tab-preparation');
            }, true);
        }

        if (!document.getElementById('prepTab')) {
            const panel = document.createElement('div');
            panel.className = 'tab-content';
            panel.id = 'prepTab';
            panel.innerHTML = `
                <div class="prep-panel">
                    <div class="panel-header">
                        <h2><i class="fas fa-graduation-cap"></i> Apprentissage</h2>
                        <p>Deux espaces séparés : tes questions du permis et ton livret de formation pratique.</p>
                    </div>
                    <div class="prep-summary-grid" id="studentPrepSummary">
                        <div class="prep-summary-card"><strong>--</strong><span>Quiz réussis</span></div>
                        <div class="prep-summary-card"><strong>--</strong><span>Quiz à revoir</span></div>
                        <div class="prep-summary-card"><strong>--</strong><span>Quiz non commencés</span></div>
                    </div>
                    <div class="prep-space-grid">
                        <a class="prep-space" href="cours-theorique.html"><i class="fas fa-circle-question"></i><span><small>Vidéos et quiz existants</small><strong>Questions du permis</strong><em>Réviser les vérifications et les questions de l’examen.</em></span><b>Ouvrir <i class="fas fa-arrow-right"></i></b></a>
                        <a class="prep-space" href="livret-apprentissage.html"><i class="fas fa-book-open"></i><span><small>4 compétences · 33 objectifs</small><strong>Livret d’apprentissage</strong><em>Préparer les objectifs évalués uniquement par les moniteurs.</em></span><b>Ouvrir <i class="fas fa-arrow-right"></i></b></a>
                    </div>
                    <p class="prep-note"><i class="fas fa-user-shield"></i> Les résultats de révision ne modifient jamais les notes du livret. Seuls les moniteurs valident les compétences.</p>
                </div>
            `;
            const invoices = document.getElementById('invoicesTab');
            (invoices?.parentNode || document.querySelector('.student-dashboard .container') || document.body)
                .insertBefore(panel, invoices || null);
        }

        const drawer = document.getElementById('studentMobileDrawer');
        if (drawer && !drawer.querySelector('[href="cours-theorique.html"]')) {
            const link = document.createElement('a');
            link.href = 'cours-theorique.html';
            link.innerHTML = '<i class="fas fa-graduation-cap"></i> Questions du permis';
            const invoicesLink = [...drawer.querySelectorAll('a')].find((item) => /factures/i.test(item.textContent || ''));
            drawer.insertBefore(link, invoicesLink || drawer.querySelector('[data-logout]'));
        }
    }

    function hidePrepAccess() {
        const prepButton = document.querySelector('[data-tab="prep"]');
        const prepTab = document.getElementById('prepTab');
        if (prepButton) prepButton.remove();
        if (prepTab) prepTab.remove();
        document.querySelectorAll('#studentMobileDrawer a[href="cours-theorique.html"]').forEach((link) => link.remove());
        if (window.location.hash === '#tab-preparation') {
            history.replaceState(null, '', '#tab-planning');
            setActiveTab('planning');
        }
    }

    function injectStyles() {
        if (document.getElementById('studentDrivingPrepStyles')) return;
        const style = document.createElement('style');
        style.id = 'studentDrivingPrepStyles';
        style.textContent = `
            .prep-panel { background:#fff; border-radius:24px; padding:2rem; box-shadow:0 18px 50px rgba(15,23,42,.08); }
            .prep-summary-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:1rem; margin:1.4rem 0; }
            .prep-summary-card { border:1px solid #e8eef7; border-radius:18px; padding:1rem; background:#f8fbff; }
            .prep-summary-card strong { display:block; color:#f00078; font-size:2rem; line-height:1; }
            .prep-summary-card span { display:block; color:#64748b; font-weight:800; margin-top:.45rem; }
            .prep-launch { display:inline-flex; align-items:center; justify-content:center; gap:.65rem; min-height:54px; padding:0 1.3rem; border-radius:999px; background:#13ce66; color:#fff; font-weight:900; text-decoration:none; box-shadow:0 12px 28px rgba(19,206,102,.22); }
            .prep-note { margin-top:1rem; color:#64748b; font-weight:600; }
            .prep-space-grid { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem; }
            .prep-space { min-height:150px;display:grid;grid-template-columns:auto minmax(0,1fr);align-content:start;gap:.8rem;padding:1.2rem;border:1px solid #e4e9f1;border-radius:18px;background:#fff;color:#17223d;text-decoration:none;transition:transform .2s ease,border-color .2s ease; }
            .prep-space:hover { transform:translateY(-3px);border-color:#f00078; }
            .prep-space > i { width:42px;height:42px;display:grid;place-items:center;border-radius:50%;background:#f5f5f7;color:#f00078;font-size:1rem; }
            .prep-space span { display:grid; }
            .prep-space small { color:#8a93a3;font-size:.68rem;font-weight:800;text-transform:uppercase; }
            .prep-space strong { margin:.15rem 0;color:#11182f;font-size:1rem; }
            .prep-space em { color:#64748b;font-size:.75rem;font-style:normal;line-height:1.5; }
            .prep-space b { grid-column:2;align-self:end;color:#f00078;font-size:.75rem; }
            @media (max-width:720px) { .prep-panel { padding:1.1rem; border-radius:18px; } .prep-launch { width:100%; }.prep-space-grid{grid-template-columns:1fr} }
        `;
        document.head.appendChild(style);
    }

    async function loadPrepSummary() {
        const target = document.getElementById('studentPrepSummary');
        const token = window.authSession?.getToken?.();
        if (!target || !token) return;
        try {
            const response = await fetch('/.netlify/functions/driving-prep-progress', {
                headers: { Authorization: `Bearer ${token}` },
                cache: 'no-store'
            });
            const payload = await response.json().catch(() => ({}));
            if (response.status === 403 && payload.error === 'NO_DRIVING_PACK') {
                hidePrepAccess();
                return;
            }
            if (!response.ok || !payload.ok) throw new Error(payload.error || 'PREP_LOAD_FAILED');
            const summary = payload.summary || {};
            target.innerHTML = `
                <div class="prep-summary-card"><strong>${summary.validated_sessions || 0}/${summary.total_sessions || 7}</strong><span>Quiz réussis</span></div>
                <div class="prep-summary-card"><strong>${summary.to_review_sessions || 0}</strong><span>Quiz à revoir</span></div>
                <div class="prep-summary-card"><strong>${summary.missing_sessions || 0}</strong><span>Quiz non commencés</span></div>
            `;
        } catch (error) {
            target.innerHTML = `
                <div class="prep-summary-card"><strong>7</strong><span>Quiz disponibles</span></div>
                <div class="prep-summary-card"><strong>15</strong><span>Minutes par séance</span></div>
                <div class="prep-summary-card"><strong>70%</strong><span>Objectif de réussite</span></div>
            `;
        }
    }

    function handleHash() {
        if (window.location.hash === '#tab-preparation') setActiveTab('prep');
    }

    function init() {
        injectStyles();
        ensurePrepTab();
        handleHash();
        window.addEventListener('hashchange', handleHash);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();

(function () {
    const DOCUMENT_LABELS = {
        pieceIdentite: "Pièce d'identité",
        assr: 'ASSR',
        jdc: 'JDC ou recensement',
        justifDomicile: 'Justificatif de domicile',
        ephoto: 'E-photo',
        certifHebergement: "Attestation d'hébergement",
        pieceHebergeur: "Pièce d'identité de l'hébergeur",
        pieceIdentiteParent: 'Pièce du représentant légal',
        codeStudentCardFile: 'Carte étudiante'
    };
    const DOCUMENT_ICONS = {
        pieceIdentite: 'fa-id-card', assr: 'fa-file-lines', jdc: 'fa-file-shield',
        justifDomicile: 'fa-house', ephoto: 'fa-camera', certifHebergement: 'fa-house-user',
        pieceHebergeur: 'fa-address-card', pieceIdentiteParent: 'fa-user-shield', codeStudentCardFile: 'fa-graduation-cap'
    };
    const state = { data: null, section: 'overview' };
    const dataSections = new Set(['overview', 'skills', 'exam', 'documents', 'evaluation']);
    const journeySections = new Set([...dataSections, 'contract', 'purchases', 'support', 'resources', 'team', 'parent', 'profile', 'packs', 'availability', 'referral', 'buy']);

    function escapeHtml(value) {
        return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function formatDate(value, options = {}) {
        const date = new Date(value || '');
        if (Number.isNaN(date.getTime())) return '-';
        return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', ...options });
    }
    function initials(user) {
        return `${user?.prenom?.[0] || ''}${user?.nom?.[0] || ''}`.toUpperCase() || 'E';
    }
    function packLabel(user) {
        const pack = String(user?.forfait || user?.pack || '').toLowerCase();
        if (['code', 'code-etudiant', 'code-classique'].includes(pack)) return 'Code seulement';
        if (pack === 'am') return 'Permis Young';
        const transmission = user?.transmission_type === 'auto' ? 'automatique' : 'manuelle';
        return `Permis B boîte ${transmission}`;
    }
    function courseWord(value) { return Number(value) > 1 ? 'cours' : 'cours'; }
    function statusClass(status) { return ['accepted', 'rejected', 'pending'].includes(status) ? status : 'missing'; }
    function statusLabel(status) {
        return { accepted: 'Validée', rejected: 'À remplacer', pending: 'En vérification', missing: 'Manquante' }[status] || 'Manquante';
    }

    function shellMarkup(user) {
        const icon = name => window.BreteuilDrivingNavigation?.icon?.(name) || '';
        const item = (target, label, desktop = false) => `<button class="${desktop ? 'sj-nav-item' : ''}" type="button" data-sj-target="${target}"${target === 'driving-log' ? ' data-driving-log-nav hidden' : ''}>${icon(target === 'packs' ? 'purchases' : target)}<span>${label}</span></button>`;
        const reportUrl = window.BreteuilUnifiedSitePreview ? '/__preview/signalements/eleve' : 'signaler-un-probleme.html';
        const report = desktop => `<a class="sj-report-link${desktop ? ' sj-nav-item' : ''}" href="${reportUrl}"><i class="fas fa-flag" aria-hidden="true"></i><span>Signaler un problème</span></a>`;
        const group = (label, links, desktop = false) => `<div class="${desktop ? 'sj-nav-group' : 'sj-menu-group'}"><p class="sj-menu-group-label">${label}</p>${links.map(([target,text]) => item(target,text,desktop)).join('')}</div>`;
        const training = [['resources','Code'],['exam','Mon Examen'],['availability','Mes disponibilités'],['driving-log','Carnet de conduite']];
        const dossier = [['packs','Mes forfaits'],['evaluation','Évaluation de départ'],['contract','Mon contrat'],['purchases','Achats et factures']];
        const account = [['profile','Mon profil'],['parent','Espace parent'],['referral','Parrainage']];
        return `
            <header class="sj-app-header">
                <a class="sj-brand" href="index.html" aria-label="Auto-Ecole Breteuil"><img src="assets/logo.png" alt=""><span>Auto-Ecole <strong>Breteuil</strong></span></a>
                <div class="sj-header-title">Espace élève</div>
                <button class="sj-profile-button" type="button" data-sj-target="profile"><span class="sj-profile-copy"><strong>${escapeHtml(`${user.prenom || ''} ${user.nom || ''}`.trim() || 'Mon profil')}</strong><small>${escapeHtml(packLabel(user))}</small></span><span class="sj-avatar">${escapeHtml(initials(user))}</span></button>
            </header>
            <aside class="sj-sidebar" aria-label="Navigation de l'espace élève">
                <div class="sj-nav-group">${item('overview','Accueil',true)}${item('sessions','Conduite',true)}${item('resources','Code',true)}${item('exam','Mon Examen',true)}</div>
                ${group('Mon dossier',[['documents','Documents'],...dossier],true)}
                ${group('Mon compte',[['availability','Mes disponibilités'],...account,['driving-log','Carnet de conduite']],true)}
                <div class="sj-nav-group sj-nav-contact">${item('support','Contactez-nous',true)}${report(true)}${item('logout','Déconnexion',true)}</div>
            </aside>
            <nav class="sj-mobile-nav" aria-label="Navigation mobile">
                ${item('overview','Accueil')}${item('sessions','Conduite')}${item('documents','Documents')}
                <button type="button" data-sj-target="more" aria-haspopup="dialog">${icon('more')}<span>Menu</span></button>
            </nav>
            <div class="sj-more-overlay" id="sjMoreOverlay" aria-hidden="true"><div class="sj-more-sheet" role="dialog" aria-modal="true" aria-labelledby="sjMoreTitle"><header><h2 id="sjMoreTitle">Menu</h2><button class="sj-icon-button" type="button" data-sj-close-more aria-label="Fermer"><i class="fas fa-times"></i></button></header><div class="sj-more-grid">
                ${group('Ma formation',training)}${group('Mon dossier',dossier)}${group('Mon compte',account)}
                <div class="sj-menu-group sj-menu-contact">${item('support','Contactez-nous')}${report(false)}${item('logout','Déconnexion')}</div>
            </div></div></div>`;
    }

    function journeyMarkup() {
        return `<div class="tab-content" id="journeyTab">
            <button class="sj-back-link" type="button" data-sj-target="overview" hidden><i class="fas fa-arrow-left"></i> Accueil</button>
            <section class="sj-panel active" data-sj-panel="overview"><div class="sj-empty"><i class="fas fa-spinner fa-spin"></i>Chargement de ton parcours...</div></section>
            <section class="sj-panel" data-sj-panel="skills"></section>
            <section class="sj-panel" data-sj-panel="exam"></section>
            <section class="sj-panel" data-sj-panel="documents"></section>
            <section class="sj-panel" data-sj-panel="evaluation"></section>
            <section class="sj-panel" data-sj-panel="contract"></section>
            <section class="sj-panel" data-sj-panel="purchases"></section>
            <section class="sj-panel" data-sj-panel="support"></section>
            <section class="sj-panel" data-sj-panel="resources"></section>
            <section class="sj-panel" data-sj-panel="team"></section>
            <section class="sj-panel" data-sj-panel="parent"></section>
            <section class="sj-panel" data-sj-panel="profile"><div id="studentProfilePanel"></div></section>
            <section class="sj-panel" data-sj-panel="packs"><div class="profile-panel" id="studentPacksPanel"></div></section>
            <section class="sj-panel" data-sj-panel="availability"></section>
            <section class="sj-panel" data-sj-panel="referral"></section>
            <section class="sj-panel" data-sj-panel="buy"></section>
        </div>`;
    }

    function journeySteps(stageIndex, documentsComplete) {
        const labels = ['Inscription', 'Dossier', 'Formation', 'Examen', 'Résultat'];
        return `<ol class="sj-journey" aria-label="Étapes de la formation">${labels.map((label, index) => {
            const number = index + 1;
            const incompleteDocuments = number === 2 && !documentsComplete;
            const done = number < stageIndex && !incompleteDocuments;
            const cls = done ? 'done' : number === stageIndex ? 'current' : '';
            const circle = done ? '<i class="fas fa-check"></i>' : number;
            const note = incompleteDocuments ? 'À compléter' : done ? 'Terminée' : number === stageIndex ? 'Étape actuelle' : 'À venir';
            return `<li class="${cls}"><span>${circle}</span><strong>${label}</strong><small>${note}</small></li>`;
        }).join('')}</ol>`;
    }

    function latestReportCard(report, lessons = [report]) {
        if (!report) return `<div class="sj-empty"><i class="far fa-clipboard"></i>Le premier compte rendu apparaîtra ici après un cours évalué.</div>`;
        const competencies = Object.assign({}, ...lessons.map(lesson => lesson.competencies));
        const evaluated = Object.entries(competencies).filter(([code, level]) => /^c[1-4]_[0-9]+$/.test(code) && Number(level) > 0);
        const tags = evaluated.length ? `<span class="${evaluated.some(([, level]) => Number(level) < 3) ? 'work' : ''}"><i class="fas fa-user-check"></i> ${evaluated.length} objectif${evaluated.length > 1 ? 's' : ''} évalué${evaluated.length > 1 ? 's' : ''} par le moniteur</span>` : '';
        return `<div class="sj-report-content"><h3>${escapeHtml(report.strengths || 'Compte rendu du moniteur')}</h3><p>${escapeHtml(report.summary)}</p>${report.next_objective ? `<p><strong>Prochain objectif :</strong> ${escapeHtml(report.next_objective)}</p>` : ''}<div class="sj-tags">${tags}</div></div>`;
    }

    function displayLessonReports(reports = []) {
        const cards = [];
        const groups = new Map();
        for (const report of reports) {
            const group = !report.is_preparation && report.assessment_source !== 'standalone_admin' && report.consecutive_group_id
                ? JSON.stringify([report.consecutive_group_id, report.summary, report.strengths, report.next_objective]) : null;
            const existing = group ? groups.get(group) : null;
            if (existing) {
                existing.lessons.push(report);
                continue;
            }
            const card = { report, lessons: [report] };
            cards.push(card);
            if (group) groups.set(group, card);
        }
        for (const card of groups.values()) card.lessons.sort((left, right) => new Date(left.lesson_date) - new Date(right.lesson_date));
        return cards;
    }

    function lessonAssessmentsMarkup(report) {
        const objectives = report.objective_assessments || [];
        return `<ul>${objectives.map(objective => `<li>${escapeHtml(objective.title)} <strong>${objective.level === 3 ? 'Acquis' : objective.level > 0 ? 'En cours d’acquisition' : 'À travailler'}</strong></li>`).join('')}</ul>`;
    }

    function lessonReportCard({ report, lessons }) {
        const instructor = escapeHtml(report.instructor_name || 'Moniteur');
        const grouped = lessons.length > 1;
        const courseNumbers = lessons.map(lesson => Number(lesson.course_number) || 0);
        let title = `Cours ${courseNumbers[0] || '-'} · ${instructor}`;
        if (report.assessment_source === 'standalone_admin') title = 'Bilan hors séance · Administration';
        else if (report.is_preparation) title = `Thèmes préparés · ${instructor}`;
        else if (grouped) title = `${courseNumbers.every(Boolean) ? `Cours ${courseNumbers.join(', ')}` : `${lessons.length} cours consécutifs`} · ${instructor}`;
        const correction = !grouped && report.is_correction ? '<span class="sj-level learning">Cours de correction</span>' : '';
        const date = formatDate(lessons[0].lesson_date, { timeZone: 'Europe/Paris' });
        const assessments = grouped ? lessons.map((lesson, index) => {
            const started = new Date(lesson.lesson_date);
            const time = Number.isFinite(started.getTime())
                ? ` · ${started.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })}` : '';
            return `<div><strong>${courseNumbers[index] ? `Cours ${courseNumbers[index]}` : `Séance ${index + 1}`}${time}${lesson.is_correction ? ' · Correction' : ''}</strong>${lessonAssessmentsMarkup(lesson)}</div>`;
        }).join('') : lessonAssessmentsMarkup(report);
        return `<article class="sj-report"><header><div><h2>${title}</h2><time>${date}</time></div>${correction}</header><p>${escapeHtml(report.summary)}</p>${report.strengths ? `<div class="sj-tags"><span><i class="fas fa-check"></i> ${escapeHtml(report.strengths)}</span></div>` : ''}${report.next_objective ? `<p class="sj-report-objective"><strong>Prochain objectif :</strong> ${escapeHtml(report.next_objective)}</p>` : ''}${assessments}</article>`;
    }

    function refreshUpcomingPaymentStatus() {
        const badge = document.querySelector('[data-sj-payment-suspension]');
        const next = state.data?.upcoming_session;
        if (!badge || !next) return;
        const session = window.dashboardState?.sessions?.find(item => String(item.sessionId) === String(next.id));
        badge.hidden = !window.isStudentSessionPaymentSuspended?.(session || next);
    }

    function homeNextActionContent({ label, icon, title, description, button }) {
        return `<header><span class="sj-home-card-icon" aria-hidden="true"><i class="fas ${icon}"></i></span><p>${label}</p></header>
            <div><h2 id="sjHomeActionTitle">${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p></div>${button}`;
    }

    function renderOverview(data) {
        const totals = data.totals || {};
        const done = Number(totals.completed_hours || 0) + Number(totals.hours_completed_initial || 0);
        const goal = Number(totals.hours_goal || 0);
        const progress = goal ? Math.min(100, Math.round((done / goal) * 100)) : 0;
        const docs = data.documents || {};
        const skills = data.competencies || {};
        const action = data.next_action || {};
        const latest = displayLessonReports(data.reports).find(({ report }) => !report.is_preparation);
        const report = latest?.report;
        const target = action.target || 'overview';
        const repeatsPlanning = action.id === 'book' || (!action.id && target === 'sessions');
        const givenName = escapeHtml(data.user?.prenom || '');
        const upcoming = data.upcoming_session;
        document.querySelector('[data-sj-panel="overview"]').innerHTML = `
            <div class="sj-heading"><div><p class="sj-eyebrow">Mon espace Breteuil</p><h1>Bonjour${givenName ? ` ${givenName}` : ''}</h1><p>${escapeHtml(packLabel(data.user))}</p></div><button class="sj-icon-button" type="button" data-sj-refresh title="Actualiser" aria-label="Actualiser"><i class="fas fa-rotate"></i></button></div>
            <div class="sj-home-overview-grid">
                <section class="sj-home-next" aria-labelledby="sjHomePlanningTitle">
                    <header><span class="sj-home-card-icon" aria-hidden="true"><i class="far fa-calendar"></i></span><h2 id="sjHomePlanningTitle">Mon planning</h2></header>
                    <div class="sj-home-appointment">
                        ${upcoming
                            ? `<time datetime="${escapeHtml(upcoming.start_at)}">${formatDate(upcoming.start_at, { weekday: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })}</time><p>Avec ${escapeHtml(upcoming.instructor || 'ton moniteur')}</p><span class="status-chip status-payment-suspended" data-sj-payment-suspension hidden>Suspendue</span>`
                            : '<strong>Aucun cours réservé</strong><p>Choisis un jour pour trouver un créneau de conduite.</p>'}
                    </div>
                    <button class="sj-primary-button" type="button" data-sj-target="sessions">${upcoming ? 'Voir mon planning' : 'Réserver un cours'} <i class="fas fa-arrow-right" aria-hidden="true"></i></button>
                </section>
                <section class="sj-next-action"${repeatsPlanning ? ' hidden' : ' aria-labelledby="sjHomeActionTitle"'}>
                    ${repeatsPlanning ? '' : homeNextActionContent({ label: 'Prochaine étape', icon: 'fa-bullseye', title: action.title || 'Poursuis ta formation', description: action.text,
                        button: `<button class="sj-secondary-button" type="button" data-sj-target="${escapeHtml(target)}">${escapeHtml(action.action || 'Continuer')} <i class="fas fa-arrow-right" aria-hidden="true"></i></button>` })}
                </section>
            </div>
            <section class="sfc-card" data-friday-code-home hidden aria-labelledby="sjFridayCodeTitle">
                <i class="far fa-calendar-check" aria-hidden="true"></i>
                <div>
                    <h2 id="sjFridayCodeTitle">Ton cours de code du vendredi</h2>
                    <label class="sfc-choice" data-friday-code-choice hidden>Vendredi à consulter
                        <select data-friday-code-picker></select>
                    </label>
                    <div data-friday-code-content hidden>
                        <p><time data-friday-code-time></time> · <span data-friday-code-hours></span></p>
                        <p data-friday-code-address>À l’Auto-École Breteuil</p>
                        <button type="button" class="sfc-cancel" data-friday-code-cancel>Annuler ma participation</button>
                    </div>
                    <p data-friday-code-feedback role="status" tabindex="-1" hidden></p>
                </div>
            </section>
            <section class="sj-home-summary" aria-label="Cours de conduite">
                <div><strong>${Number(totals.remaining_hours || 0)}</strong><span class="sj-home-summary-label"><span class="sj-home-summary-unit">cours</span> à réserver</span></div>
                <div><strong>${Number(totals.reserved_hours || 0)}</strong><span class="sj-home-summary-label"><span class="sj-home-summary-unit">cours</span> réservés</span></div>
                <div><strong>${done}<small> / ${goal || '-'}</small></strong><span class="sj-home-summary-label"><span class="sj-home-summary-unit">cours</span> ${Number(totals.absent_units || 0) ? 'décomptés' : 'réalisés'}</span></div>
                <button class="sj-text-button" type="button" data-sj-target="skills">Ma progression <i class="fas fa-arrow-right" aria-hidden="true"></i></button>
            </section>
            <section class="sj-home-quick" aria-labelledby="sjHomeQuickLinksTitle">
                <h2 id="sjHomeQuickLinksTitle">Accès rapides</h2>
                <div class="sj-home-shortcuts">
                    <button type="button" data-sj-target="resources"><i class="fas fa-traffic-light" aria-hidden="true"></i><span>Code de la route</span></button>
                    <button type="button" data-sj-target="learning"><i class="fas fa-book-open" aria-hidden="true"></i><span>Préparer un cours</span></button>
                    <button type="button" data-sj-target="documents"><i class="far fa-folder-open" aria-hidden="true"></i><span>Mon dossier${Number(docs.missing || 0) + Number(docs.rejected || 0) > 0 ? '<small>À compléter</small>' : ''}</span></button>
                    <button type="button" data-sj-target="exam"><i class="fas fa-id-card" aria-hidden="true"></i><span>Mon examen</span></button>
                    <button type="button" data-sj-target="packs"><i class="fas fa-ticket" aria-hidden="true"></i><span>Mes forfaits</span></button>
                </div>
            </section>
            ${data.exam?.result?.result === 'passed' ? '' : `<aside class="sj-availability-tip" aria-label="Disponibilités de conduite"><i class="far fa-calendar-check" aria-hidden="true"></i><div><h2>Mes disponibilités</h2><p>Indique à l’agence les jours et les heures où tu peux conduire.</p></div><button type="button" data-sj-target="availability">Renseigner mes disponibilités <i class="fas fa-arrow-right" aria-hidden="true"></i></button></aside>`}
            <details class="sj-home-details"><summary>Le détail de ma formation <i class="fas fa-chevron-down"></i></summary><div class="sj-grid">
                <article class="sj-card"><header><div><h2>Ma progression</h2><p>Formation pratique</p></div><button class="sj-text-button" type="button" data-sj-target="skills">Détails <i class="fas fa-arrow-right"></i></button></header><div class="sj-metric-line"><strong>${done} ${courseWord(done)} ${Number(totals.absent_units || 0) ? 'décompté' : 'réalisé'}${done > 1 ? 's' : ''}</strong><span>sur ${goal || '-'}</span></div><div class="sj-progress"><span style="width:${progress}%"></span></div><p class="sj-supporting">${Number(totals.reserved_hours || 0)} réservé(s) · ${Number(totals.remaining_hours || 0)} disponible(s)</p><dl><div><dt>Compétences validées par le moniteur</dt><dd class="sj-positive">${Number(skills.mastered || 0)} sur 4</dd></div><div><dt>À travailler</dt><dd class="sj-warning">${Number(skills.toConsolidate || 0)} bloc(s)</dd></div></dl></article>
                <article class="sj-card"><header><div><h2>Mon dossier</h2><p>Préparation administrative</p></div><button class="sj-text-button" type="button" data-sj-target="documents">Ouvrir <i class="fas fa-arrow-right"></i></button></header><div class="sj-metric-line"><strong>${Number(docs.valid || 0)} document${Number(docs.valid || 0) > 1 ? 's' : ''} validé${Number(docs.valid || 0) > 1 ? 's' : ''}</strong><span>sur ${Number(docs.total || 0)}</span></div><div class="sj-progress"><span style="width:${Number(docs.percent || 0)}%"></span></div><p class="sj-supporting">${docs.complete ? 'Ton dossier est complet' : `${Number(docs.missing || 0) + Number(docs.rejected || 0)} pièce(s) demandent ton attention`}</p><dl><div><dt>En vérification</dt><dd>${Number(docs.pending || 0)}</dd></div><div><dt>À ajouter ou remplacer</dt><dd class="${docs.complete ? 'sj-positive' : 'sj-warning'}">${Number(docs.missing || 0) + Number(docs.rejected || 0)}</dd></div></dl></article>
                <article class="sj-card"><header><div><h2>Dernier compte rendu</h2><p>${report ? `${formatDate(report.lesson_date)} · ${escapeHtml(report.instructor_name || 'Moniteur')}` : 'Suivi pédagogique'}</p></div><button class="sj-text-button" type="button" data-sj-target="skills">Historique <i class="fas fa-arrow-right"></i></button></header>${latestReportCard(report, latest?.lessons)}</article>
                <article class="sj-card"><header><div><h2>Mon examen</h2><p>Épreuve pratique</p></div><button class="sj-text-button" type="button" data-sj-target="exam">Mon Examen <i class="fas fa-arrow-right"></i></button></header><dl><div><dt>Dossier administratif</dt><dd class="${docs.complete ? 'sj-positive' : 'sj-warning'}">${docs.complete ? 'Complet' : 'À compléter'}</dd></div><div><dt>Demande de place</dt><dd>${data.exam?.request?.status === 'pending' ? 'En cours' : data.exam?.request?.status === 'scheduled' ? 'Planifiée' : 'Non demandée'}</dd></div><div><dt>Date d'examen</dt><dd>${data.exam?.date?.exam_date ? formatDate(data.exam.date.exam_date) : 'Non confirmée'}</dd></div></dl></article>
            </div></details>`;
        refreshUpcomingPaymentStatus();
    }

    function renderSkills(data) {
        const items = data.competencies?.items || [];
        const reports = displayLessonReports(data.reports);
        const pedagogical = data.pedagogical || {};
        const competencyMarkup = items.map((item, index) => {
            const objectives = item.objectives || [];
            const objectiveRows = objectives.map((objective) => {
                const level = Number(objective.level || 0);
                const icon = level === 3 ? 'fa-check' : level > 0 ? 'fa-arrow-trend-up' : 'fa-minus';
                const evaluator = objective.evaluation?.instructorName ? `${level === 3 ? 'Acquis validé par' : 'En cours d’acquisition, évalué par'} ${escapeHtml(objective.evaluation.instructorName)}${objective.evaluation.evaluatedAt ? ` · ${formatDate(objective.evaluation.evaluatedAt)}` : ''}` : 'Pas encore évalué';
                const pending = (objective.pendingEvaluations || []).map(item => `<small>Bilan attendu de ${escapeHtml(item.instructorName || 'ton moniteur')}${item.lessonDate ? ` · cours du ${formatDate(item.lessonDate)}` : ''}</small>`).join('');
                const revise = pedagogical.next?.objectiveIds?.includes(objective.id);
                return `<li class="sj-objective ${revise ? 'lg-to-revise' : ''} ${escapeHtml(objective.status?.className || 'neutral')}"><span class="sj-objective-icon"><i class="fas ${icon}"></i></span><div><strong>${escapeHtml(objective.title)}</strong>${revise ? '<span class="lg-revision-tag">À réviser avant le prochain cours</span>' : ''}<small>${evaluator}</small>${pending}</div><span class="sj-level ${escapeHtml(objective.status?.className || 'neutral')}">${escapeHtml(objective.status?.label || 'Non évaluée')}</span></li>`;
            }).join('');
            return `<article class="sj-competency sj-competency-detailed"><header><div class="sj-score">${Number(item.percent || 0)}%</div><div><p class="sj-competency-number">Compétence ${index + 1}</p><h2>${escapeHtml(item.title)}</h2><p>${escapeHtml(item.description)}</p></div><span class="sj-level ${escapeHtml(item.status?.className || 'neutral')}">${escapeHtml(item.status?.label || 'Non évaluée')}</span></header><div class="sj-competency-meta"><span><i class="fas fa-user-check"></i> ${Number(item.evaluated || 0)} sur ${Number(item.totalObjectives || objectives.length)} objectifs évalués</span><span><i class="fas fa-shield-halved"></i> Note calculée uniquement à partir des évaluations des moniteurs</span></div><details ${index === 0 || objectives.some((objective) => pedagogical.next?.objectiveIds?.includes(objective.id)) ? 'open' : ''}><summary>Voir les ${objectives.length} objectifs <i class="fas fa-chevron-down"></i></summary><ul>${objectiveRows}</ul></details><a class="sj-learning-link" href="livret-apprentissage.html?competence=${encodeURIComponent(item.id)}"><i class="fas fa-play"></i> Je révise la compétence ${index + 1}</a></article>`;
        }).join('');
        document.querySelector('[data-sj-panel="skills"]').innerHTML = `<div class="sj-heading"><div><p class="sj-eyebrow">Livret d'apprentissage</p><h1>Mes compétences</h1><p>Le livret officiel et les révisions sont réunis, mais leurs progressions restent indépendantes.</p></div></div><div class="sj-authority-notice"><i class="fas fa-user-shield"></i><div><strong>L’équipe de l’auto-école évalue tes compétences.</strong><p>Le pourcentage et le niveau ci-dessous proviennent des bilans enregistrés dans ton dossier.</p></div></div><article class="sj-card" style="margin-bottom:18px"><header><div><h2>Suivi du forfait</h2></div></header><dl><div><dt>Cours réalisés</dt><dd>${Number(pedagogical.completedLessons || 0)}</dd></div>${pedagogical.atPackEnd && pedagogical.minimumExtraLessons > 0 ? `<div><dt>Cours supplémentaires minimum</dt><dd>${Number(pedagogical.minimumExtraLessons)}</dd></div>` : ''}</dl></article><div class="sj-competency-list">${competencyMarkup}</div><div class="sj-heading" style="margin-top:30px"><div><p class="sj-eyebrow">Après chaque cours</p><h1>Mes bilans</h1><p>Les savoir-faire évalués, les conseils et les prochains objectifs transmis par tes moniteurs.</p></div></div><div class="sj-report-list">${reports.length ? reports.map(lessonReportCard).join('') : '<div class="sj-card sj-empty"><i class="far fa-clipboard"></i>Aucun bilan pour le moment. Ton moniteur pourra en publier après chaque cours.</div>'}</div>`;
    }

    function decorateLessonReports(data) {
        const panel = document.querySelector('[data-sj-panel="skills"]');
        if (!panel) return;
        const plan = data.pedagogical || {};
        const pendingReports = data.pending_reports || [];
        if (pendingReports.length) panel.querySelector('.sj-report-list')?.insertAdjacentHTML('beforebegin', `<article class="sj-card"><h2>Bilans en attente des moniteurs</h2><ul>${pendingReports.map(item => `<li>Cours du ${formatDate(item.lesson_date)} · ${escapeHtml(item.instructor)} : bilan à compléter</li>`).join('')}</ul><p>Les évaluations déjà enregistrées restent prises en compte.</p></article>`);
        const allowance = panel.querySelector('.sj-card');
        const supplementalMarkup = window.BreteuilLessonUI?.supplementalSchedule?.(plan.supplementalSchedule || [], false, plan.supplementalSummary) || '';
        if (allowance && window.BreteuilLessonUI) allowance.outerHTML = window.BreteuilLessonUI.revisions(plan.next) + supplementalMarkup + window.BreteuilLessonUI.summary(plan);
        const overview = document.querySelector('[data-sj-panel="overview"]');
        if (overview && window.BreteuilLessonUI) {
            overview.querySelectorAll('.lg-revision,.lg-summary,.lg-supplemental-schedule').forEach((node) => node.remove());
            const revisionAnchor = overview.querySelector('.sj-home-quick');
            revisionAnchor?.insertAdjacentHTML('afterend', window.BreteuilLessonUI.revisions(plan.next) + supplementalMarkup);
            if (plan.atPackEnd) overview.insertAdjacentHTML('beforeend', window.BreteuilLessonUI.summary(plan));
        }
        const c4 = panel.querySelectorAll('.sj-competency')[3];
        if (c4) {
            c4.classList.add('lg-online');
            c4.insertAdjacentHTML('afterbegin', '<p class="sj-authority-notice">Compétence 4 : parcours en ligne, hors cours de conduite.</p>');
            c4.querySelector('.sj-score')?.remove();
            c4.querySelector('header > .sj-level')?.remove();
            c4.querySelector('.sj-competency-meta')?.remove();
            c4.querySelectorAll('.sj-objective small,.sj-objective > .sj-level').forEach((element) => element.remove());
        }
    }

    function checkRow(kind, icon, title, text, action = '') {
        return `<div class="sj-check ${kind}"><span><i class="fas ${icon}"></i></span><div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(text)}</p></div>${action}</div>`;
    }
    function renderExam(data) {
        const docs = data.documents || {};
        const completed = Number(data.totals?.completed_hours || 0) + Number(data.totals?.hours_completed_initial || 0);
        const minimum = Number(data.totals?.hours_goal || 0);
        const minimumReached = minimum > 0 && completed >= minimum;
        const unit = Number(data.user?.lesson_unit_minutes) === 45 ? 'cours' : 'heures';
        const practicalCompetencies = (data.competencies?.items || []).filter((item) => ['c1', 'c2', 'c3'].includes(item.id));
        const pedagogicalReady = practicalCompetencies.length === 3 && practicalCompetencies.every((item) => item.validated === true);
        const request = data.exam?.request;
        const date = data.exam?.date;
        const result = data.exam?.result || (date?.result ? date : null);
        let rows = '';
        rows += checkRow(docs.complete ? 'complete' : 'attention', docs.complete ? 'fa-check' : 'fa-exclamation', docs.complete ? 'Dossier administratif complet' : 'Dossier administratif à compléter', docs.complete ? 'Toutes les pièces attendues sont validées.' : 'Complète ou remplace les pièces signalées.', docs.complete ? '' : '<button class="sj-secondary-button" type="button" data-sj-target="documents">Corriger</button>');
        rows += checkRow(minimumReached ? 'complete' : 'pending', minimumReached ? 'fa-check' : 'fa-hourglass-half', minimumReached ? 'Volume du forfait réalisé' : `${completed} ${unit} ${Number(data.totals?.absent_units || 0) ? 'décomptés' : 'réalisés'} sur ${minimum} au forfait`, 'Le volume du forfait ne vaut pas validation du niveau ni confirmation des conditions de présentation à l’examen.');
        rows += checkRow(pedagogicalReady ? 'complete' : 'pending', pedagogicalReady ? 'fa-check' : 'fa-hourglass-half', pedagogicalReady ? 'Compétences pratiques validées par les moniteurs' : 'Validation pratique à confirmer', 'Compétences 1 à 3 : bilans du moniteur. Compétence 4 : parcours en ligne, hors cours de conduite. La décision de présentation reste à confirmer par l’équipe.');
        rows += checkRow(date?.exam_date ? 'complete' : request ? 'pending' : 'pending', date?.exam_date ? 'fa-calendar-check' : 'fa-flag-checkered', date?.exam_date ? `Examen prévu le ${formatDate(date.exam_date)}` : request ? 'Demande de place en cours' : 'Demande de place non démarrée', date?.location ? `Centre : ${date.location}.` : request ? "L'équipe traite la demande transmise par ton moniteur." : 'La demande sera créée lorsque ton niveau sera validé.');
        if (result?.result) rows += checkRow('complete', result.result === 'passed' ? 'fa-trophy' : 'fa-rotate', result.result === 'passed' ? 'Permis obtenu' : 'Résultat enregistré', result.result === 'passed' ? 'Félicitations, ton parcours est terminé.' : "L'équipe peut maintenant préparer la suite avec toi.");
        document.querySelector('[data-sj-panel="exam"]').innerHTML = `<div class="sj-heading"><div><p class="sj-eyebrow">Épreuve pratique</p><h1>Mon Examen</h1><p>Ta situation, les étapes et la prochaine action au même endroit.</p></div></div><div class="sj-exam-layout"><article class="sj-card"><header><div><h2>Préparation à l'examen</h2><p>État calculé à partir de ton dossier et de ta formation.</p></div></header>${rows}</article><aside class="sj-exam-next"><h2>Ce qu'il se passe ensuite</h2><p>Tu n'as rien à deviner.</p><ol><li><span>1</span>Validation du moniteur</li><li><span>2</span>Demande de place</li><li><span>3</span>Confirmation de la date</li><li><span>4</span>Convocation et préparation</li></ol><a class="sj-primary-button" href="https://youtu.be/JSRctG-efQQ?si=cS-Os5bxdfEs9doq" target="_blank" rel="noopener"><i class="fas fa-play" aria-hidden="true"></i>Préparer l'épreuve</a></aside></div>`;
    }

    function documentIdentityMarkup(user = {}) {
        if (['code', 'code-etudiant', 'code-classique'].includes(String(user.forfait || '').trim().toLowerCase())) return '';
        if (![true, 'true', 'oui'].includes(user.code_obtained)) return '';
        const neph = String(user.numero_neph || '').replace(/\s/g, '');
        return `<article class="sj-card sj-document-identity"><h2>Tu as déjà le code</h2><p>Seuls ton numéro NEPH et ton e-photo sont nécessaires pour ton dossier.</p><dl><dt>Numéro NEPH</dt><dd>${/^\d{12}$/.test(neph) ? escapeHtml(neph) : 'À compléter auprès de l’auto-école'}</dd></dl></article>`;
    }

    function renderDocuments(data) {
        const docs = data.documents || { items: [] };
        document.querySelector('[data-sj-panel="documents"]').innerHTML = `<div class="sj-heading"><div><p class="sj-eyebrow">Dossier candidat</p><h1>Documents</h1><p>Ajoute tes pièces et suis leur validation.</p></div></div>${documentIdentityMarkup(data.user)}<div class="sj-document-summary"><strong>${Number(docs.percent || 0)}%</strong><div class="sj-progress"><span style="width:${Number(docs.percent || 0)}%"></span></div><p>${Number(docs.valid || 0)} document(s) validé(s) sur ${Number(docs.total || 0)}</p></div><div class="sj-document-list">${(docs.items || []).map((item) => { const cls = statusClass(item.status); return `<article class="sj-document ${cls === 'rejected' || cls === 'missing' ? 'attention' : ''}"><span class="sj-doc-icon ${cls}"><i class="fas ${DOCUMENT_ICONS[item.key] || 'fa-file'}"></i></span><div><h2>${escapeHtml(DOCUMENT_LABELS[item.key] || item.key)}</h2><p style="white-space:pre-wrap;">${item.adminComment ? `Motif du refus : ${escapeHtml(item.adminComment)}` : cls === 'accepted' ? 'Pièce vérifiée par l’auto-école.' : cls === 'pending' ? 'Pièce ajoutée au dossier, en attente de vérification du dossier complet.' : cls === 'rejected' ? 'Une nouvelle version est nécessaire.' : 'Cette pièce doit être ajoutée.'}</p></div><span class="sj-doc-status ${cls}">${statusLabel(cls)}</span>${cls === 'accepted' || cls === 'pending' ? '' : '<button class="sj-secondary-button" type="button" data-sj-target="documents-tab"><i class="fas fa-upload"></i>Ajouter</button>'}</article>`; }).join('')}</div><div class="sp-notice" style="margin-top:16px"><strong>Vérification :</strong> ton dossier est transmis ensemble dès que toutes les pièces sont présentes. Si une pièce est refusée, son motif apparaît ici pour que tu puisses la remplacer.</div><div style="margin-top:12px"><button class="sj-secondary-button" type="button" data-sj-target="documents-tab"><i class="fas fa-upload"></i>Ajouter ou remplacer une pièce</button></div>`;
    }

    function renderEvaluation(data) {
        if (state.evaluationLoadingFor === data || (state.evaluationData === data && Date.now() - (state.evaluationCheckedAt || 0) < 30000)) return;
        state.evaluationLoadingFor = data;
        document.querySelector('[data-sj-panel="evaluation"]').innerHTML = `<div class="sj-heading"><div><p class="sj-eyebrow">Avant la conduite</p><h1>Mon évaluation initiale</h1><p>Réponds aux questions sur ton expérience, tes connaissances et tes attentes.</p></div></div><div class="sj-authority-notice"><i class="fas fa-circle-info"></i><div><strong>Tes réponses constituent ta fiche initiale.</strong><p>Après l’envoi, retrouve ton PDF avec le barème de chaque question et ton estimation de cours. Ton contrat est ensuite préparé automatiquement pour ta signature.</p></div></div><article class="sj-card sj-evaluation-card"><header><div><h2>Ma fiche initiale</h2><p>Les points du barème apparaissent après la transmission de tes réponses.</p></div></header><a class="sj-primary-button" href="evaluation-depart.html"><i class="fas fa-clipboard-list"></i> <span data-sj-evaluation-link>Faire mon évaluation initiale</span></a></article>`;
        const token = window.authSession?.getToken?.();
        if (token) fetch('/.netlify/functions/student-evaluation-intake', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
            .then((response) => response.ok ? response.json() : null)
            .then((result) => {
                if (state.data !== data || !result?.ok) return;
                state.evaluationData = data;
                state.evaluationCheckedAt = Date.now();
                const link = document.querySelector('[data-sj-evaluation-link]');
                if (link && (result?.evaluation || result?.officialEvaluation)) link.textContent = 'Consulter mon évaluation de départ';
                const estimatedHours = Number(result.officialEvaluation?.recommended_hours);
                const initialEstimate = result.officialEvaluation?.questionnaire_data?.estimate || result.evaluation?.initialEstimate;
                const estimate = initialEstimate && window.evaluationInitial
                    ? `<h2>${escapeHtml(window.evaluationInitial.summary(initialEstimate))}</h2><p>Estimation calculée avec le barème de ta fiche initiale. Elle est distincte des cours compris dans ton forfait.</p>`
                    : Number.isFinite(estimatedHours) && estimatedHours > 0
                    ? `<h2>${escapeHtml(estimatedHours.toLocaleString('fr-FR'))} heures de conduite</h2><p>Estimation établie par ${escapeHtml(result.officialEvaluation.evaluator_name || 'ton moniteur')} après l’évaluation pratique.</p>`
                    : result.evaluation?.provisionalEstimate
                        ? `<h2>${escapeHtml(window.evaluationProvisional.summary(result.evaluation.provisionalEstimate))}</h2><p>Estimation calculée à partir de tes réponses conservées.</p>`
                        : '<h2>Complète ton questionnaire</h2><p>Ton estimation s’affichera après transmission de ta fiche.</p>';
                if (result.evaluation || result.officialEvaluation) {
                    document.querySelector('.sj-evaluation-card')?.insertAdjacentHTML('afterend', `<article class="sj-card sj-evaluation-estimate"><p>Ton estimation de formation</p>${estimate}<a class="sj-secondary-button" href="evaluation-depart.html">Consulter ma fiche et télécharger le PDF</a></article>`);
                }
                const completed = Number(data.totals?.completed_hours || 0) + Number(data.totals?.hours_completed_initial || 0);
                const minimum = data.user?.transmission_type === 'auto' ? 13 : 20;
                if (!result.evaluation && !result.officialEvaluation && !data.exam?.date && !data.exam?.request && !data.exam?.result && completed === 0 && Number(data.totals?.hours_goal || 0) >= minimum) {
                    const nextAction = document.querySelector('.sj-home-overview-grid .sj-next-action');
                    if (nextAction) {
                        nextAction.innerHTML = homeNextActionContent({
                            label: 'Avant ton premier cours', icon: 'fa-clipboard-list', title: 'Complète ta fiche de départ',
                            description: 'Fais connaître ton expérience et tes attentes à ton moniteur. Retrouve ta fiche dans Menu → Évaluation de départ.',
                            button: '<a class="sj-secondary-button" href="evaluation-depart.html">Compléter ma fiche <i class="fas fa-arrow-right" aria-hidden="true"></i></a>'
                        });
                        nextAction.setAttribute('aria-labelledby', 'sjHomeActionTitle');
                        nextAction.hidden = false;
                    }
                }
            }).catch(() => {}).finally(() => {
                if (state.evaluationLoadingFor === data) state.evaluationLoadingFor = null;
            });
        else state.evaluationLoadingFor = null;
    }

    function renderAll(data) {
        window.studentDrivingLog?.syncAccess(data.user);
        state.data = data;
        renderOverview(data);
        renderSkills(data);
        window.packFinishUI?.mountStudent(document.querySelector('[data-sj-panel="overview"]'), data.pack_finish);
        window.packFinishUI?.mountStudent(document.querySelector('[data-sj-panel="skills"]'), data.pack_finish);
        decorateLessonReports(data);
        renderExam(data);
        renderDocuments(data);
        document.querySelector('[data-sj-panel="documents"] .sj-heading')?.insertAdjacentHTML('afterend', `<div class="sj-dossier-links"><button type="button" data-sj-target="evaluation"><i class="fas fa-clipboard-check"></i>Évaluation de départ <i class="fas fa-arrow-right"></i></button><button type="button" data-sj-target="contract"><i class="fas fa-file-signature"></i>Mon contrat <i class="fas fa-arrow-right"></i></button><button type="button" data-sj-target="profile"><i class="far fa-user"></i>Mes informations <i class="fas fa-arrow-right"></i></button></div>`);
        if (state.section === 'overview' || state.section === 'evaluation') renderEvaluation(data);
        bindDynamicActions();
        document.dispatchEvent(new CustomEvent('student-journey-updated'));
    }

    async function loadJourney() {
        if (state.loading) return;
        const token = window.authSession?.getToken?.();
        if (!token) return;
        state.loading = true;
        const refresh = document.querySelector('[data-sj-refresh]');
        refresh?.querySelector('i')?.classList.add('fa-spin');
        try {
            const response = await fetch('/.netlify/functions/student-journey-data', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.ok) throw new Error(payload.error || 'STUDENT_JOURNEY_FAILED');
            state.loadedAt = Date.now();
            const fingerprint = JSON.stringify(payload);
            if (state.lastPayload === fingerprint) {
                if (state.section === 'overview' || state.section === 'evaluation') renderEvaluation(state.data);
                return;
            }
            state.lastPayload = fingerprint;
            renderAll(payload);
        } catch (error) {
            console.error('Mon parcours:', error);
            document.querySelector('[data-sj-panel="overview"]').innerHTML = '<div class="sj-card sj-empty"><i class="fas fa-triangle-exclamation"></i>Ton parcours ne peut pas être chargé pour le moment. Tes autres fonctions restent disponibles.</div>';
        } finally {
            state.loading = false;
            document.querySelector('[data-sj-refresh] i')?.classList.remove('fa-spin');
        }
    }

    function setActiveNavigation(target) {
        document.querySelectorAll('.sj-nav-item, .sj-mobile-nav button').forEach((item) => {
            const own = item.dataset.sjTarget;
            const primary = ['overview', 'sessions', 'documents'];
            const resolved = ['evaluation', 'contract', 'documents-tab'].includes(target) ? 'documents' : target;
            const active = resolved === own || (own === 'more' && !primary.includes(resolved));
            item.classList.toggle('active', active);
            if (active) item.setAttribute('aria-current', 'page');
            else item.removeAttribute('aria-current');
        });
    }
    function showJourney(section = 'overview') {
        if (section === 'skills') { window.location.href = 'livret-apprentissage.html'; return; }
        const journey = document.getElementById('journeyTab');
        if (!journey) return;
        document.querySelectorAll('.student-dashboard .tab-content').forEach((panel) => panel.classList.remove('active'));
        journey.classList.add('active');
        journey.querySelector('.sj-back-link').hidden = section === 'overview';
        document.querySelectorAll('[data-sj-panel]').forEach((panel) => panel.classList.toggle('active', panel.dataset.sjPanel === section));
        document.querySelectorAll('[data-sj-section]').forEach((tab) => tab.classList.toggle('active', tab.dataset.sjSection === section));
        setActiveNavigation(section);
        closeMore();
        const previousSection = state.section;
        state.section = section;
        history.replaceState(null, '', section === 'overview' ? '#mon-parcours' : `#mon-parcours-${section}`);
        window.scrollTo({ top: 0, behavior: 'instant' });
        document.dispatchEvent(new CustomEvent('student-section-change', { detail: { section } }));
        if (dataSections.has(section)) {
            if (state.data && (section === 'overview' || section === 'evaluation') && previousSection !== section) renderEvaluation(state.data);
            if (!state.data || !state.loadedAt || Date.now() - state.loadedAt > 30000) loadJourney();
        }
    }
    function showExistingTab(tab) {
        if (tab === 'invoices') return showJourney('purchases');
        const button = document.querySelector(`.tabs-navigation [data-tab="${tab}"]`);
        if (tab === 'documents' && window.studentProfileTabs) window.studentProfileTabs.activate(tab);
        else if (button) button.click();
        else {
            document.querySelectorAll('.student-dashboard .tab-content').forEach((panel) => panel.classList.remove('active'));
            document.getElementById(`${tab}Tab`)?.classList.add('active');
        }
        // Navigation also works while the legacy dashboard is still loading.
        document.querySelectorAll('.student-dashboard .tab-content').forEach((panel) => panel.classList.remove('active'));
        document.getElementById(`${tab === 'driving-log' ? 'drivingLog' : tab}Tab`)?.classList.add('active');
        state.section = tab;
        setActiveNavigation(tab === 'prep' ? 'preparation' : tab === 'documents' ? 'documents-tab' : tab);
        closeMore();
        const drivingView = window.BreteuilDrivingNavigation?.viewFromHash(location.hash) || 'plan';
        history.replaceState(null, '', tab === 'sessions' ? (drivingView === 'history' ? '#conduite-historique' : '#conduite-planifier') : `#tab-${tab}`);
        window.scrollTo({ top: 0, behavior: 'instant' });
        document.dispatchEvent(new CustomEvent('student-section-change', { detail: { section: tab } }));
        if (tab === 'sessions' && (!state.data || Date.now() - (state.loadedAt || 0) > 30000)) loadJourney();
    }
    function closeMore() {
        const overlay = document.getElementById('sjMoreOverlay');
        const wasOpen = overlay?.classList.contains('open');
        overlay?.classList.remove('open');
        overlay?.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('sj-menu-open');
        if (wasOpen) state.menuTrigger?.focus();
    }
    function handleTarget(target) {
        if (target === 'driving-log') {
            showExistingTab('driving-log');
            window.studentDrivingLog?.load();
            return;
        }
        if (journeySections.has(target)) return showJourney(target);
        if (target === 'sessions') return showExistingTab('sessions');
        if (target === 'documents-tab') return showExistingTab('documents');
        if (target === 'invoices') return showExistingTab('invoices');
        if (target === 'preparation') { window.location.href = 'https://youtu.be/JSRctG-efQQ?si=cS-Os5bxdfEs9doq'; return; }
        if (target === 'questions') { window.location.href = 'cours-theorique.html'; return; }
        if (target === 'learning') { window.location.href = 'livret-apprentissage.html'; return; }
        if (target === 'more') {
            const overlay = document.getElementById('sjMoreOverlay');
            state.menuTrigger = document.activeElement;
            overlay?.classList.add('open'); overlay?.setAttribute('aria-hidden', 'false');
            document.body.classList.add('sj-menu-open');
            overlay?.querySelector('button')?.focus();
            return;
        }
        if (target === 'logout') { window.authSession?.logout?.(); localStorage.removeItem('ae_user'); sessionStorage.removeItem('ae_user'); window.location.href = 'connexion.html'; }
    }
    function bindDynamicActions() {
        document.querySelectorAll('#journeyTab [data-sj-target]').forEach((button) => {
            if (button.dataset.sjBound) return;
            button.dataset.sjBound = 'true';
            button.addEventListener('click', () => handleTarget(button.dataset.sjTarget));
        });
        document.querySelector('[data-sj-refresh]')?.addEventListener('click', loadJourney, { once: true });
    }
    function bindShell() {
        document.querySelectorAll('[data-sj-target]').forEach((button) => button.addEventListener('click', () => handleTarget(button.dataset.sjTarget)));
        document.querySelectorAll('[data-sj-section]').forEach((button) => button.addEventListener('click', () => showJourney(button.dataset.sjSection)));
        document.querySelector('[data-sj-close-more]')?.addEventListener('click', closeMore);
        document.getElementById('sjMoreOverlay')?.addEventListener('click', (event) => { if (event.target.id === 'sjMoreOverlay') closeMore(); });
        document.getElementById('sjMoreOverlay')?.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') { event.preventDefault(); closeMore(); }
            if (event.key !== 'Tab') return;
            const controls = [...event.currentTarget.querySelectorAll('button')].filter((button) => button.getClientRects().length);
            const first = controls[0], last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        });
    }

    function init() {
        if (document.body.classList.contains('student-journey-app')) return;
        const user = window.dashboardState?.user || window.authSession?.getCachedUser?.() || JSON.parse(localStorage.getItem('ae_user') || '{}');
        document.body.classList.add('student-journey-app');
        document.body.insertAdjacentHTML('afterbegin', shellMarkup(user));
        const sessions = document.getElementById('sessionsTab');
        sessions?.insertAdjacentHTML('beforebegin', journeyMarkup());
        document.querySelectorAll('.student-dashboard .tab-content').forEach((panel) => panel.classList.remove('active'));
        document.getElementById('journeyTab')?.classList.add('active');
        bindShell();
        window.addEventListener('hashchange', () => {
            const view = window.BreteuilDrivingNavigation?.viewFromHash(location.hash);
            if (view) showExistingTab('sessions');
        });
        const refreshVisibleJourney = () => {
            if (!document.hidden && dataSections.has(state.section) && document.getElementById('journeyTab')?.classList.contains('active') && !document.querySelector('[data-lg-pay][data-busy="true"]')) loadJourney();
        };
        document.addEventListener('visibilitychange', refreshVisibleJourney);
        window.setInterval(refreshVisibleJourney, 30000);
        window.studentDrivingLog?.syncAccess(user);
        const hash = location.hash;
        const params = new URLSearchParams(location.search);
        const packLink = ['recommendedPack', 'minimumCourses', 'quantity', 'expressToken'].some(key => params.has(key));
        const profileLink = hash === '#tab-profile' || hash === '#mon-parcours-profile';
        const requestedSection = profileLink ? (packLink ? 'packs' : 'profile')
            : hash.startsWith('#mon-parcours-') ? hash.slice('#mon-parcours-'.length) : 'overview';
        if (window.BreteuilDrivingNavigation?.viewFromHash(hash)) {
            showExistingTab('sessions');
        } else if (['#tab-documents', '#tab-invoices', '#tab-prep', '#tab-driving-log'].includes(hash)) {
            showExistingTab(hash.slice('#tab-'.length));
        } else {
            showJourney(journeySections.has(requestedSection) ? requestedSection : 'overview');
        }
        if (hash === '#menu') handleTarget('more');
        document.documentElement.removeAttribute('data-app-render');
    }

    window.studentJourney = { handleTarget, loadJourney, showExistingTab, showJourney, refreshUpcomingPaymentStatus };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(init, 50), { once: true });
    else setTimeout(init, 50);
})();

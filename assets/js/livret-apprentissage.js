(function () {
    let STORAGE_KEY = null;
    const CONTENT = window.BRETEUIL_DRIVING_LESSONS || { competencies: {} };
    const state = {
        data: null,
        selected: 'c1',
        selectedObjective: null,
        reviewed: new Set(),
        quizAnswers: new Map()
    };

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeIcon(value) {
        const icon = String(value || 'fa-circle-check');
        return /^fa-[a-z0-9-]+$/.test(icon) ? icon : 'fa-circle-check';
    }

    function formatDate(value) {
        const date = new Date(value || '');
        return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    function readProgress() {
        if (!STORAGE_KEY) return;
        try {
            const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
            state.reviewed = new Set(Array.isArray(parsed) ? parsed.map(String) : []);
        } catch (error) {
            state.reviewed = new Set();
        }
    }

    function saveProgress() {
        if (!STORAGE_KEY) return;
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify([...state.reviewed]));
        } catch (error) {
            // Local storage can be disabled without blocking the official livret.
        }
    }

    function allObjectives() {
        return (state.data?.competencies?.items || []).flatMap(objectivesFor);
    }

    function updatePersonalProgress() {
        const objectives = allObjectives();
        const reviewed = objectives.filter((objective) => state.reviewed.has(objective.id) || window.BRETEUIL_C1_PROGRESS?.status(objective.id).passed).length;
        const totalTarget = document.querySelector('[data-review-total]');
        const barTarget = document.querySelector('[data-review-bar]');
        if (totalTarget) totalTarget.textContent = `${reviewed} sur ${objectives.length} objectifs travaillés`;
        if (barTarget) barTarget.style.width = `${objectives.length ? Math.round((reviewed / objectives.length) * 100) : 0}%`;
    }

    function selectedItem() {
        const items = state.data?.competencies?.items || [];
        return items.find((item) => item.id === state.selected) || items[0];
    }

    function lessonFor(objectiveId) {
        return CONTENT.competencies?.[state.selected]?.lessons?.[objectiveId] || (themeFor(objectiveId) ? { duration: 'Cours · vidéo · quiz', sections: [] } : null);
    }

    function themeFor(objectiveId) {
        return window.BRETEUIL_C1_CONTENT?.themes?.[objectiveId] || null;
    }

    function objectivesFor(item) {
        const objectives = [...(item?.objectives || [])];
        if (!item?.id || !window.BRETEUIL_C1_CONTENT?.themes) return objectives;
        const known = new Set(objectives.map(objective => objective.id));
        Object.values(window.BRETEUIL_C1_CONTENT.themes)
            .filter(theme => theme.id.startsWith(`${item.id}_`) && !known.has(theme.id)
                && !(state.data?.pedagogical?.transmission === 'auto' && theme.id === 'c1_6'))
            .sort((a, b) => Number(a.id.split('_')[1]) - Number(b.id.split('_')[1]))
            .forEach(theme => objectives.push({
                id: theme.id,
                title: theme.title,
                status: { label: 'Révision disponible', className: 'neutral' },
                evaluation: null
            }));
        return objectives;
    }

    function evaluatorText(objective) {
        const evaluation = objective?.evaluation;
        return evaluation?.instructorName
            ? `Dernière évaluation : ${escapeHtml(evaluation.instructorName)}${evaluation.evaluatedAt ? `, le ${formatDate(evaluation.evaluatedAt)}` : ''}`
            : 'Cet objectif n’a pas encore été évalué par un moniteur.';
    }

    function syncUrl() {
        const url = new URL(window.location.href);
        url.searchParams.set('competence', state.selected);
        if (state.selectedObjective) url.searchParams.set('objectif', state.selectedObjective);
        else url.searchParams.delete('objectif');
        history.replaceState(null, '', url);
    }

    function renderSidebar() {
        const items = state.data?.competencies?.items || [];
        const target = document.querySelector('[data-course-list]');
        target.innerHTML = items.map((item, index) => `
            <button class="book-course ${item.id === state.selected ? 'active' : ''}" type="button" data-course="${escapeHtml(item.id)}" aria-pressed="${item.id === state.selected}">
                <span>0${index + 1}</span>
                <span>
                    <small>${Number(item.evaluated || 0)}/${Math.max(Number(item.totalObjectives || 0), objectivesFor(item).length)} évalués</small>
                    <strong>${escapeHtml(item.short || item.title)}</strong>
                    <em>Note moniteur : ${Number(item.percent || 0)}%</em>
                    ${item.id === 'c1' ? `<em>${(item.objectives || []).filter(objective => window.BRETEUIL_C1_PROGRESS?.status(objective.id).passed).length} / 9 thèmes acquis au quiz</em>` : ''}
                </span>
                <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
            </button>
        `).join('');

        target.querySelectorAll('[data-course]').forEach((button) => button.addEventListener('click', () => {
            state.selected = button.dataset.course;
            state.selectedObjective = null;
            syncUrl();
            renderSidebar();
            renderContent();
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }));
    }

    function objectiveMarkup(objective, index) {
        const lesson = lessonFor(objective.id);
        const reviewed = state.reviewed.has(objective.id);
        const acquired = themeFor(objective.id) && window.BRETEUIL_C1_PROGRESS?.status(objective.id)?.passed;
        if (!lesson) {
            return `
                <details class="objective-card objective-card-basic">
                    <summary>
                        <span class="objective-number">${String(index + 1).padStart(2, '0')}</span>
                        <strong>${escapeHtml(objective.title)}</strong>
                        <span class="grade ${escapeHtml(objective.status?.className || 'neutral')}">${escapeHtml(objective.status?.label || 'Non évaluée')}</span>
                        <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
                    </summary>
                    <div class="objective-body">
                        <p class="revision-note"><strong>Objectif de révision :</strong> repère les gestes, contrôles et décisions liés à cette situation avant de les mettre en pratique avec ton moniteur.</p>
                        <div class="objective-evaluation"><i class="fa-solid fa-user-check" aria-hidden="true"></i>${evaluatorText(objective)}</div>
                        ${reviewButtonMarkup(objective.id, reviewed)}
                    </div>
                </details>
            `;
        }

        return `
            <article class="objective-card objective-card-rich ${state.data?.pedagogical?.next?.objectiveIds?.includes(objective.id) ? 'lg-to-revise' : ''} ${reviewed ? 'is-reviewed' : ''} ${acquired ? 'is-acquired' : ''}">
                <button type="button" class="objective-open" data-open-objective="${escapeHtml(objective.id)}">
                    <span class="objective-number">${String(index + 1).padStart(2, '0')}</span>
                    <span class="objective-main">
                        <strong>${escapeHtml(objective.title)}</strong>
                        ${state.data?.pedagogical?.next?.objectiveIds?.includes(objective.id) ? '<span class="lg-revision-tag">À réviser avant le prochain cours</span>' : ''}
                        <span class="objective-meta">
                            <span><i class="fa-regular fa-clock" aria-hidden="true"></i>${escapeHtml(themeFor(objective.id) ? themeFor(objective.id).activities.reduce((sum,activity)=>sum+(parseInt(activity.time,10)||0),0)+' min' : lesson.duration)}</span>
                            <span><i class="fa-solid fa-layer-group" aria-hidden="true"></i>${c1ActivitySummary(objective.id) || 'Vidéo, fiche et quiz'}</span>
                            ${reviewed ? '<span class="objective-complete"><i class="fa-solid fa-check" aria-hidden="true"></i>Révisée</span>' : ''}
                        </span>
                    </span>
                    <span class="grade ${acquired ? 'green' : escapeHtml(objective.status?.className || 'neutral')}">${acquired ? 'Acquis · Quiz validé' : escapeHtml(objective.status?.label || 'Non évaluée')}</span>
                    <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                </button>
            </article>
        `;
    }

    function reviewButtonMarkup(objectiveId, reviewed) {
        return `
            <button class="review-button ${reviewed ? 'reviewed' : ''}" type="button" data-review="${escapeHtml(objectiveId)}" aria-pressed="${reviewed}">
                <i class="fa-solid ${reviewed ? 'fa-check' : 'fa-book-open'}" aria-hidden="true"></i>
                ${reviewed ? 'Leçon révisée' : 'Marquer comme révisée'}
            </button>
            <span class="review-disclaimer">Cette action personnelle ne change pas ta note.</span>
        `;
    }

    function chapterHeadingMarkup(section) {
        return `
            <header class="lesson-section-heading">
                <span>${escapeHtml(section.step || '')}</span>
                <h2>${escapeHtml(section.title)}</h2>
            </header>
        `;
    }

    function textSectionMarkup(section) {
        return `
            <section class="lesson-section" id="${escapeHtml(section.id)}">
                ${chapterHeadingMarkup(section)}
                ${(section.paragraphs || []).map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('')}
                ${(section.points || []).length ? `<ul class="lesson-points">${section.points.map((point) => `<li><i class="fa-solid fa-check" aria-hidden="true"></i><span>${escapeHtml(point)}</span></li>`).join('')}</ul>` : ''}
                ${section.takeaway ? `<div class="lesson-takeaway"><i class="fa-solid fa-lightbulb" aria-hidden="true"></i><p><strong>À retenir</strong>${escapeHtml(section.takeaway)}</p></div>` : ''}
            </section>
        `;
    }

    function videoSectionMarkup(section) {
        if (section.hiddenWhenEmpty && !section.src) return '';
        const player = section.src
            ? `<video controls playsinline preload="metadata" poster="${escapeHtml(section.poster || section.fallbackPoster || '')}" aria-label="${escapeHtml(section.title)}">
                    <source src="${escapeHtml(section.src)}" type="video/mp4">
                    ${section.captions ? `<track kind="captions" src="${escapeHtml(section.captions)}" srclang="fr" label="Français">` : ''}
                    Votre navigateur ne peut pas lire cette vidéo.
               </video>`
            : `<div class="lesson-video-placeholder">
                    <img src="${escapeHtml(section.poster)}" alt="Véhicule de formation Auto-École Breteuil">
                    <div class="lesson-video-message">
                        <span><i class="fa-solid fa-play" aria-hidden="true"></i></span>
                        <strong>${escapeHtml(section.statusLabel || 'Vidéo Breteuil en préparation')}</strong>
                        <small>${escapeHtml(section.statusText || 'La fiche complète est déjà disponible sous la vidéo.')}</small>
                    </div>
               </div>`;
        return `
            <section class="lesson-section lesson-video" id="${escapeHtml(section.id)}">
                ${chapterHeadingMarkup(section)}
                <div class="lesson-video-frame">${player}</div>
                <div class="lesson-video-caption">
                    <p>${escapeHtml(section.description)}</p>
                    <span><i class="fa-regular fa-clock" aria-hidden="true"></i>${escapeHtml(section.duration)}</span>
                </div>
                ${(section.chapters || []).length ? `<details class="lesson-video-chapters"><summary>Chapitres</summary><div>${section.chapters.map(chapter => `<button type="button" data-video-time="${Number(chapter.start)}"><time>${Math.floor(chapter.start / 60)}:${String(Math.floor(chapter.start % 60)).padStart(2, '0')}</time>${escapeHtml(chapter.title)}</button>`).join('')}</div></details>` : ''}
            </section>
        `;
    }

    function dashboardSectionMarkup(section) {
        const icons = {
            red: ['fa-oil-can', 'fa-temperature-three-quarters', 'fa-circle-exclamation'],
            amber: ['fa-circle-exclamation', 'fa-gauge-high', 'fa-gas-pump'],
            green: ['fa-lightbulb', 'fa-arrows-left-right', 'fa-road']
        };
        return `
            <section class="lesson-section" id="${escapeHtml(section.id)}">
                ${chapterHeadingMarkup(section)}
                <p>${escapeHtml(section.intro)}</p>
                <div class="dashboard-visual" aria-label="Représentation pédagogique d’un tableau de bord">
                    <div class="dashboard-dial"><span>0</span><small>km/h</small></div>
                    <div class="dashboard-screen"><span>PRÊT</span><small>Contrôles terminés</small></div>
                    <div class="dashboard-mini-lights">
                        <i class="fa-solid fa-oil-can red" title="Pression d’huile"></i>
                        <i class="fa-solid fa-circle-exclamation amber" title="Alerte générale"></i>
                        <i class="fa-solid fa-lightbulb green" title="Éclairage actif"></i>
                    </div>
                </div>
                <div class="warning-groups">
                    ${(section.groups || []).map((group) => `
                        <article class="warning-group warning-${escapeHtml(group.tone)}">
                            <div class="warning-icons">${(icons[group.tone] || icons.amber).map((icon) => `<i class="fa-solid ${safeIcon(icon)}" aria-hidden="true"></i>`).join('')}</div>
                            <h3>${escapeHtml(group.label)}</h3>
                            <p>${escapeHtml(group.examples.join(' · '))}</p>
                            <strong>${escapeHtml(group.action)}</strong>
                        </article>
                    `).join('')}
                </div>
            </section>
        `;
    }

    function splitSectionMarkup(section) {
        return `
            <section class="lesson-section" id="${escapeHtml(section.id)}">
                ${chapterHeadingMarkup(section)}
                <div class="lesson-columns">
                    ${(section.columns || []).map((column) => `
                        <div class="lesson-column">
                            <div class="lesson-column-title"><i class="fa-solid ${safeIcon(column.icon)}" aria-hidden="true"></i><h3>${escapeHtml(column.title)}</h3></div>
                            <ul>${(column.items || []).map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
                        </div>
                    `).join('')}
                </div>
            </section>
        `;
    }

    function imageChecklistMarkup(section) {
        return `
            <section class="lesson-section" id="${escapeHtml(section.id)}">
                ${chapterHeadingMarkup(section)}
                ${section.intro ? `<p>${escapeHtml(section.intro)}</p>` : ''}
                <div class="image-checklist">
                    <figure><img src="${escapeHtml(section.image)}" alt="${escapeHtml(section.alt)}"></figure>
                    <ol>${(section.items || []).map((item, index) => `<li><span>${index + 1}</span><p>${escapeHtml(item)}</p></li>`).join('')}</ol>
                </div>
            </section>
        `;
    }

    function stepsSectionMarkup(section) {
        return `
            <section class="lesson-section" id="${escapeHtml(section.id)}">
                ${chapterHeadingMarkup(section)}
                ${section.intro ? `<p>${escapeHtml(section.intro)}</p>` : ''}
                <ol class="lesson-steps">
                    ${(section.steps || []).map((step, index) => `<li><span>${String(index + 1).padStart(2, '0')}</span><div><h3>${escapeHtml(step.title)}</h3><p>${escapeHtml(step.text)}</p></div></li>`).join('')}
                </ol>
            </section>
        `;
    }

    function practiceSectionMarkup(section) {
        return `
            <section class="lesson-section lesson-practice" id="${escapeHtml(section.id)}">
                ${chapterHeadingMarkup(section)}
                <ul>${(section.items || []).map((item) => `<li><i class="fa-solid fa-car-side" aria-hidden="true"></i><span>${escapeHtml(item)}</span></li>`).join('')}</ul>
            </section>
        `;
    }

    function sectionMarkup(section) {
        if (section.type === 'video') return videoSectionMarkup(section);
        if (section.type === 'dashboard') return dashboardSectionMarkup(section);
        if (section.type === 'split') return splitSectionMarkup(section);
        if (section.type === 'image-checklist') return imageChecklistMarkup(section);
        if (section.type === 'steps') return stepsSectionMarkup(section);
        if (section.type === 'practice') return practiceSectionMarkup(section);
        return textSectionMarkup(section);
    }

    function quizMarkup(objectiveId, quiz) {
        const selected = state.quizAnswers.get(objectiveId);
        const hasAnswered = Number.isInteger(selected);
        const selectedOption = hasAnswered ? quiz.options[selected] : null;
        return `
            <section class="lesson-quiz" id="quiz-${escapeHtml(objectiveId)}">
                <div class="lesson-quiz-heading">
                    <span><i class="fa-solid fa-circle-question" aria-hidden="true"></i></span>
                    <div><small>Question d’application</small><h2>${escapeHtml(quiz.question)}</h2></div>
                </div>
                <div class="lesson-quiz-options" role="radiogroup" aria-label="Réponses proposées">
                    ${quiz.options.map((option, index) => {
                        const classes = hasAnswered
                            ? option.correct ? 'is-correct' : selected === index ? 'is-wrong' : ''
                            : '';
                        return `<button type="button" class="lesson-quiz-option ${classes}" data-quiz-option="${index}" data-objective="${escapeHtml(objectiveId)}" aria-pressed="${selected === index}"><span>${String.fromCharCode(65 + index)}</span>${escapeHtml(option.text)}</button>`;
                    }).join('')}
                </div>
                <div class="lesson-quiz-feedback ${hasAnswered ? (selectedOption.correct ? 'is-success' : 'is-error') : ''}" ${hasAnswered ? '' : 'hidden'} data-quiz-feedback>
                    <i class="fa-solid ${selectedOption?.correct ? 'fa-circle-check' : 'fa-circle-exclamation'}" aria-hidden="true"></i>
                    <p><strong>${selectedOption?.correct ? 'Bonne réponse.' : 'Pas encore.'}</strong>${hasAnswered ? escapeHtml(selectedOption.explanation) : ''}</p>
                </div>
                <p class="lesson-quiz-note">Ce quiz sert uniquement à réviser. Il n’entre pas dans la note attribuée par le moniteur.</p>
            </section>
        `;
    }

    function c1ActivitySummary(id) {
        const theme = themeFor(id);
        if (!theme) return '';
        return `Cours · Vidéo · Quiz de ${theme.quizzes[theme.quizId].length} questions`;
    }

    function lessonMarkup(item, objective, lesson, competencyIndex) {
        const reviewed = state.reviewed.has(objective.id);
        const visibleSections = lesson.sections.filter(section => !(section.hiddenWhenEmpty && !section.src));
        const richTheme = themeFor(objective.id);
        if (richTheme && window.BRETEUIL_C1_PLAYER) {
            const number = objective.id.match(/^c(\d+)_(\d+)$/);
            const competencyLabel = number ? `Compétence ${number[1]}` : `Compétence ${competencyIndex + 1}`;
            return `<div class="lesson-view bt-theme-shell">
                <button type="button" class="lesson-back" data-back-objectives><i class="fa-solid fa-arrow-left" aria-hidden="true"></i>${escapeHtml(competencyLabel)}</button>
                <header class="bt-theme-intro"><small>${escapeHtml(competencyLabel)} · Thème ${objective.id.split('_')[1].padStart(2, '0')}</small><h1>${escapeHtml(objective.title)}</h1><p>${c1ActivitySummary(objective.id)} · À ton rythme</p></header>
                <div data-breteuil-c1="${escapeHtml(objective.id)}"></div>
                <details class="bt-instructor-note"><summary>Évaluation pratique du moniteur</summary><div class="lesson-official-status"><span class="grade ${escapeHtml(objective.status?.className || 'neutral')}">${escapeHtml(objective.status?.label || 'Non évaluée')}</span><p>${evaluatorText(objective)}</p></div></details>
            </div>`;
        }
        return `
            <div class="lesson-view">
                <button type="button" class="lesson-back" data-back-objectives><i class="fa-solid fa-arrow-left" aria-hidden="true"></i>Compétence ${competencyIndex + 1}</button>
                <header class="lesson-hero">
                    <div>
                        <p class="eyebrow">Compétence ${competencyIndex + 1} · Leçon ${(item.objectives || []).findIndex((entry) => entry.id === objective.id) + 1}</p>
                        <h1>${escapeHtml(objective.title)}</h1>
                        <p>${escapeHtml(lesson.outcome)}</p>
                    </div>
                    <div class="lesson-hero-meta">
                        <span><i class="fa-regular fa-clock" aria-hidden="true"></i>${escapeHtml(lesson.duration)}</span>
                        <span><i class="fa-solid fa-layer-group" aria-hidden="true"></i>${visibleSections.length} séquences</span>
                        <span><i class="fa-solid fa-circle-question" aria-hidden="true"></i>1 question</span>
                    </div>
                </header>
                <div class="lesson-official-status">
                    <span class="grade ${escapeHtml(objective.status?.className || 'neutral')}">${escapeHtml(objective.status?.label || 'Non évaluée')}</span>
                    <p><i class="fa-solid fa-user-check" aria-hidden="true"></i>${evaluatorText(objective)}</p>
                </div>
                <div class="lesson-layout">
                    <aside class="lesson-toc" aria-label="Sommaire de la leçon">
                        <strong>Dans cette leçon</strong>
                        <nav>
                            ${visibleSections.map((section) => `<a href="#${escapeHtml(section.id)}"><span>${escapeHtml(section.step)}</span>${escapeHtml(section.title)}</a>`).join('')}
                            <a href="#quiz-${escapeHtml(objective.id)}"><span>Quiz</span>Je vérifie mes acquis</a>
                        </nav>
                    </aside>
                    <article class="lesson-content">
                        ${visibleSections.map(sectionMarkup).join('')}
                        ${quizMarkup(objective.id, lesson.quiz)}
                        <footer class="lesson-completion">
                            <div><strong>${reviewed ? 'Cette leçon est dans tes révisions.' : 'Tu as terminé la lecture ?'}</strong><p>Tu pourras la retrouver à tout moment avant ton prochain cours.</p></div>
                            <div>${reviewButtonMarkup(objective.id, reviewed)}</div>
                        </footer>
                    </article>
                </div>
            </div>
        `;
    }

    function bindReviewButtons(target) {
        target.querySelectorAll('[data-review]').forEach((button) => button.addEventListener('click', () => {
            const id = button.dataset.review;
            if (state.reviewed.has(id)) state.reviewed.delete(id);
            else state.reviewed.add(id);
            saveProgress();
            updatePersonalProgress();
            renderContent();
        }));
    }

    function bindQuizButtons(target) {
        target.querySelectorAll('[data-quiz-option]').forEach((button) => button.addEventListener('click', () => {
            state.quizAnswers.set(button.dataset.objective, Number(button.dataset.quizOption));
            renderContent();
            document.getElementById(`quiz-${button.dataset.objective}`)?.scrollIntoView({ block: 'center' });
        }));
    }

    function renderContent() {
        const item = selectedItem();
        if (!item) return;
        const competencyIndex = (state.data.competencies.items || []).findIndex((entry) => entry.id === item.id);
        const target = document.querySelector('[data-book-content]');
        target.style.animation = 'none';
        void target.offsetWidth;
        target.style.animation = '';

        const objective = state.selectedObjective
            ? objectivesFor(item).find((entry) => entry.id === state.selectedObjective)
            : null;
        const lesson = objective ? lessonFor(objective.id) : null;

        if (objective && lesson) {
            target.innerHTML = lessonMarkup(item, objective, lesson, competencyIndex);
            const question = window.BRETEUIL_LESSON_QUESTIONS?.[objective.id];
            if (question) target.querySelector('header')?.insertAdjacentHTML('afterend',
                `<aside class="lg-revision"><h2>Avant ton prochain cours</h2><p>${escapeHtml(question)}</p></aside>`);
            const c1Player = target.querySelector('[data-breteuil-c1]');
            if (c1Player) window.BRETEUIL_C1_PLAYER?.mount(c1Player, c1Player.dataset.breteuilC1);
            target.querySelector('[data-back-objectives]')?.addEventListener('click', () => {
                state.selectedObjective = null;
                syncUrl();
                renderContent();
                target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
            bindReviewButtons(target);
            bindQuizButtons(target);
            target.querySelectorAll('[data-video-time]').forEach(button => button.addEventListener('click', () => {
                const video = button.closest('.lesson-video').querySelector('video');
                const time = Number(button.dataset.videoTime);
                if (!video || !Number.isFinite(time) || time < 0) return;
                video.currentTime = time;
                video.play().catch(() => video.focus());
                video.scrollIntoView({block: 'center', behavior: 'smooth'});
            }));
            return;
        }

        state.selectedObjective = null;
        target.innerHTML = `
            <header class="competency-hero">
                <p class="eyebrow">Formation en ligne · Compétence ${competencyIndex + 1}</p>
                <h1>${escapeHtml(item.title)}</h1>
                <p>${escapeHtml(item.description)}</p>
                <div class="official-score">
                    <span><strong>${Number(item.percent || 0)}%</strong> · note issue des moniteurs</span>
                        <span>${Number(item.validatedObjectives || 0)} objectifs validés sur ${Math.max(Number(item.totalObjectives || 0), objectivesFor(item).length)}</span>
                    <span>${escapeHtml(item.status?.label || 'Non évaluée')}</span>
                </div>
            </header>
            <div class="revision-heading">
                <div><h2>Les leçons de la compétence ${competencyIndex + 1}</h2><p>Prépare chaque objectif avant de le mettre en pratique avec ton moniteur.</p></div>
                <span>${objectivesFor(item).length} objectifs</span>
            </div>
            <div class="objective-list">${objectivesFor(item).map(objectiveMarkup).join('')}</div>
        `;

        target.querySelectorAll('[data-open-objective]').forEach((button) => button.addEventListener('click', () => {
            state.selectedObjective = button.dataset.openObjective;
            syncUrl();
            renderContent();
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }));
        bindReviewButtons(target);
    }

    async function init() {
        const params = new URLSearchParams(window.location.search);
        const requestedCompetency = params.get('competence');
        const requestedObjective = params.get('objectif');
        if (/^c[1-4]$/.test(requestedCompetency || '')) state.selected = requestedCompetency;
        if (/^c[1-4]_\d+$/.test(requestedObjective || '')) state.selectedObjective = requestedObjective;

        try {
            const user = await window.authSession?.requireRole?.('student');
            if (!user) return;
            const owner = user.id || String(user.email || '').trim().toLowerCase();
            STORAGE_KEY = owner ? `ae_livret_review_progress_v2:${encodeURIComponent(owner)}` : null;
            readProgress();
            void window.BRETEUIL_C1_PROGRESS?.init(user);
            const response = await fetch('/.netlify/functions/student-journey-data', {
                headers: { Authorization: `Bearer ${window.authSession.getToken()}` },
                cache: 'no-store'
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.ok) throw new Error(payload.error || 'LIVRET_LOAD_FAILED');
            state.data = payload;

            const item = selectedItem();
            if (!item || !objectivesFor(item).some((objective) => objective.id === state.selectedObjective) || !lessonFor(state.selectedObjective)) {
                state.selectedObjective = null;
            }

            document.querySelector('[data-book-loading]').hidden = true;
            document.querySelector('[data-book-shell]').hidden = false;
            renderSidebar();
            renderContent();
            updatePersonalProgress();
        } catch (error) {
            const loading = document.querySelector('[data-book-loading]');
            loading.className = 'book-error';
            loading.innerHTML = '<strong>Le livret ne peut pas être chargé pour le moment.</strong><br>Retourne dans ton espace élève puis réessaie.';
        }
    }

    window.addEventListener('breteuil:c1-progress', () => {
        if (!state.data) return;
        renderSidebar();
        updatePersonalProgress();
    });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})();

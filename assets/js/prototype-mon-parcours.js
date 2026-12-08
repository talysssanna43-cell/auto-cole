(function () {
    const panels = [...document.querySelectorAll('[data-panel]')];
    const desktopNavigation = [...document.querySelectorAll('.side-navigation [data-view]')];
    const mobileNavigation = [...document.querySelectorAll('.mobile-navigation [data-view]')];
    const sectionTabs = [...document.querySelectorAll('[data-section]')];
    const pathSections = new Set(['overview', 'skills', 'exam', 'documents']);

    function showPanel(name) {
        const target = panels.find((panel) => panel.dataset.panel === name);
        if (!target) return;

        panels.forEach((panel) => panel.classList.toggle('active', panel === target));
        desktopNavigation.forEach((button) => {
            const active = name === button.dataset.view || (pathSections.has(name) && button.dataset.view === 'overview');
            button.classList.toggle('active', active);
        });
        mobileNavigation.forEach((button) => {
            const active = name === button.dataset.view || (pathSections.has(name) && button.dataset.view === 'overview');
            button.classList.toggle('active', active);
        });
        sectionTabs.forEach((button) => button.classList.toggle('active', button.dataset.section === name));
        document.querySelector('.mobile-section-tabs').hidden = !pathSections.has(name);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    document.querySelectorAll('[data-view]').forEach((button) => {
        button.addEventListener('click', () => showPanel(button.dataset.view));
    });
    sectionTabs.forEach((button) => button.addEventListener('click', () => showPanel(button.dataset.section)));
    document.querySelectorAll('[data-open-section]').forEach((button) => {
        button.addEventListener('click', () => showPanel(button.dataset.openSection));
    });
    document.querySelectorAll('[data-back-to-path]').forEach((button) => {
        button.addEventListener('click', () => showPanel('overview'));
    });

    document.querySelectorAll('[data-open-learning]').forEach((button) => {
        button.addEventListener('click', () => showPanel('preparation'));
    });

    const lessonData = {
        install: {
            meta: 'Compétence 1 · Séquence 1',
            type: 'Vidéo à tourner · 3 min',
            title: 'S’installer et repérer les commandes',
            presenter: 'Avec Nail, enseignant de la conduite',
            objective: 'Être prêt avant même de démarrer',
            text: 'À la fin de cette vidéo, tu sauras régler ton siège, tes rétroviseurs et ton volant, puis identifier les commandes indispensables sans quitter la route des yeux.',
            tags: ['Installation', 'Visibilité', 'Commandes']
        },
        dashboard: {
            meta: 'Compétence 1 · Séquence 2',
            type: 'Fiche visuelle · 4 min',
            title: 'Lire le tableau de bord et ses voyants',
            presenter: 'Une lecture guidée, du contact aux alertes',
            objective: 'Comprendre ce que la voiture te signale',
            text: 'Apprends à distinguer les témoins d’information, d’alerte et de danger, puis à choisir la bonne réaction sans paniquer.',
            tags: ['Voyants', 'Alertes', 'Réaction']
        },
        checks: {
            meta: 'Compétence 1 · Séquence 3',
            type: 'Démonstration à tourner · 5 min',
            title: 'Faire les vérifications avant le départ',
            presenter: 'Démonstration autour du véhicule-école',
            objective: 'Partir avec un véhicule sûr',
            text: 'Un tour simple et reproductible pour contrôler pneus, feux, vitrages, plaques et niveaux avant de prendre la route.',
            tags: ['Pneus', 'Éclairage', 'Niveaux']
        },
        start: {
            meta: 'Compétence 1 · Séquence 4',
            type: 'Vidéo à tourner · 5 min',
            title: 'Démarrer, ralentir et s’arrêter',
            presenter: 'Gestes commentés en boîte manuelle et automatique',
            objective: 'Coordonner les commandes avec souplesse',
            text: 'Observe chaque geste au ralenti, puis retiens les repères qui permettent un départ progressif et un arrêt précis.',
            tags: ['Démarrage', 'Freinage', 'Souplesse']
        },
        trajectory: {
            meta: 'Compétence 1 · Séquence 5',
            type: 'Mise en situation à tourner · 6 min',
            title: 'Tenir la trajectoire et adapter l’allure',
            presenter: 'Caméra embarquée avec commentaires du moniteur',
            objective: 'Regarder loin pour mieux guider le véhicule',
            text: 'Découvre où poser ton regard, comment placer tes mains et quand réduire l’allure pour conserver une trajectoire stable.',
            tags: ['Regard', 'Direction', 'Allure']
        }
    };

    const courseSummaries = {
        c1: ['62% terminé', 'Compétence 1 · Séquence 1', 'S’installer et repérer les commandes'],
        c2: ['20% terminé', 'Compétence 2 · Introduction', 'Observer, communiquer et partager la route'],
        c3: ['À découvrir', 'Compétence 3 · Introduction', 'Anticiper les situations complexes'],
        c4: ['À découvrir', 'Compétence 4 · Introduction', 'Décider seul et conduire responsable']
    };

    document.querySelectorAll('[data-course]').forEach((button) => {
        button.addEventListener('click', () => {
            document.querySelectorAll('[data-course]').forEach((item) => item.classList.toggle('active', item === button));
            const summary = courseSummaries[button.dataset.course];
            if (button.dataset.course === 'c1') {
                document.querySelector('[data-lesson="install"]')?.click();
                return;
            }
            const caption = document.querySelector('.video-caption');
            caption.querySelector('small').textContent = summary[1];
            caption.querySelector('strong').textContent = summary[2];
            caption.querySelector('span').textContent = 'Programme éditorial prêt à compléter ensemble';
            document.querySelector('.video-kicker').innerHTML = '<i class="fa-solid fa-video"></i> Bande-annonce à tourner · 2 min';
            document.querySelector('.lesson-copy h2').textContent = summary[2];
            document.querySelector('.lesson-copy > p').textContent = 'Cette compétence suivra le même rythme : une explication concrète, une démonstration, une mise en situation et un bilan corrigé.';
            document.querySelector('.lesson-takeaways').innerHTML = '<span><i class="fa-solid fa-check"></i> Comprendre</span><span><i class="fa-solid fa-check"></i> Observer</span><span><i class="fa-solid fa-check"></i> S’entraîner</span>';
        });
    });

    document.querySelectorAll('[data-lesson]').forEach((button) => {
        button.addEventListener('click', () => {
            const lesson = lessonData[button.dataset.lesson];
            if (!lesson) return;
            document.querySelectorAll('[data-lesson]').forEach((row) => row.classList.toggle('current', row === button));
            const stage = document.querySelector('[data-lesson-stage]');
            stage.style.animation = 'none';
            void stage.offsetWidth;
            stage.style.animation = '';
            document.querySelector('.video-kicker').innerHTML = `<i class="fa-solid fa-video"></i> ${lesson.type}`;
            const caption = document.querySelector('.video-caption');
            caption.querySelector('small').textContent = lesson.meta;
            caption.querySelector('strong').textContent = lesson.title;
            caption.querySelector('span').textContent = lesson.presenter;
            document.querySelector('.lesson-copy h2').textContent = lesson.objective;
            document.querySelector('.lesson-copy > p').textContent = lesson.text;
            document.querySelector('.lesson-takeaways').innerHTML = lesson.tags.map((tag) => `<span><i class="fa-solid fa-check"></i> ${tag}</span>`).join('');
            stage.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
    });

    document.querySelector('[data-play-demo]')?.addEventListener('click', (event) => {
        const button = event.currentTarget;
        button.classList.toggle('is-playing');
        document.querySelector('.video-kicker').lastChild.textContent = button.classList.contains('is-playing') ? ' Aperçu du storyboard · lecture' : ' Vidéo à tourner · aperçu';
    });

    const quizQuestions = [
        {
            question: 'Avant de régler les rétroviseurs, quelle est la première étape ?',
            options: ['Régler correctement le siège', 'Démarrer le moteur', 'Allumer les feux de croisement'],
            answer: 0,
            explanation: 'Le siège se règle d’abord : sa position détermine ensuite le bon réglage du volant et des rétroviseurs.'
        },
        {
            question: 'Un voyant rouge s’allume en roulant. Quelle attitude est la plus sûre ?',
            options: ['Continuer jusqu’au prochain cours', 'S’arrêter dès que possible en sécurité', 'Accélérer pour vérifier s’il disparaît'],
            answer: 1,
            explanation: 'Un voyant rouge signale généralement un danger ou une anomalie grave. Il faut sécuriser l’arrêt et identifier l’alerte.'
        },
        {
            question: 'Pour stabiliser sa trajectoire, où faut-il porter principalement le regard ?',
            options: ['Juste devant le capot', 'Sur le bord droit de la chaussée', 'Loin devant, vers la direction souhaitée'],
            answer: 2,
            explanation: 'Le regard guide naturellement la trajectoire. Regarder loin permet aussi d’anticiper et d’agir plus progressivement.'
        }
    ];
    const quizOverlay = document.querySelector('[data-quiz-overlay]');
    const quizContent = document.querySelector('[data-quiz-content]');
    let quizIndex = 0;
    let quizScore = 0;

    function renderQuiz() {
        const count = document.querySelector('[data-quiz-count]');
        const bar = document.querySelector('[data-quiz-bar]');
        if (quizIndex >= quizQuestions.length) {
            count.textContent = 'Bilan terminé';
            bar.style.width = '100%';
            quizContent.innerHTML = `<div class="quiz-result"><i class="fa-solid fa-list-check"></i><h3>${quizScore} / ${quizQuestions.length}</h3><p>${quizScore === quizQuestions.length ? 'Excellent : cette révision est terminée.' : 'Bon début. Revois les séquences utiles puis retente le quiz.'} Ce résultat ne change pas la note donnée par ton moniteur.</p><button class="primary-button quiz-next" type="button" data-finish-quiz>Retour au parcours</button></div>`;
            quizContent.querySelector('[data-finish-quiz]').addEventListener('click', closeQuiz);
            return;
        }
        const item = quizQuestions[quizIndex];
        count.textContent = `Question ${quizIndex + 1} sur ${quizQuestions.length}`;
        bar.style.width = `${((quizIndex + 1) / quizQuestions.length) * 100}%`;
        quizContent.innerHTML = `<div class="quiz-question"><h3>${item.question}</h3><div class="quiz-options">${item.options.map((option, index) => `<button class="quiz-option" type="button" data-answer="${index}"><span>${String.fromCharCode(65 + index)}</span>${option}</button>`).join('')}</div><div class="quiz-feedback" hidden></div><button class="primary-button quiz-next" type="button" data-next-question hidden>${quizIndex === quizQuestions.length - 1 ? 'Voir mon résultat' : 'Question suivante'} <i class="fa-solid fa-arrow-right"></i></button></div>`;
        quizContent.querySelectorAll('[data-answer]').forEach((button) => {
            button.addEventListener('click', () => {
                const choice = Number(button.dataset.answer);
                quizContent.querySelectorAll('[data-answer]').forEach((option, index) => {
                    option.disabled = true;
                    if (index === item.answer) option.classList.add('correct');
                    if (index === choice && choice !== item.answer) option.classList.add('wrong');
                });
                if (choice === item.answer) quizScore += 1;
                const feedback = quizContent.querySelector('.quiz-feedback');
                feedback.hidden = false;
                feedback.innerHTML = `<strong>${choice === item.answer ? 'Bonne réponse.' : 'À retenir.'}</strong> ${item.explanation}`;
                quizContent.querySelector('[data-next-question]').hidden = false;
            }, { once: true });
        });
        quizContent.querySelector('[data-next-question]').addEventListener('click', () => { quizIndex += 1; renderQuiz(); });
    }

    function openQuiz() {
        quizIndex = 0;
        quizScore = 0;
        quizOverlay.hidden = false;
        document.body.style.overflow = 'hidden';
        renderQuiz();
    }

    function closeQuiz() {
        quizOverlay.hidden = true;
        document.body.style.overflow = '';
    }

    document.querySelector('[data-open-quiz]')?.addEventListener('click', openQuiz);
    document.querySelector('[data-close-quiz]')?.addEventListener('click', closeQuiz);
    quizOverlay?.addEventListener('click', (event) => { if (event.target === quizOverlay) closeQuiz(); });
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && quizOverlay && !quizOverlay.hidden) closeQuiz(); });
})();

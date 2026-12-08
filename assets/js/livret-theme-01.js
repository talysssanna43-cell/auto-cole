(function (root) {
    'use strict';
    function createPlayer(data) {
    const imageRoot = 'assets/images/livret-theme-01/';
    const session = { active: data.activities[0].id, steps: {}, warningFilter: 'all', instrument: 0, seen: new Set([0]), read: new Set(), checks: new Set(), quizzes: {} };
    let mode = 'course', videoIndex = 0;
    const progress = root.BRETEUIL_C1_PROGRESS;
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const icon = name => `<i class="fa-solid fa-${name}" aria-hidden="true"></i>`;
    const button = (label, attributes, secondary = false) => `<button type="button" class="bt-button ${secondary ? 'bt-button-light' : ''}" ${attributes}>${label}</button>`;
    const photo = (id, alt, lazy = true) => `<img src="${esc(id.includes('/') ? id : imageRoot + id + '.jpg')}" alt="${esc(alt)}" width="1440" height="810" ${lazy ? 'loading="lazy"' : ''}>`;
    const note = (title, text, warning = false) => `<aside class="bt-note ${warning ? 'bt-note-warning' : ''}">${icon(warning ? 'triangle-exclamation' : 'lightbulb')}<div><strong>${title}</strong><p>${text}</p></div></aside>`;
    const sectionTitle = (number, label, title, text = '') => `<header class="bt-section-title"><span>${number}</span><div><small>${label}</small><h3>${title}</h3>${text ? `<p>${text}</p>` : ''}</div></header>`;
    function quizState(id) {
        if (!session.quizzes[id]) session.quizzes[id] = { index: 0, selected: null, answers: {}, order: data.quizzes[id].map((_, i) => i), done: false, retry: false };
        return session.quizzes[id];
    }
    function isComplete(id) { return session.read.has(id) || Boolean(session.quizzes[id]?.done); }
    function navigation() {
        if (data.quizId) return `<nav class="bt-learning-tabs" aria-label="Contenu du thème">${[['course','book-open','Cours'],['video','circle-play','Vidéo'],['quiz','circle-question','Quiz']].map(([id, symbol, label]) => `<button type="button" data-mode="${id}" aria-pressed="${mode === id}">${icon(symbol)} ${label}${id === 'quiz' && progress?.status(data.id).passed ? icon('check') : ''}</button>`).join('')}</nav>`;
        return `<nav class="bt-activity-nav" aria-label="Les activités du thème">${data.activities.map((a, i) => `<button type="button" data-activity="${a.id}" ${a.id === session.active ? 'aria-current="step"' : ''}><span class="bt-nav-number">${isComplete(a.id) ? icon('check') : String(i + 1).padStart(2, '0')}</span><span><small>${a.format} · ${a.time}</small><strong>${a.short}</strong></span>${icon(a.id === session.active ? 'arrow-right' : 'chevron-right')}</button>`).join('')}</nav>`;
    }
    function dashboard() {
        const part = data.instruments[session.instrument];
        return `<div class="bt-dashboard-course">
            ${sectionTitle('01', 'Observer', 'Ton tableau de bord, à la loupe.', 'Clique sur les repères de la photo ou sur leur nom pour découvrir chaque information.')}
            <div class="bt-explorer">
                <div><figure class="bt-hotspot-photo">${photo('compteur', 'Tableau de bord de la voiture Breteuil à l’arrêt, contact mis et moteur arrêté', false)}${data.instruments.map((p, i) => `<button type="button" class="bt-hotspot ${i === session.instrument ? 'is-active' : ''}" style="left:${p.x}%;top:${p.y}%" data-instrument="${i}" aria-label="Repère ${i + 1} : ${esc(p.title)}" aria-pressed="${i === session.instrument}" aria-controls="bt-instrument-detail">${i + 1}</button>`).join('')}</figure><p class="bt-caption">${icon('camera')} Voiture de l’Auto-École Breteuil · Contact mis, moteur arrêté.</p></div>
                <article class="bt-instrument-detail" id="bt-instrument-detail" aria-live="polite"><span class="bt-detail-index">0${session.instrument + 1}<small> / 07</small></span><span class="bt-pill">${esc(part.unit)}</span><h3>${esc(part.title)}</h3><p>${esc(part.text)}</p><div><strong>Mon réflexe</strong><p>${esc(part.action)}</p></div></article>
            </div>
            <div class="bt-instrument-buttons" aria-label="Liste des repères">${data.instruments.map((p, i) => `<button type="button" data-instrument="${i}" aria-pressed="${i === session.instrument}"><span>${i + 1}</span>${esc(p.title)}${session.seen.has(i) ? icon('check') : ''}</button>`).join('')}</div>
            <p class="bt-small">${session.seen.size} repère${session.seen.size > 1 ? 's' : ''} exploré${session.seen.size > 1 ? 's' : ''} sur 7</p>
            ${note('Le piège à éviter', esc(part.trap))}
            ${sectionTitle('02', 'Comprendre', 'Une information n’est pas une alerte.')}
            <div class="bt-signal-grid"><article><span class="bt-signal bt-signal-red">!</span><h4>Rouge : j’identifie l’urgence</h4><p>Pression d’huile, surchauffe ou STOP : arrêt en sécurité et aide du moniteur. Pour une ceinture ou un frein de stationnement, je corrige la situation avant de partir.</p></article><article><span class="bt-signal bt-signal-orange">!</span><h4>Orange : je vérifie</h4><p>Réserve, pression des pneus, ABS ou moteur : je lis le message et je fais vérifier. La conduite à tenir dépend du témoin, de son clignotement et de la notice.</p></article><article><span class="bt-signal bt-signal-blue">i</span><h4>Vert ou bleu : une fonction agit</h4><p>Clignotants, éclairage ou feux de route : je contrôle que leur activation convient. Le bleu correspond notamment aux feux de route.</p></article></div>
            ${sectionTitle('03', 'Repérer les commandes', 'Je sais où agir avant de rouler.')}
            <div class="bt-command-grid"><figure>${photo('poste-conduite', 'Vue du poste de conduite de la Citroën de formation, avec volant, écran et commandes centrales')}<figcaption class="bt-caption">L’emplacement des commandes varie selon le modèle.</figcaption></figure><div class="bt-command-list"><article><strong>${icon('arrows-left-right')} Annoncer</strong><p>Repère les clignotants et le bouton triangulaire des feux de détresse. Vérifie le retour des clignotants après la manœuvre.</p></article><article><strong>${icon('eye')} Voir et être vu</strong><p>Localise les feux, les essuie-glaces et le lave-glace. Repère le désembuage du pare-brise et le dégivrage de la lunette arrière.</p></article><article><strong>${icon('car-side')} Se déplacer et immobiliser</strong><p>Identifie pédales, sélecteur ou levier, frein de stationnement et contact. En boîte manuelle, l’embrayage se trouve à gauche du frein.</p></article></div></div>
            ${note('Avant ton prochain cours', 'À l’arrêt, montre au moniteur où lire la vitesse, le régime et le carburant. Puis retrouve une commande de visibilité sans la manipuler au hasard.')}
            ${courseEnd('tableau-images', 'tableau-quiz', 'Passer au quiz tableau de bord')}
        </div>`;
    }
    function courseEnd(id, next, label) {
        if (data.quizId) {
            const index = data.courses.findIndex(a => a.id === id), following = data.courses[index + 1];
            return `<footer class="bt-course-end"><div>${following ? button(`${esc(following.short)} ${icon('arrow-right')}`, `data-activity="${following.id}"`, true) : button(`${icon('circle-play')} Voir la leçon vidéo`, 'data-mode="video"', true)}${button(`Passer au quiz ${icon('arrow-right')}`, 'data-mode="quiz"')}</div></footer>`;
        }
        next = next || nextActivity(id); label = label || "Continuer mon parcours";
        return `<footer class="bt-course-end"><div><strong>${session.read.has(id) ? 'Lecture marquée comme terminée' : 'Prêt à vérifier ce que tu as retenu ?'}</strong><p>Tu peux revenir sur ce cours à tout moment.</p></div><div>${button(session.read.has(id) ? '✓ Cours lu' : 'Marquer le cours comme lu', `data-read="${id}" aria-pressed="${session.read.has(id)}"`, true)}${button(`${label} ${icon('arrow-right')}`, `data-activity="${next}"`)}</div></footer>`;
    }
    function checksCourse() {
        const checklist = [
            ['Le tour du véhicule', 'Pas d’obstacle, de fuite suspecte ni de défaut visible sur les pneus, les vitres et les feux.'],
            ['Les fermetures et les affaires', 'Portes, capot et coffre fermés ; objets rangés et pédales dégagées.'],
            ['Ma position et ma visibilité', 'Siège, dossier, appuie-tête, volant et rétroviseurs réglés ; vitres dégagées.'],
            ['Les occupants', 'Ceintures attachées et ajustées ; enfants installés dans un dispositif adapté.'],
            ['Les informations du véhicule', 'Carburant ou charge suffisants, messages lus, anomalie traitée avec le moniteur.'],
            ['Le départ', 'Itinéraire préparé ; circulation observée, angles morts utiles contrôlés, intention signalée si nécessaire.']
        ];
        return `<div class="bt-checks-course">
            <div class="bt-ritual"><div><span>LA MÉTHODE BRETEUIL</span><h3>Autour. À bord. Avant de bouger.</h3><p>Garde le même ordre à chaque départ. Un doute sur un organe de sécurité ? Signale-le au moniteur avant de prendre la route.</p></div><div class="bt-ritual-steps"><span>01 <strong>Observer</strong></span><span>02 <strong>Contrôler</strong></span><span>03 <strong>Décider</strong></span></div></div>
            ${sectionTitle('01', 'À chaque départ', 'Je commence par l’extérieur.')}
            <div class="bt-check-grid"><article><span class="bt-card-icon">${icon('circle-dot')}</span><h4>Pneus et roues</h4><p>Repère un pneu affaissé, une coupure, une hernie ou un corps étranger. Observe l’usure. Une anomalie se signale avant de partir.</p><strong>Le regard ne mesure pas la pression.</strong><p>Vérifie-la régulièrement à froid, avec un manomètre et les valeurs constructeur adaptées à la charge.</p></article><article><span class="bt-card-icon">${icon('lightbulb')}</span><h4>Voir et être vu</h4><p>Vitres, rétroviseurs, plaques et optiques doivent être propres et dégagés. Vérifie le fonctionnement des feux ; demande de l’aide pour observer les feux stop.</p><strong>De la buée ? Je l’enlève à l’arrêt.</strong><p>Un pare-brise partiellement dégagé ne suffit pas pour partir.</p></article><article><span class="bt-card-icon">${icon('car-side')}</span><h4>Tout autour, et en dessous</h4><p>Recherche un obstacle bas, un animal, un objet ou une trace de fuite. Vérifie portes, coffre et capot avant de bouger.</p><strong>Une flaque n’est pas toujours de l’huile.</strong><p>La climatisation peut laisser de l’eau. Une trace suspecte ou inhabituelle reste à faire examiner.</p></article></div>
            ${sectionTitle('02', 'Entretien régulier et avant un long trajet', 'Sous le capot, quatre repères utiles.', 'Ces contrôles ne nécessitent pas d’ouvrir tous les réservoirs à chaque départ. Respecte les conditions indiquées dans la notice.')}
            <div class="bt-fluid-grid">${data.fluids.map((f, i) => `<article class="bt-fluid-card"><figure>${photo(f.id, f.alt)}<span class="bt-photo-label">0${i + 1} · ${f.label}</span></figure><div><h4>${f.title}</h4><p>${f.text}</p><details><summary>Comment vérifier ${icon('plus')}</summary><p>${f.check}</p></details><p class="bt-fluid-alert">${icon('triangle-exclamation')} ${f.alert}</p></div></article>`).join('')}</div>
            ${note('Un repère change d’une voiture à l’autre', 'Identifie le pictogramme et consulte la notice. N’ouvre aucun bouchon au hasard et ne mélange jamais des liquides. Pour apprendre le geste, fais-toi accompagner par ton moniteur.')}
            ${sectionTitle('03', 'Dans l’habitacle', 'Je prépare la voiture et ses occupants.')}
            <div class="bt-inside"><figure>${photo('poste-conduite', 'Poste de conduite de la voiture de formation Breteuil')}<figcaption class="bt-caption">Réglages et itinéraire se préparent avant de rouler.</figcaption></figure><ol><li><strong>Une position stable</strong><p>Règle le siège, le dossier, l’appuie-tête et le volant, puis les rétroviseurs depuis ta position définitive.</p></li><li><strong>Un espace sécurisé</strong><p>Fixe les objets et vérifie les pédales. Fais attacher les occupants et vérifie l’installation des enfants.</p></li><li><strong>Une voiture prête</strong><p>Lis les messages, vérifie le carburant ou la charge et repère les commandes. Prépare ton GPS et tes réglages à l’arrêt.</p></li></ol></div>
            ${sectionTitle('04', 'Documents et matériel', 'Ce qui doit être prêt à bord.')}
            <div class="bt-documents"><article><span class="bt-pill">Documents</span><h4>Conduire avec les bons justificatifs</h4><p>Après obtention du permis : permis valide, carte grise et contrôle technique à jour si le véhicule y est soumis. La carte grise complétée peut attester ce contrôle.</p><p><strong>Pendant l’apprentissage :</strong> les pièces dépendent de ta formule de formation. Prépare les justificatifs avec l’auto-école ; tu n’as pas encore un permis B définitif à présenter.</p></article><article><span class="bt-pill">Équipements</span><h4>Gilet accessible, triangle à bord</h4><p>Garde un gilet de haute visibilité à portée de main et un triangle homologué dans la voiture. En cas d’immobilisation, ne te mets pas en danger pour installer le triangle.</p><p><strong>Utiles selon le trajet :</strong> constat amiable, disque de stationnement, éthylotest. Ils ne sont pas tous obligatoires en permanence. Vérifie aussi les équipements hivernaux requis dans les zones concernées.</p></article></div>
            ${note('Assurance : le bon repère depuis le 1er avril 2024', 'Pour une voiture immatriculée en France, la carte verte et la vignette ne sont plus exigées. L’assurance reste obligatoire et se vérifie normalement dans le Fichier des véhicules assurés. Conserve le document remis par l’assureur, notamment au début du contrat.')}
            <p class="bt-sources">Règles vérifiées le 6 septembre 2026 · <a href="https://www.service-public.gouv.fr/particuliers/vosdroits/F2794" target="_blank" rel="noopener">Documents lors d’un contrôle</a> · <a href="https://www.service-public.gouv.fr/particuliers/vosdroits/F19459" target="_blank" rel="noopener">Équipements obligatoires</a> · <a href="https://www.interieur.gouv.fr/actualites/communiques-de-presse/a-compter-du-1er-avril-2024-carte-verte-et-vignette-disparaissent" target="_blank" rel="noopener">Assurance et carte verte</a></p>
            ${sectionTitle('05', 'Mémoriser', 'Mon rituel avant de prendre la route.', 'Coche les étapes que tu sais expliquer. Cet aide-mémoire ne remplace pas les contrôles réels sur la voiture.')}
            <div class="bt-checklist">${checklist.map(([title, text], i) => `<label><input type="checkbox" data-check="${i}" ${session.checks.has(i) ? 'checked' : ''}><span><strong>${title}</strong><small>${text}</small></span></label>`).join('')}</div><p class="bt-check-counter" aria-live="polite">${session.checks.size} / 6 étapes repérées${session.checks.size === 6 ? ' · Tu peux maintenant t’entraîner avec le quiz.' : ''}</p>
            ${courseEnd('verifications-cours', 'verifications-quiz', 'Passer au quiz vérifications')}
        </div>`;
    }

    function nextActivity(id) {
        if (data.quizId) return data.courses[0].id;
        const index = data.activities.findIndex(a => a.id === id);
        return data.activities[index + 1]?.id || data.activities[0].id;
    }
    function warningCatalog() {
        const all = root.BRETEUIL_C1_VOYANTS || [];
        const filters = { all: 'Tous les repères', urgence: 'Alertes et sécurité', vigilance: 'Vigilance et diagnostic', fonction: 'Fonctions actives' };
        return `<section class="bt-warning-catalog">${sectionTitle('＋', 'Retrouver un témoin', '33 repères à connaître.', 'Les noms ci-dessous décrivent des témoins courants. Leur dessin, leur couleur et leur fonctionnement varient selon le véhicule : vérifie toujours la notice.')}<div class="bt-step-tabs" aria-label="Catégories de témoins">${Object.entries(filters).map(([id,label])=>button(label,`data-warning-filter="${id}" aria-pressed="${session.warningFilter===id}"`,true)).join('')}</div><div class="bt-warning-grid">${all.filter(w=>session.warningFilter==='all'||w[0]===session.warningFilter).map(w=>`<article class="bt-warning-card bt-warning-${w[0]}"><small>${esc(filters[w[0]])}</small><h4>${esc(w[1])}</h4><strong>${esc(w[2])}</strong><p>${esc(w[3])}</p></article>`).join('')}</div></section>`;
    }
    function reviewVideoButton(q) {
        if (!Number.isFinite(q.reviewTime) || q.reviewTime < 0) return '';
        const stamp = `${Math.floor(q.reviewTime / 60)}:${String(Math.floor(q.reviewTime % 60)).padStart(2, '0')}`;
        return button(`${icon('circle-play')} ${esc(q.reviewLabel || 'Revoir ce repère')} · ${stamp}`, `data-review-video="${q.reviewTime}"`, true);
    }
    function methodSheet(a) {
        const checkpoints = a.checkpoints || [];
        const glossary = a.glossary || [];
        return `<div class="bt-method-sheet"><div class="bt-method-tools">${button(`${icon('print')} Imprimer la fiche`, 'data-print-method', true)}</div>${note('La séquence à retenir', esc(a.takeaway))}
            ${checkpoints.length ? `<section><h3>Les repères qui déclenchent le geste</h3><div class="bt-method-table-wrap"><table class="bt-method-table"><thead><tr><th scope="col">Quand je vois…</th><th scope="col">Je fais…</th><th scope="col">Je surveille…</th></tr></thead><tbody>${checkpoints.map(r => `<tr><th scope="row">${esc(r.when)}</th><td>${esc(r.action)}</td><td>${esc(r.watch)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
            <section><h3>La méthode, dans l’ordre de la vidéo</h3><ol class="bt-method-steps">${a.steps.map(s => `<li><h4>${esc(s.title)}</h4><p>${esc(s.text)}</p></li>`).join('')}</ol></section>
            ${glossary.length ? `<section><h3>Trois mots à distinguer</h3><dl class="bt-method-glossary">${glossary.map(g => `<div><dt>${esc(g.term)}</dt><dd>${esc(g.meaning)}</dd></div>`).join('')}</dl></section>` : ''}
            ${note('Le piège à éviter', esc(a.trap), true)}${a.calibrationNote ? note('Les repères de cette démonstration', esc(a.calibrationNote)) : ''}${note('Avant la leçon', esc(a.practiceMemo || a.practice))}${courseEnd(a.id)}</div>`;
    }
    function genericCourse(a) {
        if (a.methodSheet) return methodSheet(a);
        const index = session.steps[a.id] || 0, step = a.steps[index];
        return `<div class="bt-image-course"><div class="bt-step-tabs" aria-label="Étapes du cours">${a.steps.map((s,i)=>`<button type="button" data-course-step="${i}" aria-pressed="${index===i}"><span>${String(i+1).padStart(2,'0')}</span>${esc(s.title)}</button>`).join('')}</div><article class="bt-course-slide" aria-live="polite"><figure>${photo(step.image,step.alt,false)}</figure><div class="bt-slide-text"><span class="bt-pill">Étape ${index+1} sur ${a.steps.length}</span><h3>${esc(step.title)}</h3><p>${esc(step.text)}</p></div></article><div class="bt-slide-controls">${button('← Étape précédente',`data-course-step="${index-1}" ${index===0?'disabled':''}`,true)}<span>${index+1} / ${a.steps.length}</span>${button('Étape suivante →',`data-course-step="${index+1}" ${index===a.steps.length-1?'disabled':''}`)}</div><details class="bt-course-transcript"><summary>Lire toutes les étapes du cours</summary>${a.steps.map((s,i)=>`<article><h4>${i+1}. ${esc(s.title)}</h4><p>${esc(s.text)}</p></article>`).join('')}</details>${note('Le repère à retenir',esc(a.takeaway))}${note('Le piège à éviter',esc(a.trap),true)}${note('À pratiquer avec ton moniteur',esc(a.practice))}${a.catalog?warningCatalog():''}${a.sources?`<p class="bt-sources">Pour vérifier et approfondir : ${a.sources.map(([label,url])=>`<a href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>`).join(' · ')}</p>`:''}${courseEnd(a.id)}</div>`;
    }

    function quiz(id) {
        const s = quizState(id), questions = data.quizzes[id];
        if (s.done) return results(id);
        const qIndex = s.order[s.index], q = questions[qIndex];
        const answered = Object.hasOwn(s.answers, qIndex), choice = s.answers[qIndex], correct = choice === q.answer;
        return `<div class="bt-quiz"><div class="bt-quiz-top"><span>${s.retry ? 'Revoir mes erreurs' : 'À toi de jouer'}</span><strong>Question ${s.index + 1} <span>/ ${s.order.length}</span></strong></div><progress max="${s.order.length}" value="${s.index + (answered ? 1 : 0)}" aria-label="Questions corrigées"></progress><div class="bt-question-body"><span class="bt-pill">${esc(q.topic)}</span><h3 tabindex="-1" data-question-heading>${esc(q.text)}</h3>${q.image ? `<figure class="bt-quiz-photo">${photo(q.image, q.alt, false)}</figure>` : ''}<fieldset ${answered ? 'disabled' : ''}><legend>Une seule bonne réponse</legend>${q.options.map((option, i) => `<label class="bt-answer ${answered && i === q.answer ? 'is-correct' : ''} ${answered && choice === i && !correct ? 'is-wrong' : ''}"><input type="radio" name="bt-answer" value="${i}" ${i === (answered ? choice : s.selected) ? 'checked' : ''}><span class="bt-answer-letter">${String.fromCharCode(65 + i)}</span><span>${esc(option)}</span>${answered && i === q.answer ? `<strong>${icon('check')} Bonne réponse</strong>` : ''}${answered && i === choice && !correct ? '<strong>Ta réponse</strong>' : ''}</label>`).join('')}</fieldset>
            ${answered ? `<div class="bt-feedback ${correct ? 'is-correct' : 'is-wrong'}" role="status"><strong>${icon(correct ? 'circle-check' : 'circle-exclamation')} ${correct ? 'Bien vu !' : 'Un repère à retenir.'}</strong><p>${esc(q.explanation)}</p>${reviewVideoButton(q)}</div>` : '<p class="bt-small">Prends le temps de réfléchir. Il n’y a pas de chronomètre.</p>'}
            <div class="bt-quiz-actions">${answered ? button(`${s.index === s.order.length - 1 ? 'Voir mon bilan' : 'Question suivante'} ${icon('arrow-right')}`, 'data-next') : button('Vérifier ma réponse', `data-confirm ${s.selected === null ? 'disabled' : ''}`)}</div></div><p class="bt-session-note">Les réponses restent disponibles pendant cette session. Elles ne modifient pas ton évaluation de conduite.</p></div>`;
    }
    function results(id) {
        const s = quizState(id), questions = data.quizzes[id];
        const correct = s.order.filter(index => s.answers[index] === questions[index].answer).length;
        const mistakes = s.order.filter(index => s.answers[index] !== questions[index].answer);
        return `<div class="bt-results"><div class="bt-result-hero"><span class="bt-pill">${s.retry ? 'Bilan de la révision' : 'Ton bilan'}</span><div class="bt-score">${correct}<span> / ${s.order.length}</span></div><h3 tabindex="-1" data-question-heading>${mistakes.length ? 'Tu sais quoi retravailler.' : 'Tous les repères sont bien compris !'}</h3><p>${mistakes.length ? 'Relis les explications ci-dessous, puis entraîne-toi à nouveau sur les points qui t’ont posé problème.' : 'Garde ces réflexes en tête pour les mettre en pratique avec ton moniteur.'}</p><div class="bt-result-actions">${mistakes.length ? button('Retravailler mes erreurs', 'data-retry="mistakes"') : button('Continuer mon parcours', `data-activity="${nextActivity(id)}"`)}${button(`Recommencer les ${questions.length} questions`, 'data-retry="all"', true)}</div></div><h4>Le corrigé de cette tentative</h4><div class="bt-corrections">${s.order.map((i, pos) => { const q = questions[i], good = s.answers[i] === q.answer; return `<details><summary><span class="bt-correction-status ${good ? 'is-correct' : 'is-wrong'}">${icon(good ? 'check' : 'xmark')}</span><span>${pos + 1}. ${esc(q.text)}</span>${icon('chevron-down')}</summary><div><p><strong>Ta réponse :</strong> ${esc(q.options[s.answers[i]])}</p>${!good ? `<p><strong>Bonne réponse :</strong> ${esc(q.options[q.answer])}</p>` : ''}<p>${esc(q.explanation)}</p>${reviewVideoButton(q)}</div></details>`; }).join('')}</div><p class="bt-session-note">Résultat d’entraînement personnel, conservé pendant cette session. La validation de la compétence appartient au moniteur.</p></div>`;
    }
    function mount(target) {
        if (!target || !data) return;
        const initial = new URLSearchParams(location.search).get('activite') || target.dataset.initialActivity;
        if (!target.dataset.mounted && data.activities.some(a => a.id === initial)) session.active = initial;
        if (data.quizId && data.quizzes[session.active]) { session.active = data.quizId; mode = 'quiz'; }
        target.dataset.mounted = 'true';
        function videoMarkup() {
            const video = data.videos[videoIndex];
            if (!video) return '<p>La vidéo de ce thème sera bientôt disponible.</p>';
            const chapters = (video.chapters || []).filter(chapter => Number.isFinite(chapter.start) && chapter.start >= 0);
            const sources = (video.sources?.length ? video.sources : [{src: video.src, type: 'video/mp4'}]).filter(source => source.src);
            return `<div class="bt-video-lesson">
                ${data.videos.length > 1 ? `<label class="bt-course-picker">Leçon vidéo<select data-video-select>${data.videos.map((v,i) => `<option value="${i}" ${i === videoIndex ? 'selected' : ''}>${esc(v.title)} · ${esc(v.kind)}</option>`).join('')}</select></label>` : ''}
                <h2 tabindex="-1" data-activity-heading>${esc(video.title)}</h2>
                <video controls playsinline preload="metadata" ${video.poster ? `poster="${esc(video.poster)}"` : ''} aria-label="${esc(video.title)}">
                    ${sources.map(source => `<source src="${esc(source.src)}" type="${esc(source.type || 'video/mp4')}">`).join('')}${video.captions ? `<track kind="captions" src="${esc(video.captions)}" srclang="fr" label="Français">` : ''}
                </video>
                <p class="bt-video-error" hidden role="alert">La vidéo ne peut pas être lue pour le moment. <a href="${esc(video.src)}" target="_blank" rel="noopener">Ouvrir la vidéo</a></p>
                ${chapters.length ? `<details class="lesson-video-chapters"><summary>Chapitres</summary><div>${chapters.map(chapter => `<button type="button" data-chapter-time="${chapter.start}"><time>${Math.floor(chapter.start / 60)}:${String(Math.floor(chapter.start % 60)).padStart(2, '0')}</time>${esc(chapter.title)}</button>`).join('')}</div></details>` : ''}
                <footer class="bt-course-end">${button(`${icon('book-open')} Revenir au cours`, 'data-mode="course"', true)}${button(`Passer au quiz ${icon('arrow-right')}`, 'data-mode="quiz"')}</footer>
            </div>`;
        }
        function render(focusHeading = false) {
            const a = data.activities.find(a => a.id === session.active), index = data.activities.indexOf(a);
            if (data.quizId) {
                const passed = progress?.status(data.id).passed;
                const picker = mode === 'course' && data.courses.length > 1 ? `<label class="bt-course-picker">Les parties du cours<select data-course-select>${data.courses.map((course,i) => `<option value="${course.id}" ${course.id === a.id ? 'selected' : ''}>${i+1}. ${esc(course.short)}</option>`).join('')}</select></label>` : '';
                const body = mode === 'video' ? videoMarkup() : `${picker}<header class="bt-activity-header"><div class="bt-activity-eyebrow"><span>${esc(a.format)}</span><span>${esc(a.time)}</span></div><h2 tabindex="-1" data-activity-heading>${esc(a.title)}</h2><p>${esc(a.intro)}</p></header><div class="bt-activity-body">${mode === 'quiz' ? quiz(data.quizId) : a.id === 'tableau-images' ? dashboard() : a.id === 'verifications-cours' ? checksCourse() : genericCourse(a)}</div>`;
                target.innerHTML = `<div class="bt-theme-progress ${passed ? 'is-acquired' : ''}" data-theme-status="${data.id}" role="status">${icon(passed ? 'circle-check' : 'circle-dot')} <strong>${passed ? 'Thème validé · Acquis' : 'Thème à valider'}</strong><span>${passed ? 'Quiz réussi' : `${data.quizzes[data.quizId].length} réponses justes pour valider`}</span></div>${navigation()}<div class="bt-workspace bt-learning-workspace"><section class="bt-panel">${body}</section></div><p class="bt-save-note" data-save-status>${esc(progress?.message() || '')}</p>`;
                bind();
                if (focusHeading) (target.querySelector('[data-question-heading]') || target.querySelector('[data-activity-heading]'))?.focus({ preventScroll: true });
                return;
            }
            target.innerHTML = `<div class="bt-workspace">${navigation()}<section class="bt-panel"><header class="bt-activity-header"><div class="bt-activity-eyebrow"><span>${icon(Boolean(data.quizzes[a.id]) ? 'circle-question' : 'images')} ${a.format}</span><span>${icon('clock')} ${a.time}</span></div><div class="bt-activity-title"><h2 tabindex="-1" data-activity-heading>${esc(a.title)}</h2><span aria-hidden="true">0${index + 1}</span></div><p>${esc(a.intro)}</p></header><div class="bt-activity-body">${a.id === 'tableau-images' ? dashboard() : a.id === 'verifications-cours' ? checksCourse() : data.quizzes[a.id] ? quiz(a.id) : genericCourse(a)}</div></section></div>`;
            bind();
            if (focusHeading) (target.querySelector('[data-question-heading]') || target.querySelector('[data-activity-heading]'))?.focus({ preventScroll: true });
        }
        function switchActivity(id) {
            if (!data.activities.some(a => a.id === id)) return;
            if (data.quizId) { mode = data.quizzes[id] ? 'quiz' : 'course'; if (mode === 'quiz') id = data.quizId; }
            session.active = id;
            const url = new URL(location.href); url.searchParams.set('activite', id); try { history.replaceState(null, '', url); } catch (_) { /* Les fichiers locaux restent utilisables sans History API. */ }
            render(true);
            target.scrollIntoView({ block: 'start' });
        }
        function bind() {
            target.querySelector('[data-print-method]')?.addEventListener('click', () => root.print());
            target.querySelectorAll('[data-review-video]').forEach(b => b.addEventListener('click', () => {
                const time = Number(b.dataset.reviewVideo);
                if (!Number.isFinite(time) || time < 0) return;
                mode = 'video'; videoIndex = 0; render(true);
                const player = target.querySelector('video');
                if (!player) return;
                const seek = () => { player.currentTime = Math.min(time, player.duration || time); player.play().catch(() => player.focus()); };
                if (player.readyState >= 1) seek(); else player.addEventListener('loadedmetadata', seek, {once: true});
            }));
            target.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
                mode = b.dataset.mode;
                if (mode === 'quiz') session.active = data.quizId;
                else if (data.quizzes[session.active]) session.active = data.courses[0].id;
                const url = new URL(location.href); url.searchParams.set('activite', mode === 'quiz' ? data.quizId : session.active); history.replaceState(null, '', url);
                render(true);
            }));
            target.querySelector('[data-course-select]')?.addEventListener('change', e => switchActivity(e.target.value));
            target.querySelector('[data-video-select]')?.addEventListener('change', e => { videoIndex = Number(e.target.value); render(true); });
            const video = target.querySelector('video');
            target.querySelectorAll('[data-chapter-time]').forEach(b => b.addEventListener('click', () => {
                const time = Number(b.dataset.chapterTime);
                if (!video || !Number.isFinite(time) || time < 0) return;
                const seek = () => {
                    video.currentTime = Math.min(time, video.duration || time);
                    video.play().catch(() => video.focus());
                };
                if (video.readyState >= 1) seek();
                else video.addEventListener('loadedmetadata', seek, { once: true });
            }));
            const videoError = () => { const note = target.querySelector('.bt-video-error'); if (note) note.hidden = false; };
            video?.addEventListener('error', videoError);
            video?.addEventListener('loadeddata', () => { const note = target.querySelector('.bt-video-error'); if (note) note.hidden = true; });
            target.querySelectorAll('[data-course-step]').forEach(b=>b.addEventListener('click',()=>{
                const n=Number(b.dataset.courseStep), a=data.activities.find(a=>a.id===session.active);
                if(n<0||n>=a.steps.length)return;
                session.steps[a.id]=n; render();
                target.querySelector(`.bt-step-tabs [data-course-step="${n}"]`)?.focus({preventScroll:true});
            }));
            target.querySelectorAll('[data-warning-filter]').forEach(b=>b.addEventListener('click',()=>{
                session.warningFilter=b.dataset.warningFilter; render();
                target.querySelector(`[data-warning-filter="${session.warningFilter}"]`)?.focus({preventScroll:true});
            }));
            target.querySelectorAll('[data-activity]').forEach(b => b.addEventListener('click', () => switchActivity(b.dataset.activity)));
            target.querySelectorAll('[data-instrument]').forEach(b => b.addEventListener('click', () => {
                session.instrument = Number(b.dataset.instrument); session.seen.add(session.instrument);
                const wasHotspot = b.classList.contains('bt-hotspot');
                render();
                const selector = wasHotspot ? '.bt-hotspot' : '.bt-instrument-buttons button';
                target.querySelector(`${selector}[data-instrument="${session.instrument}"]`)?.focus({ preventScroll: true });
            }));
            target.querySelectorAll('[data-read]').forEach(b => b.addEventListener('click', () => {
                const id = b.dataset.read;
                session.read.has(id) ? session.read.delete(id) : session.read.add(id);
                render(); target.querySelector(`[data-read="${id}"]`)?.focus({ preventScroll: true });
            }));
            target.querySelectorAll('[data-check]').forEach(input => input.addEventListener('change', () => {
                const i = Number(input.dataset.check); input.checked ? session.checks.add(i) : session.checks.delete(i);
                target.querySelector('.bt-check-counter').textContent = `${session.checks.size} / 6 étapes repérées${session.checks.size === 6 ? ' · Tu peux maintenant t’entraîner avec le quiz.' : ''}`;
            }));
            target.querySelectorAll('input[name="bt-answer"]').forEach(input => input.addEventListener('change', () => {
                quizState(session.active).selected = Number(input.value);
                target.querySelector('[data-confirm]').disabled = false;
            }));
            target.querySelector('[data-confirm]')?.addEventListener('click', () => {
                const s = quizState(session.active), i = s.order[s.index];
                if (s.selected === null || Object.hasOwn(s.answers, i)) return;
                s.answers[i] = s.selected; render();
                target.querySelector('[data-next]')?.focus({ preventScroll: true });
            });
            target.querySelector('[data-next]')?.addEventListener('click', () => {
                const s = quizState(session.active);
                if (!Object.hasOwn(s.answers, s.order[s.index])) return;
                if (s.index === s.order.length - 1) {
                    s.done = true;
                    if (data.quizId && session.active === data.quizId) progress?.record(data.id, s.answers);
                }
                else { s.index++; s.selected = null; }
                render(true); target.querySelector('.bt-quiz, .bt-results')?.scrollIntoView({ block: 'start' });
            });
            target.querySelectorAll('[data-retry]').forEach(b => b.addEventListener('click', () => {
                const id = session.active, old = quizState(id), questions = data.quizzes[id];
                const mistakesOnly = b.dataset.retry === 'mistakes';
                const order = mistakesOnly ? old.order.filter(i => old.answers[i] !== questions[i].answer) : questions.map((_, i) => i);
                if (!order.length) return;
                session.quizzes[id] = { index: 0, selected: null, answers: {}, order, done: false, retry: mistakesOnly };
                render(true); target.querySelector('.bt-quiz')?.scrollIntoView({ block: 'start' });
            }));
        }
        render();
    }
    return { mount };
    }
    const players = new Map();
    function getPlayer(id) {
        const key = `${root.BRETEUIL_C1_PROGRESS?.owner || 'preview'}:${id}`;
        if(!players.has(key)) {
            const data=root.BRETEUIL_C1_CONTENT?.themes[id] || (id==='c1_1'?root.BRETEUIL_THEME_01_DATA:null);
            if(!data)return null;
            players.set(key,createPlayer(data));
        }
        return players.get(key);
    }
    function mount(target) { getPlayer('c1_1')?.mount(target); }
    root.BRETEUIL_C1_PLAYER={mount(target,id){getPlayer(id)?.mount(target);}};
    root.BRETEUIL_THEME_01 = { mount };
    function init() { document.querySelectorAll('[data-breteuil-theme-01]').forEach(mount); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})(typeof globalThis !== 'undefined' ? globalThis : this);

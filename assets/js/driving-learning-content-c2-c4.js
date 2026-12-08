(function (root, factory) {
    const extendContent = factory();
    if (typeof module === 'object' && module.exports) module.exports = extendContent;
    if (root && root.BRETEUIL_DRIVING_LESSONS) extendContent(root.BRETEUIL_DRIVING_LESSONS);
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const plannedVideo = (competencyId, key, title, description, poster = 'assets/acceuil.png') => ({
        id: `video-${key}`,
        type: 'video',
        step: '02',
        title,
        description,
        duration: 'Vidéo à venir',
        src: '',
        captions: '',
        poster,
        expectedSrc: `assets/videos/competence-${competencyId}/${key}.mp4`,
        statusLabel: 'Vidéo Breteuil à ajouter',
        statusText: 'Le scénario et la fiche sont prêts. Cette séquence accueillera la vidéo tournée par l’Auto-École Breteuil.'
    });

    const createLesson = (competencyId, objectiveId, spec) => ({
        duration: spec.duration || '10 min',
        outcome: spec.outcome,
        sections: [
            {
                id: `${objectiveId}-reperes`,
                type: 'text',
                step: '01',
                title: spec.intro.title,
                paragraphs: spec.intro.paragraphs,
                points: spec.intro.points,
                takeaway: spec.intro.takeaway
            },
            plannedVideo(competencyId, spec.video.key, spec.video.title, spec.video.description, spec.video.poster),
            {
                id: `${objectiveId}-methode`,
                type: 'steps',
                step: '03',
                title: spec.method.title,
                intro: spec.method.intro,
                steps: spec.method.steps
            },
            {
                id: `${objectiveId}-situations`,
                type: 'split',
                step: '04',
                title: spec.compare.title,
                columns: spec.compare.columns
            },
            {
                id: `${objectiveId}-pratique`,
                type: 'practice',
                step: '05',
                title: 'À travailler avec le moniteur',
                items: spec.practice
            }
        ],
        quiz: spec.quiz
    });

    const option = (text, correct, explanation) => ({ text, correct, explanation });

    function competencyTwo() {
        return {
            lessons: {
                c2_1: createLesson(2, 'c2_1', {
                    duration: '11 min',
                    outcome: 'Construire un balayage visuel efficace pour détecter suffisamment tôt la signalisation, les marquages et les indices annonçant un danger ou une priorité.',
                    intro: {
                        title: 'Chercher l’information avant d’en avoir besoin',
                        paragraphs: [
                            'La signalisation ne se limite pas aux panneaux. Le marquage au sol, la forme de la route, les véhicules masqués ou ralentis et le comportement des piétons donnent aussi des informations.',
                            'Le regard alterne entre la zone lointaine, la zone intermédiaire et l’environnement proche sans rester fixé sur un seul indice.'
                        ],
                        points: ['Repérer les panneaux et leur zone d’application.', 'Lire les lignes, flèches, voies réservées et passages piétons.', 'Observer les comportements qui annoncent un risque.', 'Confirmer un indice par une seconde information lorsque c’est possible.'],
                        takeaway: 'Je cherche loin, je recoupe les indices et j’adapte ma conduite avant que la situation ne m’y oblige.'
                    },
                    video: {
                        key: 'c2-1-signalisation-indices',
                        title: 'Où regarder pour ne manquer aucune information ?',
                        description: 'Filmer un trajet urbain en affichant successivement la zone lointaine, les panneaux, le sol et les indices donnés par les autres usagers.'
                    },
                    method: {
                        title: 'Balayer la scène en cinq temps',
                        intro: 'Le balayage se répète en continu et devient plus fréquent à l’approche d’une zone complexe.',
                        steps: [
                            { title: 'Porter le regard loin', text: 'Repère la direction de la route, les ralentissements et les changements de configuration.' },
                            { title: 'Contrôler les côtés', text: 'Cherche panneaux, débouchés, arrêts de bus, écoles et usagers susceptibles d’entrer sur la chaussée.' },
                            { title: 'Lire le sol', text: 'Observe lignes, flèches, inscriptions, sas vélos et passages piétons.' },
                            { title: 'Recouper', text: 'Vérifie que la signalisation et la situation réelle racontent la même chose.' },
                            { title: 'Agir tôt', text: 'Relâche l’accélérateur, change de placement ou prépare l’arrêt avant l’urgence.' }
                        ]
                    },
                    compare: {
                        title: 'Deux familles d’indices à combiner',
                        columns: [
                            { title: 'Indices réglementaires', icon: 'fa-signs-post', items: ['Panneaux et feux.', 'Marquages au sol.', 'Balises et signalisation temporaire.', 'Consignes d’un agent habilité.'] },
                            { title: 'Indices de situation', icon: 'fa-eye', items: ['Roues d’un véhicule déjà orientées.', 'Piéton qui regarde la chaussée.', 'Ballon, poussette ou portière possible.', 'File qui ralentit sans raison encore visible.'] }
                        ]
                    },
                    practice: ['Annoncer à voix haute trois indices avant chaque intersection.', 'Identifier l’endroit exact où commence et finit une prescription.', 'Expliquer au moniteur quelle action chaque indice déclenche.'],
                    quiz: {
                        question: 'Des voitures en stationnement masquent un passage piéton. Quelle réaction prépare le mieux le danger ?',
                        options: [
                            option('Relâcher l’accélérateur, augmenter les contrôles et se tenir prêt à s’arrêter.', true, 'Le masque visuel peut cacher un piéton ; réduire tôt l’allure laisse le temps de réagir.'),
                            option('Conserver l’allure puisque personne n’est encore visible.', false, 'L’absence de piéton visible ne supprime pas le risque créé par les véhicules qui masquent la zone.'),
                            option('Se rapprocher du bord pour mieux voir derrière les voitures.', false, 'Se rapprocher peut réduire la marge avec un piéton ou une portière sans améliorer suffisamment la visibilité.')
                        ]
                    }
                }),
                c2_2: createLesson(2, 'c2_2', {
                    outcome: 'Choisir suffisamment tôt une voie autorisée et maintenir un placement lisible, stable et compatible avec la direction suivie et les autres usagers.',
                    intro: {
                        title: 'Le placement prépare la prochaine décision',
                        paragraphs: [
                            'En circulation normale, on utilise la voie disponible la plus à droite, sauf lorsque la signalisation, la direction suivie ou une situation particulière impose un autre choix.',
                            'Un bon placement laisse une marge latérale, respecte les voies réservées et évite les changements tardifs.'
                        ],
                        points: ['Identifier le sens de circulation et le nombre de voies.', 'Lire les flèches et affectations avant de choisir.', 'Maintenir une marge avec le bord et les obstacles.', 'Rendre tout changement de voie progressif et prévisible.'],
                        takeaway: 'Je choisis ma voie tôt ; si je me trompe, je poursuis en sécurité plutôt que de couper au dernier moment.'
                    },
                    video: {
                        key: 'c2-2-placement-voies',
                        title: 'Choisir sa voie et tenir sa position',
                        description: 'Montrer plusieurs chaussées avec flèches directionnelles, voie de bus, bande cyclable et changement de voie contrôlé.'
                    },
                    method: {
                        title: 'Changer de voie sans surprendre',
                        steps: [
                            { title: 'Lire la destination des voies', text: 'Vérifie les panneaux et flèches assez tôt pour éviter une décision précipitée.' },
                            { title: 'Contrôler derrière et à côté', text: 'Rétroviseurs puis angle mort selon le déplacement envisagé.' },
                            { title: 'Avertir', text: 'Mets le clignotant avant de modifier la trajectoire, sans considérer qu’il donne la priorité.' },
                            { title: 'Créer un espace', text: 'Adapte légèrement l’allure pour rejoindre une zone libre sans forcer le passage.' },
                            { title: 'Se stabiliser', text: 'Coupe le clignotant et vérifie le centrage dans la nouvelle voie.' }
                        ]
                    },
                    compare: {
                        title: 'Placement courant et zones particulières',
                        columns: [
                            { title: 'Placement à rechercher', icon: 'fa-road', items: ['Voie autorisée la plus à droite en situation normale.', 'Position stable au centre de l’espace utile.', 'Marge avec véhicules, cyclistes et portières.', 'Choix anticipé selon la destination.'] },
                            { title: 'Erreurs à éviter', icon: 'fa-triangle-exclamation', items: ['Rouler durablement entre deux voies.', 'Emprunter une voie réservée sans y être autorisé.', 'Changer plusieurs voies d’un seul mouvement.', 'Couper une ligne ou une trajectoire au dernier moment.'] }
                        ]
                    },
                    practice: ['Nommer la voie choisie et la raison avant chaque changement.', 'Maintenir une position constante malgré les véhicules stationnés.', 'Accepter volontairement une mauvaise direction plutôt qu’une manœuvre dangereuse.'],
                    quiz: {
                        question: 'Tu réalises trop tard que ta voie ne va pas dans la direction souhaitée. Que faire ?',
                        options: [
                            option('Suivre la voie actuelle et chercher ensuite un itinéraire sûr.', true, 'Une erreur de direction se corrige plus tard ; elle ne justifie jamais un changement brutal ou interdit.'),
                            option('Couper immédiatement les voies libres pour rejoindre la bonne sortie.', false, 'Un déplacement tardif et transversal surprend les autres usagers et peut franchir des marquages interdits.'),
                            option('S’arrêter dans la voie jusqu’à pouvoir changer de direction.', false, 'Un arrêt sans nécessité dans une voie de circulation crée un danger et gêne fortement les usagers.')
                        ]
                    }
                }),
                c2_3: createLesson(2, 'c2_3', {
                    duration: '12 min',
                    outcome: 'Déterminer une allure compatible avec la visibilité, l’adhérence, le trafic et les usagers présents, même lorsque la limitation autorise davantage.',
                    intro: {
                        title: 'La limitation est un maximum, pas une allure obligatoire',
                        paragraphs: [
                            'L’allure se décide en fonction de ce que l’on voit et de ce qui peut arriver. Une rue limitée à 50 km/h peut exiger une vitesse bien inférieure devant une école ou entre des véhicules stationnés.',
                            'La vitesse doit laisser le temps d’identifier un danger, de décider et de s’arrêter dans l’espace disponible.'
                        ],
                        points: ['Conserver une distance d’arrêt compatible avec la zone visible.', 'Réduire avant une difficulté et non au milieu de celle-ci.', 'Augmenter les marges par pluie, nuit ou forte densité.', 'Éviter aussi une lenteur injustifiée qui surprend ou gêne.'],
                        takeaway: 'L’allure correcte est celle qui me laisse du temps, de l’espace et une solution si la situation change.'
                    },
                    video: {
                        key: 'c2-3-adapter-allure',
                        title: 'Pourquoi la même limitation produit plusieurs allures ?',
                        description: 'Comparer une rue dégagée, une école, une zone masquée et une chaussée humide avec la décision d’allure correspondante.'
                    },
                    method: {
                        title: 'Décider l’allure avec quatre questions',
                        steps: [
                            { title: 'Que puis-je voir ?', text: 'Mesure la profondeur de visibilité et repère les zones masquées.' },
                            { title: 'Que peut-il arriver ?', text: 'Imagine piéton, vélo, freinage ou véhicule débouchant.' },
                            { title: 'Quelle adhérence ?', text: 'Tiens compte de la pluie, du froid, des feuilles, des gravillons et de l’état des pneus.' },
                            { title: 'Puis-je m’arrêter ?', text: 'Choisis une allure qui conserve une distance d’arrêt réellement disponible.' }
                        ]
                    },
                    compare: {
                        title: 'Signes d’une allure mal adaptée',
                        columns: [
                            { title: 'Trop rapide', icon: 'fa-gauge-high', items: ['Freinages tardifs et répétés.', 'Regard attiré vers les obstacles proches.', 'Marge insuffisante si un usager apparaît.', 'Trajectoire difficile à stabiliser.'] },
                            { title: 'Trop lente sans raison', icon: 'fa-car', items: ['Allure imprévisible pour les autres.', 'Écart important avec le flux sans nécessité.', 'Hésitations qui compliquent les insertions.', 'Manque de décision dans une zone pourtant sûre.'] }
                        ]
                    },
                    practice: ['Annoncer la limitation puis l’allure réellement choisie.', 'Relâcher l’accélérateur dès l’apparition d’un masque visuel.', 'Comparer la marge d’arrêt dans trois rues de configurations différentes.'],
                    quiz: {
                        question: 'À proximité d’une école, la rue est limitée à 50 km/h et des enfants attendent près du bord. Quelle décision ?',
                        options: [
                            option('Réduire nettement l’allure et se préparer à un arrêt immédiat.', true, 'La présence d’enfants près de la chaussée crée un risque prévisible qui exige davantage de temps et de marge.'),
                            option('Rouler à 50 km/h puisque cette vitesse reste autorisée.', false, 'La limitation ne dispense jamais d’adapter l’allure à la présence et au comportement des usagers.'),
                            option('Accélérer pour dépasser la zone avant qu’un enfant traverse.', false, 'Accélérer réduit le temps disponible et aggrave les conséquences si un enfant s’engage soudainement.')
                        ]
                    }
                }),
                c2_4: createLesson(2, 'c2_4', {
                    duration: '12 min',
                    outcome: 'Préparer et réaliser un changement de direction en agglomération sans couper la trajectoire d’un piéton, d’un cycliste ou d’un véhicule prioritaire.',
                    intro: {
                        title: 'Tourner commence bien avant le volant',
                        paragraphs: [
                            'Le conducteur doit choisir son placement, contrôler, avertir et adapter l’allure avant d’entrer dans le carrefour.',
                            'Les passages piétons, bandes cyclables et angles morts restent surveillés jusqu’à la fin du changement de direction.'
                        ],
                        points: ['Identifier la rue à prendre suffisamment tôt.', 'Contrôler avant tout déplacement latéral.', 'Céder le passage aux usagers dont la trajectoire est coupée.', 'Terminer dans la bonne voie sans élargir inutilement.'],
                        takeaway: 'Je ralentis avant de tourner et je garde les usagers vulnérables visibles pendant tout le mouvement.'
                    },
                    video: {
                        key: 'c2-4-tourner-ville',
                        title: 'Tourner à droite ou à gauche en ville',
                        description: 'Filmer les contrôles, le placement, le clignotant, les passages piétons et la trajectoire finale dans deux carrefours urbains.'
                    },
                    method: {
                        title: 'Préparer le changement de direction',
                        steps: [
                            { title: 'Identifier', text: 'Repère la rue, le régime de priorité et les voies qui la traversent.' },
                            { title: 'Contrôler et se placer', text: 'Vérifie autour du véhicule avant d’adopter le placement autorisé.' },
                            { title: 'Avertir et ralentir', text: 'Active le clignotant et choisis l’allure avant le virage.' },
                            { title: 'Protéger les trajectoires coupées', text: 'Contrôle piétons, cycles, deux-roues et véhicules venant en sens inverse.' },
                            { title: 'Finir proprement', text: 'Regarde dans la rue choisie, redresse et vérifie le nouveau placement.' }
                        ]
                    },
                    compare: {
                        title: 'Points de vigilance selon la direction',
                        columns: [
                            { title: 'Tourner à droite', icon: 'fa-arrow-right', items: ['Contrôle du côté droit et de l’angle mort.', 'Attention aux cycles qui poursuivent tout droit.', 'Trajectoire suffisamment serrée sans monter sur le trottoir.', 'Nouveau passage piéton contrôlé.'] },
                            { title: 'Tourner à gauche', icon: 'fa-arrow-left', items: ['Placement conforme au marquage.', 'Véhicules venant en face surveillés.', 'Intersection laissée libre si la sortie est bloquée.', 'Arrivée dans la voie autorisée.'] }
                        ]
                    },
                    practice: ['Verbaliser chaque contrôle avant de tourner.', 'Garder un cycliste fictif dans la surveillance latérale.', 'Réaliser le virage à une allure permettant l’arrêt immédiat.'],
                    quiz: {
                        question: 'Tu tournes à droite et une bande cyclable continue tout droit. Quelle priorité de décision ?',
                        options: [
                            option('Contrôler le côté droit et laisser passer le cycliste avant de couper sa trajectoire.', true, 'Le changement de direction coupe la trajectoire du cycle ; il faut le détecter et ne pas lui fermer le passage.'),
                            option('Tourner rapidement puisque le clignotant est activé.', false, 'Le clignotant annonce l’intention mais ne donne aucun droit de couper la trajectoire d’un autre usager.'),
                            option('Se rapprocher au maximum de la bande pour empêcher le cycliste de passer.', false, 'Bloquer volontairement sa progression réduit les marges et crée un conflit dangereux au moment du virage.')
                        ]
                    }
                }),
                c2_5: createLesson(2, 'c2_5', {
                    duration: '13 min',
                    outcome: 'Reconnaître le régime de priorité d’une intersection, lever les masques visuels et décider de franchir uniquement avec une marge suffisante.',
                    intro: {
                        title: 'Une intersection se détecte avant sa ligne',
                        paragraphs: [
                            'Panneaux, marquages, feux, forme des trottoirs et mouvements des autres véhicules annoncent le carrefour. En leur absence, la priorité à droite doit être envisagée.',
                            'Avoir la priorité ne supprime jamais l’obligation de vérifier que les autres usagers l’ont comprise et peuvent la respecter.'
                        ],
                        points: ['Rechercher le régime de priorité dans chaque branche.', 'Réduire l’allure lorsque la visibilité est incomplète.', 'Marquer réellement l’arrêt imposé par un stop.', 'Ne pas s’engager si la sortie du carrefour est bloquée.'],
                        takeaway: 'La priorité organise le passage ; l’observation décide si le franchissement est réellement possible.'
                    },
                    video: {
                        key: 'c2-5-intersections-priorites',
                        title: 'Identifier une priorité avant de franchir',
                        description: 'Présenter un stop, un cédez-le-passage, une priorité à droite, des feux et une intersection à visibilité masquée.'
                    },
                    method: {
                        title: 'Franchir en cinq décisions',
                        steps: [
                            { title: 'Détecter', text: 'Repère le carrefour et tous les indices de priorité.' },
                            { title: 'Ralentir', text: 'Adapte l’allure pour pouvoir t’arrêter à l’endroit utile.' },
                            { title: 'Observer', text: 'Contrôle gauche, droite et à nouveau gauche, sans oublier piétons et cycles.' },
                            { title: 'Décider', text: 'Vérifie la distance et la vitesse des usagers avant de t’engager.' },
                            { title: 'Dégager', text: 'Traverse sans hésitation excessive lorsque la décision est prise et la sortie libre.' }
                        ]
                    },
                    compare: {
                        title: 'Ce que demande chaque régime',
                        columns: [
                            { title: 'Arrêt ou cédez-le-passage', icon: 'fa-hand', items: ['Stop : immobilisation à la ligne ou au point de visibilité.', 'Cédez-le-passage : ralentir et laisser passer si nécessaire.', 'Feu rouge : arrêt avant la ligne d’effet.', 'Toujours contrôler les usagers vulnérables.'] },
                            { title: 'Priorité ou absence de panneau', icon: 'fa-arrows-to-circle', items: ['Voie prioritaire : surveiller malgré le droit de passage.', 'Sans signalisation : rechercher une priorité à droite.', 'Feux défaillants ou orange clignotant : lire panneaux et régime applicable.', 'Agent habilité : ses indications prévalent.'] }
                        ]
                    },
                    practice: ['Nommer le régime de priorité avant chaque carrefour.', 'Avancer par étapes lorsque le point de visibilité est masqué.', 'Refuser l’engagement lorsque la sortie n’offre pas la place nécessaire.'],
                    quiz: {
                        question: 'Une intersection sans panneau ni feu apparaît sur ta droite, avec peu de visibilité. Que faire ?',
                        options: [
                            option('Ralentir, rechercher un usager à droite et être prêt à lui céder le passage.', true, 'Sans autre indication, la priorité à droite doit être envisagée et la visibilité réduite impose une approche prudente.'),
                            option('Passer en premier car ta route semble plus large.', false, 'La largeur ou l’apparence de la route ne suffit pas à déterminer le régime de priorité applicable.'),
                            option('Klaxonner puis franchir sans ralentir.', false, 'L’avertisseur ne remplace ni la priorité ni les contrôles et ne rend pas le franchissement sûr.')
                        ]
                    }
                }),
                c2_6: createLesson(2, 'c2_6', {
                    duration: '13 min',
                    outcome: 'Distinguer un rond-point d’un carrefour à sens giratoire, choisir un placement lisible et sortir sans couper la trajectoire d’un autre usager.',
                    intro: {
                        title: 'La signalisation détermine la priorité',
                        paragraphs: [
                            'À l’entrée d’un carrefour à sens giratoire, le cédez-le-passage donne la priorité aux véhicules déjà engagés. Un rond-point sans ce dispositif peut conserver la priorité à droite.',
                            'Le conducteur lit donc les panneaux et le marquage avant de décider, plutôt que de se fier uniquement à la forme circulaire.'
                        ],
                        points: ['Ralentir et lire le régime de priorité avant l’entrée.', 'Choisir une voie compatible avec la signalisation et la sortie.', 'Contrôler avant tout changement de voie.', 'Signaler la sortie assez tôt sans créer d’ambiguïté.'],
                        takeaway: 'La forme tourne en rond, mais la priorité vient toujours de la signalisation rencontrée.'
                    },
                    video: {
                        key: 'c2-6-giratoires',
                        title: 'Entrer, circuler et sortir d’un giratoire',
                        description: 'Filmer l’approche, la lecture du cédez-le-passage, le choix de voie, les contrôles latéraux et deux sorties différentes.'
                    },
                    method: {
                        title: 'Préparer une sortie sans couper',
                        steps: [
                            { title: 'Lire avant l’entrée', text: 'Identifie priorité, directions et marquages pendant le ralentissement.' },
                            { title: 'Choisir une voie', text: 'Adopte une voie autorisée et compatible avec la destination, sans changement tardif.' },
                            { title: 'Céder et s’insérer', text: 'Entre seulement dans un intervalle qui n’oblige personne à freiner.' },
                            { title: 'Contrôler avant de se décaler', text: 'Rétroviseur, côté concerné et angle mort avant toute trajectoire vers la sortie.' },
                            { title: 'Avertir et sortir', text: 'Clignotant droit avant la sortie, contrôle des cycles et maintien dans la voie.' }
                        ]
                    },
                    compare: {
                        title: 'Deux configurations à ne pas confondre',
                        columns: [
                            { title: 'Sens giratoire', icon: 'fa-rotate', items: ['Cédez-le-passage à l’entrée.', 'Priorité aux véhicules déjà engagés.', 'Placement guidé par marquage et destination.', 'Contrôle impératif avant de sortir.'] },
                            { title: 'Rond-point', icon: 'fa-circle', items: ['Signalisation d’entrée différente ou absente.', 'La priorité à droite peut s’appliquer.', 'Même exigence d’allure et d’observation.', 'Ne jamais déduire la priorité de la seule forme.'] }
                        ]
                    },
                    practice: ['Comparer visuellement un rond-point et un sens giratoire.', 'Préparer trois sorties en annonçant voie, contrôles et clignotant.', 'Poursuivre un tour plutôt que forcer une sortie devenue impossible.'],
                    quiz: {
                        question: 'Ta sortie arrive mais un véhicule se trouve à ta droite. Quelle décision est la plus sûre ?',
                        options: [
                            option('Rester dans sa voie et refaire un tour si la sortie ne peut pas être rejointe sans danger.', true, 'Manquer une sortie est sans gravité ; couper la trajectoire du véhicule à droite créerait un conflit immédiat.'),
                            option('Accélérer et couper devant lui avec le clignotant.', false, 'Le clignotant n’accorde aucune priorité et l’accélération réduit encore les marges entre les véhicules.'),
                            option('S’arrêter dans l’anneau jusqu’à ce qu’il libère la sortie.', false, 'Un arrêt inattendu dans la circulation du giratoire peut provoquer un freinage en chaîne et bloquer les voies.')
                        ]
                    }
                }),
                c2_7: createLesson(2, 'c2_7', {
                    duration: '14 min',
                    outcome: 'Choisir un emplacement autorisé et réaliser un stationnement en épi, en bataille ou en créneau à très faible allure avec des contrôles continus.',
                    intro: {
                        title: 'Le stationnement commence par le choix de la place',
                        paragraphs: [
                            'Une place adaptée est autorisée, suffisamment grande et accessible sans mettre en danger piétons, cycles ou véhicules.',
                            'Les repères varient selon la voiture et doivent être confirmés par l’observation directe, pas appliqués mécaniquement.'
                        ],
                        points: ['Observer la signalisation et l’environnement.', 'Avertir avant de ralentir et de manœuvrer.', 'Conserver une allure permettant l’arrêt immédiat.', 'Vérifier le résultat avant de quitter le véhicule.'],
                        takeaway: 'Les repères aident à se placer ; l’observation protège les usagers pendant toute la manœuvre.'
                    },
                    video: {
                        key: 'c2-7-stationnements',
                        title: 'Épi, bataille et créneau : trois méthodes',
                        description: 'Filmer chaque stationnement depuis l’habitacle et depuis l’extérieur avec les contrôles, les repères et les corrections.'
                    },
                    method: {
                        title: 'Une méthode commune aux trois manœuvres',
                        steps: [
                            { title: 'Choisir et annoncer', text: 'Vérifie que la place est autorisée, adaptée et signale le ralentissement.' },
                            { title: 'Se positionner', text: 'Crée l’écart nécessaire sans gêner les usagers qui poursuivent leur route.' },
                            { title: 'Contrôler tout autour', text: 'Alterne vision directe, rétroviseurs et angles morts.' },
                            { title: 'Manœuvrer au pas', text: 'Dose les pédales et tourne le volant selon les repères du véhicule.' },
                            { title: 'Corriger et sécuriser', text: 'Replace le véhicule si nécessaire, puis immobilise et contrôle l’ouverture des portes.' }
                        ]
                    },
                    compare: {
                        title: 'Ce qui change selon le stationnement',
                        columns: [
                            { title: 'Épi et bataille', icon: 'fa-square-parking', items: ['Lire le sens imposé par le marquage.', 'Anticiper le rayon de braquage.', 'Garder les deux côtés du véhicule sous surveillance.', 'Centrer la voiture dans la place.'] },
                            { title: 'Créneau', icon: 'fa-car-side', items: ['Choisir une place assez longue.', 'Se placer parallèlement sans serrer le véhicule voisin.', 'Contrôler l’avant qui se déporte.', 'Finir parallèle au trottoir sans le toucher.'] }
                        ]
                    },
                    practice: ['Réaliser chaque type avec des repères annoncés à voix haute.', 'S’arrêter volontairement au milieu pour renouveler tous les contrôles.', 'Sortir de la place en protégeant piétons, cycles et circulation.'],
                    quiz: {
                        question: 'Pendant un créneau, un piéton entre dans la zone derrière la voiture. Que faire ?',
                        options: [
                            option('Immobiliser immédiatement le véhicule et attendre que la zone soit sûre.', true, 'La très faible allure doit permettre l’arrêt immédiat dès qu’un usager pénètre dans la trajectoire.'),
                            option('Continuer puisque les feux de recul l’avertissent.', false, 'Les feux de recul donnent une information mais ne créent aucune priorité pour le véhicule qui manœuvre.'),
                            option('Tourner plus vite le volant pour terminer avant son passage.', false, 'Accélérer la manœuvre réduit le temps d’observation et augmente le risque de collision avec le piéton.')
                        ]
                    }
                }),
                c2_8: createLesson(2, 'c2_8', {
                    duration: '12 min',
                    outcome: 'Identifier le régime de priorité d’une intersection, préparer les contrôles et changer de direction avec une allure, un placement et une trajectoire adaptés.',
                    intro: {
                        title: 'Chaque intersection se prépare avant d’y entrer',
                        paragraphs: [
                            'Une intersection peut être réglée par des feux, des panneaux, un marquage au sol ou la priorité à droite. Il faut rechercher ces indices suffisamment tôt.',
                            'Changer de direction ajoute des contrôles : usagers venant des autres voies, piétons, cyclistes et angle mort du côté vers lequel le véhicule tourne.'
                        ],
                        points: ['Identifier le régime de priorité.', 'Adapter l’allure à la visibilité.', 'Choisir le bon placement.', 'Contrôler les trajectoires coupées avant et pendant le virage.'],
                        takeaway: 'Je comprends la priorité, je ralentis, je contrôle puis je change de direction sans surprendre.'
                    },
                    video: {
                        key: 'c2-8-intersections-directions',
                        title: 'Franchir et changer de direction selon l’intersection',
                        description: 'Comparer une priorité à droite, un stop, un feu et une intersection avec changement de direction.'
                    },
                    method: {
                        title: 'La méthode en cinq étapes',
                        steps: [
                            { title: 'Rechercher', text: 'Lis panneaux, feux, marquages et indices de circulation.' },
                            { title: 'Ralentir', text: 'Choisis une allure qui permet de céder le passage ou de t’arrêter.' },
                            { title: 'Se placer', text: 'Prépare la direction voulue sans couper une voie ni une trajectoire.' },
                            { title: 'Contrôler', text: 'Observe véhicules, cycles et piétons dans toutes les zones concernées.' },
                            { title: 'Franchir', text: 'Décide clairement lorsque la zone est libre et conserve les contrôles pendant le mouvement.' }
                        ]
                    },
                    compare: {
                        title: 'Deux décisions complémentaires',
                        columns: [
                            { title: 'Franchir', icon: 'fa-road', items: ['Comprendre la priorité.', 'Vérifier la visibilité.', 'Décider sans hésitation excessive.', 'Conserver une marge de sécurité.'] },
                            { title: 'Changer de direction', icon: 'fa-turn-up', items: ['Contrôler et avertir.', 'Choisir son placement.', 'Protéger piétons et cycles.', 'Finir dans la voie correcte.'] }
                        ]
                    },
                    practice: ['Annoncer le régime de priorité avant chaque intersection.', 'Expliquer les contrôles supplémentaires lors d’un changement de direction.', 'Comparer la trajectoire et le placement dans plusieurs configurations.'],
                    quiz: {
                        question: 'À une intersection peu visible sans signalisation, quelle préparation convient ?',
                        options: [
                            option('Ralentir, rechercher la priorité à droite et se tenir prêt à céder le passage.', true, 'L’absence de signalisation exige de vérifier la priorité à droite et d’adapter l’allure à la visibilité.'),
                            option('Maintenir l’allure car aucun panneau ne demande de ralentir.', false, 'Sans panneau, le régime de priorité et la visibilité doivent quand même être analysés.'),
                            option('S’engager rapidement pour éviter une hésitation.', false, 'Une décision rapide sans visibilité ni contrôle augmente le risque de conflit.')
                        ]
                    }
                })
            }
        };
    }

    function competencyThree() {
        return {
            lessons: {
                c3_1: createLesson(3, 'c3_1', {
                    duration: '11 min',
                    outcome: 'Évaluer l’écart avec les véhicules et maintenir une distance d’au moins deux secondes, augmentée dès que l’adhérence, la visibilité ou la fatigue se dégradent.',
                    intro: {
                        title: 'La distance donne du temps pour comprendre et agir',
                        paragraphs: [
                            'La distance de sécurité se mesure plus facilement en temps qu’en mètres. Lorsque le véhicule précédent passe un repère fixe, au moins deux secondes doivent s’écouler avant de l’atteindre.',
                            'Cette marge augmente sous la pluie, de nuit, avec une mauvaise visibilité ou derrière un véhicule qui masque la route.'
                        ],
                        points: ['Choisir un repère fixe sans quitter la route des yeux.', 'Compter au moins deux secondes en conditions normales.', 'Augmenter fortement la marge lorsque l’adhérence diminue.', 'Éviter qu’un véhicule suiveur ne pousse à réduire la distance devant.'],
                        takeaway: 'L’espace devant moi est ma réserve de temps ; je l’augmente dès que le risque augmente.'
                    },
                    video: {
                        key: 'c3-1-distances-securite',
                        title: 'Mesurer deux secondes en circulation',
                        description: 'Montrer la méthode du repère fixe à plusieurs allures, puis comparer route sèche, pluie et véhicule masquant.'
                    },
                    method: {
                        title: 'Contrôler puis reconstruire sa marge',
                        steps: [
                            { title: 'Choisir un repère', text: 'Pont, panneau ou ombre fixe devant le véhicule précédent.' },
                            { title: 'Compter', text: 'Commence lorsque l’arrière du véhicule franchit le repère et vise au moins deux secondes.' },
                            { title: 'Corriger sans freiner brusquement', text: 'Relâche l’accélérateur pour reconstruire progressivement l’écart.' },
                            { title: 'Augmenter selon les conditions', text: 'Ajoute du temps sous la pluie, la nuit, en descente ou en cas de fatigue.' }
                        ]
                    },
                    compare: {
                        title: 'Distances à ne pas confondre',
                        columns: [
                            { title: 'Distance de sécurité', icon: 'fa-arrows-left-right', items: ['Espace conservé avec le véhicule précédent.', 'S’exprime utilement en secondes.', 'Doit permettre de réagir à son freinage.', 'Évolue avec les conditions.'] },
                            { title: 'Distance d’arrêt', icon: 'fa-stopwatch', items: ['Addition du temps de réaction et du freinage.', 'Augmente fortement avec la vitesse.', 'S’allonge lorsque l’adhérence baisse.', 'Dépend aussi de l’état du conducteur et du véhicule.'] }
                        ]
                    },
                    practice: ['Mesurer l’écart avec cinq repères différents.', 'Reconstituer la marge uniquement en relâchant l’accélérateur.', 'Expliquer pourquoi la marge doit augmenter derrière un poids lourd.'],
                    quiz: {
                        question: 'La pluie commence alors que tu suis un véhicule à deux secondes. Quelle adaptation ?',
                        options: [
                            option('Augmenter progressivement la distance avec le véhicule précédent.', true, 'La chaussée humide allonge le freinage et peut réduire la visibilité ; une marge supérieure devient nécessaire.'),
                            option('Conserver exactement deux secondes puisque la limitation ne change pas.', false, 'La distance minimale en conditions normales ne suffit pas toujours lorsque l’adhérence et la visibilité diminuent.'),
                            option('Se rapprocher pour mieux voir ses feux stop.', false, 'Se rapprocher réduit le temps de réaction et augmente le risque de collision lors d’un freinage soudain.')
                        ]
                    }
                }),
                c3_2: createLesson(3, 'c3_2', {
                    duration: '14 min',
                    outcome: 'Croiser, dépasser ou être dépassé en conservant des marges longitudinales et latérales adaptées, sans contraindre un autre usager à modifier brutalement sa conduite.',
                    intro: {
                        title: 'Un dépassement n’est jamais obligatoire',
                        paragraphs: [
                            'Avant de dépasser, il faut disposer de visibilité, d’un différentiel d’allure suffisant et d’un espace permettant de se rabattre sans gêner.',
                            'Croiser ou être dépassé demande surtout une trajectoire stable et l’absence d’accélération qui réduirait les marges.'
                        ],
                        points: ['Vérifier signalisation, visibilité et espace avant de dépasser.', 'Respecter une distance latérale importante avec les usagers vulnérables.', 'Ne se rabattre que lorsque le véhicule dépassé est clairement visible derrière.', 'Faciliter la manœuvre d’un usager déjà engagé sans changer brutalement d’allure.'],
                        takeaway: 'Je ne dépasse que si toute la manœuvre, retour compris, est visible et réalisable sans forcer.'
                    },
                    video: {
                        key: 'c3-2-croiser-depasser',
                        title: 'Décider de dépasser ou de patienter',
                        description: 'Comparer un dépassement possible, une visibilité insuffisante, le passage d’un cycliste et la conduite lorsqu’un autre véhicule dépasse.'
                    },
                    method: {
                        title: 'Sécuriser chaque phase du dépassement',
                        steps: [
                            { title: 'Décider', text: 'Vérifie interdictions, visibilité, allure et possibilité de retour.' },
                            { title: 'Contrôler et avertir', text: 'Rétroviseurs, angle mort puis clignotant avant le déplacement.' },
                            { title: 'Créer un écart latéral', text: 'Décale-toi suffisamment, notamment face aux cycles et piétons.' },
                            { title: 'Dépasser sans s’attarder', text: 'Maintiens une allure légale et un différentiel adapté.' },
                            { title: 'Se rabattre avec marge', text: 'Contrôle, avertis puis reviens sans serrer le véhicule dépassé.' }
                        ]
                    },
                    compare: {
                        title: 'Trois rôles, trois attitudes',
                        columns: [
                            { title: 'Je croise ou je suis dépassé', icon: 'fa-right-left', items: ['Trajectoire stable et prévisible.', 'Allure maintenue ou légèrement réduite si nécessaire.', 'Marge avec le bord sans mise en danger.', 'Aucune accélération pour empêcher la manœuvre.'] },
                            { title: 'Je dépasse', icon: 'fa-car-side', items: ['Manœuvre entièrement autorisée et visible.', 'Contrôle arrière avant chaque décalage.', 'Distance latérale suffisante.', 'Retour avec espace et sans freinage imposé.'] }
                        ]
                    },
                    practice: ['Renoncer volontairement lorsque la visibilité n’est pas totale.', 'Évaluer les marges nécessaires pour dépasser un vélo.', 'Garder une trajectoire parfaitement stable lorsqu’un véhicule dépasse.'],
                    quiz: {
                        question: 'Tu souhaites dépasser mais tu ne vois pas l’endroit où tu pourrais te rabattre. Quelle décision ?',
                        options: [
                            option('Rester derrière et attendre une zone où toute la manœuvre est visible.', true, 'Le retour fait partie du dépassement ; sans zone de rabattement visible, la manœuvre ne peut pas être sécurisée.'),
                            option('Commencer à dépasser pour vérifier ensuite si la route se libère.', false, 'S’engager sans connaître l’issue peut conduire à rester exposé face à un usager arrivant en sens inverse.'),
                            option('Se rapprocher très près du véhicule avant de décider.', false, 'Réduire l’écart masque davantage la route, supprime la distance de sécurité et augmente la pression sur le conducteur.')
                        ]
                    }
                }),
                c3_3: createLesson(3, 'c3_3', {
                    duration: '12 min',
                    outcome: 'Choisir avant un virage ou une pente une allure et un rapport qui stabilisent le véhicule, préservent l’adhérence et conservent une capacité de freinage.',
                    intro: {
                        title: 'La difficulté se prépare avant d’y entrer',
                        paragraphs: [
                            'Un virage réduit parfois la visibilité et sollicite l’adhérence. Une descente augmente naturellement l’allure, tandis qu’une montée réduit la réserve d’accélération.',
                            'Le conducteur adapte son allure et sa transmission en amont pour éviter de freiner ou changer de rapport au moment le moins stable.'
                        ],
                        points: ['Réduire l’allure avant la courbe.', 'Regarder vers la sortie sans couper la voie.', 'Choisir un rapport qui retient le véhicule en descente.', 'Augmenter les distances lorsque la visibilité est réduite.'],
                        takeaway: 'Je règle allure et rapport avant la difficulté afin de rester disponible pour la trajectoire.'
                    },
                    video: {
                        key: 'c3-3-virages-declivite',
                        title: 'Virage, montée et descente : préparer la voiture',
                        description: 'Filmer une courbe à visibilité réduite, une montée et une descente avec le regard, le rapport choisi et les marges.'
                    },
                    method: {
                        title: 'Traverser une difficulté avec stabilité',
                        steps: [
                            { title: 'Lire la route', text: 'Évalue rayon, visibilité, pente, adhérence et présence d’autres usagers.' },
                            { title: 'Adapter avant', text: 'Ralentis et sélectionne le rapport approprié avant le virage ou la descente.' },
                            { title: 'Orienter le regard', text: 'Cherche la sortie de courbe et les nouvelles informations sans fixer le bord.' },
                            { title: 'Maintenir la marge', text: 'Reste dans ta voie et conserve un espace avec les usagers croisés.' },
                            { title: 'Relancer après', text: 'Redresse puis accélère progressivement lorsque la visibilité le permet.' }
                        ]
                    },
                    compare: {
                        title: 'Montée et descente',
                        columns: [
                            { title: 'En montée', icon: 'fa-arrow-trend-up', items: ['Anticiper la perte d’allure.', 'Choisir un rapport offrant assez de reprise.', 'Éviter un dépassement sans visibilité.', 'Prévoir le sommet qui masque la route.'] },
                            { title: 'En descente', icon: 'fa-arrow-trend-down', items: ['Choisir un rapport qui utilise le frein moteur.', 'Éviter le point mort.', 'Freiner par actions maîtrisées sans surchauffe.', 'Augmenter l’écart avec le véhicule précédent.'] }
                        ]
                    },
                    practice: ['Annoncer l’allure et le rapport avant trois courbes.', 'Maintenir la voiture dans sa voie sans fixer la ligne de rive.', 'Descendre une pente en contrôlant l’allure sans point mort.'],
                    quiz: {
                        question: 'Dans une longue descente, quelle méthode aide à conserver une allure stable ?',
                        options: [
                            option('Choisir un rapport adapté pour utiliser le frein moteur et compléter par un freinage maîtrisé.', true, 'Le rapport adapté aide à retenir le véhicule et limite une sollicitation continue pouvant échauffer les freins.'),
                            option('Passer au point mort pour laisser rouler le véhicule.', false, 'Le point mort supprime l’aide du frein moteur et peut rendre l’allure plus difficile à maîtriser.'),
                            option('Garder le pied fortement appuyé sur le frein pendant toute la descente.', false, 'Un freinage continu et intense peut échauffer le système et diminuer son efficacité lorsque la descente se prolonge.')
                        ]
                    }
                }),
                c3_4: createLesson(3, 'c3_4', {
                    duration: '14 min',
                    outcome: 'Identifier les contraintes propres aux piétons, cycles, deux-roues, poids lourds et transports collectifs afin d’adapter marges, allure et communication.',
                    intro: {
                        title: 'Chaque usager voit, accélère et s’arrête différemment',
                        paragraphs: [
                            'Un piéton peut changer de direction immédiatement, un cycliste est sensible au vent et aux obstacles, tandis qu’un poids lourd possède de larges angles morts et un rayon de braquage important.',
                            'Le respect se traduit par des marges concrètes, une allure adaptée et l’absence de pression inutile.'
                        ],
                        points: ['Prévoir l’instabilité possible des usagers vulnérables.', 'Éviter les angles morts des poids lourds et autobus.', 'Ne jamais utiliser le véhicule pour intimider ou forcer.', 'Laisser du temps aux personnes âgées, enfants et personnes à mobilité réduite.'],
                        takeaway: 'Je ne demande pas aux autres d’avoir les capacités de ma voiture ; j’adapte ma conduite à leurs contraintes.'
                    },
                    video: {
                        key: 'c3-4-autres-usagers',
                        title: 'Comprendre les contraintes des autres usagers',
                        description: 'Illustrer les trajectoires d’un piéton, d’un vélo, d’une moto et d’un poids lourd, avec leurs zones de vulnérabilité.'
                    },
                    method: {
                        title: 'Partager la route avec une marge active',
                        steps: [
                            { title: 'Identifier', text: 'Repère le type d’usager, sa direction probable et ce qui limite sa perception.' },
                            { title: 'Prévoir', text: 'Imagine une hésitation, un écart, un freinage ou une trajectoire plus large.' },
                            { title: 'Créer de l’espace', text: 'Augmente la distance longitudinale et latérale avant de le rejoindre.' },
                            { title: 'Communiquer sans pression', text: 'Signale clairement et évite klaxon, accélération ou rapprochement intimidant.' },
                            { title: 'Contrôler après', text: 'Ne considère la situation terminée que lorsque l’usager est totalement dégagé.' }
                        ]
                    },
                    compare: {
                        title: 'Vulnérabilité et visibilité',
                        columns: [
                            { title: 'Piétons, cycles et deux-roues', icon: 'fa-person-walking', items: ['Protection physique limitée.', 'Écarts possibles pour éviter un obstacle.', 'Visibilité parfois réduite.', 'Distance latérale et allure protectrices.'] },
                            { title: 'Poids lourds et autobus', icon: 'fa-truck', items: ['Angles morts très étendus.', 'Longue distance de freinage.', 'Déport lors des changements de direction.', 'Ne jamais rester coincé à leur côté.'] }
                        ]
                    },
                    practice: ['Repérer les angles morts d’un poids lourd depuis la voiture.', 'Dépasser un cycliste uniquement avec une distance latérale suffisante.', 'Laisser traverser un piéton sans lui faire sentir de pression.'],
                    quiz: {
                        question: 'Un poids lourd met son clignotant à droite alors que tu te trouves à son côté. Quelle réaction ?',
                        options: [
                            option('Rester en retrait et ne pas s’engager dans la zone où il peut se déporter.', true, 'Le conducteur peut ne pas voir la voiture et le véhicule lourd a besoin d’un large espace pour tourner.'),
                            option('Accélérer pour passer entre le camion et le trottoir.', false, 'Cette zone cumule l’angle mort et le déport du poids lourd ; s’y engager peut conduire à être coincé.'),
                            option('Klaxonner et conserver exactement sa position.', false, 'L’avertisseur ne garantit pas d’être vu et rester dans l’angle mort maintient le véhicule dans une zone dangereuse.')
                        ]
                    }
                }),
                c3_5: createLesson(3, 'c3_5', {
                    duration: '15 min',
                    outcome: 'Utiliser une voie d’accélération, circuler avec des distances adaptées et préparer une sortie de voie rapide sans déplacement tardif ni freinage brusque.',
                    intro: {
                        title: 'S’insérer signifie rejoindre le flux sans le contraindre',
                        paragraphs: [
                            'La voie d’accélération sert à observer et à rapprocher l’allure de celle des véhicules déjà engagés. Ceux-ci conservent la priorité.',
                            'La sortie se prépare tôt : contrôles, clignotant et déplacement vers la voie de droite précèdent la décélération dans la voie prévue.'
                        ],
                        points: ['Observer le trafic dès le début de la bretelle.', 'Rechercher un intervalle et adapter l’allure progressivement.', 'Conserver les distances à vitesse élevée.', 'Préparer la sortie sans traverser plusieurs voies tardivement.'],
                        takeaway: 'À l’entrée j’adapte mon allure au flux ; à la sortie je me place tôt et je ralentis dans la zone prévue.'
                    },
                    video: {
                        key: 'c3-5-voie-rapide',
                        title: 'S’insérer, circuler et sortir d’une voie rapide',
                        description: 'Filmer la recherche d’intervalle depuis la bretelle, les contrôles en circulation et une sortie préparée plusieurs centaines de mètres avant.'
                    },
                    method: {
                        title: 'Réussir une insertion',
                        steps: [
                            { title: 'Observer tôt', text: 'Repère la densité, l’allure et les intervalles dès que la chaussée devient visible.' },
                            { title: 'Choisir une cible', text: 'Décide de t’insérer devant ou derrière un véhicule sans rester indécis.' },
                            { title: 'Adapter l’allure', text: 'Utilise la voie d’accélération pour rejoindre une vitesse compatible avec le flux.' },
                            { title: 'Contrôler et signaler', text: 'Rétroviseur, angle mort et clignotant avant le déplacement.' },
                            { title: 'S’insérer puis reconstruire', text: 'Stabilise-toi et retrouve une distance de sécurité devant et derrière.' }
                        ]
                    },
                    compare: {
                        title: 'Entrée et sortie',
                        columns: [
                            { title: 'À l’entrée', icon: 'fa-arrow-right-to-bracket', items: ['Priorité aux véhicules déjà engagés.', 'Allure adaptée avant la fin de la voie.', 'Intervalle choisi sans forcer.', 'Arrêt seulement si aucune autre solution sûre.'] },
                            { title: 'À la sortie', icon: 'fa-arrow-right-from-bracket', items: ['Panneaux lus suffisamment tôt.', 'Retour progressif sur la voie de droite.', 'Clignotant avant la bretelle.', 'Décélération principale dans la voie de sortie.'] }
                        ]
                    },
                    practice: ['Identifier verbalement deux intervalles possibles avant de choisir.', 'Mesurer régulièrement la distance avec le véhicule précédent.', 'Préparer une sortie sans regarder longuement la navigation.'],
                    quiz: {
                        question: 'Sur la voie d’accélération, un intervalle libre se trouve derrière un véhicule. Quelle action ?',
                        options: [
                            option('Adapter clairement l’allure pour rejoindre cet intervalle, puis contrôler avant de s’insérer.', true, 'Choisir une cible précise évite l’hésitation et permet d’utiliser la longueur de la voie pour ajuster l’allure.'),
                            option('Rester à la même allure entre deux véhicules jusqu’à la fin de la voie.', false, 'Ne pas décider empêche de créer un espace exploitable et peut conduire à une situation critique en fin de voie.'),
                            option('Se déporter immédiatement puisque le clignotant est allumé.', false, 'Le clignotant ne donne pas la priorité ; les véhicules déjà engagés ne doivent pas être contraints à freiner.')
                        ]
                    }
                }),
                c3_6: createLesson(3, 'c3_6', {
                    duration: '12 min',
                    outcome: 'Circuler dans une file dense en conservant une zone tampon, en anticipant les ralentissements et en laissant les intersections et passages nécessaires dégagés.',
                    intro: {
                        title: 'La densité réduit l’espace, pas les obligations d’observer',
                        paragraphs: [
                            'Dans une file, le regard ne doit pas rester fixé sur le pare-chocs précédent. Observer plusieurs véhicules plus loin permet d’anticiper les vagues de freinage.',
                            'Une faible allure n’autorise ni le téléphone ni le blocage d’un carrefour, d’un passage piéton ou d’un accès prioritaire.'
                        ],
                        points: ['Garder un espace permettant de voir et de manœuvrer.', 'Observer au-delà du véhicule précédent.', 'Éviter les changements de voie opportunistes et répétés.', 'Laisser libres carrefours, passages et accès de secours.'],
                        takeaway: 'Dans les bouchons, ma meilleure protection est un espace devant et un regard porté plusieurs véhicules plus loin.'
                    },
                    video: {
                        key: 'c3-6-circulation-dense',
                        title: 'Gérer une file et une circulation dense',
                        description: 'Montrer une progression fluide, une vague de freinage, un carrefour à ne pas bloquer et la création d’un passage pour les secours.'
                    },
                    method: {
                        title: 'Avancer sans alimenter les à-coups',
                        steps: [
                            { title: 'Regarder loin dans la file', text: 'Repère les feux stop et les mouvements plusieurs véhicules en avant.' },
                            { title: 'Conserver une zone tampon', text: 'Laisse assez d’espace pour absorber un ralentissement sans freinage brutal.' },
                            { title: 'Doser plutôt qu’alterner', text: 'Relâche l’accélérateur tôt et évite accélérations puis freinages successifs.' },
                            { title: 'Protéger les zones de conflit', text: 'N’entre pas dans un carrefour ou passage si tu ne peux pas le dégager.' },
                            { title: 'Surveiller deux-roues et secours', text: 'Contrôle avant tout décalage et laisse un passage lorsqu’un véhicule prioritaire arrive.' }
                        ]
                    },
                    compare: {
                        title: 'Conduite fluide ou conduite nerveuse',
                        columns: [
                            { title: 'À rechercher', icon: 'fa-wave-square', items: ['Allure basse mais régulière.', 'Espace tampon conservé.', 'Regard au-delà du premier véhicule.', 'Freinages progressifs annoncés tôt.'] },
                            { title: 'À éviter', icon: 'fa-bolt', items: ['Coller pour empêcher une insertion.', 'Changer de voie à chaque petit avantage.', 'Bloquer un passage piéton ou un carrefour.', 'Consulter le téléphone parce que la file avance lentement.'] }
                        ]
                    },
                    practice: ['Traverser une zone dense sans bloquer une intersection.', 'Absorber une vague de freinage avec la zone tampon.', 'Repérer les motos avant chaque déplacement latéral.'],
                    quiz: {
                        question: 'Le feu est vert mais la file immobilisée occupe tout l’espace après le carrefour. Que faire ?',
                        options: [
                            option('Attendre avant la ligne jusqu’à pouvoir dégager complètement le carrefour.', true, 'Le feu vert autorise le passage mais ne justifie pas de bloquer l’intersection lorsque la sortie est indisponible.'),
                            option('S’engager pour ne pas perdre le bénéfice du feu vert.', false, 'Entrer sans possibilité de dégager bloque les mouvements transversaux et peut immobiliser plusieurs directions.'),
                            option('Klaxonner pour que la file avance et créer une place.', false, 'L’avertisseur ne crée pas d’espace et son usage ne remplace pas l’obligation de garder le carrefour libre.')
                        ]
                    }
                }),
                c3_7: createLesson(3, 'c3_7', {
                    duration: '13 min',
                    outcome: 'Reconnaître les situations où des motocyclistes peuvent circuler en inter-files et éviter tout déplacement latéral susceptible de fermer leur passage.',
                    intro: {
                        title: 'L’inter-files est autorisée seulement dans des conditions précises',
                        paragraphs: [
                            'Depuis 2025, certains deux ou trois-roues motorisés peuvent circuler entre les deux files les plus à gauche sur autoroute ou route à chaussées séparées, lorsque la circulation est dense et établie en files ininterrompues.',
                            'Pour l’automobiliste, le réflexe essentiel reste de contrôler rétroviseur et angle mort avant tout décalage et de conserver une trajectoire stable.'
                        ],
                        points: ['Anticiper une moto entre les deux files les plus à gauche.', 'Ne pas changer de voie sans contrôle complet.', 'Maintenir sa voie sans serrer volontairement le passage.', 'Tenir compte d’une vitesse maximale de 50 km/h, réduite à 30 km/h si une file est arrêtée.'],
                        takeaway: 'Dans une circulation dense, je considère toujours qu’un deux-roues peut apparaître dans l’espace entre les files.'
                    },
                    video: {
                        key: 'c3-7-inter-files',
                        title: 'Voir venir une moto en inter-files',
                        description: 'Filmer depuis la voiture la zone entre les deux files de gauche, les contrôles avant décalage et les situations où l’inter-files cesse.'
                    },
                    method: {
                        title: 'Changer de voie dans un trafic dense',
                        steps: [
                            { title: 'Observer la configuration', text: 'Repère les deux voies de gauche et l’espace où un deux-roues peut arriver.' },
                            { title: 'Multiplier les contrôles brefs', text: 'Rétroviseur intérieur, latéral puis angle mort juste avant le déplacement, en revenant immédiatement au regard vers la route.' },
                            { title: 'Avertir', text: 'Mets le clignotant assez tôt sans commencer immédiatement à te décaler.' },
                            { title: 'Laisser passer', text: 'Si une moto est engagée, maintiens ta trajectoire et attends qu’elle soit totalement passée.' },
                            { title: 'Déplacer progressivement', text: 'Recommence le contrôle puis change de voie sans mouvement brutal.' }
                        ]
                    },
                    compare: {
                        title: 'Quand l’inter-files peut ou ne peut pas s’exercer',
                        columns: [
                            { title: 'Configuration prévue', icon: 'fa-motorcycle', items: ['Autoroute ou route à chaussées séparées.', 'Au moins deux voies par sens et réseau autorisé à 70 km/h ou plus.', 'Files denses et ininterrompues.', 'Passage entre les deux voies les plus à gauche.'] },
                            { title: 'Situations incompatibles', icon: 'fa-ban', items: ['Travaux sur une voie concernée.', 'Chaussée enneigée ou verglacée.', 'Espace latéral insuffisant.', 'Dépassement d’un autre deux-roues déjà en inter-files.'] }
                        ]
                    },
                    practice: ['Repérer la zone d’arrivée d’une moto dans chaque rétroviseur.', 'Attendre une seconde de contrôle supplémentaire avant un décalage dense.', 'Maintenir un placement constant lorsqu’un deux-roues remonte la file.'],
                    quiz: {
                        question: 'Dans un bouchon sur autoroute, une moto remonte entre les deux files de gauche. Tu veux changer de voie. Que faire ?',
                        options: [
                            option('Maintenir sa trajectoire, la laisser passer puis refaire tous les contrôles avant de se décaler.', true, 'Un déplacement pendant son passage fermerait brutalement l’espace ; il faut attendre puis vérifier qu’aucun autre deux-roues ne suit.'),
                            option('Mettre le clignotant et se décaler pour qu’elle ralentisse.', false, 'Le clignotant ne donne pas la priorité et contraindre la moto à freiner crée un risque de collision.'),
                            option('Serrer la ligne pour empêcher les motos de remonter.', false, 'Fermer volontairement l’espace est dangereux ; le conducteur doit maintenir une trajectoire stable et prévisible.')
                        ]
                    }
                }),
                c3_8: createLesson(3, 'c3_8', {
                    duration: '15 min',
                    outcome: 'Adapter allure, éclairage, distances et commandes lorsque pluie, brouillard, nuit, éblouissement ou chaussée glissante diminuent l’adhérence et la visibilité.',
                    intro: {
                        title: 'Moins voir et moins adhérer exige davantage de marge',
                        paragraphs: [
                            'La pluie réduit l’adhérence et peut masquer les marquages. Le brouillard et la nuit diminuent la profondeur de perception, tandis que l’éblouissement peut momentanément supprimer des informations.',
                            'Les commandes doivent devenir plus progressives et la distance avec le véhicule précédent doit augmenter.'
                        ],
                        points: ['Réduire l’allure avant la zone difficile.', 'Augmenter les distances longitudinales et latérales.', 'Utiliser les feux adaptés sans éblouir.', 'Éviter toute accélération, direction ou freinage brutal sur faible adhérence.'],
                        takeaway: 'Quand l’information ou l’adhérence diminue, je réduis l’allure et j’augmente l’espace.'
                    },
                    video: {
                        key: 'c3-8-adherence-visibilite',
                        title: 'Pluie, nuit et brouillard : adapter tous les réglages',
                        description: 'Comparer la même situation sur sec, sous la pluie et avec une visibilité réduite, avec feux, distances et gestes adaptés.'
                    },
                    method: {
                        title: 'Réagir dès les premiers signes',
                        steps: [
                            { title: 'Voir la dégradation', text: 'Repère gouttes, buée, reflets, brouillard, zones sombres ou perte de contraste.' },
                            { title: 'Rendre la voiture visible', text: 'Choisis les feux adaptés et vérifie que les surfaces vitrées sont dégagées.' },
                            { title: 'Réduire progressivement', text: 'Relâche l’accélérateur tôt et évite un freinage brutal.' },
                            { title: 'Augmenter les marges', text: 'Éloigne-toi du véhicule précédent et préserve une zone latérale.' },
                            { title: 'Renoncer si nécessaire', text: 'Arrête-toi dans un lieu sûr si tu ne peux plus conduire avec une visibilité suffisante.' }
                        ]
                    },
                    compare: {
                        title: 'Réponses selon la difficulté',
                        columns: [
                            { title: 'Pluie ou faible adhérence', icon: 'fa-cloud-rain', items: ['Gestes doux sur les trois commandes.', 'Distance de sécurité augmentée.', 'Vitesse réduite avant les courbes.', 'Régulateur évité si les conditions rendent son usage inadapté.'] },
                            { title: 'Nuit, brouillard ou éblouissement', icon: 'fa-eye-low-vision', items: ['Feux adaptés à la situation.', 'Pare-brise et rétroviseurs propres.', 'Regard orienté vers des repères utiles sans fixer les phares.', 'Allure compatible avec la zone réellement visible.'] }
                        ]
                    },
                    practice: ['Mettre en service désembuage et essuie-glaces sans quitter longtemps la route des yeux.', 'Mesurer une distance supérieure sous la pluie.', 'Choisir les feux adaptés dans plusieurs scénarios.'],
                    quiz: {
                        question: 'Un brouillard dense réduit fortement la zone visible. Quel principe guide l’allure ?',
                        options: [
                            option('Pouvoir s’arrêter dans l’espace réellement visible et libre.', true, 'Lorsque la profondeur visible diminue, l’allure doit baisser afin que la distance d’arrêt reste contenue dans cette zone.'),
                            option('Conserver l’allure de la limitation pour éviter d’être rattrapé.', false, 'La limitation est un maximum et ne garantit pas une distance d’arrêt compatible avec une visibilité très réduite.'),
                            option('Suivre de près les feux arrière du véhicule précédent.', false, 'Se rapprocher supprime la distance de sécurité et peut entraîner une collision si le véhicule freine soudainement.')
                        ]
                    }
                }),
                c3_9: createLesson(3, 'c3_9', {
                    duration: '12 min',
                    outcome: 'Préparer l’entrée dans un tunnel ou sur un pont, maintenir les distances et appliquer les consignes spécifiques en cas de panne, d’incendie ou de vent latéral.',
                    intro: {
                        title: 'Un ouvrage routier limite les solutions de repli',
                        paragraphs: [
                            'Dans un tunnel, la lumière change, les issues sont espacées et un incident peut rapidement gêner l’évacuation. Sur un pont, le vent et le gel peuvent modifier brutalement la stabilité ou l’adhérence.',
                            'La signalisation propre à l’ouvrage, les distances et l’écoute des messages deviennent prioritaires.'
                        ],
                        points: ['Allumer les feux appropriés avant l’entrée du tunnel.', 'Respecter les distances et ne jamais faire demi-tour.', 'Repérer issues, niches et équipements de sécurité.', 'Réduire l’allure sur un pont exposé au vent ou au verglas.'],
                        takeaway: 'J’entre dans un ouvrage avec le véhicule prêt, une distance suffisante et les consignes déjà repérées.'
                    },
                    video: {
                        key: 'c3-9-tunnels-ponts',
                        title: 'Tunnel et pont : anticiper les contraintes',
                        description: 'Filmer une approche de tunnel avec signalisation et issues, puis un pont exposé en montrant le placement et la réaction au vent.'
                    },
                    method: {
                        title: 'Traverser un tunnel avec une marge constante',
                        steps: [
                            { title: 'Préparer avant l’entrée', text: 'Vérifie carburant ou autonomie, feux, hauteur autorisée et signalisation.' },
                            { title: 'Adapter les yeux et l’allure', text: 'Réduis progressivement si le changement de lumière diminue la perception.' },
                            { title: 'Maintenir les distances', text: 'Respecte les repères de sécurité et garde la voie choisie.' },
                            { title: 'Repérer les secours', text: 'Localise sorties, niches, extincteurs et moyens d’appel sans les fixer.' },
                            { title: 'Suivre les consignes', text: 'En cas d’incident, obéis aux feux, panneaux variables et messages diffusés.' }
                        ]
                    },
                    compare: {
                        title: 'Risques propres à chaque ouvrage',
                        columns: [
                            { title: 'Dans un tunnel', icon: 'fa-archway', items: ['Luminosité et visibilité modifiées.', 'Fumées rapidement concentrées.', 'Arrêt, marche arrière et demi-tour interdits hors urgence dirigée.', 'Issues et équipements à repérer.'] },
                            { title: 'Sur un pont', icon: 'fa-bridge', items: ['Vent latéral parfois soudain.', 'Risque de gel supérieur à la route ordinaire.', 'Écarts possibles des cycles et poids lourds.', 'Allure et tenue du volant adaptées.'] }
                        ]
                    },
                    practice: ['Nommer deux issues ou équipements pendant une traversée.', 'Conserver l’écart indiqué par les repères du tunnel.', 'Réagir à une rafale simulée sans correction excessive.'],
                    quiz: {
                        question: 'Une panne immobilise la voiture dans un tunnel. Quelle priorité ?',
                        options: [
                            option('Sécuriser selon les consignes de l’ouvrage, alerter par un dispositif prévu et rejoindre une zone protégée si possible.', true, 'Les équipements du tunnel et les consignes locales permettent d’alerter précisément et de réduire l’exposition aux autres véhicules.'),
                            option('Faire demi-tour pour rejoindre immédiatement l’entrée.', false, 'Une marche arrière ou un demi-tour dans un tunnel expose à une collision et contrarie les procédures de sécurité.'),
                            option('Rester dans la voie sans signaler la panne pour ne pas gêner.', false, 'Un véhicule immobilisé non signalé représente un danger majeur ; l’alerte et la mise en protection sont prioritaires.')
                        ]
                    }
                })
            }
        };
    }

    function competencyFour() {
        return {
            lessons: {
                c4_1: createLesson(4, 'c4_1', {
                    duration: '11 min',
                    outcome: 'Suivre une destination en combinant signalisation et navigation sans sacrifier l’observation, et accepter une erreur d’itinéraire plutôt qu’une action dangereuse.',
                    intro: {
                        title: 'L’autonomie consiste à décider sans précipitation',
                        paragraphs: [
                            'L’itinéraire est préparé avant le départ et les instructions sont anticipées. La navigation complète la signalisation, mais ne remplace ni les règles ni l’observation.',
                            'Se tromper de rue n’est pas une faute de sécurité ; une correction brusque pour éviter l’erreur peut en devenir une.'
                        ],
                        points: ['Régler la destination avant de démarrer.', 'Lire les panneaux en priorité sur l’écran.', 'Anticiper les prochaines étapes sans fixer la navigation.', 'Poursuivre en sécurité lorsqu’une instruction ne peut plus être suivie.'],
                        takeaway: 'Je peux manquer une sortie ; je ne peux pas sacrifier la sécurité pour la rattraper.'
                    },
                    video: {
                        key: 'c4-1-itineraire-autonome',
                        title: 'Suivre une destination sans dépendre de l’écran',
                        description: 'Filmer la préparation, la lecture des panneaux, une instruction tardive et la décision de poursuivre vers un nouvel itinéraire.'
                    },
                    method: {
                        title: 'Garder une longueur d’avance',
                        steps: [
                            { title: 'Préparer à l’arrêt', text: 'Choisis la destination, le support et les grandes étapes avant de partir.' },
                            { title: 'Écouter puis confirmer', text: 'Utilise l’annonce vocale et vérifie qu’elle correspond aux panneaux et au marquage.' },
                            { title: 'Choisir sa voie tôt', text: 'Place-toi progressivement dès que la prochaine direction est identifiée.' },
                            { title: 'Décider avec les règles', text: 'Ignore toute instruction interdite, impossible ou devenue tardive.' },
                            { title: 'Recalculer sans stress', text: 'Poursuis jusqu’à un endroit sûr et laisse l’outil proposer une nouvelle route.' }
                        ]
                    },
                    compare: {
                        title: 'Navigation utile ou envahissante',
                        columns: [
                            { title: 'Bon usage', icon: 'fa-location-arrow', items: ['Destination saisie à l’arrêt.', 'Guidage vocal activé.', 'Écran placé sans masquer la route.', 'Signalisation réelle toujours prioritaire.'] },
                            { title: 'Dépendance dangereuse', icon: 'fa-mobile-screen', items: ['Saisie ou zoom en roulant.', 'Regard prolongé sur la carte.', 'Changement de voie tardif.', 'Instruction suivie malgré une interdiction visible.'] }
                        ]
                    },
                    practice: ['Suivre une destination pendant dix minutes sans aide du moniteur.', 'Annoncer les panneaux qui confirment l’itinéraire.', 'Gérer volontairement une sortie manquée sans manœuvre brusque.'],
                    quiz: {
                        question: 'La navigation demande de tourner alors qu’une ligne continue rend le déplacement impossible. Que faire ?',
                        options: [
                            option('Respecter le marquage, poursuivre et laisser l’itinéraire être recalculé.', true, 'La signalisation réelle et la sécurité priment toujours sur une instruction de navigation devenue incorrecte ou tardive.'),
                            option('Franchir la ligne puisque le trajet a été calculé ainsi.', false, 'Un outil peut être imprécis ou obsolète et ne donne jamais l’autorisation d’ignorer la signalisation.'),
                            option('S’arrêter immédiatement dans la voie pour modifier l’application.', false, 'Un arrêt inattendu et la manipulation de l’écran en circulation créent un danger ; il faut chercher un lieu sûr.')
                        ]
                    }
                }),
                c4_2: createLesson(4, 'c4_2', {
                    duration: '14 min',
                    outcome: 'Préparer un trajet long en vérifiant conducteur, véhicule, itinéraire et conditions, puis organiser des pauses avant l’apparition d’une fatigue importante.',
                    intro: {
                        title: 'Un long trajet se gagne avant le départ',
                        paragraphs: [
                            'La préparation porte autant sur le conducteur que sur le véhicule : sommeil, pauses, météo, trafic, carburant ou recharge, pneus, niveaux et chargement.',
                            'Une pause au moins toutes les deux heures constitue un repère ; elle doit intervenir plus tôt dès que l’attention baisse.'
                        ],
                        points: ['Dormir suffisamment et ne pas fixer une heure d’arrivée irréaliste.', 'Vérifier météo, trafic et solutions de pause.', 'Contrôler pneus, niveaux, feux et chargement.', 'Partager la conduite seulement avec une personne autorisée et en état de conduire.'],
                        takeaway: 'Le programme s’adapte à l’état du conducteur ; l’heure d’arrivée ne commande jamais la sécurité.'
                    },
                    video: {
                        key: 'c4-2-longue-distance',
                        title: 'Préparer un voyage longue distance',
                        description: 'Présenter une checklist avant départ, le rangement du chargement, le choix des pauses et les premiers signes de fatigue.'
                    },
                    method: {
                        title: 'Construire un départ réaliste',
                        steps: [
                            { title: 'Évaluer son état', text: 'Sommeil, santé, médicaments et stress doivent être compatibles avec la conduite.' },
                            { title: 'Préparer le véhicule', text: 'Contrôle pneus, niveaux, éclairage, autonomie et fixation des bagages.' },
                            { title: 'Étudier le trajet', text: 'Repère météo, travaux, péages, zones de repos et solutions alternatives.' },
                            { title: 'Planifier les pauses', text: 'Prévois au moins un arrêt toutes les deux heures et plus tôt si nécessaire.' },
                            { title: 'Réévaluer en route', text: 'Modifie l’itinéraire ou arrête-toi dès que les conditions ou ton état changent.' }
                        ]
                    },
                    compare: {
                        title: 'Fatigue repérée ou fatigue niée',
                        columns: [
                            { title: 'Signes d’alerte', icon: 'fa-bed', items: ['Bâillements répétés.', 'Paupières lourdes ou picotements.', 'Difficulté à maintenir l’allure ou la voie.', 'Souvenir imprécis des derniers kilomètres.'] },
                            { title: 'Réponse efficace', icon: 'fa-mug-hot', items: ['S’arrêter dans une aire sûre.', 'Faire une vraie pause et, si possible, une courte sieste.', 'Changer de conducteur si les conditions sont réunies.', 'Ne pas compter sur la musique ou une fenêtre ouverte.'] }
                        ]
                    },
                    practice: ['Préparer un trajet Marseille-Lyon avec deux pauses possibles.', 'Vérifier la pression adaptée au chargement.', 'Identifier trois signes personnels annonçant une baisse de vigilance.'],
                    quiz: {
                        question: 'Après une heure de conduite, tes paupières deviennent lourdes malgré le trajet prévu sans pause avant une heure. Que faire ?',
                        options: [
                            option('S’arrêter dès la prochaine aire sûre sans attendre l’horaire prévu.', true, 'La pause planifiée est un minimum ; les signes de somnolence imposent d’interrompre la conduite dès que possible.'),
                            option('Ouvrir la fenêtre et poursuivre jusqu’à la pause prévue.', false, 'L’air frais peut donner une impression momentanée d’éveil mais ne traite pas la somnolence réelle.'),
                            option('Accélérer pour atteindre plus vite l’étape suivante.', false, 'Accélérer augmente le risque et ne corrige pas la baisse de vigilance qui est déjà présente.')
                        ]
                    }
                }),
                c4_3: createLesson(4, 'c4_3', {
                    duration: '15 min',
                    outcome: 'Reconnaître les effets de l’alcool, des drogues, des médicaments, de la fatigue, des distractions et de la vitesse, puis décider de ne pas conduire lorsque le risque n’est pas maîtrisé.',
                    intro: {
                        title: 'Le premier risque peut être la décision de prendre le volant',
                        paragraphs: [
                            'Certains facteurs modifient la perception, le temps de réaction ou le jugement avant même que le conducteur ne s’en rende compte. Les associer multiplie le danger.',
                            'La seule stratégie fiable après consommation de substances incompatibles avec la conduite est de prévoir une autre solution de transport.'
                        ],
                        points: ['Ne jamais conduire après consommation de drogues.', 'Respecter les règles sur l’alcool sans rechercher une limite à atteindre.', 'Lire les pictogrammes et conseils liés aux médicaments.', 'Éloigner le téléphone et interrompre la conduite en cas de fatigue.'],
                        takeaway: 'La maîtrise commence par savoir renoncer : aucun trajet ne justifie de conduire avec des capacités diminuées.'
                    },
                    video: {
                        key: 'c4-3-facteurs-risque',
                        title: 'Ce qui diminue réellement les capacités au volant',
                        description: 'Illustrer temps de réaction, champ visuel, distraction et fausses solutions, puis présenter des choix de retour sûrs.'
                    },
                    method: {
                        title: 'Décider avant la situation à risque',
                        steps: [
                            { title: 'Identifier le facteur', text: 'Alcool, drogue, médicament, fatigue, émotion, téléphone ou pression horaire.' },
                            { title: 'Refuser la banalisation', text: 'Une courte distance ou une route connue ne restaure pas les capacités.' },
                            { title: 'Prévoir une alternative', text: 'Conducteur désigné, transport collectif, taxi, hébergement ou report.' },
                            { title: 'Protéger la décision', text: 'Confie les clés et informe les proches avant que la pression ne monte.' },
                            { title: 'Réévaluer le lendemain', text: 'Certains effets persistent ; ne reprends le volant que lorsque ton état est compatible.' }
                        ]
                    },
                    compare: {
                        title: 'Facteurs et fausses compensations',
                        columns: [
                            { title: 'Capacités diminuées', icon: 'fa-brain', items: ['Temps de réaction allongé.', 'Champ visuel ou attention réduits.', 'Décisions plus risquées.', 'Coordination et trajectoire dégradées.'] },
                            { title: 'Ce qui ne compense pas', icon: 'fa-xmark', items: ['Café après alcool.', 'Fenêtre ouverte contre la somnolence.', 'Téléphone tenu plus bas.', 'Rouler plus vite pour raccourcir le trajet.'] }
                        ]
                    },
                    practice: ['Préparer deux solutions de retour avant une soirée.', 'Repérer les pictogrammes de trois médicaments courants.', 'Configurer le téléphone pour qu’il ne sollicite pas le conducteur.'],
                    quiz: {
                        question: 'Après une soirée, tu n’es pas certain d’être en état de conduire. Quelle décision est fiable ?',
                        options: [
                            option('Ne pas conduire et utiliser la solution de retour prévue.', true, 'Le doute signifie que l’état n’est pas maîtrisé ; une alternative évite de transformer cette incertitude en risque routier.'),
                            option('Prendre un café puis conduire doucement.', false, 'Le café ne supprime pas l’alcool ni ses effets sur le jugement, la coordination et le temps de réaction.'),
                            option('Conduire seulement parce que le trajet est court.', false, 'Une distance réduite n’empêche ni une erreur immédiate ni la rencontre d’un autre usager dès les premiers mètres.')
                        ]
                    }
                }),
                c4_4: createLesson(4, 'c4_4', {
                    duration: '15 min',
                    outcome: 'Appliquer dans l’ordre protéger, alerter, secourir sans créer un suraccident, et transmettre aux services d’urgence une localisation et un bilan utiles.',
                    intro: {
                        title: 'Aider commence par ne pas ajouter de victime',
                        paragraphs: [
                            'Avant de porter secours, le témoin protège la zone seulement s’il peut le faire sans s’exposer. Il alerte ensuite les services compétents avec des informations précises.',
                            'Les gestes de secours sont réalisés selon sa formation et les consignes données par l’opérateur.'
                        ],
                        points: ['Se protéger et éviter le suraccident.', 'Donner localisation, sens de circulation, nombre de victimes et dangers.', 'Appeler le 112 ou le service adapté sans raccrocher trop tôt.', 'Ne pas déplacer une victime sauf danger immédiat nécessitant de l’extraire.'],
                        takeaway: 'Protéger, alerter, secourir : je respecte cet ordre et j’écoute les consignes de l’opérateur.'
                    },
                    video: {
                        key: 'c4-4-accident-pas',
                        title: 'Protéger, alerter, secourir sans suraccident',
                        description: 'Mettre en scène un témoin qui se place en sécurité, localise précisément l’accident, appelle le 112 et suit les consignes.'
                    },
                    method: {
                        title: 'Transmettre une alerte exploitable',
                        steps: [
                            { title: 'Se mettre en sécurité', text: 'Gare-toi sans gêner les secours, coupe le contact et porte le gilet avant de t’exposer.' },
                            { title: 'Observer sans prendre de risque', text: 'Identifie dangers, nombre de véhicules, victimes et état apparent.' },
                            { title: 'Localiser précisément', text: 'Donne route, sens, borne, commune ou point remarquable.' },
                            { title: 'Décrire', text: 'Annonce nombre de victimes, conscience, respiration et danger persistant.' },
                            { title: 'Suivre les consignes', text: 'Ne raccroche que lorsque l’opérateur le demande et réalise les gestes indiqués.' }
                        ]
                    },
                    compare: {
                        title: 'Gestes utiles et gestes dangereux',
                        columns: [
                            { title: 'À faire', icon: 'fa-kit-medical', items: ['Couper le contact si cela peut être fait sans danger.', 'Éloigner les personnes d’une zone dangereuse.', 'Couvrir et rassurer une victime consciente.', 'Suivre les instructions téléphoniques.'] },
                            { title: 'À éviter', icon: 'fa-triangle-exclamation', items: ['Se placer au milieu de la circulation.', 'Fumer près d’un véhicule accidenté.', 'Retirer sans nécessité le casque d’un motocycliste.', 'Donner à boire ou déplacer inutilement une victime.'] }
                        ]
                    },
                    practice: ['Simuler un appel au 112 avec une localisation complète.', 'Identifier un emplacement sûr pour stationner comme témoin.', 'Réciter l’ordre protéger, alerter, secourir et expliquer chaque étape.'],
                    quiz: {
                        question: 'Tu arrives le premier sur un accident avec circulation encore active. Quelle est la première priorité ?',
                        options: [
                            option('Se protéger et éviter un suraccident avant d’approcher les victimes.', true, 'Un témoin exposé ou un second choc augmenterait le nombre de victimes et compliquerait l’arrivée des secours.'),
                            option('Courir immédiatement vers la première victime.', false, 'Approcher sans évaluer la circulation, un incendie ou d’autres dangers peut transformer le témoin en nouvelle victime.'),
                            option('Filmer la scène pour transmettre les images aux secours.', false, 'Les secours ont d’abord besoin d’une alerte précise et d’un témoin en sécurité, pas d’une captation de la scène.')
                        ]
                    }
                }),
                c4_5: createLesson(4, 'c4_5', {
                    duration: '14 min',
                    outcome: 'Utiliser régulateur, limiteur, ABS et navigation comme des aides tout en conservant la surveillance, la décision et la maîtrise complète du véhicule.',
                    intro: {
                        title: 'Une aide n’assume jamais la responsabilité du conducteur',
                        paragraphs: [
                            'Les systèmes réduisent certaines tâches ou aident lors d’une situation précise, mais ils possèdent des limites liées aux capteurs, à l’adhérence et à la configuration de la route.',
                            'Le conducteur doit savoir activer, régler, interrompre et reprendre immédiatement la commande.'
                        ],
                        points: ['Identifier la fonction exacte avant de l’utiliser.', 'Choisir un réglage compatible avec la route et le trafic.', 'Garder les pieds et les mains prêts à reprendre.', 'Désactiver l’aide lorsque les conditions deviennent inadaptées.'],
                        takeaway: 'L’aide soutient ma décision ; elle ne regarde pas la route et ne décide jamais à ma place.'
                    },
                    video: {
                        key: 'c4-5-aides-conduite',
                        title: 'Régulateur, limiteur, ABS et navigation',
                        description: 'Démontrer sur la C4 l’activation, le réglage, la reprise de commande et les situations où chaque aide doit être interrompue.'
                    },
                    method: {
                        title: 'Tester une aide sans perdre la maîtrise',
                        steps: [
                            { title: 'Comprendre la fonction', text: 'Lis le symbole, la consigne et ce que le système ne sait pas faire.' },
                            { title: 'Choisir le bon contexte', text: 'N’active l’aide que sur une route et dans un trafic adaptés.' },
                            { title: 'Régler sans fixer', text: 'Effectue la commande brièvement et confirme l’état au tableau de bord.' },
                            { title: 'Surveiller en continu', text: 'Maintiens distances, trajectoire et lecture de la route.' },
                            { title: 'Reprendre immédiatement', text: 'Freine, déconnecte ou corrige dès que la situation l’exige.' }
                        ]
                    },
                    compare: {
                        title: 'Fonction et limite principale',
                        columns: [
                            { title: 'Vitesse et navigation', icon: 'fa-gauge', items: ['Régulateur : maintient une vitesse choisie, pas une distance sauf système spécifique.', 'Limiteur : aide à ne pas dépasser une consigne.', 'Navigation : propose une route qui doit être vérifiée.', 'Réglages effectués sans quitter la route des yeux.'] },
                            { title: 'Aides au freinage', icon: 'fa-car-burst', items: ['ABS : évite le blocage des roues lors d’un freinage appuyé.', 'Maintenir une pression ferme en urgence avec ABS.', 'L’adhérence disponible reste limitée.', 'Aucune aide ne réduit magiquement la distance d’arrêt.'] }
                        ]
                    },
                    practice: ['Activer puis interrompre le limiteur sans détourner le regard.', 'Simuler une reprise de commande immédiate du régulateur.', 'Expliquer la sensation possible dans la pédale lorsque l’ABS intervient.'],
                    quiz: {
                        question: 'Le régulateur est actif et le trafic commence à ralentir irrégulièrement. Quelle décision ?',
                        options: [
                            option('Le désactiver et reprendre le dosage manuel pour adapter l’allure et les distances.', true, 'Un trafic instable demande des adaptations fréquentes que le conducteur doit reprendre directement et suffisamment tôt.'),
                            option('Le laisser actif puisque la vitesse choisie reste sous la limitation.', false, 'Respecter la limitation ne suffit pas si la vitesse n’est plus compatible avec les véhicules qui ralentissent devant.'),
                            option('Regarder le tableau de bord jusqu’à comprendre tous les réglages.', false, 'Un regard prolongé retire l’attention de la circulation ; la reprise de commande doit rester simple et immédiate.')
                        ]
                    }
                }),
                c4_6: createLesson(4, 'c4_6', {
                    duration: '15 min',
                    outcome: 'Effectuer les contrôles d’entretien essentiels, reconnaître une alerte mécanique et se mettre en sécurité lors d’une panne sans s’exposer à la circulation.',
                    intro: {
                        title: 'Entretenir permet d’éviter qu’une alerte devienne une urgence',
                        paragraphs: [
                            'Pression et état des pneus, niveaux, éclairage, essuie-glaces et témoins du tableau de bord font partie des contrôles réguliers.',
                            'En cas de panne, l’emplacement et la protection des personnes passent avant la recherche immédiate de la cause.'
                        ],
                        points: ['Consulter le manuel pour les niveaux et témoins propres au véhicule.', 'Ne jamais ouvrir à chaud un circuit de refroidissement sous pression.', 'Porter le gilet avant de sortir dans une zone exposée.', 'Sur autoroute, rejoindre si possible l’abri derrière la glissière et utiliser la borne ou l’appel adapté.'],
                        takeaway: 'Je protège les personnes d’abord ; le diagnostic et la réparation viennent ensuite.'
                    },
                    video: {
                        key: 'c4-6-entretien-panne',
                        title: 'Contrôles essentiels et conduite à tenir en panne',
                        description: 'Filmer les pneus, niveaux, feux et voyants, puis simuler une mise en sécurité sur route et sur autoroute.'
                    },
                    method: {
                        title: 'Réagir à une anomalie sans improviser',
                        steps: [
                            { title: 'Lire l’alerte', text: 'Observe couleur du voyant, bruit, odeur, perte de puissance ou changement de comportement.' },
                            { title: 'Réduire le risque', text: 'Relâche l’accélérateur, évite les gestes brusques et cherche une zone sûre.' },
                            { title: 'Immobiliser et signaler', text: 'Feux de détresse, emplacement protégé et gilet avant de sortir.' },
                            { title: 'Mettre les personnes à l’abri', text: 'Éloigne les occupants de la circulation, derrière une protection lorsqu’elle existe.' },
                            { title: 'Alerter et attendre', text: 'Utilise le moyen d’appel adapté et ne tente qu’une action sans danger et maîtrisée.' }
                        ]
                    },
                    compare: {
                        title: 'Contrôle régulier et urgence',
                        columns: [
                            { title: 'Entretien courant', icon: 'fa-screwdriver-wrench', items: ['Pression, usure et dommages des pneus.', 'Niveaux contrôlés moteur froid selon le manuel.', 'Feux, vitres, balais et lave-glace.', 'Échéances d’entretien respectées.'] },
                            { title: 'Panne sur voie rapide', icon: 'fa-triangle-exclamation', items: ['Gagner la bande d’arrêt ou une zone refuge si possible.', 'Sortir côté opposé au trafic lorsque la situation le permet.', 'Passer derrière la glissière.', 'Ne pas installer le triangle si cela expose au danger.'] }
                        ]
                    },
                    practice: ['Contrôler les quatre pneus et expliquer chaque anomalie recherchée.', 'Localiser les principaux réservoirs moteur froid.', 'Simuler l’ordre des actions lors d’une panne sur autoroute.'],
                    quiz: {
                        question: 'La voiture tombe en panne sur autoroute et atteint la bande d’arrêt d’urgence. Quelle priorité après l’immobilisation ?',
                        options: [
                            option('Mettre les occupants à l’abri derrière la glissière puis alerter par le moyen adapté.', true, 'La proximité de véhicules rapides rend l’habitacle et la chaussée dangereux ; la protection des personnes est prioritaire.'),
                            option('Réparer immédiatement sous le capot côté circulation.', false, 'Rester exposé près de la voie rapide crée un risque de choc bien supérieur au bénéfice d’un diagnostic immédiat.'),
                            option('Placer le triangle très loin derrière même si cela impose de marcher sur la chaussée.', false, 'Le triangle ne doit pas être installé lorsque cette action met la personne en danger, notamment sur autoroute.')
                        ]
                    }
                }),
                c4_7: createLesson(4, 'c4_7', {
                    duration: '12 min',
                    outcome: 'Réduire consommation, bruit et usure par l’anticipation, une allure stable, un rapport adapté et un véhicule correctement entretenu, sans ralentir artificiellement le trafic.',
                    intro: {
                        title: 'L’écoconduite est d’abord une conduite anticipée',
                        paragraphs: [
                            'Regarder loin évite les accélérations suivies de freinages inutiles. Une allure régulière et un rapport adapté réduisent la consommation tout en améliorant le confort.',
                            'La sécurité reste prioritaire : aucune économie ne justifie une allure inadaptée, un rapport trop élevé ou une action qui gêne les autres.'
                        ],
                        points: ['Accélérer franchement mais progressivement jusqu’à l’allure utile.', 'Passer les rapports sans faire forcer le moteur.', 'Relâcher tôt l’accélérateur à l’approche d’un ralentissement.', 'Maintenir pneus, charge et entretien dans de bonnes conditions.'],
                        takeaway: 'Je consomme moins lorsque je vois plus loin et que j’évite les variations inutiles.'
                    },
                    video: {
                        key: 'c4-7-ecoconduite',
                        title: 'Même trajet, conduite plus fluide',
                        description: 'Comparer deux passages sur le même parcours : conduite tardive et saccadée, puis anticipation, allure stable et frein moteur.'
                    },
                    method: {
                        title: 'Construire une conduite sobre et sûre',
                        steps: [
                            { title: 'Observer loin', text: 'Repère tôt feux, pentes, ralentissements et changements de limitation.' },
                            { title: 'Atteindre l’allure utile', text: 'Accélère progressivement sans rester inutilement dans un rapport trop bas.' },
                            { title: 'Stabiliser', text: 'Maintiens une allure régulière et une distance qui évite les réactions en chaîne.' },
                            { title: 'Anticiper le ralentissement', text: 'Relâche l’accélérateur tôt et utilise la décélération du véhicule.' },
                            { title: 'Entretenir et alléger', text: 'Pression correcte, entretien suivi et chargement inutile retiré.' }
                        ]
                    },
                    compare: {
                        title: 'Gestes qui changent la consommation',
                        columns: [
                            { title: 'Conduite efficiente', icon: 'fa-leaf', items: ['Regard loin et décisions anticipées.', 'Allure stable et distances confortables.', 'Rapport adapté au besoin de reprise.', 'Climatisation et équipements utilisés avec mesure.'] },
                            { title: 'Surconsommation inutile', icon: 'fa-gas-pump', items: ['Accélérations et freinages répétés.', 'Sous-régime qui fait forcer le moteur.', 'Pneus insuffisamment gonflés.', 'Charge ou coffre de toit conservé sans besoin.'] }
                        ]
                    },
                    practice: ['Comparer la consommation affichée sur deux portions similaires.', 'Anticiper trois ralentissements sans freinage tardif.', 'Vérifier pression et chargement avant un trajet.'],
                    quiz: {
                        question: 'Le feu au loin passe au rouge alors que tu disposes d’une grande distance. Quelle action relève de l’écoconduite ?',
                        options: [
                            option('Relâcher tôt l’accélérateur et ralentir progressivement en conservant les contrôles.', true, 'L’anticipation utilise la décélération naturelle, limite le freinage tardif et conserve une conduite stable et lisible.'),
                            option('Accélérer pour atteindre le feu avant l’arrêt complet.', false, 'Cette accélération consomme davantage et peut conduire à un freinage plus fort sans gain de temps utile.'),
                            option('Passer au point mort et laisser la voiture rouler librement.', false, 'Le point mort réduit la maîtrise et supprime l’aide du frein moteur ; il ne constitue pas une méthode d’écoconduite sûre.')
                        ]
                    }
                })
            }
        };
    }

    return function extendDrivingLearningContent(content) {
        if (!content || !content.competencies) throw new Error('Le contenu principal du livret doit être chargé avant les compétences 2 à 4.');
        content.competencies.c2 = competencyTwo();
        content.competencies.c3 = competencyThree();
        content.competencies.c4 = competencyFour();
        return content;
    };
});

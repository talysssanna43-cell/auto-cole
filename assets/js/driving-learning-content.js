(function (root, factory) {
    const content = factory();
    if (typeof module === 'object' && module.exports) module.exports = content;
    if (root) root.BRETEUIL_DRIVING_LESSONS = content;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const video = (
        key,
        title,
        description,
        poster,
        duration = '1 min env.',
        statusLabel = 'Vidéo Breteuil en préparation',
        statusText = 'La fiche complète est déjà disponible sous la vidéo.'
    ) => ({
        id: `video-${key}`,
        type: 'video',
        step: 'Vidéo',
        title,
        description,
        duration,
        src: `assets/videos/competence-1/${key}.mp4`,
        captions: `assets/videos/competence-1/${key}.fr.vtt`,
        poster: `assets/videos/competence-1/posters/${key}.png`,
        fallbackPoster: poster,
        statusLabel,
        statusText
    });

    return Object.freeze({
        version: 1,
        competencies: {
            c1: {
                lessons: {
                    c1_1: {
                        duration: '24 min',
                        outcome: 'Identifier les commandes utiles, comprendre les informations du tableau de bord et réaliser les contrôles essentiels avant le départ.',
                        sections: [
                            {
                                id: 'prendre-ses-reperes',
                                type: 'text',
                                step: '01',
                                title: 'Prendre ses repères avant d’agir',
                                paragraphs: [
                                    'Avant de démarrer, prends quelques secondes pour observer le véhicule. Les commandes ne sont pas placées exactement de la même manière sur tous les modèles, mais leur fonction reste la même.',
                                    'Ton premier objectif est de savoir où regarder et quelle commande utiliser sans quitter la route des yeux plus longtemps que nécessaire.'
                                ],
                                points: [
                                    'Repérer les pédales, le levier ou sélecteur, le frein de stationnement et le contact.',
                                    'Localiser les commandes d’éclairage, d’essuie-glaces, de désembuage et de signalisation.',
                                    'Distinguer une information normale d’une alerte qui impose de s’arrêter.'
                                ],
                                takeaway: 'Je repère d’abord, je règle ensuite, puis je démarre seulement lorsque tout est prêt.'
                            },
                            video(
                                'c1-1-commandes',
                                'Quelles sont les commandes du poste de conduite ?',
                                'Votre démonstration à bord de la voiture de l’auto-école présentera chaque commande dans l’ordre où l’élève en a besoin.',
                                'assets/acceuil.png',
                                '1 min env.',
                                'Votre vidéo sera ajoutée ici',
                                'Production prévue par l’Auto-École Breteuil. La leçon complète et le quiz restent accessibles en attendant.'
                            ),
                            {
                                id: 'tableau-de-bord',
                                type: 'dashboard',
                                step: '03',
                                title: 'Décoder le tableau de bord',
                                intro: 'À la mise du contact, plusieurs témoins s’allument pour un contrôle. La plupart doivent s’éteindre après le démarrage. La couleur indique le niveau d’attention, mais le manuel du véhicule reste la référence.',
                                groups: [
                                    {
                                        tone: 'red',
                                        label: 'Rouge · danger ou arrêt nécessaire',
                                        examples: ['Pression d’huile', 'Température moteur', 'Freinage', 'Ceinture'],
                                        action: 'Sécurise le véhicule et demande immédiatement l’aide du moniteur.'
                                    },
                                    {
                                        tone: 'amber',
                                        label: 'Orange · anomalie ou vigilance',
                                        examples: ['Moteur', 'ABS', 'Pression des pneus', 'Carburant'],
                                        action: 'Reste attentif, consulte le message associé et fais contrôler le véhicule.'
                                    },
                                    {
                                        tone: 'green',
                                        label: 'Vert ou bleu · fonction activée',
                                        examples: ['Feux de croisement', 'Feux de route', 'Clignotants', 'Régulateur'],
                                        action: 'Vérifie que la fonction activée correspond bien à la situation.'
                                    }
                                ]
                            },
                            {
                                id: 'commandes-essentielles',
                                type: 'split',
                                step: '04',
                                title: 'Les commandes à trouver sans hésiter',
                                columns: [
                                    {
                                        title: 'Agir sur le véhicule',
                                        icon: 'fa-car-side',
                                        items: [
                                            'Volant : orienter le véhicule avec des gestes souples.',
                                            'Accélérateur et frein : doser l’allure et l’arrêt.',
                                            'Embrayage en boîte manuelle : transmettre progressivement le mouvement.',
                                            'Levier ou sélecteur : choisir le rapport ou le mode adapté.'
                                        ]
                                    },
                                    {
                                        title: 'Voir et être vu',
                                        icon: 'fa-lightbulb',
                                        items: [
                                            'Clignotants : annoncer un changement de direction ou de voie.',
                                            'Feux : adapter la visibilité et signaler sa présence.',
                                            'Essuie-glaces et lave-glace : conserver un pare-brise lisible.',
                                            'Désembuage : retrouver rapidement une vision nette.'
                                        ]
                                    }
                                ]
                            },
                            {
                                id: 'verifications-securite',
                                type: 'image-checklist',
                                step: '05',
                                title: 'Faire le tour de sécurité',
                                intro: 'Un contrôle rapide permet de détecter une anomalie visible avant qu’elle ne devienne un danger.',
                                image: 'assets/acceuil.png',
                                alt: 'Citroën C3 de l’Auto-École Breteuil utilisée pour repérer les contrôles extérieurs',
                                items: [
                                    'Pneus visuellement gonflés, sans coupure ni corps étranger apparent.',
                                    'Vitres, pare-brise, rétroviseurs et plaques propres et dégagés.',
                                    'Feux et clignotants intacts et visibles.',
                                    'Aucune fuite ni obstacle sous ou autour du véhicule.',
                                    'Portes, coffre et capot correctement fermés.'
                                ]
                            },
                            {
                                id: 'rituel-avant-depart',
                                type: 'steps',
                                step: '06',
                                title: 'Le rituel avant de prendre la route',
                                intro: 'Répète toujours le même ordre afin de ne rien oublier.',
                                steps: [
                                    { title: 'Je contrôle autour', text: 'Je vérifie l’état général du véhicule et l’absence d’obstacle.' },
                                    { title: 'Je m’installe', text: 'Je règle siège, dossier, appuie-tête, volant et rétroviseurs.' },
                                    { title: 'Je sécurise', text: 'Je boucle ma ceinture et vérifie celle des passagers.' },
                                    { title: 'Je lis le tableau de bord', text: 'Je contrôle carburant ou autonomie, alertes et frein de stationnement.' },
                                    { title: 'Je prépare le départ', text: 'Je vérifie le rapport engagé, j’observe et je signale avant de bouger.' }
                                ]
                            }
                        ],
                        quiz: {
                            question: 'Après le démarrage, le voyant rouge de pression d’huile reste allumé. Quelle est la bonne réaction ?',
                            options: [
                                { text: 'Continuer doucement jusqu’à la prochaine pause.', correct: false, explanation: 'Un voyant rouge persistant peut signaler un risque immédiat pour le moteur ou la sécurité.' },
                                { text: 'Arrêter le moteur en sécurité et prévenir le moniteur.', correct: true, explanation: 'C’est la réaction adaptée : on sécurise le véhicule et on ne poursuit pas sans diagnostic.' },
                                { text: 'Accélérer brièvement pour essayer de l’éteindre.', correct: false, explanation: 'Accélérer peut aggraver une anomalie de lubrification.' }
                            ]
                        }
                    },
                    c1_2: {
                        duration: '8 min',
                        outcome: 'S’installer dans un ordre fiable, obtenir une position de conduite stable et sortir du véhicule sans créer de danger.',
                        sections: [
                            {
                                id: 'approcher-vehicule',
                                type: 'text',
                                step: '01',
                                title: 'Entrer en gardant la circulation en vue',
                                paragraphs: [
                                    'Avant d’ouvrir la porte, observe la chaussée, les cyclistes et les véhicules qui arrivent. Entre sans laisser la porte ouverte inutilement et range tes affaires afin qu’elles ne puissent pas gêner les pédales.'
                                ],
                                points: ['Regarder avant d’ouvrir.', 'Tenir la porte en cas de vent.', 'Ne rien poser sous le siège conducteur.'],
                                takeaway: 'Une installation réussie commence avant même de s’asseoir.'
                            },
                            video('c1-2-installation', 'Régler son poste de conduite', 'La capsule montre l’ordre complet des réglages et les contrôles à effectuer avant de sortir.', 'assets/acceuil.png'),
                            {
                                id: 'ordre-reglages',
                                type: 'steps',
                                step: '03',
                                title: 'Six réglages dans le bon ordre',
                                steps: [
                                    { title: 'Distance du siège', text: 'Les jambes restent légèrement fléchies lorsque les pédales sont enfoncées.' },
                                    { title: 'Hauteur et dossier', text: 'Le bassin reste au fond du siège et les épaules gardent le contact avec le dossier.' },
                                    { title: 'Appuie-tête', text: 'Son sommet arrive approximativement au niveau du haut de la tête.' },
                                    { title: 'Volant', text: 'Les bras restent légèrement fléchis sans masquer les instruments.' },
                                    { title: 'Rétroviseurs', text: 'Ils sont réglés après le siège pour couvrir l’arrière et les côtés.' },
                                    { title: 'Ceinture', text: 'Elle est plate, ajustée et passe sur l’épaule, jamais sous le bras.' }
                                ]
                            },
                            {
                                id: 'sortir-securite',
                                type: 'split',
                                step: '04',
                                title: 'Quitter la voiture sans surprendre',
                                columns: [
                                    { title: 'Avant d’ouvrir', icon: 'fa-eye', items: ['Frein de stationnement serré.', 'Moteur arrêté et clé sécurisée.', 'Contrôle rétroviseur puis angle mort.'] },
                                    { title: 'En sortant', icon: 'fa-door-open', items: ['Entrouvrir la porte progressivement.', 'Sortir côté trottoir lorsque c’est possible.', 'Refermer sans rester sur la chaussée.'] }
                                ]
                            }
                        ],
                        quiz: {
                            question: 'À quel moment règle-t-on les rétroviseurs ?',
                            options: [
                                { text: 'Avant le siège, dès l’entrée dans la voiture.', correct: false, explanation: 'Le champ des rétroviseurs changerait ensuite avec la position du siège.' },
                                { text: 'Après avoir réglé le siège, le dossier et le volant.', correct: true, explanation: 'Les rétroviseurs se règlent depuis la position de conduite définitive.' },
                                { text: 'Après avoir commencé à rouler.', correct: false, explanation: 'Les réglages doivent être terminés avant le départ.' }
                            ]
                        }
                    },
                    c1_3: {
                        duration: '8 min',
                        outcome: 'Utiliser le volant avec souplesse, regarder vers la trajectoire souhaitée et stabiliser le véhicule.',
                        sections: [
                            {
                                id: 'tenir-volant',
                                type: 'text',
                                step: '01',
                                title: 'Une tenue stable et disponible',
                                paragraphs: ['Place les mains de façon équilibrée, approximativement à neuf heures quinze. Garde les pouces détendus, les bras légèrement fléchis et évite de serrer le volant inutilement.'],
                                points: ['Les deux mains restent disponibles hors changement de rapport.', 'Le regard guide la trajectoire.', 'Les corrections sont petites et progressives.'],
                                takeaway: 'Regarder loin permet d’agir tôt et d’éviter les coups de volant.'
                            },
                            video('c1-3-volant', 'Tenir, tourner puis redresser', 'Démonstration des gestes de volant en ligne droite, en courbe et à basse vitesse.', 'assets/acceuil.png'),
                            {
                                id: 'sequence-direction',
                                type: 'steps',
                                step: '03',
                                title: 'La direction en trois temps',
                                steps: [
                                    { title: 'Je regarde', text: 'Je porte le regard vers la sortie de la courbe ou l’espace à atteindre.' },
                                    { title: 'Je tourne', text: 'J’accompagne le volant sans mouvement brusque et sans fixer mes mains.' },
                                    { title: 'Je redresse', text: 'Je ramène progressivement les roues droites en contrôlant la nouvelle trajectoire.' }
                                ]
                            },
                            {
                                id: 'erreurs-volant',
                                type: 'split',
                                step: '04',
                                title: 'Reconnaître les gestes qui déstabilisent',
                                columns: [
                                    { title: 'À éviter', icon: 'fa-triangle-exclamation', items: ['Fixer le bord proche de la chaussée.', 'Croiser durablement les bras.', 'Laisser le volant revenir sans contrôle.', 'Corriger tard avec un mouvement ample.'] },
                                    { title: 'À rechercher', icon: 'fa-circle-check', items: ['Regard mobile et porté loin.', 'Mains détendues.', 'Mouvements adaptés à l’allure.', 'Redressement progressif.'] }
                                ]
                            }
                        ],
                        quiz: {
                            question: 'La voiture dérive légèrement vers la droite. Quelle action favorise une correction stable ?',
                            options: [
                                { text: 'Regarder loin et corriger légèrement le volant.', correct: true, explanation: 'Un regard lointain et une petite correction suffisent généralement à stabiliser la trajectoire.' },
                                { text: 'Fixer immédiatement le bord droit.', correct: false, explanation: 'Fixer l’obstacle ou le bord proche attire souvent la trajectoire vers lui.' },
                                { text: 'Tourner brusquement vers la gauche.', correct: false, explanation: 'Une correction excessive peut créer un écart dans l’autre sens.' }
                            ]
                        }
                    },
                    c1_4: {
                        duration: '10 min',
                        outcome: 'Mettre le véhicule en mouvement et l’immobiliser avec précision, en boîte manuelle comme en boîte automatique.',
                        sections: [
                            {
                                id: 'preparer-demarrage',
                                type: 'text',
                                step: '01',
                                title: 'Préparer le mouvement',
                                paragraphs: ['Avant tout déplacement, contrôle l’environnement, le rapport ou le mode engagé et les informations du tableau de bord. Le véhicule ne bouge qu’après observation et signalisation.'],
                                points: ['Pied sur le frein.', 'Rapport ou mode adapté.', 'Contrôles autour du véhicule.', 'Clignotant lorsque la situation l’exige.']
                            },
                            video('c1-4-demarrage', 'Démarrer et s’arrêter sans précipitation', 'Une capsule illustrée compare le geste en boîte manuelle et en boîte automatique.', 'assets/vehicule-boite-auto.png', '1 min env.'),
                            {
                                id: 'manuel-automatique',
                                type: 'split',
                                step: '03',
                                title: 'Adapter la procédure à la transmission',
                                columns: [
                                    { title: 'Boîte manuelle', icon: 'fa-gears', items: ['Embrayage enfoncé et première engagée.', 'Point de patinage recherché progressivement.', 'Frein de stationnement libéré au bon moment.', 'Accélération légère et embrayage relâché sans précipitation.'] },
                                    { title: 'Boîte automatique', icon: 'fa-car', items: ['Pied maintenu sur le frein.', 'Mode D ou R choisi après contrôle.', 'Frein de stationnement libéré.', 'Frein relâché progressivement avant de doser l’accélérateur.'] }
                                ]
                            },
                            {
                                id: 'arreter',
                                type: 'steps',
                                step: '04',
                                title: 'Construire un arrêt précis',
                                steps: [
                                    { title: 'Anticiper', text: 'Relâche l’accélérateur assez tôt et vérifie ce qui se passe derrière.' },
                                    { title: 'Freiner', text: 'Augmente puis relâche progressivement la pression pour éviter un à-coup final.' },
                                    { title: 'Immobiliser', text: 'Maintiens le frein, sécurise la transmission et serre le frein de stationnement si nécessaire.' }
                                ]
                            }
                        ],
                        quiz: {
                            question: 'En boîte automatique, quel pied utilise-t-on pour l’accélérateur et le frein ?',
                            options: [
                                { text: 'Le pied droit pour les deux pédales.', correct: true, explanation: 'Le pied droit commande alternativement l’accélérateur et le frein.' },
                                { text: 'Le pied droit pour accélérer et le gauche pour freiner.', correct: false, explanation: 'Cette pratique augmente le risque d’appuyer simultanément sur les deux pédales.' },
                                { text: 'Le pied gauche pour les deux pédales.', correct: false, explanation: 'En conduite habituelle, le pied droit reste le pied de commande.' }
                            ]
                        }
                    },
                    c1_5: {
                        duration: '8 min',
                        outcome: 'Faire varier l’allure en douceur et conserver une marge pour ralentir ou s’arrêter.',
                        sections: [
                            {
                                id: 'doser-pedales',
                                type: 'text',
                                step: '01',
                                title: 'La précision vient de la progressivité',
                                paragraphs: ['Le talon peut servir de point d’appui pour doser l’accélérateur. Sur le frein, la pression augmente selon le besoin puis diminue juste avant l’arrêt pour limiter l’à-coup.'],
                                points: ['Regarder loin pour anticiper.', 'Relâcher l’accélérateur avant de freiner.', 'Conserver une distance qui évite les freinages brusques.']
                            },
                            video('c1-5-allure', 'Accélérer, ralentir et freiner', 'Comparaison visuelle entre une commande brusque et un dosage progressif.', 'assets/acceuil.png'),
                            {
                                id: 'trois-phases',
                                type: 'steps',
                                step: '03',
                                title: 'Trois phases pour ralentir',
                                steps: [
                                    { title: 'Lever le pied', text: 'La voiture ralentit déjà par résistance et frein moteur.' },
                                    { title: 'Freiner progressivement', text: 'La pression s’adapte à la distance disponible et au comportement des autres.' },
                                    { title: 'Adoucir la fin', text: 'La pression diminue légèrement juste avant l’immobilisation.' }
                                ]
                            },
                            {
                                id: 'marges',
                                type: 'practice',
                                step: '04',
                                title: 'À tester avec le moniteur',
                                items: ['Maintenir une allure lente régulière.', 'S’arrêter à un repère sans le dépasser.', 'Comparer le ralentissement avec et sans freinage immédiat.', 'Adapter le dosage avec un passager ou dans une pente.']
                            }
                        ],
                        quiz: {
                            question: 'Pour obtenir un arrêt confortable, que faut-il faire juste avant l’immobilisation ?',
                            options: [
                                { text: 'Relâcher légèrement la pression sur le frein.', correct: true, explanation: 'Cela réduit l’à-coup tout en maintenant le contrôle de l’arrêt.' },
                                { text: 'Appuyer plus fort d’un seul coup.', correct: false, explanation: 'Une pression brutale provoque un arrêt sec et peut surprendre les usagers derrière.' },
                                { text: 'Passer au point mort très tôt.', correct: false, explanation: 'Le véhicule perdrait une partie du frein moteur et du contrôle lié au rapport engagé.' }
                            ]
                        }
                    },
                    c1_6: {
                        duration: '11 min',
                        outcome: 'Choisir et engager le rapport ou le mode adapté sans détourner durablement le regard.',
                        sections: [
                            {
                                id: 'role-transmission',
                                type: 'text',
                                step: '01',
                                title: 'Comprendre ce que commande la transmission',
                                paragraphs: ['La transmission adapte l’effort du moteur à la vitesse du véhicule. En boîte manuelle, le conducteur choisit le rapport et utilise l’embrayage. En boîte automatique, il choisit surtout le sens de marche et laisse le système gérer les rapports.'],
                                takeaway: 'Le choix se prépare en amont pour garder le regard disponible.'
                            },
                            video('c1-6-boite', 'Utiliser la boîte de vitesses', 'La capsule distingue la Citroën C3 manuelle et la Citroën C4 automatique.', 'assets/vehicule-boite-auto.png', '1 min env.'),
                            {
                                id: 'modes-rapports',
                                type: 'split',
                                step: '03',
                                title: 'Deux logiques, une même exigence de sécurité',
                                columns: [
                                    { title: 'Manuelle', icon: 'fa-gears', items: ['Débrayer complètement avant d’engager le rapport.', 'Guider le levier sans le regarder longuement.', 'Relâcher l’embrayage progressivement.', 'Rétrograder suffisamment tôt lorsque l’allure baisse.'] },
                                    { title: 'Automatique', icon: 'fa-car-side', items: ['P : stationnement.', 'R : marche arrière.', 'N : point mort.', 'D : marche avant.', 'Changer de sens uniquement véhicule immobilisé et frein maintenu.'] }
                                ]
                            },
                            {
                                id: 'signaux-vehicule',
                                type: 'practice',
                                step: '04',
                                title: 'Écouter et ressentir le véhicule',
                                items: ['Un régime élevé et un bruit soutenu peuvent inviter à monter un rapport.', 'Des vibrations ou un manque de reprise peuvent signaler un rapport trop élevé.', 'Le rapport choisi doit permettre de conserver une accélération disponible.', 'Toute hésitation se travaille à allure réduite avec le moniteur.']
                            }
                        ],
                        quiz: {
                            question: 'En boîte automatique, quand peut-on passer de D à R ?',
                            options: [
                                { text: 'Lorsque le véhicule est complètement immobilisé, frein maintenu.', correct: true, explanation: 'Le changement de sens se fait à l’arrêt pour protéger la transmission et garder le contrôle.' },
                                { text: 'Pendant que le véhicule avance encore lentement.', correct: false, explanation: 'Il faut attendre l’immobilisation complète.' },
                                { text: 'Uniquement après avoir coupé le moteur.', correct: false, explanation: 'Le moteur peut rester en marche, mais le véhicule doit être immobilisé et freiné.' }
                            ]
                        }
                    },
                    c1_7: {
                        duration: '9 min',
                        outcome: 'Coordonner regard, allure et direction pour suivre une ligne droite ou une courbe avec une marge de sécurité.',
                        sections: [
                            {
                                id: 'coordination',
                                type: 'text',
                                step: '01',
                                title: 'Coordonner plutôt que corriger',
                                paragraphs: ['Une bonne trajectoire se prépare avec le regard. Plus l’allure augmente ou la courbe se resserre, plus il faut anticiper et adapter la vitesse avant de tourner.'],
                                points: ['Regarder la zone où l’on veut aller.', 'Ralentir avant la courbe.', 'Maintenir une marge avec les bordures et obstacles.', 'Accélérer seulement lorsque la sortie est visible et maîtrisée.']
                            },
                            video('c1-7-trajectoire', 'Ligne droite, courbe et allure adaptée', 'Les illustrations montrent le déplacement du regard et les corrections de trajectoire.', 'assets/acceuil.png', '1 min env.'),
                            {
                                id: 'courbe',
                                type: 'steps',
                                step: '03',
                                title: 'Traverser une courbe en quatre décisions',
                                steps: [
                                    { title: 'Observer', text: 'Repère la forme de la courbe, sa visibilité et les autres usagers.' },
                                    { title: 'Adapter', text: 'Réduis l’allure avant d’entrer dans la courbe.' },
                                    { title: 'Diriger', text: 'Oriente le véhicule sans couper la trajectoire des autres.' },
                                    { title: 'Relancer', text: 'Redresse puis accélère progressivement lorsque la situation le permet.' }
                                ]
                            },
                            {
                                id: 'repere-pratique',
                                type: 'practice',
                                step: '04',
                                title: 'Repères à travailler en voiture',
                                items: ['Tenir une distance régulière avec le bord droit.', 'Regarder alternativement loin et dans les zones utiles proches.', 'Entrer moins vite dans une courbe à visibilité réduite.', 'Conserver sa voie sans couper un virage à gauche.']
                            }
                        ],
                        quiz: {
                            question: 'À quel moment faut-il principalement réduire l’allure avant une courbe ?',
                            options: [
                                { text: 'Avant d’entrer dans la courbe.', correct: true, explanation: 'L’allure doit être adaptée avant de solliciter davantage la direction.' },
                                { text: 'Uniquement au milieu de la courbe.', correct: false, explanation: 'Une correction tardive réduit la stabilité et la marge disponible.' },
                                { text: 'Seulement après la sortie.', correct: false, explanation: 'Après la sortie, l’objectif est plutôt de stabiliser puis de relancer si la situation le permet.' }
                            ]
                        }
                    },
                    c1_8: {
                        duration: '9 min',
                        outcome: 'Construire une observation mobile et avertir les autres suffisamment tôt.',
                        sections: [
                            {
                                id: 'regard-mobile',
                                type: 'text',
                                step: '01',
                                title: 'Voir devant, derrière et sur les côtés',
                                paragraphs: ['Le regard alterne entre la zone lointaine, les indices proches, les rétroviseurs et les angles morts. Il ne reste pas fixé sur un seul point.'],
                                points: ['Observer avant de ralentir.', 'Contrôler avant tout déplacement latéral.', 'Vérifier directement l’angle mort lorsque nécessaire.', 'Revenir rapidement à la trajectoire.']
                            },
                            video('c1-8-controles-illustres-v2', 'Les bons contrôles, au bon moment', 'Angles morts, changements de voie, cédez-le-passage et départ : observe les situations animées, puis teste ta décision.', 'assets/acceuil.png', '3 min 25', 'Animation Breteuil', 'Une capsule originale avec voix française et sous-titres.'),
                            {
                                id: 'routine-information',
                                type: 'steps',
                                step: '03',
                                title: 'Avant une action : information, contrôle, décision',
                                steps: [
                                    { title: 'Je sais ce que je veux faire', text: 'Tourner, me décaler, m’arrêter ou repartir.' },
                                    { title: 'Je contrôle', text: 'Rétroviseur intérieur, rétroviseur latéral puis angle mort selon l’action.' },
                                    { title: 'J’avertis', text: 'J’utilise le clignotant assez tôt, sans donner une information trompeuse.' },
                                    { title: 'Je vérifie encore', text: 'Je m’assure que la situation est restée compatible avec l’action.' }
                                ]
                            },
                            {
                                id: 'moyens-avertir',
                                type: 'split',
                                step: '04',
                                title: 'Employer le bon signal',
                                columns: [
                                    { title: 'Signal habituel', icon: 'fa-arrow-right-arrow-left', items: ['Clignotant pour changer de direction ou de voie.', 'Feux stop déclenchés par le freinage.', 'Feux de détresse lorsqu’une situation le justifie.'] },
                                    { title: 'Signal exceptionnel', icon: 'fa-bullhorn', items: ['Avertisseur sonore uniquement pour un danger immédiat, avec les restrictions prévues par le code.', 'Appel lumineux pour avertir sans éblouir.', 'Jamais pour exprimer de l’impatience.'] }
                                ]
                            }
                        ],
                        quiz: {
                            question: 'Avant de quitter un stationnement, quelle séquence est la plus sûre ?',
                            options: [
                                { text: 'Contrôles, clignotant, nouveau contrôle, déplacement.', correct: true, explanation: 'La situation peut évoluer entre le premier contrôle et le départ.' },
                                { text: 'Clignotant puis départ immédiat.', correct: false, explanation: 'Le clignotant informe, mais il ne donne jamais la priorité.' },
                                { text: 'Avertisseur sonore puis départ.', correct: false, explanation: 'L’avertisseur ne remplace ni les contrôles ni la priorité.' }
                            ]
                        }
                    },
                    c1_9: {
                        duration: '10 min',
                        outcome: 'Manœuvrer à très faible allure tout en conservant une observation complète de l’environnement.',
                        sections: [
                            {
                                id: 'priorite-observation',
                                type: 'text',
                                step: '01',
                                title: 'Pendant une manœuvre, l’observation commande',
                                paragraphs: ['Une manœuvre se réalise lentement pour pouvoir s’arrêter immédiatement. Les piétons et les autres usagers restent prioritaires lorsque leur trajectoire est coupée.'],
                                points: ['Contrôler à 360 degrés avant de bouger.', 'Tourner le buste pour regarder vers l’arrière.', 'Faire des pauses pour renouveler les contrôles.', 'S’arrêter dès qu’un doute apparaît.'],
                                takeaway: 'La précision ne compense jamais un manque d’observation.'
                            },
                            video('c1-9-manoeuvres', 'Marche arrière et demi-tour en sécurité', 'La capsule montre le placement, les contrôles et l’allure sur une zone adaptée.', 'assets/acceuil.png', '1 min env.'),
                            {
                                id: 'marche-arriere',
                                type: 'steps',
                                step: '03',
                                title: 'Construire une marche arrière',
                                steps: [
                                    { title: 'Préparer', text: 'Choisis une zone autorisée, vérifie l’espace et engage la marche arrière à l’arrêt.' },
                                    { title: 'Observer', text: 'Regarde directement vers la trajectoire tout en balayant les côtés.' },
                                    { title: 'Avancer au pas', text: 'Dose la commande pour rester capable de t’arrêter immédiatement.' },
                                    { title: 'Réajuster', text: 'Arrête-toi pour contrôler ou corriger plutôt que de poursuivre dans le doute.' }
                                ]
                            },
                            {
                                id: 'demi-tour',
                                type: 'split',
                                step: '04',
                                title: 'Choisir avant de faire demi-tour',
                                columns: [
                                    { title: 'Conditions nécessaires', icon: 'fa-rotate', items: ['Manœuvre autorisée.', 'Visibilité suffisante.', 'Espace compatible avec le véhicule.', 'Aucun usager mis en difficulté.'] },
                                    { title: 'Pendant la manœuvre', icon: 'fa-eye', items: ['Contrôles répétés dans chaque direction.', 'Très faible allure.', 'Clignotant adapté.', 'Arrêt immédiat si la situation change.'] }
                                ]
                            }
                        ],
                        quiz: {
                            question: 'Un piéton approche derrière la voiture pendant une marche arrière. Que faire ?',
                            options: [
                                { text: 'S’arrêter et attendre que la situation soit sûre.', correct: true, explanation: 'À très faible allure, l’arrêt doit pouvoir être immédiat dès qu’un usager entre dans la zone.' },
                                { text: 'Continuer car les feux de recul sont allumés.', correct: false, explanation: 'Les feux de recul informent mais ne donnent aucune priorité.' },
                                { text: 'Accélérer pour terminer avant son passage.', correct: false, explanation: 'Accélérer augmente le risque et réduit le temps de réaction.' }
                            ]
                        }
                    }
                }
            }
        }
    });
});

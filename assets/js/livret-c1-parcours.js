(function (root, factory) {
    const attach = factory();
    if (typeof module === 'object' && module.exports) module.exports = attach;
    else if (root.BRETEUIL_C1_CONTENT) attach(root.BRETEUIL_C1_CONTENT, root.BRETEUIL_DRIVING_VIDEOS || {}, root.BRETEUIL_DRIVING_LIVE_VIDEOS || {});
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const extra = {
        c1_3: [
            ['Position des mains', 'Comment tenir le volant en ligne droite ?', ['Avec les deux mains, de part et d’autre, les bras souples', 'Avec une seule main posée en haut', 'En serrant la jante de toutes mes forces'], 0, 'Les deux mains réparties de part et d’autre du volant permettent des corrections progressives et une prise stable.'],
            ['Regard', 'Pour suivre une courbe, où orienter le regard ?', ['Sur le capot', 'Vers la portion de voie à atteindre', 'Sur l’obstacle extérieur'], 1, 'Le regard prépare la trajectoire. Il reste mobile et se porte vers la portion de voie à atteindre.'],
            ['Braquage', 'Un virage serré à faible allure demande davantage de braquage. Que faire ?', ['Lâcher complètement le volant', 'Le saisir durablement par l’intérieur', 'Déplacer les mains avec la technique apprise avec le moniteur'], 2, 'La reprise des mains permet de tourner davantage tout en gardant une prise disponible sur le volant.'],
            ['Retour du volant', 'À la sortie du virage, comment accompagner le volant ?', ['Guider progressivement son retour', 'Le laisser tourner librement', 'Le bloquer dans la position braquée'], 0, 'Le retour du volant se guide pour retrouver la trajectoire voulue sans mouvement brutal ni perte de contrôle.'],
            ['Anticipation', 'Quand adapter l’allure à une courbe ?', ['Seulement après la courbe', 'Avant d’y entrer, selon la situation', 'Uniquement quand les pneus font du bruit'], 1, 'Préparer l’allure avant la courbe permet de doser la direction et de conserver une trajectoire dans sa voie.'],
            ['Correction', 'La voiture dérive légèrement. Quel geste convient ?', ['Un grand coup de volant', 'Fermer les yeux un instant', 'Une petite correction progressive en regardant la trajectoire'], 2, 'Un regard utile et une correction dosée favorisent la stabilité. Les gestes brusques peuvent amplifier la dérive.'],
            ['Installation', 'Quel réglage aide à tourner sans tendre les bras ?', ['Un siège et un volant réglés avec les bras légèrement fléchis', 'Un dossier très couché', 'Un siège le plus éloigné possible'], 0, 'Une installation adaptée permet de garder les épaules en appui et de diriger avec des bras légèrement fléchis.']
        ],
        c1_4: [
            ['Départ', 'Avant de mettre la voiture en mouvement, que vérifier ?', ['Uniquement le compteur', 'L’environnement et les contrôles utiles au départ', 'Seulement le niveau sonore du moteur'], 1, 'La mise en mouvement se prépare par l’observation de l’environnement, les contrôles utiles et la signalisation adaptée.'],
            ['Embrayage', 'En boîte manuelle, comment franchir le point de patinage au départ ?', ['Relâcher la pédale d’un coup', 'Garder toujours la pédale au fond', 'Relâcher progressivement en dosant l’accélération'], 2, 'Le passage progressif au point de patinage transmet l’effort aux roues et aide à démarrer sans à-coup.'],
            ['Calage', 'Le moteur cale. Quelle première priorité ?', ['Immobiliser et sécuriser la voiture', 'Redémarrer sans regarder', 'Accélérer à fond immédiatement'], 0, 'Après un calage, on assure d’abord l’immobilisation, puis on prépare le redémarrage et on actualise les contrôles.'],
            ['Côte', 'La voiture risque de reculer pendant le départ en côte. Que faire ?', ['Accélérer sans retenir la voiture', 'Maintenir l’immobilisation et appliquer la méthode apprise avec le moniteur', 'Laisser reculer pour prendre de l’élan'], 1, 'Le départ en côte exige de maintenir la voiture jusqu’à ce que la motricité permette d’avancer sans recul.'],
            ['Frein de stationnement', 'Au départ en côte avec frein de stationnement, quand le libérer ?', ['Dès que le moteur tourne', 'Avant d’engager le premier rapport', 'Quand la voiture est prête à avancer avec une motricité suffisante'], 2, 'Le frein de stationnement maintient la voiture pendant la préparation. Sa libération se coordonne avec la motricité.'],
            ['Boîte automatique', 'Avant de sélectionner D à l’arrêt, quel geste convient ?', ['Maintenir le frein avec le pied droit', 'Appuyer sur les deux pédales', 'Accélérer fortement'], 0, 'Le frein maintient la voiture pendant la sélection. Le départ se fait ensuite avec les contrôles et un dosage progressif.'],
            ['Immobilisation', 'La voiture est arrêtée. Que faire avant de relâcher les commandes et sortir ?', ['Ouvrir immédiatement', 'Assurer son immobilisation avec les commandes adaptées', 'Se fier seulement à la pente'], 1, 'L’arrêt doit être sécurisé avant la sortie. Le frein de stationnement et les commandes adaptées empêchent un mouvement involontaire.']
        ],
        c1_5: [
            ['Pied droit', 'Quel pied utilise normalement le frein et l’accélérateur ?', ['Un pied sur chaque pédale', 'Le pied droit pour les deux', 'Le pied gauche pour accélérer'], 1, 'Le pied droit passe de l’accélérateur au frein. Cette organisation permet de doser les commandes sans les actionner ensemble.'],
            ['Accélération', 'Comment augmenter l’allure sans à-coup ?', ['En écrasant la pédale', 'En donnant des coups rapides', 'En augmentant progressivement la pression'], 2, 'Une pression progressive aide à ajuster la vitesse à la situation et à conserver le confort et la maîtrise.'],
            ['Anticipation', 'Un ralentissement est visible devant moi. Que faire ?', ['Relâcher l’accélérateur puis adapter le freinage', 'Continuer à accélérer', 'Attendre d’être tout près'], 0, 'L’anticipation permet de lever le pied tôt et de doser le freinage selon la distance et la situation.'],
            ['Adhérence', 'La chaussée est glissante. Comment agir sur les pédales ?', ['Avec des gestes plus brusques', 'Avec davantage de progressivité et une allure adaptée', 'En accélérant à fond'], 1, 'Une adhérence réduite demande de limiter les sollicitations brusques et d’adapter l’allure à la situation.'],
            ['Fin d’arrêt', 'Pour un arrêt prévu et confortable, comment ajuster le frein ?', ['Relâcher totalement bien avant l’arrêt', 'Appuyer toujours plus fort sans ajuster', 'Doser la pression jusqu’à l’immobilisation'], 2, 'Quand la situation le permet, l’ajustement de la pression en fin de freinage limite l’à-coup sans perdre l’immobilisation.'],
            ['Environnement', 'Sur quoi baser le dosage de l’accélérateur ?', ['La visibilité, l’adhérence, la circulation et l’allure', 'Uniquement le bruit du moteur', 'Uniquement la vitesse de la voiture derrière'], 0, 'Le dosage dépend de l’ensemble de la situation. Le conducteur conserve une allure compatible avec ce qu’il peut observer.'],
            ['Pédales', 'Un objet glisse près des pédales. Que faire ?', ['Le ramasser en roulant', 'S’arrêter en sécurité avant de le retirer', 'Le repousser au hasard avec le pied'], 1, 'La zone des pédales doit rester dégagée. On sécurise l’arrêt avant d’intervenir sur un objet qui gêne les commandes.']
        ],
        c1_9: [
            ['Préparation', 'Avant une marche arrière, quelle observation effectuer ?', ['Observer seulement la caméra', 'Vérifier l’ensemble de la zone autour du véhicule', 'Regarder seulement devant'], 1, 'Le contrôle initial porte sur toute la zone de manœuvre, y compris les obstacles bas et les usagers susceptibles de s’approcher.'],
            ['Allure', 'À quelle allure effectuer une marche arrière ?', ['Assez vite pour finir tôt', 'À l’allure du véhicule derrière', 'Très lentement, en pouvant s’arrêter immédiatement'], 2, 'Une allure très faible laisse le temps d’observer et permet d’interrompre la manœuvre dès que la situation change.'],
            ['Caméra', 'La caméra de recul remplace-t-elle les contrôles directs ?', ['Non, elle complète l’observation', 'Oui, elle voit toujours tout', 'Oui, si le son est activé'], 0, 'Les aides au stationnement ont un champ et des limites. Elles ne remplacent pas l’observation directe de l’environnement.'],
            ['Direction', 'En reculant, vers où se déplace l’arrière lorsque je braque à droite ?', ['Vers la gauche', 'Vers la droite', 'Il reste toujours en ligne droite'], 1, 'L’arrière s’oriente vers le côté du braquage. Il faut aussi surveiller l’avant, qui se déporte de l’autre côté.'],
            ['Doute', 'Je ne vois plus une zone utile à ma marche arrière. Que faire ?', ['Continuer au bruit des capteurs', 'Accélérer pour finir', 'M’arrêter et retrouver une observation suffisante'], 2, 'Une visibilité insuffisante impose d’interrompre la manœuvre. On reprend seulement lorsque la zone peut être contrôlée.'],
            ['Changement de sens', 'Pendant un demi-tour, quand passer de la marche avant à la marche arrière ?', ['Après l’arrêt complet et de nouveaux contrôles', 'Pendant que la voiture avance encore', 'Avant de freiner'], 0, 'Chaque changement de sens se prépare à l’arrêt complet, avec une sélection adaptée et une nouvelle observation.'],
            ['Choix du lieu', 'Comment choisir un emplacement pour faire demi-tour ?', ['Uniquement selon la distance à parcourir', 'Selon l’autorisation, la visibilité et l’espace disponible', 'Au premier endroit, même sans visibilité'], 1, 'Le lieu doit permettre une manœuvre autorisée avec assez de visibilité et d’espace, sans forcer le passage des autres usagers.']
        ],
        c1_6: [
            ['Rôle des rapports', 'Pourquoi changer de rapport ?', ['Pour adapter l’effort du moteur à l’allure et à la situation', 'Pour remplacer le frein', 'Pour éviter de regarder la route'], 0, 'La boîte de vitesses adapte l’effort transmis aux roues. Le choix dépend de l’allure, du relief et de la demande d’accélération.'],
            ['Départ', 'Quel rapport sert habituellement à démarrer en boîte manuelle ?', ['Le dernier rapport', 'La première', 'La marche arrière dans tous les cas'], 1, 'La première fournit l’effort adapté au démarrage habituel vers l’avant. La sélection se prépare avant de bouger.'],
            ['Changement', 'Pour changer de rapport en boîte manuelle, comment utiliser l’embrayage ?', ['Ne pas le toucher', 'Le relâcher avant de déplacer le levier', 'L’enfoncer, sélectionner le rapport puis le relâcher progressivement'], 2, 'Le débrayage permet la sélection du rapport. Le relâchement progressif accompagne la reprise de transmission.'],
            ['Rétrogradage', 'Avant d’engager un rapport plus court, que vérifier ?', ['Que l’allure est compatible avec ce rapport', 'Que le moteur atteindra toujours son régime maximal', 'Que je peux lâcher le volant'], 0, 'Un rapport trop court pour l’allure peut provoquer un surrégime et un à-coup. On adapte la vitesse avant la sélection.'],
            ['Descente', 'Pourquoi éviter de descendre au point mort ?', ['Pour faire davantage de bruit', 'Pour conserver l’effet de retenue du moteur et un rapport adapté', 'Pour ne jamais utiliser le frein'], 1, 'Un rapport engagé et adapté permet de conserver le frein moteur. Cela ne dispense pas d’ajuster l’allure avec le frein.'],
            ['Apprentissage', 'Comment apprendre la grille des vitesses ?', ['En la regardant longuement en circulation', 'En essayant la marche arrière en avançant', 'À l’arrêt, avec le moniteur'], 2, 'La grille s’apprend à l’arrêt afin de libérer ensuite le regard pour l’environnement et la trajectoire.'],
            ['Après sélection', 'Une fois le changement de rapport terminé, où replacer la main ?', ['Sur le volant', 'En permanence sur le levier', 'Sur le téléphone'], 0, 'La main revient au volant après la sélection pour retrouver une prise stable et rester disponible pour la direction.']
        ]
    };
    return function attach(registry, animations = {}, liveVideos = {}) {
        const filmed = {
            c1_1: [['commandes', 'Les commandes du poste de conduite'], ['commandes-complement', 'Les commandes : complément']],
            c1_2: [['installation', 'S’installer au poste de conduite']],
            c1_3: [['volant-regard', 'Tenir le volant et diriger son regard']],
            c1_4: [['demarrage-manuel', 'Démarrer en boîte manuelle'], ['arret-manuel', 'S’arrêter en boîte manuelle']],
            c1_5: [['accelerateur', 'Utiliser et doser l’accélérateur']]
        };
        const bilan = registry.themes.c1_9.quizzes['bilan-c1'];
        for (const theme of Object.values(registry.themes)) {
            if (!theme.id.startsWith('c1_')) continue;
            theme.videos = (filmed[theme.id] || []).map(([name, title]) => ({ title, src: `assets/videos/competence-1/breteuil-${name}.mp4`, kind: 'Leçon vidéo' }));
            const live = liveVideos[theme.id];
            if (live?.src && !theme.videos.some(video => video.src === live.src)) theme.videos.push({ ...live, kind: live.kind || 'Leçon vidéo' });
            const animation = animations[theme.id];
            if (animation?.src) theme.videos.push({ ...animation, kind: 'Animation pédagogique' });
            if (theme.quizId) continue;
            const number = Number(theme.id.split('_')[1]);
            let questions = Object.values(theme.quizzes).flat();
            if (extra[theme.id] || theme.id === 'c1_9') questions = bilan.filter(q => q.topic.startsWith(`Thème ${number} ·`));
            if (extra[theme.id]) questions = [...questions, ...extra[theme.id].map((q, i) => ({ id: `${theme.id}-q${i}`, topic: q[0], text: q[1], options: q[2], answer: q[3], explanation: q[4] }))];
            theme.quizId = `${theme.id}-validation`;
            theme.quizVersion = 1;
            theme.quizzes[theme.quizId] = questions.map(q => ({ ...q }));
            if (theme.id === 'c1_8') {
                const course = (id, title, steps) => ({ id, title, short: title, type: 'course', format: 'Cours en images', time: '4 min', intro: 'Observer, avertir et décider avant de bouger.', steps: steps.map(([title, text]) => ({ title, text, image: 'assets/images/livret-c1/controle-direct.jpg', alt: 'Contrôle direct de l’environnement depuis le poste de conduite' })), takeaway: 'Actualise les contrôles utiles juste avant ton action.', trap: 'Le clignotant informe, mais ne donne jamais la priorité.', practice: 'À l’arrêt, explique au moniteur les contrôles correspondant à la manœuvre envisagée.' });
                theme.activities.push(course('observer-signaler', 'Effectuer ses contrôles et avertir', [
                    ['Garder un regard mobile', 'Alterne le regard entre la route au loin, les indices proches, les rétroviseurs et les côtés. Après un contrôle latéral bref, reviens à la trajectoire.'],
                    ['Contrôler avant d’agir', 'Avant un déplacement latéral, observe les rétroviseurs utiles puis contrôle directement l’angle mort. Pour un ralentissement prévu, prends aussi l’information derrière ; un danger immédiat impose de freiner sans retarder la réaction.'],
                    ['Annoncer et vérifier encore', 'Signale ton intention assez tôt sans tromper les autres. Le clignotant ne donne pas la priorité. Vérifie que la situation permet toujours l’action au moment de la réaliser.']
                ]), course('sortir-stationnement', 'Sortir d’un stationnement', [
                    ['Préparer la sortie', 'Vérifie l’espace autour de la voiture et repère les usagers qui peuvent approcher. Prépare les commandes et la trajectoire en restant immobilisé.'],
                    ['Observer et signaler', 'Contrôle les rétroviseurs et directement l’angle mort du côté de la sortie. Signale ton intention. Un cycliste peut être présent sans être visible dans le miroir.'],
                    ['Choisir le bon moment', 'Laisse passer les usagers auxquels tu dois céder le passage. Si tu as attendu, actualise les contrôles avant de démarrer. Un geste d’un autre conducteur ne remplace pas ta propre vérification.']
                ]));
            }
            theme.courses = theme.activities.filter(a => !theme.quizzes[a.id]);
            theme.activities.push({ id: theme.quizId, type: 'quiz', title: `Quiz : ${theme.short}`, short: 'Quiz du thème', format: `${questions.length} questions`, time: `${Math.ceil(questions.length / 2)} min`, intro: 'Toutes les réponses justes valident les acquis du thème. Tu peux corriger tes erreurs et réessayer.' });
        }
        return registry;
    };
});

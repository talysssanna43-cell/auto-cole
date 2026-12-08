(function(root){
  const sessions = [
  {
    "id": 1,
    "title": "Documents et installation",
    "icon": "fas fa-id-card",
    "color": "#247F9D",
    "description": "Documents, installation et protection des passagers.",
    "questions": [
      {
        "q": "Lors d’un contrôle en France, quels documents faut-il présenter pour une voiture immatriculée ?",
        "choices": [
          "Le permis de conduire valide et le certificat d’immatriculation",
          "Le permis et le carnet d’entretien",
          "La carte d’identité et la facture du véhicule",
          "Le constat amiable et le mémo d’assurance"
        ],
        "correct": 0,
        "explanation": "Présentez un permis valide et la carte grise. La preuve du contrôle technique est aussi vérifiable sur la carte grise. Pour une voiture immatriculée, les forces de l’ordre consultent le fichier des véhicules assurés.",
        "id": "s1-q01",
        "visual": "documents",
        "img": "assets/images/questions-permis-generated/s1-q01.webp",
        "alt": "Permis de conduire et certificat d’immatriculation fictifs posés sur un siège, avec une clé.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Service Public : documents du véhicule",
          "url": "https://www.service-public.gouv.fr/particuliers/vosdroits/F2794"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q01-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q01-correction.mp3"
        }
      },
      {
        "q": "En cas de panne ou d'accident, quel accessoire de sécurité est obligatoire en plus du gilet haute visibilité ?",
        "choices": [
          "Un extincteur",
          "Le triangle de présignalisation",
          "Une trousse de secours",
          "Des fusées éclairantes"
        ],
        "correct": 1,
        "explanation": "Le triangle et le gilet doivent être à bord. Le triangle signale le véhicule lorsqu’il constitue un danger, à au moins trente mètres, mais seulement si sa mise en place ne vous expose pas.",
        "id": "s1-q02",
        "visual": "triangle",
        "img": "assets/images/questions-permis-generated/s1-q02.webp",
        "alt": "Triangle de présignalisation déplié et gilet jaune plié, présentés seuls.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Service Public : équipements obligatoires",
          "url": "https://www.service-public.gouv.fr/particuliers/vosdroits/F19459"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q02-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q02-correction.mp3"
        }
      },
      {
        "q": "À partir de quel taux d’alcool dans le sang un conducteur en période probatoire est-il en infraction ?",
        "choices": [
          "0,50 g/L",
          "0,20 g/L",
          "0,30 g/L",
          "0,80 g/L"
        ],
        "correct": 1,
        "explanation": "L’interdiction commence dès zéro virgule deux gramme par litre de sang. Le choix sûr avant de conduire est de ne pas boire : la quantité absorbée et les effets varient selon les personnes.",
        "id": "s1-q03",
        "visual": "alcohol",
        "img": "assets/images/questions-permis-generated/s1-q03.webp",
        "alt": "Éthylotest et disque A rouge sur fond blanc, avec une clé de voiture.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Service Public : alcool et permis probatoire",
          "url": "https://www.service-public.gouv.fr/particuliers/vosdroits/F36485/0"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q03-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q03-correction.mp3"
        }
      },
      {
        "q": "Après un accident, quelle règle suivre pour la déclaration à l’assureur ?",
        "choices": [
          "Attendre le devis du garage",
          "Déclarer rapidement, dans le délai prévu au contrat",
          "Attendre l’accord de l’autre conducteur",
          "Attendre le prochain jour de conduite"
        ],
        "correct": 1,
        "explanation": "Déclarez rapidement le sinistre et respectez votre contrat. Son délai ne peut pas être inférieur à cinq jours ouvrés. Gardez un exemplaire lisible du constat et les éléments utiles.",
        "id": "s1-q04",
        "visual": "report",
        "img": "assets/images/questions-permis-generated/s1-q04.webp",
        "alt": "Exemple fictif de constat amiable avec deux colonnes, des cases de circonstances et un croquis.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Service Public : constat amiable",
          "url": "https://www.service-public.gouv.fr/particuliers/vosdroits/F2149"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q04-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q04-correction.mp3"
        }
      },
      {
        "q": "Quels sont deux avantages d’un volant bien réglé ?",
        "choices": [
          "Pour aller plus vite et moins consommer",
          "Pour le confort de conduite et l'accessibilité aux commandes",
          "Pour éviter les radars et mieux se garer",
          "Pour protéger le moteur et les pneus"
        ],
        "correct": 1,
        "explanation": "Un bon réglage du volant assure le confort de conduite, l'accessibilité aux commandes, la visibilité du tableau de bord et l'efficacité des airbags.",
        "id": "s1-q05",
        "visual": "steering",
        "img": "assets/images/questions-permis-real/s1-q05.webp",
        "alt": "Réglage du volant dans le véhicule de l’auto-école à l’arrêt.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q05-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q05-correction.mp3"
        }
      },
      {
        "q": "Dans quelle situation doit-on désactiver l'airbag passager avant ?",
        "choices": [
          "Quand le passager est très grand",
          "Lors du transport d'un enfant à l'avant dans un siège dos à la route",
          "Quand on roule sur autoroute",
          "Jamais, il ne faut pas le désactiver"
        ],
        "correct": 1,
        "explanation": "L'airbag passager doit être désactivé lorsqu'un enfant est installé à l'avant dans un siège dos à la route, car le déclenchement pourrait être fatal.",
        "id": "s1-q06",
        "visual": "child-seat",
        "img": "assets/images/questions-permis-generated/s1-q06.webp",
        "alt": "Coque pour nourrisson avec harnais intégré, présentée seule et non installée dans un véhicule.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q06-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q06-correction.mp3"
        }
      },
      {
        "q": "En règle générale, à partir de quel âge un enfant peut-il être installé sur le siège passager avant ?",
        "choices": [
          "8 ans",
          "10 ans",
          "12 ans",
          "6 ans"
        ],
        "correct": 1,
        "explanation": "En règle générale, un enfant peut voyager à l’avant à partir de dix ans. Avant cet âge, il voyage à l’arrière dans un dispositif adapté, sauf exceptions légales. Le dos à la route à l’avant impose de désactiver l’airbag.",
        "id": "s1-q07",
        "visual": "child-front",
        "img": "assets/images/questions-permis-generated/s1-q07.webp",
        "alt": "Rehausseur avec dossier et protections latérales, présenté seul.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Service Public : ceinture et siège enfant",
          "url": "https://www.service-public.gouv.fr/particuliers/vosdroits/F628"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q07-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q07-correction.mp3"
        }
      },
      {
        "q": "Quelle est l'utilité de l'appui-tête ?",
        "choices": [
          "Améliorer le confort uniquement",
          "Retenir le mouvement de la tête en cas de choc et limiter les blessures",
          "Maintenir la tête droite pour ne pas s'endormir",
          "Protéger du soleil"
        ],
        "correct": 1,
        "explanation": "L'appui-tête retient le mouvement de la tête en cas de choc arrière, limitant ainsi les blessures cervicales (coup du lapin).",
        "id": "s1-q08",
        "visual": "headrest",
        "img": "assets/images/questions-permis-real/s1-q08.webp",
        "alt": "Réglage de l’appui-tête, photographié dans le véhicule de l’auto-école.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q08-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q08-correction.mp3"
        }
      },
      {
        "q": "Peut-on fixer tout type de siège enfant sur des attaches Isofix ?",
        "choices": [
          "Oui, tous sont compatibles",
          "Non, uniquement ceux compatibles avec ce système d'attache",
          "Oui, mais seulement à l'arrière",
          "Non, Isofix n'existe plus"
        ],
        "correct": 1,
        "explanation": "Seuls les sièges enfants compatibles avec le système Isofix peuvent y être fixés. Vérifiez la compatibilité lors de l'achat.",
        "id": "s1-q09",
        "visual": "isofix",
        "img": "assets/images/questions-permis-generated/s1-q09.webp",
        "alt": "Gros plan des ancrages Isofix et d’un connecteur de siège enfant.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q09-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q09-correction.mp3"
        }
      },
      {
        "q": "Quelle précaution prendre pour que les enfants à l'arrière ne puissent pas ouvrir leur portière ?",
        "choices": [
          "Fermer les vitres",
          "Actionner la sécurité enfant sur les deux portières arrière",
          "Verrouiller centralement",
          "Attacher avec deux ceintures"
        ],
        "correct": 1,
        "explanation": "La sécurité enfant, située sur la tranche des portières arrière, empêche l'ouverture depuis l'intérieur du véhicule.",
        "id": "s1-q10",
        "visual": "child-lock",
        "img": "assets/images/questions-permis-generated/s1-q10.webp",
        "alt": "Sélecteur de sécurité enfant sur la tranche d’une portière arrière ouverte.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q10-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q10-correction.mp3"
        }
      },
      {
        "q": "Depuis avril 2024, comment l’assurance d’une voiture immatriculée est-elle généralement vérifiée en France ?",
        "choices": [
          "Avec la vignette verte obligatoire sur le pare-brise",
          "En consultant le fichier des véhicules assurés",
          "Avec la facture d’achat de la voiture",
          "Avec le carnet d’entretien"
        ],
        "correct": 1,
        "explanation": "La carte verte et sa vignette ne sont plus obligatoires pour les véhicules immatriculés concernés. L’assurance reste obligatoire. Les forces de l’ordre vérifient le fichier des véhicules assurés à partir de l’immatriculation.",
        "id": "s1-q11",
        "visual": "insurance",
        "img": "assets/images/questions-permis-generated/s1-q11.webp",
        "alt": "Écran illustratif du fichier des véhicules assurés et certificat d’immatriculation fictif.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Service Public : preuve d’assurance",
          "url": "https://www.service-public.gouv.fr/particuliers/vosdroits/F1362"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q11-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q11-correction.mp3"
        }
      },
      {
        "q": "Quel est l'intérêt de la position nuit du rétroviseur intérieur ?",
        "choices": [
          "Mieux voir la route la nuit",
          "Ne pas être ébloui par les feux du véhicule qui suit",
          "Élargir le champ de vision",
          "Voir les panneaux plus facilement"
        ],
        "correct": 1,
        "explanation": "La position nuit atténue la réflexion des phares du véhicule qui vous suit, évitant ainsi l'éblouissement.",
        "id": "s1-q12",
        "visual": "mirror",
        "img": "assets/images/questions-permis-real/s1-q12.webp",
        "alt": "Rétroviseur intérieur réel et sa languette de position jour-nuit.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q12-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q12-correction.mp3"
        }
      },
      {
        "q": "Que signifie le voyant de ceinture de sécurité qui s'allume ?",
        "choices": [
          "La ceinture est usée",
          "Le conducteur ou un passager n'a pas bouclé sa ceinture",
          "L'airbag est désactivé",
          "Le siège est mal réglé"
        ],
        "correct": 1,
        "explanation": "Le voyant de ceinture s'allume, accompagné d'un signal sonore, lorsque le conducteur ou un passager n'a pas attaché sa ceinture.",
        "id": "s1-q13",
        "visual": "seatbelt",
        "img": "assets/images/questions-permis-real/s1-q13.webp",
        "alt": "Tableau de bord réel : le témoin de ceinture rouge est allumé au-dessus de l’afficheur central.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q13-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q13-correction.mp3"
        }
      },
      {
        "q": "En roulant, quel est le risque d'une mauvaise fermeture du capot ?",
        "choices": [
          "Le moteur surchauffe",
          "Un risque d'ouverture pouvant provoquer un accident",
          "La batterie se décharge",
          "Le liquide de refroidissement fuit"
        ],
        "correct": 1,
        "explanation": "Un capot mal fermé peut s'ouvrir brusquement en roulant, bloquant totalement la visibilité et provoquant un accident grave.",
        "id": "s1-q14",
        "visual": "hood",
        "img": "assets/images/questions-permis-generated/s1-q14.webp",
        "alt": "C3 portant le covering Breteuil de référence, immobilisée avec le capot légèrement entrouvert.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s1-q14-question.mp3",
          "correction": "assets/audio/questions-permis/s1-q14-correction.mp3"
        }
      }
    ]
  },
  {
    "id": 2,
    "title": "Voyants et vigilance",
    "icon": "fas fa-tachometer-alt",
    "color": "#D94757",
    "description": "Reconnaître les alertes et choisir la bonne réaction.",
    "questions": [
      {
        "q": "Quelles précautions prendre lors du remplissage du réservoir de carburant ?",
        "choices": [
          "Laisser le moteur tourner",
          "Arrêter le moteur, ne pas fumer, ne pas téléphoner",
          "Remplir à ras bord",
          "Garder les phares allumés"
        ],
        "correct": 1,
        "explanation": "Coupez le moteur, ne fumez pas et éloignez toute flamme. Respectez les consignes de la station et évitez les distractions pendant le remplissage.",
        "id": "s2-q01",
        "visual": "fuel",
        "img": "assets/images/questions-permis-generated/s2-q01.webp",
        "alt": "Remplissage du réservoir d’une C3 avec le covering Breteuil de référence, à la station-service.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q01-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q01-correction.mp3"
        }
      },
      {
        "q": "Quelle peut être la conséquence d'une panne de dégivrage de la lunette arrière ?",
        "choices": [
          "Une panne de chauffage",
          "Une insuffisance ou une absence de visibilité vers l'arrière",
          "Un dysfonctionnement des essuie-glaces",
          "Une surconsommation"
        ],
        "correct": 1,
        "explanation": "Sans dégivrage, la lunette arrière reste embuée ou givrée, réduisant fortement la visibilité vers l'arrière.",
        "id": "s2-q02",
        "visual": "rear-window",
        "img": "assets/images/questions-permis-real/s2-q02.webp",
        "alt": "Console réelle avec les commandes de désembuage et de dégivrage de la lunette arrière.",
        "imageOrigin": "owner-media",
        "width": 981,
        "height": 742,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q02-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q02-correction.mp3"
        }
      },
      {
        "q": "Quelles sont les conditions pour contrôler ou compléter le niveau d'huile ?",
        "choices": [
          "Sur une pente, juste après l’arrêt",
          "Sur sol plat, moteur arrêté et huile redescendue selon la notice",
          "Moteur en marche au ralenti",
          "Dès que le voyant rouge s’allume, en continuant à rouler"
        ],
        "correct": 1,
        "explanation": "Placez la voiture sur sol plat, coupez le moteur et respectez le délai de la notice pour que l’huile redescende. Une mesure immédiate après l’arrêt peut être trompeuse.",
        "id": "s2-q03",
        "visual": "oil-level",
        "img": "assets/images/questions-permis-real/s2-q03.webp",
        "alt": "Gros plan réel sur l’extrémité graduée de la jauge d’huile.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q03-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q03-correction.mp3"
        }
      },
      {
        "q": "Qu'est-ce qui peut provoquer la décharge de la batterie, moteur éteint ?",
        "choices": [
          "Le frein à main serré",
          "Les feux ou accessoires électriques en fonctionnement",
          "Les pneus sous-gonflés",
          "Le liquide de refroidissement"
        ],
        "correct": 1,
        "explanation": "Les feux, la radio ou tout accessoire électrique laissé en fonctionnement moteur éteint consomment et déchargent la batterie.",
        "id": "s2-q04",
        "visual": "battery",
        "img": "assets/images/questions-permis-generated/s2-q04.webp",
        "alt": "Batterie dans un compartiment moteur, avec un projecteur allumé à proximité.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q04-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q04-correction.mp3"
        }
      },
      {
        "q": "Le voyant de défaut de freinage représenté reste allumé après le démarrage. Que faire ?",
        "choices": [
          "L’ignorer si la voiture avance",
          "Continuer jusqu’au prochain entretien",
          "S’arrêter en sécurité et faire contrôler le système",
          "Ajouter du lave-glace"
        ],
        "correct": 2,
        "explanation": "Un défaut de freinage rouge impose de s’arrêter en sécurité. Vérifiez les indications de la notice et demandez une assistance. Ne reprenez pas la route avec un défaut de freinage non résolu.",
        "id": "s2-q05",
        "visual": "brake-warning",
        "img": "assets/images/questions-permis-real/s2-q08.webp",
        "alt": "Tableau de bord réel : le témoin rouge de freinage se trouve en bas du cadran droit, au-dessus du témoin de batterie.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q05-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q05-correction.mp3"
        }
      },
      {
        "q": "Quel est le risque de circuler avec un frein de parking mal desserré ?",
        "choices": [
          "Aucun risque",
          "Une dégradation du système de freinage",
          "Une panne de direction",
          "Un problème de climatisation"
        ],
        "correct": 1,
        "explanation": "Rouler avec le frein de parking serré provoque surchauffe et usure prématurée des freins, réduisant leur efficacité.",
        "id": "s2-q06",
        "visual": "parking-brake",
        "img": "assets/images/questions-permis-real/s2-q06.webp",
        "alt": "Le conducteur actionne le frein à main entre les deux sièges avant.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q06-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q06-correction.mp3"
        }
      },
      {
        "q": "Quelle est la conséquence d'une température trop élevée du liquide de refroidissement ?",
        "choices": [
          "Les vitres se couvrent de buée",
          "Une surchauffe ou une casse moteur",
          "Les freins sont plus efficaces",
          "La batterie se charge plus vite"
        ],
        "correct": 1,
        "explanation": "Un liquide surchauffé ne refroidit plus le moteur correctement, ce qui peut entraîner une surchauffe ou une casse du moteur.",
        "id": "s2-q07",
        "visual": "temperature",
        "img": "assets/images/questions-permis-real/s4-q03.webp",
        "alt": "Vase d’expansion réel et son bouchon portant l’avertissement de chaleur.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q07-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q07-correction.mp3"
        }
      },
      {
        "q": "Un voyant orange et un voyant rouge signalent-ils toujours la même urgence ?",
        "choices": [
          "Oui, leur couleur est décorative",
          "Non : il faut identifier le symbole et suivre la notice",
          "Oui, ils imposent tous un arrêt moteur immédiat",
          "Seuls les voyants bleus indiquent une anomalie"
        ],
        "correct": 1,
        "explanation": "La couleur aide à évaluer la situation, mais le symbole reste essentiel. Un voyant rouge de pression d’huile ou de freinage est critique ; un rappel de ceinture ou de frein de parking n’a pas la même signification.",
        "id": "s2-q08",
        "visual": "warning-colors",
        "img": "assets/images/questions-permis-real/s2-q08.webp",
        "alt": "Autotest du tableau de bord au contact, avec plusieurs témoins rouges et orange.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q08-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q08-correction.mp3"
        }
      },
      {
        "q": "Quel est le risque de maintenir les feux de route lors d'un croisement ?",
        "choices": [
          "Aucun risque",
          "Risque d'éblouissement des autres usagers",
          "Risque de panne de batterie",
          "Risque de surchauffe des phares"
        ],
        "correct": 1,
        "explanation": "Les feux de route éblouissent les conducteurs en face, pouvant provoquer un accident. Il faut passer en feux de croisement.",
        "id": "s2-q09",
        "visual": "high-beam",
        "img": "assets/images/questions-permis-generated/s2-q09.webp",
        "alt": "C3 au covering Breteuil de référence, avec ses projecteurs allumés de nuit.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q09-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q09-correction.mp3"
        }
      },
      {
        "q": "À quelle fréquence est-il préconisé de vérifier la pression des pneus ?",
        "choices": [
          "Tous les 6 mois",
          "Une fois par mois",
          "Une fois par an",
          "Seulement avant un long trajet"
        ],
        "correct": 1,
        "explanation": "Vérifiez la pression une fois par mois et avant chaque long trajet, à froid de préférence.",
        "id": "s2-q10",
        "visual": "tire",
        "img": "assets/images/questions-permis-generated/s2-q10.webp",
        "alt": "Contrôle d’un pneu avec un manomètre relié à la valve.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q10-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q10-correction.mp3"
        }
      },
      {
        "q": "Peut-on utiliser le feu de brouillard arrière par forte pluie ?",
        "choices": [
          "Oui, toujours",
          "Non",
          "Oui, sur autoroute seulement",
          "Oui, si visibilité réduite"
        ],
        "correct": 1,
        "explanation": "Le feu de brouillard arrière ne s'utilise qu'en cas de brouillard ou de neige, jamais par forte pluie car il éblouit les conducteurs suivants.",
        "id": "s2-q11",
        "visual": "rain-rear-fog",
        "img": "assets/images/questions-permis-generated/s5-q05.webp",
        "alt": "Gros plan d’un bloc arrière avec la chambre centrale inférieure de l’antibrouillard allumée en rouge.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Code de la route : feux de brouillard",
          "url": "https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000006842263"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q11-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q11-correction.mp3"
        }
      },
      {
        "q": "Pourquoi doit-on régler la hauteur des feux ?",
        "choices": [
          "Pour mieux éclairer la route",
          "Pour ne pas éblouir les autres usagers",
          "Pour économiser la batterie",
          "Pour éviter les PV"
        ],
        "correct": 1,
        "explanation": "Le réglage de hauteur des feux évite d'éblouir les conducteurs en face tout en gardant un éclairage suffisant de la route.",
        "id": "s2-q12",
        "visual": "light-level",
        "img": "assets/images/questions-permis-real/s2-q12.webp",
        "alt": "Molette de réglage de la hauteur des projecteurs, à gauche des autres commandes.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q12-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q12-correction.mp3"
        }
      },
      {
        "q": "Moteur tournant, que signifie le voyant de batterie qui reste allumé ?",
        "choices": [
          "La batterie est pleine",
          "Un défaut de charge de la batterie",
          "Le moteur est froid",
          "Les phares sont allumés"
        ],
        "correct": 1,
        "explanation": "Il indique une anomalie du circuit de charge, pas simplement une batterie vide. Gagnez un endroit sûr et suivez la notice ou l’assistance. Contact mis mais moteur arrêté, ce voyant peut être normalement allumé.",
        "id": "s2-q13",
        "visual": "battery-warning",
        "img": "assets/images/questions-permis-real/s2-q08.webp",
        "alt": "Tableau de bord réel : le pictogramme rouge de batterie est visible en bas du cadran droit.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q13-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q13-correction.mp3"
        }
      },
      {
        "q": "Moteur tournant, le voyant rouge de pression d’huile reste allumé. Que faire ?",
        "choices": [
          "Attendre la prochaine vidange",
          "S’arrêter en sécurité et couper le moteur",
          "Accélérer pour augmenter la pression",
          "Ajouter du carburant"
        ],
        "correct": 1,
        "explanation": "Une pression d’huile insuffisante peut détruire le moteur. Arrêtez-vous en sécurité, coupez-le et faites contrôler la cause. Ce voyant ne mesure pas simplement la date de la prochaine vidange.",
        "id": "s2-q14",
        "visual": "oil-warning",
        "img": "assets/images/questions-permis-real/s2-q08.webp",
        "alt": "Tableau de bord réel : le pictogramme rouge de burette d’huile est visible près de la mention STOP.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s2-q14-question.mp3",
          "correction": "assets/audio/questions-permis/s2-q14-correction.mp3"
        }
      }
    ]
  },
  {
    "id": 3,
    "title": "Commandes du véhicule",
    "icon": "fas fa-sliders-h",
    "color": "#347BBD",
    "description": "Visibilité, éclairage et aides à la conduite.",
    "questions": [
      {
        "q": "Comment détecter l'usure des essuie-glaces en circulation ?",
        "choices": [
          "Un témoin s’allume systématiquement",
          "Des traces et des zones mal essuyées persistent",
          "Le lave-glace change de couleur",
          "Le ventilateur ralentit"
        ],
        "correct": 1,
        "explanation": "Des traces persistantes ou des zones mal essuyées indiquent des balais à contrôler. Ils peuvent aussi faire du bruit. Remplacez-les si nécessaire pour conserver une bonne visibilité.",
        "id": "s3-q01",
        "visual": "wipers",
        "img": "assets/images/questions-permis-real/s3-q01.webp",
        "alt": "Commodo d’essuie-glaces réel, visible à droite du volant.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q01-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q01-correction.mp3"
        }
      },
      {
        "q": "Quels équipements associer pour désembuer efficacement le pare-brise ?",
        "choices": [
          "Klaxon et clignotants",
          "Ventilateur et commande air chaud ou climatisation",
          "Essuie-glaces et lave-glace",
          "Feux de route et feux de brouillard"
        ],
        "correct": 1,
        "explanation": "Pour désembuer : utiliser la commande de vitesse du ventilateur avec l'air chaud ou la climatisation, en dirigeant l'air vers le pare-brise.",
        "id": "s3-q02",
        "visual": "demist",
        "img": "assets/images/questions-permis-real/s3-q02.webp",
        "alt": "Commandes réelles de ventilation, climatisation et désembuage avant.",
        "imageOrigin": "owner-media",
        "width": 981,
        "height": 742,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q02-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q02-correction.mp3"
        }
      },
      {
        "q": "Dans quel cas utilise-t-on les feux de détresse ?",
        "choices": [
          "Pour stationner en double file",
          "En cas de panne, accident ou fort ralentissement",
          "Quand il pleut fort",
          "Pour remercier un conducteur"
        ],
        "correct": 1,
        "explanation": "Les feux de détresse (warnings) s'utilisent en cas de panne, accident ou fort ralentissement pour prévenir les autres usagers.",
        "id": "s3-q03",
        "visual": "hazards",
        "img": "assets/images/questions-permis-real/s3-q03.webp",
        "alt": "Bouton triangulaire rouge des feux de détresse au centre de la console.",
        "imageOrigin": "owner-media",
        "width": 981,
        "height": 742,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q03-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q03-correction.mp3"
        }
      },
      {
        "q": "Comment désactiver rapidement le régulateur de vitesse sans toucher la commande ?",
        "choices": [
          "Tourner le volant",
          "Appuyer sur la pédale de frein",
          "Actionner les essuie-glaces",
          "Allumer les feux de position"
        ],
        "correct": 1,
        "explanation": "Un appui sur le frein suspend normalement la régulation. Sur certaines boîtes manuelles, l’embrayage la suspend aussi. Vérifiez le fonctionnement exact dans la notice du véhicule.",
        "id": "s3-q04",
        "visual": "pedals",
        "img": "assets/images/questions-permis-real/s3-q04.webp",
        "alt": "Pédales de frein et d’accélérateur réelles de la voiture à boîte manuelle.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q04-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q04-correction.mp3"
        }
      },
      {
        "q": "Dans quel cas peut-on utiliser l'avertisseur sonore en agglomération ?",
        "choices": [
          "Pour saluer quelqu'un",
          "En cas de danger immédiat",
          "Pour signaler un embouteillage",
          "À tout moment"
        ],
        "correct": 1,
        "explanation": "En agglomération, le klaxon ne doit être utilisé qu'en cas de danger immédiat, jamais par convenance ou impatience.",
        "id": "s3-q05",
        "visual": "horn",
        "img": "assets/images/questions-permis-real/s3-q05.webp",
        "alt": "Volant réel : l’avertisseur sonore se commande sur sa partie centrale.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Service Public : avertissements aux autres usagers",
          "url": "https://www.service-public.gouv.fr/particuliers/vosdroits/F35345"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q05-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q05-correction.mp3"
        }
      },
      {
        "q": "Quel est le risque de maintenir le recyclage de l'air de manière prolongée ?",
        "choices": [
          "Surconsommation de carburant",
          "Apparition de buée sur les surfaces vitrées, mauvaise visibilité",
          "Panne de climatisation",
          "Aucun risque"
        ],
        "correct": 1,
        "explanation": "Le recyclage prolongé empêche le renouvellement d'air frais, provoquant de la buée sur les vitres et réduisant la visibilité.",
        "id": "s3-q06",
        "visual": "recycle",
        "img": "assets/images/questions-permis-real/s3-q06.webp",
        "alt": "Panneau de climatisation réel avec la commande de recyclage de l’air.",
        "imageOrigin": "owner-media",
        "width": 981,
        "height": 742,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q06-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q06-correction.mp3"
        }
      },
      {
        "q": "Quelle est l'utilité d'un limiteur de vitesse ?",
        "choices": [
          "Augmenter automatiquement la distance de sécurité",
          "Aider à ne pas dépasser la vitesse choisie",
          "Freiner à la place du conducteur dans tous les virages",
          "Remplacer les contrôles de vitesse du conducteur"
        ],
        "correct": 1,
        "explanation": "Le limiteur aide à ne pas dépasser la vitesse choisie. Il ne garantit pas le respect d’une limite en toute situation, notamment en descente ou en cas de dépassement volontaire prévu par le véhicule. Vous contrôlez toujours l’allure.",
        "id": "s3-q07",
        "visual": "limiter",
        "img": "assets/images/questions-permis-real/s3-q07.webp",
        "alt": "Volant réel avec les commandes des aides à la vitesse sur la branche gauche.",
        "imageOrigin": "owner-media",
        "width": 852,
        "height": 733,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q07-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q07-correction.mp3"
        }
      },
      {
        "q": "En plus de l'essuie-glace arrière, quelle commande améliore la visibilité arrière ?",
        "choices": [
          "Les feux de brouillard",
          "La commande de désembuage ou dégivrage arrière",
          "Les feux de recul",
          "Le lave-glace avant"
        ],
        "correct": 1,
        "explanation": "Le désembuage (ou dégivrage) arrière élimine la buée ou le givre sur la lunette arrière pour une meilleure visibilité.",
        "id": "s3-q08",
        "visual": "rear-window",
        "img": "assets/images/questions-permis-real/s3-q08.webp",
        "alt": "Commande de dégivrage arrière sur le panneau de climatisation réel.",
        "imageOrigin": "owner-media",
        "width": 981,
        "height": 742,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q08-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q08-correction.mp3"
        }
      },
      {
        "q": "Quelle est la différence entre le régulateur et le limiteur de vitesse ?",
        "choices": [
          "Les deux freinent toujours devant un obstacle",
          "Le régulateur vise une vitesse constante, le limiteur aide à rester sous un plafond",
          "Le limiteur choisit seul la vitesse autorisée",
          "Le régulateur ne fonctionne que dans les virages"
        ],
        "correct": 1,
        "explanation": "Le régulateur classique cherche à maintenir une vitesse choisie. Le limiteur aide à rester sous un plafond choisi. Aucun des deux ne remplace le conducteur ni, à lui seul, la surveillance des distances.",
        "id": "s3-q09",
        "visual": "cruise",
        "img": "assets/images/questions-permis-real/s3-q09.webp",
        "alt": "Poste de conduite réel et commandes des aides à la vitesse sur le volant.",
        "imageOrigin": "owner-media",
        "width": 852,
        "height": 733,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q09-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q09-correction.mp3"
        }
      },
      {
        "q": "Pourquoi diriger l'air vers le pare-brise pour le désembuer ?",
        "choices": [
          "Pour refroidir l'habitacle",
          "L'air chaud ou climatisé élimine la buée sur le pare-brise",
          "Pour nettoyer le pare-brise",
          "Pour réchauffer les passagers"
        ],
        "correct": 1,
        "explanation": "Diriger l'air (chaud ou climatisé) vers le pare-brise permet d'éliminer la condensation (buée) qui réduit la visibilité.",
        "id": "s3-q10",
        "visual": "demist",
        "img": "assets/images/questions-permis-real/s3-q10.webp",
        "alt": "Commandes réelles de ventilation et de désembuage du pare-brise.",
        "imageOrigin": "owner-media",
        "width": 981,
        "height": 742,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q10-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q10-correction.mp3"
        }
      },
      {
        "q": "Quelle est la signification d'un clignotement plus rapide que la normale ?",
        "choices": [
          "Le clignotant est activé des deux côtés",
          "Non fonctionnement de l'une des ampoules",
          "La batterie est faible",
          "Le fusible est grillé"
        ],
        "correct": 1,
        "explanation": "Un clignotement inhabituellement rapide peut signaler une lampe ou un circuit défaillant. Contrôlez le fonctionnement extérieur et faites réparer. Le diagnostic exact dépend du véhicule.",
        "id": "s3-q11",
        "visual": "indicator",
        "img": "assets/images/questions-permis-generated/s3-q11.webp",
        "alt": "Gros plan du clignotant avant orange allumé dans le bloc supérieur de la C3.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q11-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q11-correction.mp3"
        }
      },
      {
        "q": "Quels feux utiliser dans un tunnel, même éclairé ?",
        "choices": [
          "Feux de route",
          "Feux de croisement",
          "Feux de position seulement",
          "Aucun feu"
        ],
        "correct": 1,
        "explanation": "Dans un tunnel, même éclairé, il faut allumer les feux de croisement pour être vu et voir correctement.",
        "id": "s3-q12",
        "visual": "tunnel",
        "img": "assets/images/questions-permis-generated/s3-q12.webp",
        "alt": "C3 Breteuil entrant dans un tunnel sur sa voie de droite, feux de croisement allumés.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q12-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q12-correction.mp3"
        }
      },
      {
        "q": "Quand utiliser les feux de croisement ?",
        "choices": [
          "Uniquement la nuit",
          "La nuit et quand la visibilité est insuffisante (pluie, brouillard, tunnel)",
          "Seulement en agglomération",
          "Uniquement sur autoroute"
        ],
        "correct": 1,
        "explanation": "Les feux de croisement s'utilisent la nuit mais aussi de jour quand la visibilité est réduite : pluie, brouillard, neige, tunnel.",
        "id": "s3-q13",
        "visual": "dipped-beam",
        "img": "assets/images/questions-permis-generated/s3-q13.webp",
        "alt": "C3 Breteuil immobilisée au crépuscule, avec ses deux feux de croisement allumés.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q13-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q13-correction.mp3"
        }
      },
      {
        "q": "Citez un cas d'utilisation d'un appel lumineux.",
        "choices": [
          "Pour remercier un autre conducteur",
          "Pour avertir de son approche ou en cas de danger",
          "Pour signaler un radar",
          "Pour demander la priorité"
        ],
        "correct": 1,
        "explanation": "L'appel lumineux (commodo) sert à avertir de son approche, en cas de danger, ou à la place de l'avertisseur sonore la nuit.",
        "id": "s3-q14",
        "visual": "flash",
        "img": "assets/images/questions-permis-generated/s2-q09.webp",
        "alt": "C3 au covering Breteuil de référence, avec ses projecteurs allumés de nuit.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Service Public : avertissements aux autres usagers",
          "url": "https://www.service-public.gouv.fr/particuliers/vosdroits/F35345"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s3-q14-question.mp3",
          "correction": "assets/audio/questions-permis/s3-q14-correction.mp3"
        }
      }
    ]
  },
  {
    "id": 4,
    "title": "Vérifications sous le capot",
    "icon": "fas fa-car-battery",
    "color": "#946324",
    "description": "Niveaux, batterie et précautions de contrôle.",
    "questions": [
      {
        "q": "Pourquoi utiliser un liquide lave-glace spécial en hiver ?",
        "choices": [
          "Pour un meilleur nettoyage",
          "Pour éviter le gel du liquide",
          "Pour protéger les essuie-glaces",
          "Pour parfumer l'habitacle"
        ],
        "correct": 1,
        "explanation": "En hiver, un liquide classique peut geler dans le réservoir ou les canalisations. Le liquide spécial contient un antigel.",
        "id": "s4-q01",
        "visual": "washer-cold",
        "img": "assets/images/questions-permis-real/s4-q01.webp",
        "alt": "Bouchon bleu du lave-glace dans le compartiment moteur réel.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q01-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q01-correction.mp3"
        }
      },
      {
        "q": "Quelle est la conséquence d'un niveau insuffisant du liquide de frein ?",
        "choices": [
          "Les freins sont plus réactifs",
          "Perte d'efficacité du freinage",
          "Le moteur cale",
          "Les essuie-glaces ralentissent"
        ],
        "correct": 1,
        "explanation": "Un manque de liquide de frein entraîne une perte d'efficacité du freinage, ce qui est extrêmement dangereux.",
        "id": "s4-q02",
        "visual": "brake-fluid",
        "img": "assets/images/questions-permis-real/s4-q02.webp",
        "alt": "Réservoir réel de liquide de frein avec son bouchon jaune.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q02-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q02-correction.mp3"
        }
      },
      {
        "q": "Quel est le danger si l'on complète le liquide de refroidissement moteur chaud ?",
        "choices": [
          "Le liquide déborde",
          "Un risque de brûlure",
          "Le moteur cale",
          "Le liquide ne sera pas efficace"
        ],
        "correct": 1,
        "explanation": "Ouvrir le bouchon moteur chaud libère de la vapeur sous pression pouvant causer des brûlures graves.",
        "id": "s4-q03",
        "visual": "coolant-hot",
        "img": "assets/images/questions-permis-real/s4-q03.webp",
        "alt": "Vase d’expansion réel et son bouchon portant l’avertissement de chaleur.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q03-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q03-correction.mp3"
        }
      },
      {
        "q": "Quel est le principal risque d'un manque d'huile moteur ?",
        "choices": [
          "Surconsommation de carburant",
          "Risque de détérioration ou casse du moteur",
          "Le moteur fait plus de bruit",
          "Freins moins efficaces"
        ],
        "correct": 1,
        "explanation": "L'huile lubrifie les pièces mécaniques. Un manque d'huile provoque des frottements excessifs pouvant détruire le moteur.",
        "id": "s4-q04",
        "visual": "oil-engine",
        "img": "assets/images/questions-permis-real/s4-q04.webp",
        "alt": "Bouchon de remplissage d’huile et poignée de jauge dans le moteur réel.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q04-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q04-correction.mp3"
        }
      },
      {
        "q": "Comment démarrer un véhicule en panne de batterie sans le déplacer ?",
        "choices": [
          "Attendre que la batterie se recharge seule",
          "Employer un booster adapté ou une aide au démarrage conforme à la notice",
          "Multiplier les tentatives de démarrage",
          "Relier des bornes au hasard"
        ],
        "correct": 1,
        "explanation": "Utilisez du matériel compatible et les points de connexion prévus par le constructeur. La masse négative peut être déportée : ne généralisez pas un branchement entre bornes. Au moindre doute, appelez l’assistance.",
        "id": "s4-q05",
        "visual": "battery-help",
        "img": "assets/images/questions-permis-generated/s4-q05.webp",
        "alt": "Booster de démarrage et pinces séparées, non raccordées, à côté d’une batterie et d’une notice.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q05-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q05-correction.mp3"
        }
      },
      {
        "q": "Quel est le principal risque d'une absence de liquide lave-glace ?",
        "choices": [
          "Usure des essuie-glaces",
          "Une mauvaise visibilité",
          "Problème de freinage",
          "Surchauffe du moteur"
        ],
        "correct": 1,
        "explanation": "Sans liquide lave-glace, impossible de nettoyer le pare-brise en cas de projection de boue ou d'insectes, réduisant dangereusement la visibilité.",
        "id": "s4-q06",
        "visual": "washer-empty",
        "img": "assets/images/questions-permis-real/s4-q06.webp",
        "alt": "Emplacement réel du remplissage de lave-glace, repéré par son bouchon bleu.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q06-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q06-correction.mp3"
        }
      },
      {
        "q": "Quelles sont les conséquences d'une panne d'un feu de croisement ?",
        "choices": [
          "Rien de grave",
          "Mauvaise visibilité et risque d'être confondu avec un deux-roues",
          "Le moteur s'arrête",
          "Les essuie-glaces s'arrêtent"
        ],
        "correct": 1,
        "explanation": "Avec un seul phare, la visibilité est réduite et les autres usagers peuvent confondre le véhicule avec un deux-roues.",
        "id": "s4-q07",
        "visual": "one-headlight",
        "img": "assets/images/questions-permis-generated/s4-q07.webp",
        "alt": "Vue de face de la C3 Breteuil : un feu de croisement est allumé, l’autre est éteint.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q07-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q07-correction.mp3"
        }
      },
      {
        "q": "Pour un capot s'ouvrant depuis l'avant, quelle est l'utilité du dispositif de sécurité ?",
        "choices": [
          "Faciliter l'ouverture",
          "Empêcher l'ouverture en circulation en cas de mauvais verrouillage",
          "Protéger le moteur de la pluie",
          "Réduire le bruit"
        ],
        "correct": 1,
        "explanation": "Le dispositif de sécurité (double verrou) empêche le capot de s'ouvrir accidentellement en roulant si le verrouillage principal est défaillant.",
        "id": "s4-q08",
        "visual": "hood-lock",
        "img": "assets/images/questions-permis-real/s4-q08.webp",
        "alt": "Capot réel légèrement relevé, encore retenu avant son ouverture complète.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q08-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q08-correction.mp3"
        }
      },
      {
        "q": "Quel est le rôle du liquide de refroidissement ?",
        "choices": [
          "Lubrifier le moteur",
          "Maintenir le moteur à bonne température",
          "Alimenter les essuie-glaces",
          "Freiner le véhicule"
        ],
        "correct": 1,
        "explanation": "Le liquide de refroidissement circule dans le moteur pour absorber la chaleur et la dissiper via le radiateur, évitant la surchauffe.",
        "id": "s4-q09",
        "visual": "cooling",
        "img": "assets/images/questions-permis-real/s4-q09.webp",
        "alt": "Vase de liquide de refroidissement dans le compartiment moteur réel.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q09-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q09-correction.mp3"
        }
      },
      {
        "q": "Comment vérifier le niveau du liquide de frein ?",
        "choices": [
          "En appuyant sur la pédale",
          "En regardant entre les repères min et max sur le bocal transparent",
          "En écoutant les freins",
          "En vérifiant les plaquettes"
        ],
        "correct": 1,
        "explanation": "Observez le bocal et ses repères minimum et maximum, suivant la notice. Une baisse anormale exige un contrôle : compléter le niveau sans rechercher la cause ne répare pas un défaut de freinage.",
        "id": "s4-q10",
        "visual": "brake-level",
        "img": "assets/images/questions-permis-real/s4-q10.webp",
        "alt": "Bocal réel de liquide de frein dans le compartiment moteur.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q10-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q10-correction.mp3"
        }
      },
      {
        "q": "Où doit-on vérifier le niveau d'huile moteur ?",
        "choices": [
          "Sur la plaque d’immatriculation",
          "Avec la jauge ou l’indication électronique prévue par la notice",
          "Dans le réservoir de lave-glace",
          "Sur le flanc des pneus"
        ],
        "correct": 1,
        "explanation": "Sur une jauge manuelle, essuyez, réinsérez complètement puis relisez entre les repères. Certains véhicules disposent d’une mesure électronique. Respectez les conditions et la méthode de la notice.",
        "id": "s4-q11",
        "visual": "dipstick",
        "img": "assets/images/questions-permis-real/s4-q11.webp",
        "alt": "Extrémité graduée de la jauge d’huile réelle sortie du moteur.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q11-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q11-correction.mp3"
        }
      },
      {
        "q": "Que faire si le voyant de température moteur s'allume en rouge ?",
        "choices": [
          "Continuer normalement",
          "S'arrêter dès que possible et laisser refroidir",
          "Accélérer pour ventiler",
          "Ajouter de l'eau froide immédiatement"
        ],
        "correct": 1,
        "explanation": "Arrêtez-vous rapidement et coupez le moteur. Ne jamais ouvrir le bouchon du radiateur tant que le moteur est chaud (risque de brûlure).",
        "id": "s4-q12",
        "visual": "temperature",
        "img": "assets/images/questions-permis-real/s4-q03.webp",
        "alt": "Vase d’expansion réel et son bouchon portant l’avertissement de chaleur.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q12-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q12-correction.mp3"
        }
      },
      {
        "q": "Quel est le risque d'un manque de liquide de refroidissement ?",
        "choices": [
          "Le chauffage ne marche plus",
          "La surchauffe et la casse du moteur",
          "Freins moins efficaces",
          "Direction dure"
        ],
        "correct": 1,
        "explanation": "Sans liquide de refroidissement suffisant, le moteur surchauffe rapidement et peut subir des dommages irréversibles.",
        "id": "s4-q13",
        "visual": "coolant-low",
        "img": "assets/images/questions-permis-real/s4-q13.webp",
        "alt": "Vase d’expansion réel, utilisé pour surveiller le liquide de refroidissement.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q13-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q13-correction.mp3"
        }
      },
      {
        "q": "Pourquoi vérifier les niveaux avant un long trajet ?",
        "choices": [
          "Pour gagner du temps au péage",
          "Pour s'assurer du bon fonctionnement et éviter les pannes",
          "Par obligation légale",
          "Pour économiser du carburant"
        ],
        "correct": 1,
        "explanation": "Un long trajet sollicite davantage le véhicule. Vérifier les niveaux (huile, refroidissement, frein, lave-glace) prévient les pannes.",
        "id": "s4-q14",
        "visual": "engine-check",
        "img": "assets/images/questions-permis-real/s4-q14.webp",
        "alt": "Vue d’ensemble réelle du moteur, de la jauge et des différents réservoirs.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s4-q14-question.mp3",
          "correction": "assets/audio/questions-permis/s4-q14-correction.mp3"
        }
      }
    ]
  },
  {
    "id": 5,
    "title": "Pneumatiques et extérieur",
    "icon": "fas fa-circle-dot",
    "color": "#197E68",
    "description": "Adhérence, éclairage et visibilité du véhicule.",
    "questions": [
      {
        "q": "Où peut-on trouver les pressions préconisées pour les pneumatiques ?",
        "choices": [
          "Sur le tableau de bord",
          "Sur la plaque côté portière conducteur, la notice ou la trappe à carburant",
          "Sur les pneus eux-mêmes",
          "Au centre de contrôle technique"
        ],
        "correct": 1,
        "explanation": "Les pressions recommandées sont indiquées sur la plaque dans l'encadrement de la portière conducteur, dans la notice ou dans la trappe à carburant.",
        "id": "s5-q01",
        "visual": "tire-label",
        "img": "assets/images/questions-permis-generated/s5-q01.webp",
        "alt": "Notice illustrative ouverte au chapitre pneumatiques, avec un manomètre, sans valeur de pression préconisée.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q01-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q01-correction.mp3"
        }
      },
      {
        "q": "Qu'est-ce que l'aquaplanage et quelle peut être sa conséquence ?",
        "choices": [
          "Un freinage d'urgence sur route sèche",
          "Un film d'eau entre le pneu et la chaussée pouvant entraîner une perte de contrôle",
          "Un phénomène de surchauffe des pneus",
          "Un bruit de roulement anormal"
        ],
        "correct": 1,
        "explanation": "L'aquaplanage se produit quand un film d'eau s'interpose entre le pneu et la route. Le véhicule perd toute adhérence et peut devenir incontrôlable.",
        "id": "s5-q02",
        "visual": "aquaplaning",
        "img": "assets/images/questions-permis-generated/s5-q02.webp",
        "alt": "Pneu intact au contact d’une nappe d’eau sur l’asphalte, illustrant le risque d’aquaplanage.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q02-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q02-correction.mp3"
        }
      },
      {
        "q": "À quelle fréquence faut-il vérifier la pression des pneus pour une utilisation normale ?",
        "choices": [
          "Chaque semaine",
          "Chaque mois et avant chaque long trajet",
          "Tous les 6 mois",
          "Au contrôle technique uniquement"
        ],
        "correct": 1,
        "explanation": "Contrôlez la pression au moins chaque mois et avant un long trajet, pneus froids, selon les valeurs du constructeur et la charge. Ne dégonflez pas un pneu chaud pour atteindre une valeur à froid.",
        "id": "s5-q03",
        "visual": "tire-pressure",
        "img": "assets/images/questions-permis-generated/s2-q10.webp",
        "alt": "Contrôle d’un pneu avec un manomètre relié à la valve.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q03-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q03-correction.mp3"
        }
      },
      {
        "q": "Quelle est la signification d'un clignotement plus rapide que la normale ?",
        "choices": [
          "Le clignotant est cassé",
          "Non fonctionnement de l'une des ampoules",
          "La batterie est faible",
          "Le relais est défectueux"
        ],
        "correct": 1,
        "explanation": "Un clignotement inhabituellement rapide peut signaler une lampe ou un circuit défaillant. Contrôlez le fonctionnement extérieur et faites réparer. Le diagnostic exact dépend du véhicule.",
        "id": "s5-q04",
        "visual": "indicator",
        "img": "assets/images/questions-permis-generated/s3-q11.webp",
        "alt": "Gros plan du clignotant avant orange allumé dans le bloc supérieur de la C3.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q04-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q04-correction.mp3"
        }
      },
      {
        "q": "Dans quels cas utilise-t-on les feux de brouillard arrière ?",
        "choices": [
          "Par forte pluie",
          "Par temps de brouillard et chute de neige",
          "La nuit sur autoroute",
          "En agglomération"
        ],
        "correct": 1,
        "explanation": "Les feux de brouillard arrière ne s'utilisent qu'en cas de brouillard et de chute de neige, jamais par simple pluie.",
        "id": "s5-q05",
        "visual": "rear-fog",
        "img": "assets/images/questions-permis-generated/s5-q05.webp",
        "alt": "Gros plan d’un bloc arrière avec la chambre centrale inférieure de l’antibrouillard allumée en rouge.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Code de la route : feux de brouillard",
          "url": "https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000006842263"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q05-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q05-correction.mp3"
        }
      },
      {
        "q": "Dans quels cas doit-on utiliser les feux de détresse ?",
        "choices": [
          "Pour se garer en double file",
          "En cas de panne, ralentissement important et accident",
          "Quand on est pressé",
          "Pour indiquer un changement de direction"
        ],
        "correct": 1,
        "explanation": "Les feux de détresse (warnings) préviennent les autres usagers en cas de panne, de fort ralentissement ou d'accident.",
        "id": "s5-q06",
        "visual": "hazards",
        "img": "assets/images/questions-permis-real/s5-q06.webp",
        "alt": "Bouton réel des feux de détresse, au centre des aérateurs.",
        "imageOrigin": "owner-media",
        "width": 981,
        "height": 742,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q06-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q06-correction.mp3"
        }
      },
      {
        "q": "Quelles sont les conséquences d'un mauvais réglage des feux de croisement ?",
        "choices": [
          "Consommation accrue",
          "Mauvaise vision vers l'avant et risque d'éblouissement des autres usagers",
          "Usure des ampoules",
          "Bruit de fonctionnement"
        ],
        "correct": 1,
        "explanation": "Des feux mal réglés éclairent mal la route (trop bas) ou éblouissent les conducteurs en face (trop hauts).",
        "id": "s5-q07",
        "visual": "light-level",
        "img": "assets/images/questions-permis-real/s5-q07.webp",
        "alt": "Commande réelle du réglage de hauteur des projecteurs.",
        "imageOrigin": "owner-media",
        "width": 1920,
        "height": 1080,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q07-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q07-correction.mp3"
        }
      },
      {
        "q": "Quelle est l'utilité des dispositifs réfléchissants (catadioptres) ?",
        "choices": [
          "Éclairer la route",
          "Rendre visible le véhicule la nuit en réfléchissant la lumière",
          "Indiquer un changement de direction",
          "Mesurer la distance"
        ],
        "correct": 1,
        "explanation": "Les catadioptres reflètent la lumière des phares des autres véhicules, rendant votre véhicule visible même phares éteints.",
        "id": "s5-q08",
        "visual": "reflectors",
        "img": "assets/images/questions-permis-generated/s5-q08.webp",
        "alt": "Catadioptre rouge à facettes, monté dans un pare-chocs et éclairé par une source extérieure.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q08-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q08-correction.mp3"
        }
      },
      {
        "q": "Par temps clair, à quelle distance les feux de position doivent-ils être visibles ?",
        "choices": [
          "50 m",
          "100 m",
          "150 m",
          "200 m"
        ],
        "correct": 2,
        "explanation": "Les feux de position doivent être visibles à 150 mètres par temps clair, conformément à la réglementation.",
        "id": "s5-q09",
        "visual": "position-lights",
        "img": "assets/images/questions-permis-generated/s5-q09.webp",
        "alt": "Gros plan d’un feu de position arrière rouge allumé ; les autres lampes sont éteintes.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Code de la route : visibilité des feux de position",
          "url": "https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000042266173"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q09-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q09-correction.mp3"
        }
      },
      {
        "q": "Quelles sont les deux utilités des feux de recul ?",
        "choices": [
          "Éclairer la route et consommer moins",
          "Éclairer la zone de recul et avertir les autres usagers de la manœuvre",
          "Signaler un danger et freiner",
          "Voir de nuit et être vu"
        ],
        "correct": 1,
        "explanation": "Les feux de recul blancs éclairent la zone derrière le véhicule et informent les autres usagers que le véhicule recule.",
        "id": "s5-q10",
        "visual": "reverse-lights",
        "img": "assets/images/questions-permis-generated/s5-q10.webp",
        "alt": "Feu de recul blanc allumé dans un bloc optique arrière, éclairant le sol à proximité.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q10-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q10-correction.mp3"
        }
      },
      {
        "q": "Quelle est la conséquence d'une panne des feux stop ?",
        "choices": [
          "Le moteur cale",
          "Manque d'information pour les usagers suiveurs et risque de collision",
          "La direction se bloque",
          "Les clignotants ne marchent plus"
        ],
        "correct": 1,
        "explanation": "Sans feux stop, les conducteurs derrière ne sont pas informés du freinage, ce qui augmente fortement le risque de collision arrière.",
        "id": "s5-q11",
        "visual": "brake-lights",
        "img": "assets/images/questions-permis-generated/s5-q11.webp",
        "alt": "Gros plan du troisième feu stop éteint, au-dessus de la lunette arrière.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q11-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q11-correction.mp3"
        }
      },
      {
        "q": "Quelle est l'utilité des feux diurnes ?",
        "choices": [
          "Éclairer la route le jour",
          "Rendre le véhicule plus visible le jour",
          "Remplacer les feux de croisement",
          "Signaler un danger"
        ],
        "correct": 1,
        "explanation": "Les feux diurnes rendent le véhicule plus visible pour les autres usagers pendant la journée, réduisant le risque d'accident.",
        "id": "s5-q12",
        "visual": "daylight",
        "img": "assets/images/questions-permis-generated/s5-q12.webp",
        "alt": "C3 Breteuil vue de face en journée : les bandeaux diurnes supérieurs sont allumés, les projecteurs principaux éteints.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q12-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q12-correction.mp3"
        }
      },
      {
        "q": "Quelles sont les conséquences d'une panne d'un feu de position arrière ?",
        "choices": [
          "Rien de grave",
          "Être mal vu et risque de collision",
          "Le moteur s'arrête",
          "Les freins lâchent"
        ],
        "correct": 1,
        "explanation": "Un feu de position arrière en panne rend le véhicule moins visible, surtout la nuit, augmentant le risque d'être percuté par l'arrière.",
        "id": "s5-q13",
        "visual": "rear-position",
        "img": "assets/images/questions-permis-generated/s5-q13.webp",
        "alt": "Gros plan du bloc optique arrière, avec le feu de position éteint.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q13-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q13-correction.mp3"
        }
      },
      {
        "q": "Que doit-on vérifier sur les plaques d'immatriculation ?",
        "choices": [
          "Le numéro de département",
          "Qu'elles sont lisibles, propres, non détériorées et bien fixées",
          "La couleur du fond",
          "La date de mise en circulation"
        ],
        "correct": 1,
        "explanation": "Les plaques doivent être lisibles, propres et correctement fixées. Une plaque illisible ou détériorée est passible d'une amende.",
        "id": "s5-q14",
        "visual": "plate",
        "img": "assets/images/questions-permis-generated/s5-q14.webp",
        "alt": "Exemple fictif de plaque française AA-123-AA propre et lisible, présenté avec des rivets.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Citroën : notice C3, édition 2020",
          "url": "https://service.citroen.com/ACddb/modeles/c3/eGuide_c3_c3n2_ed01-20/pdfs/9999_9999_310_fr-FR.pdf"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s5-q14-question.mp3",
          "correction": "assets/audio/questions-permis/s5-q14-correction.mp3"
        }
      }
    ]
  },
  {
    "id": 6,
    "title": "Protéger et alerter",
    "icon": "fas fa-phone-alt",
    "color": "#f00078",
    "description": "Se protéger, observer et prévenir les secours.",
    "questions": [
      {
        "q": "Comment vérifier la respiration d'une victime ?",
        "choices": [
          "En lui prenant le pouls",
          "En regardant si le ventre et la poitrine se soulèvent et en sentant l'air à l'expiration",
          "En lui parlant fort",
          "En lui mettant un miroir devant la bouche"
        ],
        "correct": 1,
        "explanation": "Vérifiez si la poitrine se soulève, écoutez et sentez la respiration, pendant dix secondes au maximum. Une respiration très irrégulière ou des gasps ne sont pas une respiration normale. Alertez et suivez les secours.",
        "id": "s6-q01",
        "visual": "breathing",
        "img": "assets/images/questions-permis-generated/s6-q01.webp",
        "alt": "Démonstration de contrôle de la respiration : main sur le front, doigts sous le menton et oreille près du visage.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Croix-Rouge française : inconscience",
          "url": "https://www.croix-rouge.fr/les-gestes-de-premiers-secours/inconscience"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q01-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q01-correction.mp3"
        }
      },
      {
        "q": "Si un dégagement d'urgence est nécessaire, où placer la victime ?",
        "choices": [
          "Sur le bord de la route",
          "Dans un endroit suffisamment éloigné du danger",
          "Dans le véhicule accidenté",
          "N'importe où au sec"
        ],
        "correct": 1,
        "explanation": "Seulement si un danger immédiat impose un dégagement réalisable sans vous mettre en danger, éloignez la victime de ce danger. Évitez toute mobilisation inutile et suivez les consignes des secours.",
        "id": "s6-q02",
        "visual": "safe-zone",
        "img": "assets/images/questions-permis-generated/s6-q02.webp",
        "alt": "Personnes à l’écart de la chaussée, près d’une C3 Breteuil immobilisée.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q02-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q02-correction.mp3"
        }
      },
      {
        "q": "En cas de panne ou d'accident, quel équipement porter avant de quitter le véhicule ?",
        "choices": [
          "Un casque",
          "Le gilet haute visibilité",
          "Des gants",
          "Un brassard"
        ],
        "correct": 1,
        "explanation": "Le gilet haute visibilité doit être enfilé AVANT de sortir du véhicule pour être visible des autres conducteurs.",
        "id": "s6-q03",
        "visual": "vest",
        "img": "assets/images/questions-permis-generated/s6-q03.webp",
        "alt": "Conductrice enfilant son gilet de haute visibilité dans une C3 Breteuil à l’arrêt.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q03-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q03-correction.mp3"
        }
      },
      {
        "q": "Où doit être placé le triangle de présignalisation en général ?",
        "choices": [
          "Dix mètres derrière, dans tous les cas",
          "À trente mètres au moins, si sa pose ne vous met pas en danger",
          "Contre le pare-chocs avant",
          "Au milieu de la voie opposée"
        ],
        "correct": 1,
        "explanation": "Sur une route ordinaire, placez le triangle à au moins trente mètres, plus loin si nécessaire pour être vu. Ne le posez pas si cela vous expose. Sur autoroute, mettez-vous à l’abri et privilégiez l’alerte.",
        "id": "s6-q04",
        "visual": "triangle-distance",
        "img": "assets/images/questions-permis-generated/s1-q02.webp",
        "alt": "Triangle de présignalisation déplié et gilet jaune plié, présentés seuls.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Service Public : équipements obligatoires",
          "url": "https://www.service-public.gouv.fr/particuliers/vosdroits/F19459"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q04-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q04-correction.mp3"
        }
      },
      {
        "q": "Une personne perd connaissance sans chute ni choc et respire normalement. Que faire ?",
        "choices": [
          "La faire boire",
          "La mettre sur le côté en PLS, alerter et surveiller sa respiration",
          "La faire marcher",
          "La laisser seule sur le dos"
        ],
        "correct": 1,
        "explanation": "Sans traumatisme suspecté, la PLS maintient les voies aériennes dégagées. Alertez et surveillez continuellement. Après un accident ou un choc, décrivez la situation aux secours avant une mobilisation non indispensable.",
        "id": "s6-q05",
        "visual": "recovery",
        "img": "assets/images/questions-permis-generated/s6-q05.webp",
        "alt": "Démonstration de position latérale de sécurité, avec surveillance par un secouriste.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Croix-Rouge française : inconscience",
          "url": "https://www.croix-rouge.fr/les-gestes-de-premiers-secours/inconscience"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q05-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q05-correction.mp3"
        }
      },
      {
        "q": "Quel comportement adopter en présence d'une victime en arrêt cardiaque ?",
        "choices": [
          "Attendre les secours",
          "Alerter immédiatement, masser, défibriller si possible",
          "Lui donner un médicament",
          "La placer en PLS"
        ],
        "correct": 1,
        "explanation": "Alertez les secours, commencez les compressions thoraciques et faites apporter un défibrillateur. Suivez les instructions de l’opérateur et de l’appareil. Ne perdez pas de temps à attendre une amélioration spontanée.",
        "id": "s6-q06",
        "visual": "cardiac",
        "img": "assets/images/questions-permis-generated/s6-q06.webp",
        "alt": "Entraînement aux compressions thoraciques sur un mannequin, bras tendus et mains superposées.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q06-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q06-correction.mp3"
        }
      },
      {
        "q": "Quelles sont les conditions pour réaliser un dégagement d'urgence ?",
        "choices": [
          "Dès que la victime le demande",
          "Danger immédiat, victime accessible et dégagement possible sans vous exposer",
          "Dès que les secours tardent",
          "Pour déplacer systématiquement la victime sur le trottoir"
        ],
        "correct": 1,
        "explanation": "Le dégagement est exceptionnel : le danger doit être immédiat et incontrôlable, la victime accessible, et le geste réalisable sans vous mettre vous-même en danger.",
        "id": "s6-q07",
        "visual": "danger",
        "img": "assets/images/questions-permis-generated/s6-q07.webp",
        "alt": "C3 Breteuil immobilisée sur une aire de gravier, fumée au bord du capot fermé, sans personne à proximité.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q07-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q07-correction.mp3"
        }
      },
      {
        "q": "Dans quelle situation peut-on déplacer une victime ?",
        "choices": [
          "Quand elle le demande",
          "En présence d'un danger réel, immédiat et incontrôlable",
          "Quand les secours tardent",
          "Toujours pour la mettre à l'aise"
        ],
        "correct": 1,
        "explanation": "On ne déplace une victime qu'en présence d'un danger réel, immédiat et incontrôlable (incendie, explosion). Ce geste doit rester exceptionnel.",
        "id": "s6-q08",
        "visual": "rescue",
        "img": "assets/images/questions-permis-generated/s6-q07.webp",
        "alt": "C3 Breteuil immobilisée sur une aire de gravier, fumée au bord du capot fermé, sans personne à proximité.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q08-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q08-correction.mp3"
        }
      },
      {
        "q": "Citez trois manières d'évaluer l'état de conscience d'une victime.",
        "choices": [
          "Prendre le pouls, mesurer la tension et la température",
          "Lui parler, solliciter doucement ses épaules et lui demander de serrer la main",
          "La gifler puis lui donner de l’eau",
          "La relever puis la faire marcher"
        ],
        "correct": 1,
        "explanation": "Posez une question simple et demandez une action, comme serrer la main. Recherchez une réponse ou une réaction sans secousse brutale. En l’absence de réponse, vérifiez la respiration et alertez.",
        "id": "s6-q09",
        "visual": "consciousness",
        "img": "assets/images/questions-permis-generated/s6-q09.webp",
        "alt": "Secouriste demandant une réponse à une personne allongée, avec un contact léger à l’épaule.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Croix-Rouge française : inconscience",
          "url": "https://www.croix-rouge.fr/les-gestes-de-premiers-secours/inconscience"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q09-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q09-correction.mp3"
        }
      },
      {
        "q": "Sur autoroute, comment indiquer avec précision les lieux de l'accident depuis un portable ?",
        "choices": [
          "En décrivant le paysage",
          "En indiquant le numéro de l'autoroute, le sens de circulation et le point kilométrique",
          "En donnant la ville la plus proche",
          "En activant le GPS"
        ],
        "correct": 1,
        "explanation": "Les bornes kilométriques permettent de localiser précisément. Donnez le numéro d'autoroute, le sens et le point kilométrique.",
        "id": "s6-q10",
        "visual": "motorway-location",
        "img": "assets/images/questions-permis-generated/s6-q10.webp",
        "alt": "Repère kilométrique A7, PK 120, vu depuis la zone herbeuse derrière une glissière.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q10-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q10-correction.mp3"
        }
      },
      {
        "q": "Pourquoi l'alerte aux secours doit-elle être rapide et précise ?",
        "choices": [
          "Pour éviter une amende",
          "Pour permettre aux secours d'apporter les moyens adaptés dans le délai le plus court",
          "Pour informer la police",
          "Pour avoir un numéro de dossier"
        ],
        "correct": 1,
        "explanation": "Une alerte rapide et précise permet aux secours d'intervenir avec les moyens adaptés le plus vite possible.",
        "id": "s6-q11",
        "visual": "emergency-call",
        "img": "assets/images/questions-permis-generated/s6-q11.webp",
        "alt": "Personne à l’écart de la chaussée avec un téléphone affichant le 112.",
        "imageOrigin": "imagegen",
        "width": 1537,
        "height": 1023,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q11-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q11-correction.mp3"
        }
      },
      {
        "q": "Quelles sont les trois informations à transmettre aux secours ?",
        "choices": [
          "Nom, prénom, adresse",
          "Numéro de téléphone, nature du problème, localisation précise",
          "Plaque, couleur, marque du véhicule",
          "Heure, lieu, nombre de véhicules"
        ],
        "correct": 1,
        "explanation": "Il faut donner : votre numéro de téléphone, la nature du problème (accident, malaise...) et la localisation la plus précise possible.",
        "id": "s6-q12",
        "visual": "call-details",
        "img": "assets/images/questions-permis-generated/s6-q12.webp",
        "alt": "Téléphone affichant le 112 et carnet avec les rubriques lieu, situation et contact.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q12-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q12-correction.mp3"
        }
      },
      {
        "q": "Quels sont les numéros d'urgence à composer ?",
        "choices": [
          "15 et 17 uniquement",
          "18 (pompiers), 15 (Samu), 112 (urgence européen)",
          "112 uniquement",
          "17 et 119"
        ],
        "correct": 1,
        "explanation": "Les 3 numéros principaux : 18 (pompiers), 15 (Samu) et 112 (numéro d'urgence européen valide dans toute l'Union Européenne).",
        "id": "s6-q13",
        "visual": "emergency-numbers",
        "img": "assets/images/questions-permis-generated/s6-q13.webp",
        "alt": "Écran illustratif présentant les numéros 15, 18 et 112, près d’une trousse de secours.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q13-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q13-correction.mp3"
        }
      },
      {
        "q": "Pourquoi attendre que le correspondant des secours vous autorise à raccrocher ?",
        "choices": [
          "Par politesse",
          "Il peut vous conseiller ou guider dans les gestes à faire jusqu’à l'arrivée des secours",
          "Pour confirmer votre identité",
          "Pour enregistrer l'appel"
        ],
        "correct": 1,
        "explanation": "Le correspondant peut avoir besoin d'informations complémentaires ou vous guider pour porter assistance en attendant les secours.",
        "id": "s6-q14",
        "visual": "call-listen",
        "img": "assets/images/questions-permis-generated/s6-q14.webp",
        "alt": "Personne à l’écart de la circulation, écoutant son interlocuteur au téléphone.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s6-q14-question.mp3",
          "correction": "assets/audio/questions-permis/s6-q14-correction.mp3"
        }
      }
    ]
  },
  {
    "id": 7,
    "title": "Secourir et réagir à l’alerte",
    "icon": "fas fa-first-aid",
    "color": "#74518F",
    "description": "Urgences vitales et alertes à la population.",
    "questions": [
      {
        "q": "Qu'est-ce qu'un défibrillateur automatisé externe (DAE) ?",
        "choices": [
          "Un appareil pour mesurer la tension",
          "Un appareil qui peut rétablir une activité cardiaque normale",
          "Un outil pour arrêter une hémorragie",
          "Un masque de respiration"
        ],
        "correct": 1,
        "explanation": "Le DAE analyse le rythme cardiaque et, si nécessaire, délivre un choc électrique pour rétablir un rythme cardiaque normal.",
        "id": "s7-q01",
        "visual": "defibrillator",
        "img": "assets/images/questions-permis-generated/s7-q01.webp",
        "alt": "Défibrillateur automatisé externe dans sa sacoche ouverte, présenté seul comme matériel de secours.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q01-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q01-correction.mp3"
        }
      },
      {
        "q": "Qu'est-ce qu'une perte de connaissance ?",
        "choices": [
          "La personne dort et se réveille quand on lui parle",
          "La personne ne répond pas et ne réagit pas ; il faut vérifier sa respiration",
          "La personne a seulement les yeux fermés",
          "La personne ne se souvient plus de son trajet"
        ],
        "correct": 1,
        "explanation": "L’absence de réponse et de réaction fait suspecter une perte de connaissance. Il faut immédiatement vérifier si la respiration est normale pour choisir la conduite à tenir.",
        "id": "s7-q02",
        "visual": "unconscious",
        "img": "assets/images/questions-permis-generated/s6-q09.webp",
        "alt": "Secouriste demandant une réponse à une personne allongée, avec un contact léger à l’épaule.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Croix-Rouge française : inconscience",
          "url": "https://www.croix-rouge.fr/les-gestes-de-premiers-secours/inconscience"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q02-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q02-correction.mp3"
        }
      },
      {
        "q": "Une plaie saigne abondamment, sans objet planté. Quel premier geste effectuer ?",
        "choices": [
          "Poser un garrot dans tous les cas",
          "Comprimer la plaie en protégeant ses mains et faire alerter les secours",
          "Retirer régulièrement le tissu pour vérifier",
          "Verser de l’eau froide et attendre"
        ],
        "correct": 1,
        "explanation": "Exercez une pression directe continue en protégeant vos mains si possible. Faites alerter les secours, allongez la victime et maintenez la compression. Un objet planté ne doit pas être retiré.",
        "id": "s7-q03",
        "visual": "bleeding",
        "img": "assets/images/questions-permis-generated/s7-q03.webp",
        "alt": "Démonstration d’une compression directe d’une plaie de l’avant-bras avec un tissu et des gants.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Croix-Rouge française : hémorragie",
          "url": "https://www.croix-rouge.fr/les-gestes-de-premiers-secours/hemorragie"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q03-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q03-correction.mp3"
        }
      },
      {
        "q": "Dans quelle situation la PLS est-elle indiquée, hors traumatisme suspecté ?",
        "choices": [
          "La personne est consciente et a mal au dos",
          "Elle ne répond pas, ne réagit pas et respire normalement",
          "Elle ne respire pas normalement",
          "Elle saigne mais répond aux questions"
        ],
        "correct": 1,
        "explanation": "La position latérale de sécurité concerne ici une personne inconsciente qui respire normalement, sans traumatisme suspecté. Si la respiration est absente ou anormale, il faut une réanimation, guidée par les secours.",
        "id": "s7-q04",
        "visual": "recovery",
        "img": "assets/images/questions-permis-generated/s6-q05.webp",
        "alt": "Démonstration de position latérale de sécurité, avec surveillance par un secouriste.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Croix-Rouge française : inconscience",
          "url": "https://www.croix-rouge.fr/les-gestes-de-premiers-secours/inconscience"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q04-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q04-correction.mp3"
        }
      },
      {
        "q": "À partir de quel âge peut-on suivre la formation Premiers secours citoyen ?",
        "choices": [
          "14 ans",
          "10 ans",
          "12 ans",
          "16 ans"
        ],
        "correct": 1,
        "explanation": "La formation Premiers secours citoyen est accessible dès dix ans. Un apprentissage pratique avec un formateur permet de s’entraîner aux gestes ; ce questionnaire ne le remplace pas.",
        "id": "s7-q05",
        "visual": "training",
        "img": "assets/images/questions-permis-generated/s6-q06.webp",
        "alt": "Entraînement aux compressions thoraciques sur un mannequin, bras tendus et mains superposées.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q05-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q05-correction.mp3"
        }
      },
      {
        "q": "Pourquoi pratiquer immédiatement une réanimation cardio-pulmonaire en cas d'arrêt cardiaque ?",
        "choices": [
          "Pour réchauffer la victime",
          "Les lésions du cerveau surviennent dès les premières minutes par manque d'oxygène",
          "Pour attendre les secours",
          "Pour vérifier la respiration"
        ],
        "correct": 1,
        "explanation": "Sans circulation sanguine efficace, le cerveau manque très vite d’oxygène. Les compressions maintiennent une circulation limitée en attendant la défibrillation et les secours. Il faut agir immédiatement.",
        "id": "s7-q06",
        "visual": "heart-brain",
        "img": "assets/images/questions-permis-generated/s6-q06.webp",
        "alt": "Entraînement aux compressions thoraciques sur un mannequin, bras tendus et mains superposées.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q06-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q06-correction.mp3"
        }
      },
      {
        "q": "Quels sont les risques pour une personne inconsciente allongée sur le dos ?",
        "choices": [
          "Elle va se réveiller",
          "L'arrêt respiratoire et l'arrêt cardiaque",
          "Elle va avoir froid",
          "Aucun risque"
        ],
        "correct": 1,
        "explanation": "Sur le dos, la langue ou les vomissements peuvent obstruer les voies aériennes, provoquant un arrêt respiratoire puis cardiaque.",
        "id": "s7-q07",
        "visual": "airway",
        "img": "assets/images/questions-permis-generated/s6-q01.webp",
        "alt": "Démonstration de contrôle de la respiration : main sur le front, doigts sous le menton et oreille près du visage.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q07-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q07-correction.mp3"
        }
      },
      {
        "q": "Pourquoi un défibrillateur ne délivre-t-il pas systématiquement un choc ?",
        "choices": [
          "Il faut choisir soi-même l’intensité du choc",
          "Il analyse le rythme et n’autorise un choc que si ce rythme le justifie",
          "Il attend obligatoirement l’arrivée d’un médecin",
          "Il ne fonctionne que dans une ambulance"
        ],
        "correct": 1,
        "explanation": "L’appareil analyse le rythme et ne recommande un choc que dans certaines situations. Suivez ses messages, ne touchez pas la victime pendant l’analyse ou le choc et poursuivez les gestes demandés.",
        "id": "s7-q08",
        "visual": "defibrillator-analysis",
        "img": "assets/images/questions-permis-generated/s7-q01.webp",
        "alt": "Défibrillateur automatisé externe dans sa sacoche ouverte, présenté seul comme matériel de secours.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q08-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q08-correction.mp3"
        }
      },
      {
        "q": "Qu'est-ce qu'une hémorragie ?",
        "choices": [
          "Un saignement de nez",
          "Une perte de sang prolongée qui ne s'arrête pas, imbibant un mouchoir en quelques secondes",
          "Un hématome",
          "Une coupure superficielle"
        ],
        "correct": 1,
        "explanation": "Une hémorragie externe est un saignement abondant, visible et persistant. Il peut rapidement mettre la vie en danger. Il faut comprimer la plaie si possible, alerter et suivre les secours.",
        "id": "s7-q09",
        "visual": "bleeding-warning",
        "img": "assets/images/questions-permis-generated/s7-q03.webp",
        "alt": "Démonstration d’une compression directe d’une plaie de l’avant-bras avec un tissu et des gants.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Croix-Rouge française : hémorragie",
          "url": "https://www.croix-rouge.fr/les-gestes-de-premiers-secours/hemorragie"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q09-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q09-correction.mp3"
        }
      },
      {
        "q": "Quels sont les signes d'un arrêt cardiaque ?",
        "choices": [
          "La victime a mal à la poitrine",
          "Elle ne répond pas, ne réagit pas, ne respire pas ou a une respiration anormale",
          "Elle transpire beaucoup",
          "Elle a les yeux ouverts"
        ],
        "correct": 1,
        "explanation": "L’absence de réponse et une respiration absente ou anormale font suspecter un arrêt cardiaque. Les gasps sont des inspirations inefficaces, pas une respiration normale : alertez et commencez les gestes guidés.",
        "id": "s7-q10",
        "visual": "cardiac-signs",
        "img": "assets/images/questions-permis-generated/s6-q01.webp",
        "alt": "Démonstration de contrôle de la respiration : main sur le front, doigts sous le menton et oreille près du visage.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q10-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q10-correction.mp3"
        }
      },
      {
        "q": "Quels comportements adopter en cas de signal d'alerte SAIP ?",
        "choices": [
          "Sortir pour voir",
          "Se mettre en sécurité, s'informer via les médias, respecter les consignes des autorités",
          "Appeler le 112",
          "Prendre la voiture pour fuir"
        ],
        "correct": 1,
        "explanation": "Mettez-vous en sécurité, informez-vous auprès des médias et canaux officiels et suivez les consignes locales. Selon le danger, elles peuvent demander de se confiner ou d’évacuer. N’appelez pas les secours pour une simple demande d’information.",
        "id": "s7-q11",
        "visual": "shelter",
        "img": "assets/images/questions-permis-generated/s7-q11.webp",
        "alt": "Personne à l’abri à l’intérieur, consultant une alerte sur son téléphone près d’une radio.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : alerte des populations",
          "url": "https://www.securite-civile.interieur.gouv.fr/reagir/comment-se-preparer-face-aux-risques/systeme-dalerte-des"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q11-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q11-correction.mp3"
        }
      },
      {
        "q": "Comment est composé le signal d'alerte national SAIP par les sirènes ?",
        "choices": [
          "Un son continu de deux minutes",
          "Trois séquences modulées d’une minute quarante et une secondes",
          "Trois coups brefs identiques",
          "Une sonnerie de téléphone uniquement"
        ],
        "correct": 1,
        "explanation": "L’alerte nationale par sirène comporte trois séquences montantes et descendantes, séparées par cinq secondes. La fin d’alerte est un son continu de trente secondes. Suivez les consignes officielles.",
        "id": "s7-q12",
        "visual": "siren",
        "img": "assets/images/questions-permis-generated/s7-q12.webp",
        "alt": "Sirène d’alerte collective installée sur le toit d’un bâtiment.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : alerte des populations",
          "url": "https://www.securite-civile.interieur.gouv.fr/reagir/comment-se-preparer-face-aux-risques/systeme-dalerte-des"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q12-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q12-correction.mp3"
        }
      },
      {
        "q": "Quels moyens les autorités peuvent-elles utiliser pour alerter la population ?",
        "choices": [
          "Uniquement les sirènes",
          "Les sirènes, les médias officiels et FR-Alert sur les téléphones compatibles",
          "Uniquement une ancienne application à installer",
          "Uniquement les appels téléphoniques individuels"
        ],
        "correct": 1,
        "explanation": "FR-Alert complète les sirènes et les canaux officiels. Les alertes sont diffusées aux téléphones compatibles présents dans la zone concernée, sans application à installer. Respectez les instructions reçues.",
        "id": "s7-q13",
        "visual": "alert-phone",
        "img": "assets/images/questions-permis-generated/s7-q13.webp",
        "alt": "Écran fictif FR-Alert portant la mention exercice et des consignes officielles.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : alerte des populations",
          "url": "https://www.securite-civile.interieur.gouv.fr/reagir/comment-se-preparer-face-aux-risques/systeme-dalerte-des"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q13-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q13-correction.mp3"
        }
      },
      {
        "q": "Quel est le risque principal d'un arrêt cardiaque sans intervention ?",
        "choices": [
          "Un handicap léger",
          "La mort de la victime en quelques minutes",
          "La victime se réveille seule",
          "Un simple malaise"
        ],
        "correct": 1,
        "explanation": "Un arrêt cardiaque sans intervention peut entraîner la mort en quelques minutes. Alertez, faites commencer les compressions et apportez un défibrillateur dès que possible, en suivant les instructions des secours.",
        "id": "s7-q14",
        "visual": "heart-clock",
        "img": "assets/images/questions-permis-generated/s7-q14.webp",
        "alt": "Mannequin de secourisme, sac de défibrillateur fermé et horloge dans une salle de formation.",
        "imageOrigin": "imagegen",
        "width": 1536,
        "height": 1024,
        "source": {
          "label": "Sécurité civile : gestes qui sauvent",
          "url": "https://www.securite-civile.interieur.gouv.fr/sengager/engagement-citoyen/se-former-aux-gestes-qui-sauvent"
        },
        "audio": {
          "question": "assets/audio/questions-permis/s7-q14-question.mp3",
          "correction": "assets/audio/questions-permis/s7-q14-correction.mp3"
        }
      }
    ]
  }
];
  if(typeof module === "object" && module.exports) module.exports = sessions;
  root.quizSessions = sessions;
})(typeof globalThis !== "undefined" ? globalThis : this);

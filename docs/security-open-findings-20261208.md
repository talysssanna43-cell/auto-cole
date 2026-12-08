# Dix signalements complémentaires — préparation des corrections

Branche `security/daybreak-17-2026-12-08`. Aucun déploiement ni changement de base de production.

La version de travail traite les dix signalements conservés après les audits du 8 décembre :
1. Webhook PayPal : limites de taille et quotas durables avant les appels, cache OAuth et délais réseau.
2. Réinitialisation : nouveaux liens avec fragment, retrait immédiat de l’URL, no-referrer et no-store ; anciens liens query encore acceptés.
3. Publication : exclusion Supabase et SQL, routes 404 explicites.
4. Inscription gratuite : preuve e-mail avant création de compte, code lié à l’adresse, expiration, budget et consommation unique.
5. Énumération à l’inscription : même réponse initiale, sans recherche de compte avant la preuve e-mail. Les messages explicites ultérieurs sont réservés au détenteur de cette preuve.
6. Avis Google : cache, rafraîchissement partagé, quota global durable, délais et pagination bornée. Les avis réels restent inchangés.
7. Responsable partenaire : une adresse ne peut plus servir à créer à la fois un compte élève et un compte partenaire ; les comptes déjà en conflit sont résolus vers l’identité partenaire à la connexion. Adresse réservée sans distinction de casse ; priorité partenaire à la connexion et garde transactionnelle en base.
8. Téléphone : réponses et références opaques identiques pour un numéro connu, absent ou ambigu ; aucune adresse masquée ni méthode de rapprochement avant vérification.
9. Mots de passe historiques : lecture d’une empreinte scrypt ; script de conversion avec comparaison atomique, sans changer les mots de passe des comptes.
10. Candidatures : contrôle des octets et des conteneurs des formats autorisés, également avant la pièce jointe. Ceci ne constitue pas un antivirus.

## État de validation

- Version de code vérifiée : `90265fa50589ad058a9eb35cd33b1a1fa2f522c0`.
- 218 tests ciblés réussis sur les sources GitHub ; les tests étaient exécutés en mémoire pour éviter les écritures sur C:.
- [Vérification GitHub sur checkout propre](https://github.com/talysssanna43-cell/auto-cole/actions/runs/48091964627) : 25 tests réussis, dont 23 recoupent les tests ciblés et deux scénarios PostgreSQL supplémentaires valident la conversion, les droits, la concurrence et le blocage des activations payantes sans preuve d’e-mail.
- Les 81 scripts/styles du catalogue ont été reconstruits ; 229 dépendances statiques vérifiées. Ce contrôle ne constitue pas un paquet de publication complet avec les médias privés exclus de cette branche.
- Les anciens liens de réinitialisation en query restent acceptés, mais sont retirés de l’URL immédiatement. Les nouveaux liens utilisent un fragment.
- Les essais de date de naissance restent bornés par compte ; les compteurs ne sont plus renvoyés avant vérification. Les demandes de rappel sans preuve ne reçoivent aucune identité officielle.
- Le serveur PostgreSQL local n’a pas pu démarrer faute d’espace ; le contrôle de concurrence correspondant a donc été exécuté dans le service GitHub temporaire. Aucun compte, courriel, SMS ou paiement réel n’a été utilisé.
- Le [contre-audit complet](https://chatgpt.com/codex/cloud/security/runs/wfr_ce625da15402bc66aea9dd261521ff099af3a492b0d12b55aeca8f81a7893ce7), cible `b8f555a470ec83a6eeb174f16317bd6ebb50d24f`, est terminé : six constats (un élevé, cinq moyens). Deux prolongent les dix points et sont corrigés ici : preuve d’e-mail des inscriptions payantes et macros des fichiers Word historiques. Leur [contre-vérification ciblée](https://chatgpt.com/codex/cloud/security/runs/wfr_5edce57f8ee1aa4b292502e7f2ec83854751e0c89012ab672eb17c4ca303c187) est en cours sur `360aec86588310043b3325bc0c67fbea51628e55`. Depuis cette cible, les seuls changements de fonctionnement ajoutent le lien de reprise PayPal avant chargement du SDK ; leurs sources et bundles ont passé les tests ciblés.
- Une nouvelle alerte de dépendance, hors de ces dix constats, concerne `ws@8.21.3` amené par `@supabase/realtime-js@2.103.0` : [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr). Le correctif `8.23.0` respecte la plage `^8.18.2`. Aucun WebSocketServer ni abonnement Realtime n’a été trouvé dans les fonctions Netlify examinées ; la présence du paquet affecté ne démontre pas à elle seule une attaque réalisable sur l’application. L’alerte reste ouverte et n’a pas été acceptée comme risque ni masquée.
- La copie locale n’est pas synchronisée avec ces commits, faute d’espace. Les sources complètes et leurs scripts construits sont sauvegardés dans la branche GitHub ; les documents et modifications sans rapport dans les checkouts locaux sont préservés.

Ces vérifications portent sur le code préparé, pas sur les droits ni le déploiement réels. La suite complète du dépôt n’est pas déclarée entièrement verte.

## Installation coordonnée à préparer après validation et autorisation

- Conserver les quatre migrations précédentes et leur guide.
- Ajouter, dans l’ordre, `supabase/migrations/20261208140819_remaining_security_email_and_legacy_credentials.sql` puis `supabase/migrations/20261208151351_paid_registration_email_activation_guard.sql`.
- Les nouvelles tentatives Stripe et PayPal exigent le code reçu par e-mail avant toute recherche d’identité, création de paiement ou réservation. Une autorisation HMAC de dix minutes, conservée en mémoire et liée à l’e-mail et au mot de passe, permet les reprises. Le serveur fixe seul la preuve dans le profil temporaire. Les anciennes tentatives payées sans preuve sont orientées vers le rapprochement manuel, sans création d’un compte ni nouvel encaissement automatique.
- Avant de déployer le nouvel auth-login, exécuter `node scripts/migrate-legacy-registration-passwords.cjs --execute` avec la configuration serveur dans un contexte privé autorisé. Le script ne journalise que des nombres ; le mode sans --execute compte au plus les 100 premières lignes et n’écrit rien.
- Vérifier que `inscription_notifications.user_password IS NOT NULL` ne renvoie plus aucune ligne. La conversion conserve une empreinte scrypt pour la compatibilité des comptes sans hash ; un hash de compte existant reste prioritaire.
- Déployer ensemble les fonctions et les fichiers navigateur construits, puis vérifier les routes et les en-têtes.
- Mettre à jour le prompt Emma avec le script existant seulement lors de l’installation autorisée ; aucun appel ni SMS réel n’a été effectué pendant la préparation.

Les migrations, droits et données réels restent à vérifier au moment de l’installation. L’ancienne clé Stripe et l’historique Git relèvent toujours du guide de la première livraison.

## Constats nouveaux conservés ouverts, hors des dix corrections

Le propriétaire a demandé de terminer uniquement les dix corrections. Ces nouveaux constats restent visibles et ne sont ni acceptés comme risques ni masqués :

- Priorité élevée : collision de noms entre moniteurs dans les bilans et la liste des cours en attente ; les accès doivent reposer sur l’identifiant du moniteur, et les anciens libellés doivent être non ambigus. Fichiers `_lib/pending-lesson-reports.js` et `instructor-lesson-report.js`.
- Priorité moyenne : remboursement ou litige de paiement ne révoquant pas les droits et écritures associés.
- Priorité moyenne : agrégations coûteuses de l’annuaire public des moniteurs, sans budget serveur partagé.
- Priorité moyenne : justificatifs d’annulation acceptant des fichiers arbitraires transmis ensuite à l’équipe.
- L’alerte `ws` ci-dessus reste ouverte conformément au choix explicite de ne pas ajouter cette mise à jour.

Les deux prolongements des points 4/5 et 10 ont été corrigés dans le périmètre : vérification des inscriptions payantes et contrôle des répertoires OLE (VBA, Macros, ObjectPool, objets embarqués, cycles et bornes). Les documents Word ordinaires, PDF, images et RTF usuels restent acceptés par les contrôles ciblés.

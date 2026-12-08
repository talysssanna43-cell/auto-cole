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

- Version de code vérifiée : `b8f555a470ec83a6eeb174f16317bd6ebb50d24f`.
- 213 tests ciblés réussis sur les sources GitHub ; les tests étaient exécutés en mémoire pour éviter les écritures sur C:.
- [Vérification GitHub sur checkout propre](https://github.com/talysssanna43-cell/auto-cole/actions/runs/48084447741) : 19 tests réussis, dont 18 recoupent les tests ciblés et un scénario PostgreSQL supplémentaire vérifie les droits, la conversion et une véritable concurrence entre deux connexions.
- Les 81 scripts/styles du catalogue ont été reconstruits ; 229 dépendances statiques vérifiées. Ce contrôle ne constitue pas un paquet de publication complet avec les médias privés exclus de cette branche.
- Les anciens liens de réinitialisation en query restent acceptés, mais sont retirés de l’URL immédiatement. Les nouveaux liens utilisent un fragment.
- Les essais de date de naissance restent bornés par compte ; les compteurs ne sont plus renvoyés avant vérification. Les demandes de rappel sans preuve ne reçoivent aucune identité officielle.
- Le serveur PostgreSQL local n’a pas pu démarrer faute d’espace ; le contrôle de concurrence correspondant a donc été exécuté dans le service GitHub temporaire. Aucun compte, courriel, SMS ou paiement réel n’a été utilisé.
- Le contre-audit indépendant est en cours : [Daybreak](https://chatgpt.com/codex/cloud/security/runs/wfr_ce625da15402bc66aea9dd261521ff099af3a492b0d12b55aeca8f81a7893ce7), cible immuable `b8f555a470ec83a6eeb174f16317bd6ebb50d24f`.
- Une nouvelle alerte de dépendance, hors de ces dix constats, concerne `ws@8.21.3` amené par `@supabase/realtime-js@2.103.0` : [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr). Le correctif `8.23.0` respecte la plage `^8.18.2`. Aucun WebSocketServer ni abonnement Realtime n’a été trouvé dans les fonctions Netlify examinées ; la présence du paquet affecté ne démontre pas à elle seule une attaque réalisable sur l’application. L’alerte reste ouverte et n’a pas été acceptée comme risque ni masquée.
- La copie locale n’est pas synchronisée avec ces commits, faute d’espace. Les sources complètes et leurs scripts construits sont sauvegardés dans la branche GitHub ; les documents et modifications sans rapport dans les checkouts locaux sont préservés.

Ces vérifications portent sur le code préparé, pas sur les droits ni le déploiement réels. La suite complète du dépôt n’est pas déclarée entièrement verte.

## Installation coordonnée à préparer après validation et autorisation

- Conserver les quatre migrations précédentes et leur guide.
- Ajouter `supabase/migrations/20261208140819_remaining_security_email_and_legacy_credentials.sql`.
- Avant de déployer le nouvel auth-login, exécuter `node scripts/migrate-legacy-registration-passwords.cjs --execute` avec la configuration serveur dans un contexte privé autorisé. Le script ne journalise que des nombres ; le mode sans --execute compte au plus les 100 premières lignes et n’écrit rien.
- Vérifier que `inscription_notifications.user_password IS NOT NULL` ne renvoie plus aucune ligne. La conversion conserve une empreinte scrypt pour la compatibilité des comptes sans hash ; un hash de compte existant reste prioritaire.
- Déployer ensemble les fonctions et les fichiers navigateur construits, puis vérifier les routes et les en-têtes.
- Mettre à jour le prompt Emma avec le script existant seulement lors de l’installation autorisée ; aucun appel ni SMS réel n’a été effectué pendant la préparation.

Les migrations, droits et données réels restent à vérifier au moment de l’installation. L’ancienne clé Stripe et l’historique Git relèvent toujours du guide de la première livraison.

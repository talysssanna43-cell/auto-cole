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

Les tests de sécurité et les tests proches sont exécutés avec les sources préparées en mémoire tant que C: reste plein. Le premier scénario PostgreSQL isolé et la construction de 229 dépendances ont réussi. Les tests de concurrence, la reconstruction après revue et le contre-audit final doivent encore être terminés. Ne pas considérer ce commit de travail comme une livraison validée.

## Installation coordonnée à préparer après validation et autorisation

- Conserver les quatre migrations précédentes et leur guide.
- Ajouter `supabase/migrations/20261208140819_remaining_security_email_and_legacy_credentials.sql`.
- Avant de déployer le nouvel auth-login, exécuter `node scripts/migrate-legacy-registration-passwords.cjs --execute` avec la configuration serveur dans un contexte privé autorisé. Le script ne journalise que des nombres ; le mode sans --execute compte au plus les 100 premières lignes et n’écrit rien.
- Vérifier que `inscription_notifications.user_password IS NOT NULL` ne renvoie plus aucune ligne. La conversion conserve une empreinte scrypt pour la compatibilité des comptes sans hash ; un hash de compte existant reste prioritaire.
- Déployer ensemble les fonctions et les fichiers navigateur construits, puis vérifier les routes et les en-têtes.
- Mettre à jour le prompt Emma avec le script existant seulement lors de l’installation autorisée ; aucun appel ni SMS réel n’a été effectué pendant la préparation.

Les migrations, droits et données réels restent à vérifier au moment de l’installation. L’ancienne clé Stripe et l’historique Git relèvent toujours du guide de la première livraison.

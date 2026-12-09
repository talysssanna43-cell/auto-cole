# Dix corrections de sécurité — état du 9 décembre 2026

Branche `security/daybreak-17-2026-12-08`. Code : `5d9ef5df030e4b63e557277f44e47acf64ecb14b`.

Les correctifs des dix signalements retenus sont préparés dans le code. Aucune publication du site, modification de la base réelle, conversion de données réelles ou émission réelle de message/paiement n’a été effectuée pendant cette préparation. Les statistiques de l’école et les bilans individuels restent privés.

## Correctifs et compatibilité

1. **Webhook PayPal** : taille et quotas durables vérifiés avant le fournisseur, OAuth mis en cache et délais réseau bornés.
2. **Réinitialisation** : nouveaux liens avec fragment, retrait immédiat du jeton de l’URL, no-referrer et no-store. Les anciens liens query restent utilisables.
3. **Sources techniques** : exclusion de Supabase et des SQL du paquet statique ; routes 404 explicites.
4. **Preuve d’e-mail** : obligatoire avant une création publique de compte, y compris Stripe et PayPal. Le code expire en dix minutes. Le lien personnel alternatif expire en trente minutes et permet la reprise lorsque les renvois sont plafonnés. Il ne crée aucun compte par simple clic.
5. **Énumération d’adresses** : réponse initiale identique et aucune recherche d’identité avant la preuve. L’envoi est limité à trois messages par destinataire sur trente minutes, avec budget général de soixante admissions par minute et limites par IP. Une demande refusée par le budget général ne consomme pas le budget du destinataire. Une preuve existante reste utilisable depuis une autre IP.
6. **Avis Google** : cache et rafraîchissement partagé, quota global durable, délais et pagination bornée. Aucun avis réel n’est modifié.
7. **Identités partenaires** : adresses des responsables et membres réservées sans distinction de casse ; priorité partenaire à la connexion et garde transactionnelle contre les collisions concurrentes.
8. **Identification téléphonique** : références et réponses opaques avant preuve ; absence d’identité officielle dans un rappel non vérifié. Les essais restent limités sans divulguer leur compteur.
9. **Mots de passe historiques** : lecture d’une empreinte scrypt et script de conversion par comparaison atomique, sans écrasement du mot de passe actuel du compte. La conversion réelle reste à exécuter lors d’une installation autorisée.
10. **Types de CV** : contrôle réel des signatures et conteneurs, également lors de l’envoi à l’équipe. Les DOCX exigent un seul répertoire ZIP cohérent, des noms locaux/centraux identiques, des tailles, descripteurs et CRC valides, une couverture sans recouvrement et une décompression bornée. Les macros Word et ressources externes automatiques DOCX sont refusées. Les liens ordinaires de portfolio restent admis.

Le point 10 contrôle les formats ; il ne constitue ni un antivirus ni une neutralisation de tout contenu actif. Le constat supplémentaire correspondant reste explicitement ouvert ci-dessous. Le propriétaire a réaffirmé le périmètre des dix corrections ; aucun nouveau traitement de conversion des CV n’est installé.

## Vérification de la version préparée

- **224 tests ciblés réussis**, aucun échec, sur dix-neuf fichiers de tests de la version ci-dessus.
- [Vérification GitHub sur checkout propre](https://github.com/talysssanna43-cell/auto-cole/actions/runs/48365995414) : **31 tests réussis**, aucun échec ni test sauté. Vingt-neuf recoupent les tests ciblés ; deux scénarios PostgreSQL supplémentaires s’y ajoutent.
- Le contrôle PostgreSQL GitHub utilise uniquement une base temporaire synthétique. Il vérifie conversion des empreintes, droits, concurrence et refus d’activation d’une inscription payante sans preuve d’e-mail.
- Les 81 scripts/styles ont été reconstruits ; **229 dépendances statiques vérifiées** sur disque.
- Le code navigateur effectivement servi est référencé par `inscription.html` et le manifeste ; le jeton du lien d’inscription est capturé puis retiré avant les ressources externes.
- Les codes et liens sont liés à l’adresse et consommés atomiquement une seule fois. Le lien ne peut pas servir au rétablissement du mot de passe, son empreinte ayant un domaine HMAC distinct.
- La copie locale de travail est synchronisée ; les six documents sans rapport et les médias privés sont préservés.
- Revue indépendante terminée sur les derniers correctifs : aucun blocage concret restant dans ce périmètre. Elle a confirmé le contrôle ZIP avec un CV standard python-docx, les échecs attendus sur les sources vulnérables et la reprise de l’envoi après refus global. Le blocage par consommation anticipée du quota destinataire a été reproduit puis corrigé dans la version finale.

Ces essais utilisent des identités et fournisseurs simulés, sans requêtes d’exploitation sur le site en production. La suite intégrale du dépôt et le fonctionnement réel des fournisseurs ne sont pas déclarés entièrement vérifiés.

## Contre-audits et limites de leur preuve

- [Audit complet](https://chatgpt.com/codex/cloud/security/runs/wfr_ce625da15402bc66aea9dd261521ff099af3a492b0d12b55aeca8f81a7893ce7), cible `b8f555a470ec83a6eeb174f16317bd6ebb50d24f` : six constats.
- [Audit ciblé suivant](https://chatgpt.com/codex/cloud/security/runs/wfr_5edce57f8ee1aa4b292502e7f2ec83854751e0c89012ab672eb17c4ca303c187), cible `360aec86588310043b3325bc0c67fbea51628e55` : quatre constats.
- [Dernier audit ciblé](https://chatgpt.com/codex/cloud/security/runs/wfr_17a0dff018d29e04b5df72a6ee77f00af0c57d248ac6f1aaf727f3de309a8145), cible `f4324d0794eeeed8473398b73f4eb6a306ef20cb` : trois constats. Le plafonnement d’envoi et l’ambiguïté ZIP ont été corrigés depuis cette cible, puis contrôlés par les tests et la revue du correctif. Le contenu actif des formats valides reste ouvert.

Ces scans Cloud sont terminés et leurs rapports complets sont conservés. Ils ne constituent pas un nouveau scan Cloud de la version finale ni une preuve de correction en production. Les statuts locaux ne clôturent pas automatiquement les constats dans Daybreak.

## Nouveaux constats conservés ouverts

Ils sont distincts du périmètre des dix correctifs. Ils ne sont ni masqués ni acceptés comme risques.

| Priorité | Constat |
| --- | --- |
| Élevée | [Homonymes de moniteurs : accès aux bilans et cours d’un autre moniteur](https://chatgpt.com/mcp-app/connector_openai_defense_factory/open_defense_factory#/findings/raw/rf_wfr_ce625da15402bc66aea9dd261521ff099af3a492b0d12b55aeca8f81a7893ce7%3Awfo_d93d56e54ca20983b945a6f22f18c272fe7022f38ea4abe43b5b94553e086944%3Aocc_70624f76522fe342304f657d) |
| Moyenne | [Droits et écritures conservés après remboursement ou litige](https://chatgpt.com/mcp-app/connector_openai_defense_factory/open_defense_factory#/findings/raw/rf_wfr_ce625da15402bc66aea9dd261521ff099af3a492b0d12b55aeca8f81a7893ce7%3Awfo_d93d56e54ca20983b945a6f22f18c272fe7022f38ea4abe43b5b94553e086944%3Aocc_68dbcd39be58770b7eb3b65a) |
| Moyenne | [Agrégations coûteuses de l’annuaire public des moniteurs](https://chatgpt.com/mcp-app/connector_openai_defense_factory/open_defense_factory#/findings/raw/rf_wfr_ce625da15402bc66aea9dd261521ff099af3a492b0d12b55aeca8f81a7893ce7%3Awfo_d93d56e54ca20983b945a6f22f18c272fe7022f38ea4abe43b5b94553e086944%3Aocc_82e6d60735751e973e75e80c) |
| Moyenne | [Fichiers arbitraires dans les justificatifs d’annulation](https://chatgpt.com/mcp-app/connector_openai_defense_factory/open_defense_factory#/findings/raw/rf_wfr_ce625da15402bc66aea9dd261521ff099af3a492b0d12b55aeca8f81a7893ce7%3Awfo_d93d56e54ca20983b945a6f22f18c272fe7022f38ea4abe43b5b94553e086944%3Aocc_c0b4e1598afb879c648deae9) |
| Moyenne | [Quota de candidature consommé avant validation](https://chatgpt.com/mcp-app/connector_openai_defense_factory/open_defense_factory#/findings/raw/rf_wfr_5edce57f8ee1aa4b292502e7f2ec83854751e0c89012ab672eb17c4ca303c187%3Awfo_d11e9dc5b7ff19bdf00c4ab77874a200147b7a9bc69791470de57f2e13e3f46e%3Aocc_66486c898be7a7601111f4b6) |
| Moyenne | [Identité et libellés de facturation fournis par le client](https://chatgpt.com/mcp-app/connector_openai_defense_factory/open_defense_factory#/findings/raw/rf_wfr_5edce57f8ee1aa4b292502e7f2ec83854751e0c89012ab672eb17c4ca303c187%3Awfo_d11e9dc5b7ff19bdf00c4ab77874a200147b7a9bc69791470de57f2e13e3f46e%3Aocc_ea8d718c214c2ead4d576ee6) |
| Moyenne | [Contenu actif dans des documents natifs pourtant valides](https://chatgpt.com/mcp-app/connector_openai_defense_factory/open_defense_factory#/findings/raw/rf_wfr_17a0dff018d29e04b5df72a6ee77f00af0c57d248ac6f1aaf727f3de309a8145%3Awfo_66f53d7013036ef32aae63b7aa4b39936ac69e9f2a26bd02c613a1589d2f3b76%3Aocc_91cfc5acf9535c6ade62422a) |

L’alerte de dépendance [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) reste également ouverte : `ws` est conservé en **8.21.3**, conformément au choix explicite de ne pas ajouter sa mise à jour. La présence du paquet ne démontre pas à elle seule une attaque réalisable dans les fonctions examinées.

## Installation coordonnée, après autorisation

1. Conserver les quatre migrations du [premier guide](security-remediation-20261208.md).
2. Ajouter dans l’ordre `supabase/migrations/20261208140819_remaining_security_email_and_legacy_credentials.sql`, puis `supabase/migrations/20261208151351_paid_registration_email_activation_guard.sql`.
3. Dans un contexte serveur privé autorisé, lancer `node scripts/migrate-legacy-registration-passwords.cjs --execute` avant le nouveau login ; vérifier qu’aucune valeur `inscription_notifications.user_password IS NOT NULL` ne subsiste. Le mode sans --execute compte au plus les cent premières lignes et n’écrit rien.
4. Installer ensemble fonctions, dépendances verrouillées et fichiers navigateur construits. Vérifier la configuration Resend et l’URL publique de confiance. Les anciens paiements sans preuve d’e-mail passent au rapprochement par l’agence.
5. Installer le prompt Emma avec le script existant lors de cette installation, puis vérifier les routes, droits et en-têtes.

Cette branche de correction exclut des médias privés et ne constitue pas un paquet de publication complet. Les droits et migrations réels, la révocation de l’ancienne clé Stripe et l’historique Git restent à vérifier selon le premier guide.

## Espace disque

La suppression des trois bases temporaires arrêtées a été refusée par le contrôle automatique (`blocked by policy`). Aucun de ces dossiers n’a été supprimé. L’espace libéré ensuite a permis la synchronisation locale et les vérifications.

# Cinq corrections de sécurité — préparation du 10 décembre 2026

Cette livraison concerne uniquement les cinq constats du dernier audit source, dans la branche `security/daybreak-17-2026-12-08`. La migration Supabase a été expressément autorisée, appliquée et vérifiée le 10 décembre 2026. Le site n'a pas été déployé ; aucun paiement réel ni envoi de message n'a été effectué.

## Comportement attendu

1. Les bilans et les rappels utilisent l'identifiant du moniteur. Un nom ne permet jamais de remplacer un identifiant différent. Les anciens créneaux sans identifiant nécessitent une correspondance non ambiguë parmi les comptes actifs et inactifs. L'administration conserve son accès. La suppression d'un moniteur devient une désactivation afin de conserver son identité historique.
2. Chaque autorisation d'envoi d'un document consomme une unité durable avant la signature. Un compte dispose de 50 unités, chacune couvrant le maximum existant de 20 Mo, soit au plus 1 Go de nouveaux objets après activation de la protection. Les fichiers déjà présents ne sont ni comptés rétroactivement ni supprimés. Les erreurs de signature, délais, remplacements et suppressions ne restituent aucune unité. À épuisement, le transfert demande une intervention de l'équipe ; aucune interface de réinitialisation n'est ajoutée. Ne pas remettre le compteur à zéro automatiquement : une ancienne autorisation peut encore aboutir.
3. Les nouveaux frais sont rattachés à l'identifiant résolu depuis la session vérifiée. Le nom de session et les valeurs envoyées par le navigateur ne déterminent plus leur propriétaire. Les anciens frais sans identifiant restent administrables, mais ne sont pas attribués automatiquement par prénom. Une attribution ultérieure exige une preuve et une décision explicite.
4. Les évaluations, besoins confidentiels et PDF suivent la même règle d'appartenance des créneaux, en tenant compte des moniteurs inactifs. Les noms historiques non ambigus conservent leurs variantes de casse, d'accents et d'espacement.
5. Avant le premier règlement local d'une échéance professionnelle, Stripe est relu. Un remboursement, même partiel, ou un litige bloque la création du règlement et des droits associés. Le règlement normal conserve son mécanisme existant d'idempotence. Cette correction ne met pas en place une comptabilité générale des remboursements après règlement.

## Migration installée et vérifiée

`supabase/migrations/20261210083343_instructor_ownership_and_document_upload_allowance.sql`

Elle ajoute `expenses.instructor_id` nullable avec une référence restrictive, un index et une table privée de compteurs avec RPC réservée au service. Elle ne modifie aucun montant, justificatif, bilan ou document historique et ne déduit aucun propriétaire à partir d'un nom.

Projet : `pcdkaqndfjysalyrbwuo`. Version effectivement enregistrée par Supabase : **`20261210093452 instructor_ownership_and_document_upload_allowance`**. Le nom du fichier source préparé est conservé ; ne pas le réappliquer au motif que sa version locale diffère. SHA-256 du source normalisé LF : `3ed8d0bae4d2a0b3eb2a53ad0e9d4bf83fbc8ad3076c5f08598940ebe3262bc8`. Corps de la RPC installée vérifié identique au source testé, MD5 `be3a5056a7d72adaff7e5888d0999d98`.

La recette a été étendue aux droits par défaut réels de Supabase : le service recevait implicitement tous les droits sur les nouvelles tables. La migration révoque maintenant aussi ces droits avant de lui accorder uniquement SELECT/INSERT/UPDATE. Les droits des tables existantes ne changent pas.

La transaction d'installation a comparé les empreintes des données et les règles existantes des **162 tables publiques préexistantes**, ainsi que des buckets et objets Storage. Toute différence aurait annulé l'installation. Les frais historiques sont conservés sans attribution automatique ; les compteurs sont vides.

Après installation : refus réel des accès anon/authenticated, réservation serveur autorisée, dernière unité autorisée puis plafond refusé, suppression du compteur interdite au service et lecture d'un dossier existant vérifiés. Toutes les écritures de ces contrôles ont été annulées ; aucun quota réel n'a été consommé. Le bucket est toujours privé et limité à **20 000 000 octets par objet**.

Les contrôles Supabase ne présentent aucune nouvelle erreur ou alerte de niveau WARN : les deux nouvelles informations concernent la table privée sans politique de lecture navigateur et l'index encore inutilisé. Les alertes préexistantes restent distinctes de cette installation.

La publication des fonctions et de l'interface reste à faire approuver séparément. La migration fournit leur support en base ; elle ne publie pas les cinq correctifs du site. Après publication autorisée, vérifier les accès et les parcours ordinaires avec des comptes de recette autorisés, sans déclencher de paiement réel.

La dépendance `ws` reste en dehors de cette livraison, conformément au périmètre demandé.

## Vérification

Les régressions synthétiques couvrent les noms identiques actifs/inactifs, les identifiants étrangers, les noms modifiés, les accès GET/résumé/POST refusés, la pagination des rappels, les frais historiques non attribués, les autorisations d'envoi et les différents points d'entrée Stripe. PostgreSQL isolé vérifie aussi la concurrence à la dernière unité, les privilèges et la conservation des anciens frais.

La suite générale contient également des échecs indépendants de ces cinq corrections. Leur reproduction avec les sources d'avant correction est conservée séparément ; ne pas présenter cette livraison comme une validation de tout le site.

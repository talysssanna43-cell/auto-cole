# Cinq corrections de sécurité — préparation du 10 décembre 2026

Cette livraison concerne uniquement les cinq constats du dernier audit source. Elle est préparée dans la branche `security/daybreak-17-2026-12-08`. Aucun déploiement, paiement réel, envoi de message ou changement de la base réelle n'est inclus.

## Comportement attendu

1. Les bilans et les rappels utilisent l'identifiant du moniteur. Un nom ne permet jamais de remplacer un identifiant différent. Les anciens créneaux sans identifiant nécessitent une correspondance non ambiguë parmi les comptes actifs et inactifs. L'administration conserve son accès. La suppression d'un moniteur devient une désactivation afin de conserver son identité historique.
2. Chaque autorisation d'envoi d'un document consomme une unité durable avant la signature. Un compte dispose de 50 unités, chacune couvrant le maximum existant de 20 Mo, soit au plus 1 Go de nouveaux objets après activation de la protection. Les fichiers déjà présents ne sont ni comptés rétroactivement ni supprimés. Les erreurs de signature, délais, remplacements et suppressions ne restituent aucune unité. À épuisement, le transfert demande une intervention de l'équipe ; aucune interface de réinitialisation n'est ajoutée. Ne pas remettre le compteur à zéro automatiquement : une ancienne autorisation peut encore aboutir.
3. Les nouveaux frais sont rattachés à l'identifiant résolu depuis la session vérifiée. Le nom de session et les valeurs envoyées par le navigateur ne déterminent plus leur propriétaire. Les anciens frais sans identifiant restent administrables, mais ne sont pas attribués automatiquement par prénom. Une attribution ultérieure exige une preuve et une décision explicite.
4. Les évaluations, besoins confidentiels et PDF suivent la même règle d'appartenance des créneaux, en tenant compte des moniteurs inactifs. Les noms historiques non ambigus conservent leurs variantes de casse, d'accents et d'espacement.
5. Avant le premier règlement local d'une échéance professionnelle, Stripe est relu. Un remboursement, même partiel, ou un litige bloque la création du règlement et des droits associés. Le règlement normal conserve son mécanisme existant d'idempotence. Cette correction ne met pas en place une comptabilité générale des remboursements après règlement.

## Migration préparée, non appliquée

`supabase/migrations/20261210083343_instructor_ownership_and_document_upload_allowance.sql`

Elle ajoute `expenses.instructor_id` nullable avec une référence restrictive, un index et une table privée de compteurs avec RPC réservée au service. Elle ne modifie aucun montant, justificatif, bilan ou document historique et ne déduit aucun propriétaire à partir d'un nom.

Avant une activation expressément approuvée :

1. Vérifier en lecture seule le schéma, les droits et l'état des migrations de la base cible ; vérifier que le bucket `student-documents` reste privé et limité à **20 000 000 octets par objet**. Le plafond de 1 Go dépend de cette limite préexistante.
2. Faire approuver séparément l'application de cette migration préparée et la publication de la version testée. Les autorisations anciennes concernant d'autres migrations ne couvrent pas celle-ci.
3. Appliquer la migration avant les fonctions qui l'utilisent. Une colonne/RPC manquante bloque les opérations concernées au lieu de rétablir les contrôles par nom ou les signatures sans quota.
4. Après publication autorisée, vérifier les accès avec des comptes de recette autorisés, les documents existants et les parcours ordinaires. Ne pas déclencher de paiement réel pour ce contrôle.

La dépendance `ws` reste en dehors de cette livraison, conformément au périmètre demandé.

## Vérification

Les régressions synthétiques couvrent les noms identiques actifs/inactifs, les identifiants étrangers, les noms modifiés, les accès GET/résumé/POST refusés, la pagination des rappels, les frais historiques non attribués, les autorisations d'envoi et les différents points d'entrée Stripe. PostgreSQL isolé vérifie aussi la concurrence à la dernière unité, les privilèges et la conservation des anciens frais.

La suite générale contient également des échecs indépendants de ces cinq corrections. Leur reproduction avec les sources d'avant correction est conservée séparément ; ne pas présenter cette livraison comme une validation de tout le site.

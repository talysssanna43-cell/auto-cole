# Corrections de sécurité préparées le 8 décembre 2026

Ces changements sont préparés sur la branche security/daybreak-17-2026-12-08. Ils ne constituent pas une publication en production.

## Ordre de mise en service après autorisation de publication

1. Sauvegarder la configuration et vérifier la chaîne de migrations déjà installée, notamment les contrats, le parrainage vérifié et les inscriptions différées. Ne réexécuter aucun installateur SQL historique retiré.
2. Configurer APP_SESSION_SECRET côté serveur avec une nouvelle valeur aléatoire indépendante d'au moins 32 octets. Ne pas copier le secret de signature Supabase. Conserver les clés historiques utilisées pour vérifier les liens déjà envoyés : les helpers de liens gardent leur ancien fallback, distinct de la nouvelle signature des sessions.
3. Installer les quatre migrations versionnées de cette correction : 20261208080625_durable_application_rate_limits.sql, 20261208082039_atomic_pending_exam_requests.sql, 20261208101101_close_direct_private_access_and_pending_recovery.sql et 20261208110811_close_financial_browser_access.sql. Ces migrations retirent les privilèges des rôles navigateur sur les tables privées, leurs colonnes et leurs vues dépendantes. Prévoir une fenêtre coordonnée avec le déploiement des fonctions et scripts : les anciennes pages ne doivent pas dépendre de ces accès directs.
4. Déployer ensemble les fonctions Netlify et les scripts régénérés, y compris private-data et les remplacements atomiques des inscriptions. Les anciennes sessions applicatives seront invalidées ; les utilisateurs se reconnectent. Les liens pédagogiques existants restent vérifiables avec leur clé historique.
5. Pour les quatre relais d'e-mail Supabase, configurer EMAIL_SERVICE_TOKEN comme secret serveur indépendant puis déployer les fonctions protégées. Ne jamais placer ce secret dans le navigateur ou un exemple public.
6. Vérifier les parcours élève, moniteur, secrétaire et administrateur : réservation/annulation, congés, résultats d'examen, inscription Stripe/PayPal synthétique, récupération d'une inscription impayée, parrainage et courriels. Contrôler aussi les refus REST directs sur notes d'examen et colonnes d'authentification.

## Garanties et limites

Les anciennes références de paiement sont conservées lors d'un remplacement d'inscription. Le remplacement compare l'ancienne référence et son hash puis archive et insère dans une seule transaction. Une commande approuvée ou payée ne peut pas être remplacée par cette reprise. Les mots de passe oubliés sont récupérés uniquement par un jeton envoyé à l'adresse du dossier, y compris avant le premier paiement.

Les contrôles locaux utilisent des comptes et prestataires synthétiques ainsi qu'une base PostgreSQL isolée. Aucun paiement, e-mail, déploiement, migration ou appel Vapi réel n'est autorisé par cette préparation. Le contre-audit GitHub est statique : il ne prouve pas l'installation des migrations ni les droits effectifs en production.

Le fichier PHP qui contenait une clé Stripe est neutralisé dans le code courant. Une éventuelle clé autrefois exposée doit être révoquée dans Stripe ; son statut n'a pas été testé. Le passé Git n'est pas réécrit par cette correction. Les anciens fichiers SQL contenant des données personnelles sont neutralisés dans le code courant ; leur historique doit être traité séparément.

## Complement du contre-audit

La migration 20261208110811_close_financial_browser_access.sql retire les acces navigateur aux paiements et factures et aux vues dependantes. Les anciens helpers de role ne reconnaissent que la connexion SQL service_role : un ancien jeton applicatif Supabase ne peut plus retablir les permissions administratives oubliees.

Les sessions portent une empreinte HMAC de la version des identifiants, jamais le hash du mot de passe. Tout changement du verificateur invalide les sessions precedentes au controle serveur. Les liens pedagogiques permanents conservent leur ancienne cle.

La creation du compte paye relit le mot de passe sous le meme verrou que la recuperation et le remplacement. Une reference deja engagee ne peut plus etre remplacee. Une capture tardive sur une tentative remplacee ne cree aucun forfait obsolete : une demande PAYMENT_REVIEW est enregistree une seule fois dans la boite de contact administrative, sans consentement de prospection. L equipe doit rapprocher ce paiement chez le prestataire avant toute attribution ou remboursement. Les rejeux de paiements deja enregistres restent sans effet.

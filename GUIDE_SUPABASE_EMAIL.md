# Courriels : appels serveur uniquement

Les fonctions Edge historiques exigent POST et le secret serveur EMAIL_SERVICE_TOKEN (au moins 32 caract?res al?atoires), transmis dans x-email-service-token. Sans secret configur?, elles refusent les envois. Une cl? anon ou une session ?l?ve ne donne aucun droit d'envoi.

Ne jamais placer ce secret, une cl? service_role ou une cl? Resend dans le navigateur, une URL ou un d?p?t Git. Les parcours actuels d'inscription, devis et parrainage utilisent les fonctions Netlify authentifi?es et les traitements serveur. Le navigateur ne doit pas invoquer directement ces relais Edge.

La configuration du secret et le d?ploiement des fonctions doivent ?tre r?alis?s ensemble lors d'une publication autoris?e. Un test local doit remplacer fetch pour v?rifier qu'un refus ne contacte pas le fournisseur. Les essais r?els doivent utiliser une bo?te explicitement approuv?e.

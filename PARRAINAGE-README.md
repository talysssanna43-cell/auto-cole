# Parrainage Breteuil

Le navigateur demande un code personnel et affiche les récompenses via les fonctions Netlify authentifiées. Il ne valide aucun paiement et ne crédite aucune heure.

## Installation et mise à jour

L'ancien installateur supabase-referrals-schema.sql est retiré. Ne jamais le réexécuter ni appeler credit_referral_reward depuis le navigateur.

Suivre la chaîne de migrations décrite dans docs/release-complete-20261008.md, en particulier sql/release-20261007-referral-course-rewards.sql, puis les migrations versionnées dans supabase/migrations. L'application des migrations et la publication nécessitent une autorisation distincte.

La récompense passe par credit_verified_referral : inscription de conduite payée et approuvée, bénéficiaires distincts, verrou et crédit unique, format du contrat conservé. Un code dans l'URL ne prouve aucun paiement. Les corrections de sécurité révoquent aussi les anciens accès client et la fonction héritée.

## Vérifications

Tester le partage d'un code historique et d'un code BRET-XXXXXXXX, le refus d'un code invalide, un paiement synthétique validé, le refus d'un crédit navigateur et l'absence de double récompense sur répétition du même événement. Ne pas effectuer de paiement réel pour ces contrôles.

# Notes de sécurité

- La clé `sb_publishable_...` est une clé publique destinée au navigateur. Elle ne remplace jamais les politiques RLS.
- Ne jamais ajouter `service_role`, un mot de passe Supabase ou un jeton WhatsApp dans les fichiers frontend.
- Les captures de paiement et les documents sont conservés dans des buckets privés.
- Les URL signées sont temporaires et ne doivent pas être publiées.
- Les autorisations de l'administration sont imposées par `public.division_roles` et `public.has_division_role()`.
- Les justificatifs de paiement sont vérifiés humainement avant de confirmer un paiement.
- Le suivi candidat exige une référence UUID aléatoire et le numéro WhatsApp associé.
- Les logs ne doivent pas contenir de mots de passe, jetons, clés ou données de paiement inutiles.
- Effectuer une sauvegarde avant chaque migration et tester la restauration.

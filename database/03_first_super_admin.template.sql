-- À exécuter UNE SEULE FOIS après avoir remplacé l'adresse ci-dessous
-- par l'adresse Auth de la personne officiellement désignée.
-- Ne choisissez pas cette personne sans validation du propriétaire.
INSERT INTO public.division_roles(user_id, role)
SELECT id, 'super_admin'
FROM auth.users
WHERE lower(email) = lower('REMPLACER_PAR_EMAIL_OFFICIEL')
ON CONFLICT(user_id, role) DO NOTHING;

-- Vérification
SELECT u.email, r.role
FROM public.division_roles r
JOIN auth.users u ON u.id = r.user_id
WHERE r.role = 'super_admin';

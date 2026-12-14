-- Correctifs idempotents pour le schéma déjà installé à partir du SQL fourni.
-- À exécuter après le script initial du propriétaire.

-- 1) Corrige la liste des conseillers sans accorder automatiquement ce rôle
-- à kohoherve50@gmail.com, dont le cumul des rôles doit être confirmé.
INSERT INTO public.conseillers (user_id)
SELECT id FROM auth.users
WHERE lower(email) IN (
  'yasminesoro102@gmail.com',
  'dorianek125@gmail.com',
  'michellecoulibaly14@icloud.com'
)
ON CONFLICT (user_id) DO NOTHING;

-- Si le propriétaire confirme que kohoherve50@gmail.com doit aussi être
-- conseiller, ajouter séparément son compte avec :
-- INSERT INTO public.conseillers(user_id) SELECT id FROM auth.users
-- WHERE lower(email)='kohoherve50@gmail.com' ON CONFLICT(user_id) DO NOTHING;

-- 2) La consultation des recommandations est réservée aux conseillers et au super administrateur.
DROP POLICY IF EXISTS "Responsables lisent recommandations" ON public.recommandations;
CREATE POLICY "Responsables lisent recommandations"
ON public.recommandations FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','counselor']::text[]));

-- 3) Index complémentaires pour les recherches et les tris déjà utilisés.
CREATE INDEX IF NOT EXISTS idx_inscriptions_statut_created
  ON public.inscriptions (statut, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_numeros_created
  ON public.numeros_officiels (created_at DESC);

-- 4) La vue reste accessible uniquement aux utilisateurs authentifiés,
-- et la RLS de inscriptions continue de filtrer les lignes.
GRANT SELECT ON public.totaux_formations TO authenticated;

-- IMPORTANT : la limitation d'envoi dans localStorage du navigateur n'est
-- qu'un confort UX. Elle ne remplace pas une limitation côté serveur.

-- 5) Corrige les changements successifs de statut : un dossier refusé ne doit
-- pas conserver un ancien montant confirmé, et une nouvelle confirmation
-- repart du montant déclaré si aucun montant partiel n'a été saisi.
CREATE OR REPLACE FUNCTION public.maj_traitement()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.statut IS DISTINCT FROM OLD.statut THEN
    NEW.traite_le := pg_catalog.now();
    IF NEW.statut = 'en_attente' THEN
      NEW.traite_le := NULL;
      NEW.montant_confirme := NULL;
    ELSIF NEW.statut = 'refuse' THEN
      NEW.montant_confirme := 0;
    ELSIF NEW.statut = 'confirme' AND (NEW.montant_confirme IS NULL OR OLD.statut = 'refuse') THEN
      NEW.montant_confirme := NEW.montant_envoye;
    END IF;
  END IF;
  IF NEW.statut = 'confirme' AND NEW.montant_confirme IS NULL THEN
    NEW.montant_confirme := NEW.montant_envoye;
  END IF;
  RETURN NEW;
END;
$$;

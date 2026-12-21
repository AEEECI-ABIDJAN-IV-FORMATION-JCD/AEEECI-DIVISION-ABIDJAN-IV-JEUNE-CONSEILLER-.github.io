-- Correctifs idempotents pour le schéma déjà installé à partir du SQL fourni.
-- À exécuter après le script initial du propriétaire.
-- Les adresses example.invalid sont anonymisées : les remplacer par les
-- adresses Auth autorisées avant d'exécuter les blocs concernés.

-- 1) Corrige la liste des conseillers sans accorder automatiquement ce rôle
-- à adresse-01@example.invalid, dont le cumul des rôles doit être confirmé.
INSERT INTO public.conseillers (user_id)
SELECT id FROM auth.users
WHERE lower(email) IN (
  'adresse-02@example.invalid',
  'adresse-03@example.invalid',
  'adresse-04@example.invalid'
)
ON CONFLICT (user_id) DO NOTHING;

-- Si le propriétaire confirme que adresse-01@example.invalid doit aussi être
-- conseiller, ajouter séparément son compte avec :
-- INSERT INTO public.conseillers(user_id) SELECT id FROM auth.users
-- WHERE lower(email)='adresse-01@example.invalid' ON CONFLICT(user_id) DO NOTHING;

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

-- 4) La vue applique la RLS de la table sous-jacente comme l'appelant.
ALTER VIEW public.totaux_formations SET (security_invoker = true);
REVOKE ALL PRIVILEGES ON TABLE public.totaux_formations FROM PUBLIC, anon;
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
-- ============================================================
-- DIVISION ABIDJAN IV — Modules associatifs complémentaires
-- Compatible avec les tables formations, inscriptions, responsables,
-- conseillers, recommandations et numeros_officiels déjà existantes.
-- Idempotent : peut être relancé. À exécuter après 01_patch_existing_schema.sql.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Rôles centralisés
CREATE TABLE IF NOT EXISTS public.division_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN (
    'super_admin','administrator','secretary','treasurer',
    'training_manager','codifor','counselor','member_manager'
  )),
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, role)
);
ALTER TABLE public.division_roles
  DROP CONSTRAINT IF EXISTS division_roles_role_check;
ALTER TABLE public.division_roles
  ADD CONSTRAINT division_roles_role_check CHECK (role IN (
    'super_admin','administrator','secretary','treasurer',
    'training_manager','codifor','counselor','member_manager'
  ));
ALTER TABLE public.division_roles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.has_division_role(allowed_roles text[])
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.division_roles dr
    WHERE dr.user_id = auth.uid() AND dr.role = ANY(allowed_roles)
  );
$$;
REVOKE ALL ON FUNCTION public.has_division_role(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_division_role(text[]) TO anon, authenticated;

-- Reprise des autorisations existantes, sans supprimer les rôles manuels.
INSERT INTO public.division_roles(user_id, role)
SELECT user_id, 'administrator' FROM public.responsables
ON CONFLICT(user_id, role) DO NOTHING;
INSERT INTO public.division_roles(user_id, role)
SELECT user_id, 'counselor' FROM public.conseillers
ON CONFLICT(user_id, role) DO NOTHING;

-- Les nouveaux rôles doivent aussi fonctionner sur les tables historiques.
DROP POLICY IF EXISTS "formations_division_roles_manage" ON public.formations;
CREATE POLICY "formations_division_roles_manage" ON public.formations FOR ALL TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]));
DROP POLICY IF EXISTS "inscriptions_division_roles_read" ON public.inscriptions;
CREATE POLICY "inscriptions_division_roles_read" ON public.inscriptions FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','treasurer','training_manager']::text[]));
DROP POLICY IF EXISTS "inscriptions_division_roles_update" ON public.inscriptions;
CREATE POLICY "inscriptions_division_roles_update" ON public.inscriptions FOR UPDATE TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','treasurer']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','treasurer']::text[]));
DROP POLICY IF EXISTS "inscriptions_division_roles_delete" ON public.inscriptions;
CREATE POLICY "inscriptions_division_roles_delete" ON public.inscriptions FOR DELETE TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator']::text[]));
DROP POLICY IF EXISTS "numeros_division_roles_manage" ON public.numeros_officiels;
CREATE POLICY "numeros_division_roles_manage" ON public.numeros_officiels FOR ALL TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','treasurer']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','secretary','treasurer']::text[]));
DROP POLICY IF EXISTS "recommandations_division_roles_read" ON public.recommandations;
CREATE POLICY "recommandations_division_roles_read" ON public.recommandations FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','counselor']::text[]));
DROP POLICY IF EXISTS "recommandations_division_roles_delete" ON public.recommandations;
CREATE POLICY "recommandations_division_roles_delete" ON public.recommandations FOR DELETE TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary']::text[]));
DROP POLICY IF EXISTS "captures_division_roles_read" ON storage.objects;
CREATE POLICY "captures_division_roles_read" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='captures_paiements' AND public.has_division_role(ARRAY['super_admin','administrator','secretary','treasurer','training_manager']::text[]));
DROP POLICY IF EXISTS "captures_division_roles_delete" ON storage.objects;
CREATE POLICY "captures_division_roles_delete" ON storage.objects FOR DELETE TO authenticated
USING (bucket_id='captures_paiements' AND public.has_division_role(ARRAY['super_admin','administrator','treasurer']::text[]));

DROP POLICY IF EXISTS "division_roles_select_admin" ON public.division_roles;
CREATE POLICY "division_roles_select_admin" ON public.division_roles
FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator']::text[]) OR user_id = auth.uid());
DROP POLICY IF EXISTS "division_roles_manage_super_admin" ON public.division_roles;
CREATE POLICY "division_roles_manage_super_admin" ON public.division_roles
FOR ALL TO authenticated
USING (public.has_division_role(ARRAY['super_admin']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin']::text[]));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.division_roles TO authenticated;

-- 2. Membres
CREATE TABLE IF NOT EXISTS public.members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 2 AND 120),
  phone text,
  email text,
  region text,
  district text,
  group_name text,
  status text NOT NULL DEFAULT 'actif' CHECK (status IN ('actif','inactif','ancien')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_members_name ON public.members (full_name);
CREATE INDEX IF NOT EXISTS idx_members_group ON public.members (group_name);
CREATE UNIQUE INDEX IF NOT EXISTS idx_members_auth_user_unique ON public.members(auth_user_id) WHERE auth_user_id IS NOT NULL;
ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_active_division_member()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.members m
    WHERE m.auth_user_id = auth.uid() AND m.status = 'actif'
  );
$$;
REVOKE ALL ON FUNCTION public.is_active_division_member() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_division_member() TO anon, authenticated;
DROP POLICY IF EXISTS "members_staff_read" ON public.members;
CREATE POLICY "members_staff_read" ON public.members FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','member_manager','training_manager']::text[]));
DROP POLICY IF EXISTS "members_staff_insert" ON public.members;
CREATE POLICY "members_staff_insert" ON public.members FOR INSERT TO authenticated
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','secretary','member_manager']::text[]));
DROP POLICY IF EXISTS "members_staff_update" ON public.members;
CREATE POLICY "members_staff_update" ON public.members FOR UPDATE TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','member_manager']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','secretary','member_manager']::text[]));
DROP POLICY IF EXISTS "members_staff_delete" ON public.members;
CREATE POLICY "members_staff_delete" ON public.members FOR DELETE TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','member_manager']::text[]));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.members TO authenticated;

-- 3. Séances et feuilles de présence
CREATE TABLE IF NOT EXISTS public.attendance_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 3 AND 140),
  starts_at timestamptz NOT NULL,
  location text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.attendance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.attendance_sessions(id) ON DELETE CASCADE,
  member_id uuid REFERENCES public.members(id) ON DELETE SET NULL,
  inscription_id uuid REFERENCES public.inscriptions(id) ON DELETE SET NULL,
  participant_name text NOT NULL CHECK (char_length(trim(participant_name)) BETWEEN 2 AND 120),
  status text NOT NULL CHECK (status IN ('present','absent','excuse','retard')),
  note text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (member_id IS NULL OR inscription_id IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_session_member
  ON public.attendance_records(session_id, member_id) WHERE member_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_session_inscription
  ON public.attendance_records(session_id, inscription_id) WHERE inscription_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_attendance_records_session ON public.attendance_records(session_id, created_at DESC);
ALTER TABLE public.attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "attendance_sessions_read" ON public.attendance_sessions;
CREATE POLICY "attendance_sessions_read" ON public.attendance_sessions FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]));
DROP POLICY IF EXISTS "attendance_sessions_manage" ON public.attendance_sessions;
CREATE POLICY "attendance_sessions_manage" ON public.attendance_sessions FOR ALL TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','training_manager']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','training_manager']::text[]));
DROP POLICY IF EXISTS "attendance_records_read" ON public.attendance_records;
CREATE POLICY "attendance_records_read" ON public.attendance_records FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]));
DROP POLICY IF EXISTS "attendance_records_manage" ON public.attendance_records;
CREATE POLICY "attendance_records_manage" ON public.attendance_records FOR ALL TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','training_manager']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','training_manager']::text[]));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_sessions, public.attendance_records TO authenticated;

-- 4. Certificats
CREATE TABLE IF NOT EXISTS public.certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  certificate_number text NOT NULL UNIQUE DEFAULT ('ABJIV-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,12))),
  verification_code uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  member_id uuid REFERENCES public.members(id) ON DELETE SET NULL,
  inscription_id uuid REFERENCES public.inscriptions(id) ON DELETE SET NULL,
  recipient_name text NOT NULL CHECK (char_length(trim(recipient_name)) BETWEEN 2 AND 120),
  course_title text NOT NULL CHECK (char_length(trim(course_title)) BETWEEN 2 AND 140),
  issued_at date NOT NULL DEFAULT current_date,
  signer_name text,
  status text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','revoked')),
  issued_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (member_id IS NULL OR inscription_id IS NULL)
);
ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "certificates_staff_read" ON public.certificates;
CREATE POLICY "certificates_staff_read" ON public.certificates FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]));
DROP POLICY IF EXISTS "certificates_staff_insert" ON public.certificates;
CREATE POLICY "certificates_staff_insert" ON public.certificates FOR INSERT TO authenticated
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','training_manager']::text[]));
DROP POLICY IF EXISTS "certificates_staff_update" ON public.certificates;
CREATE POLICY "certificates_staff_update" ON public.certificates FOR UPDATE TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','training_manager']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','training_manager']::text[]));
GRANT SELECT, INSERT, UPDATE ON public.certificates TO authenticated;

CREATE OR REPLACE FUNCTION public.verify_division_certificate(code uuid)
RETURNS TABLE(certificate_number text, recipient_name text, course_title text, issued_at date, status text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.certificate_number, c.recipient_name, c.course_title, c.issued_at, c.status
  FROM public.certificates c WHERE c.verification_code = code LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.verify_division_certificate(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_division_certificate(uuid) TO anon, authenticated;

-- 5. Actualités
CREATE TABLE IF NOT EXISTS public.news (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 3 AND 180),
  excerpt text,
  content text NOT NULL CHECK (char_length(trim(content)) BETWEEN 3 AND 12000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  published_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_news_published ON public.news(status, published_at DESC);
ALTER TABLE public.news ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "news_public_read" ON public.news;
CREATE POLICY "news_public_read" ON public.news FOR SELECT TO anon, authenticated USING (status='published');
DROP POLICY IF EXISTS "news_staff_read" ON public.news;
CREATE POLICY "news_staff_read" ON public.news FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary']::text[]));
DROP POLICY IF EXISTS "news_staff_manage" ON public.news;
CREATE POLICY "news_staff_manage" ON public.news FOR ALL TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','secretary']::text[]));
GRANT SELECT ON public.news TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.news TO authenticated;

-- 6. Calendrier
CREATE TABLE IF NOT EXISTS public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 3 AND 180),
  description text,
  location text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','members','staff')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at >= starts_at)
);
CREATE INDEX IF NOT EXISTS idx_events_starts ON public.events(starts_at);
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "events_public_read" ON public.events;
CREATE POLICY "events_public_read" ON public.events FOR SELECT TO anon, authenticated USING (visibility='public');
DROP POLICY IF EXISTS "events_member_read" ON public.events;
CREATE POLICY "events_member_read" ON public.events FOR SELECT TO authenticated
USING (visibility='members' AND public.is_active_division_member());
DROP POLICY IF EXISTS "events_staff_read" ON public.events;
CREATE POLICY "events_staff_read" ON public.events FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]));
DROP POLICY IF EXISTS "events_staff_manage" ON public.events;
CREATE POLICY "events_staff_manage" ON public.events FOR ALL TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]));
GRANT SELECT ON public.events TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.events TO authenticated;

-- 7. Documents : métadonnées et bucket privé
CREATE TABLE IF NOT EXISTS public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 2 AND 180),
  description text,
  category text,
  visibility text NOT NULL DEFAULT 'staff' CHECK (visibility IN ('public','members','staff')),
  file_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size bigint NOT NULL CHECK (file_size BETWEEN 1 AND 15728640),
  uploaded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "documents_public_read" ON public.documents;
CREATE POLICY "documents_public_read" ON public.documents FOR SELECT TO anon, authenticated USING (visibility='public');
DROP POLICY IF EXISTS "documents_member_read" ON public.documents;
CREATE POLICY "documents_member_read" ON public.documents FOR SELECT TO authenticated USING (visibility='members' AND public.is_active_division_member());
DROP POLICY IF EXISTS "documents_staff_read" ON public.documents;
CREATE POLICY "documents_staff_read" ON public.documents FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]));
DROP POLICY IF EXISTS "documents_staff_insert" ON public.documents;
CREATE POLICY "documents_staff_insert" ON public.documents FOR INSERT TO authenticated
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]));
DROP POLICY IF EXISTS "documents_staff_delete" ON public.documents;
CREATE POLICY "documents_staff_delete" ON public.documents FOR DELETE TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary']::text[]));
GRANT SELECT ON public.documents TO anon, authenticated;
GRANT INSERT, DELETE ON public.documents TO authenticated;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('division-documents','division-documents',false,15728640,
  ARRAY['application/pdf','image/jpeg','image/png','image/webp','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
ON CONFLICT(id) DO UPDATE SET public=false,file_size_limit=15728640,
  allowed_mime_types=EXCLUDED.allowed_mime_types;
DROP POLICY IF EXISTS "division_documents_upload" ON storage.objects;
CREATE POLICY "division_documents_upload" ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id='division-documents' AND (storage.foldername(name))[1]=auth.uid()::text
  AND public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]));
DROP POLICY IF EXISTS "division_documents_read" ON storage.objects;
CREATE POLICY "division_documents_read" ON storage.objects FOR SELECT TO anon, authenticated
USING (bucket_id='division-documents' AND EXISTS (
  SELECT 1 FROM public.documents d WHERE d.file_path=name AND (
    d.visibility='public' OR (d.visibility='members' AND public.is_active_division_member()) OR
    (d.visibility='staff' AND public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[]))
  )
));
DROP POLICY IF EXISTS "division_documents_delete" ON storage.objects;
CREATE POLICY "division_documents_delete" ON storage.objects FOR DELETE TO authenticated
USING (bucket_id='division-documents' AND public.has_division_role(ARRAY['super_admin','administrator','secretary']::text[]));

-- 8. Journal d'audit
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  action text NOT NULL CHECK (char_length(action) BETWEEN 2 AND 80),
  entity text NOT NULL CHECK (char_length(entity) BETWEEN 2 AND 100),
  record_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON public.audit_logs(created_at DESC);
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "audit_admin_read" ON public.audit_logs;
CREATE POLICY "audit_admin_read" ON public.audit_logs FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator']::text[]));
DROP POLICY IF EXISTS "audit_staff_insert" ON public.audit_logs;
CREATE POLICY "audit_staff_insert" ON public.audit_logs FOR INSERT TO authenticated
WITH CHECK (actor_id = auth.uid() AND public.has_division_role(ARRAY['super_admin','administrator','secretary','treasurer','training_manager','counselor','member_manager']::text[]));
GRANT SELECT, INSERT ON public.audit_logs TO authenticated;

-- 9. File de notifications WhatsApp. Accès uniquement via Edge Function service_role.
CREATE TABLE IF NOT EXISTS public.notifications_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_phone text NOT NULL,
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 4000),
  notification_type text NOT NULL DEFAULT 'general',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','sent','failed')),
  attempts integer NOT NULL DEFAULT 0,
  provider_message_id text,
  last_error text,
  scheduled_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_pending ON public.notifications_queue(status, scheduled_at);
ALTER TABLE public.notifications_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notifications_queue FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.queue_inscription_whatsapp()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  msg text;
BEGIN
  IF NEW.statut IS DISTINCT FROM OLD.statut THEN
    IF NEW.statut = 'confirme' THEN
      msg := 'Bonjour ' || NEW.nom_complet || ', votre paiement a été vérifié et votre inscription à la formation ' || NEW.formation_nom || ' est confirmée. Division Abidjan IV.';
      INSERT INTO public.notifications_queue(recipient_phone,message,notification_type)
      VALUES(NEW.numero_whatsapp,msg,'inscription_confirmee');
    ELSIF NEW.statut = 'refuse' THEN
      msg := 'Bonjour ' || NEW.nom_complet || ', votre dossier d’inscription à ' || NEW.formation_nom || ' nécessite une prise de contact avec les responsables de la Division Abidjan IV.';
      INSERT INTO public.notifications_queue(recipient_phone,message,notification_type)
      VALUES(NEW.numero_whatsapp,msg,'inscription_refusee');
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_queue_inscription_whatsapp ON public.inscriptions;
CREATE TRIGGER trg_queue_inscription_whatsapp AFTER UPDATE OF statut ON public.inscriptions
FOR EACH ROW EXECUTE FUNCTION public.queue_inscription_whatsapp();

-- 10. Champs de traçabilité automatiques pour les nouvelles tables
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN NEW.updated_at := pg_catalog.now(); RETURN NEW; END;
$$;
DROP TRIGGER IF EXISTS trg_members_updated_at ON public.members;
CREATE TRIGGER trg_members_updated_at BEFORE UPDATE ON public.members FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS trg_news_updated_at ON public.news;
CREATE TRIGGER trg_news_updated_at BEFORE UPDATE ON public.news FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Grants de schéma nécessaires à PostgREST
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.formations, public.numeros_officiels TO anon, authenticated;
GRANT INSERT ON public.inscriptions, public.recommandations TO anon, authenticated;
GRANT SELECT, DELETE ON public.inscriptions TO authenticated;
-- Le droit UPDATE reste limité aux colonnes statut et montant_confirme,
-- conformément au GRANT de la migration initiale.
GRANT SELECT, DELETE ON public.recommandations TO authenticated;

-- Fin de migration. Ne pas exposer la clé service_role dans le frontend.

-- 11. Suivi d'inscription : référence aléatoire + vérification du téléphone
ALTER TABLE public.inscriptions
  ADD COLUMN IF NOT EXISTS tracking_token uuid DEFAULT gen_random_uuid();
UPDATE public.inscriptions SET tracking_token = gen_random_uuid() WHERE tracking_token IS NULL;
ALTER TABLE public.inscriptions ALTER COLUMN tracking_token SET DEFAULT gen_random_uuid();
ALTER TABLE public.inscriptions ALTER COLUMN tracking_token SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_inscriptions_tracking_token
  ON public.inscriptions(tracking_token);

CREATE OR REPLACE FUNCTION public.track_division_inscription(p_token uuid, p_phone text)
RETURNS TABLE(nom_complet text, formation_nom text, statut text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT i.nom_complet, i.formation_nom, i.statut, i.created_at
  FROM public.inscriptions i
  WHERE i.tracking_token = p_token
    AND pg_catalog.regexp_replace(i.numero_whatsapp, '[^0-9]', '', 'g') =
        pg_catalog.regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g')
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.track_division_inscription(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.track_division_inscription(uuid,text) TO anon, authenticated;

-- Empêche les doubles appels d'un même nom lorsqu'aucun identifiant membre
-- ou inscription n'est associé à la ligne de présence.
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_session_name_manual
  ON public.attendance_records(session_id, lower(trim(participant_name)))
  WHERE member_id IS NULL AND inscription_id IS NULL;
-- À exécuter UNE SEULE FOIS après avoir remplacé l'adresse ci-dessous
-- par l'adresse Auth de la personne officiellement désignée.
-- Ne choisissez pas cette personne sans validation du propriétaire.
INSERT INTO public.division_roles(user_id, role)
SELECT id, 'super_admin'
FROM auth.users
WHERE lower(email) = lower('adresse-01@example.invalid')
ON CONFLICT(user_id, role) DO NOTHING;

-- Vérification
SELECT u.email, r.role
FROM public.division_roles r
JOIN auth.users u ON u.id = r.user_id
WHERE r.role = 'super_admin';

-- ============================================================
-- Séparation stricte des accès demandée
-- Exécuter cette section dans Supabase SQL Editor.
-- ============================================================

-- Rôles & accès : réservé au super administrateur.
DROP POLICY IF EXISTS "division_roles_select_admin" ON public.division_roles;
CREATE POLICY "division_roles_select_admin" ON public.division_roles
FOR SELECT TO authenticated
USING (
  public.has_division_role(ARRAY['super_admin']::text[])
  OR user_id = auth.uid()
);

DROP POLICY IF EXISTS "division_roles_manage_super_admin" ON public.division_roles;
CREATE POLICY "division_roles_manage_super_admin" ON public.division_roles
FOR ALL TO authenticated
USING (public.has_division_role(ARRAY['super_admin']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin']::text[]));

-- Journal d'activité : réservé au super administrateur.
DROP POLICY IF EXISTS "audit_admin_read" ON public.audit_logs;
CREATE POLICY "audit_admin_read" ON public.audit_logs
FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin']::text[]));

-- Boîte à idées : réservée aux conseillers et au super administrateur.
-- Aucun autre rôle responsable ne peut lire ou supprimer une recommandation.
DROP POLICY IF EXISTS "recommandations_division_roles_read" ON public.recommandations;
CREATE POLICY "recommandations_division_roles_read" ON public.recommandations
FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','counselor']::text[]));

DROP POLICY IF EXISTS "Responsables lisent recommandations" ON public.recommandations;
CREATE POLICY "Responsables lisent recommandations" ON public.recommandations
FOR SELECT TO authenticated
USING (public.has_division_role(ARRAY['super_admin','counselor']::text[]));

DROP POLICY IF EXISTS "recommandations_division_roles_delete" ON public.recommandations;
CREATE POLICY "recommandations_division_roles_delete" ON public.recommandations
FOR DELETE TO authenticated
USING (public.has_division_role(ARRAY['super_admin','counselor']::text[]));

-- 12. Dépôt et suivi des TDR régionaux
CREATE TABLE IF NOT EXISTS public.tdr_comptes_region (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  region text NOT NULL CHECK (char_length(trim(region)) BETWEEN 2 AND 80),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.tdr_comptes_region ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.region_tdr_courante()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT tr.region
  FROM public.tdr_comptes_region tr
  WHERE tr.user_id = auth.uid()
$$;
REVOKE ALL ON FUNCTION public.region_tdr_courante() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.region_tdr_courante() TO authenticated;

CREATE TABLE IF NOT EXISTS public.tdr_dossiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE RESTRICT,
  region text NOT NULL DEFAULT public.region_tdr_courante(),
  titre text NOT NULL CHECK (char_length(trim(titre)) BETWEEN 3 AND 160),
  district text NOT NULL CHECK (char_length(trim(district)) BETWEEN 2 AND 100),
  groupe text CHECK (groupe IS NULL OR char_length(trim(groupe)) BETWEEN 2 AND 120),
  description text CHECK (description IS NULL OR char_length(description) <= 1500),
  fichier_path text NOT NULL,
  statut text NOT NULL DEFAULT 'en_attente'
    CHECK (statut IN ('en_attente','valide','refuse','corrections_demandees')),
  commentaire_division text
    CHECK (commentaire_division IS NULL OR char_length(trim(commentaire_division)) BETWEEN 5 AND 1200),
  cree_le timestamptz NOT NULL DEFAULT now(),
  traite_le timestamptz,
  traite_par uuid REFERENCES auth.users(id),
  CHECK (
    fichier_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
    AND split_part(fichier_path, '/', 1) = region_user_id::text
  ),
  CHECK (
    statut NOT IN ('refuse','corrections_demandees')
    OR commentaire_division IS NOT NULL
  )
);
ALTER TABLE public.tdr_dossiers ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_tdr_dossiers_region_date
  ON public.tdr_dossiers(region_user_id, cree_le DESC);
CREATE INDEX IF NOT EXISTS idx_tdr_dossiers_statut_date
  ON public.tdr_dossiers(statut, cree_le DESC);

DROP POLICY IF EXISTS "tdr_comptes_region_lecture" ON public.tdr_comptes_region;
CREATE POLICY "tdr_comptes_region_lecture" ON public.tdr_comptes_region
FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager']::text[])
);
DROP POLICY IF EXISTS "tdr_comptes_region_gestion_super_admin" ON public.tdr_comptes_region;
CREATE POLICY "tdr_comptes_region_gestion_super_admin" ON public.tdr_comptes_region
FOR ALL TO authenticated
USING (public.has_division_role(ARRAY['super_admin']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin']::text[]));

DROP POLICY IF EXISTS "tdr_dossiers_depot_region" ON public.tdr_dossiers;
CREATE POLICY "tdr_dossiers_depot_region" ON public.tdr_dossiers
FOR INSERT TO authenticated
WITH CHECK (
  region_user_id = auth.uid()
  AND region = public.region_tdr_courante()
  AND statut = 'en_attente'
  AND commentaire_division IS NULL
  AND traite_le IS NULL
  AND traite_par IS NULL
);
DROP POLICY IF EXISTS "tdr_dossiers_lecture_region_ou_division" ON public.tdr_dossiers;
CREATE POLICY "tdr_dossiers_lecture_region_ou_division" ON public.tdr_dossiers
FOR SELECT TO authenticated
USING (
  region_user_id = auth.uid()
  OR public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager','codifor']::text[])
);
DROP POLICY IF EXISTS "tdr_dossiers_decision_division" ON public.tdr_dossiers;
CREATE POLICY "tdr_dossiers_decision_division" ON public.tdr_dossiers
FOR UPDATE TO authenticated
USING (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager','codifor']::text[]))
WITH CHECK (public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager','codifor']::text[]));

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('tdr_documents', 'tdr_documents', false, 10485760, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['application/pdf'];

DROP POLICY IF EXISTS "tdr_documents_region_upload" ON storage.objects;
CREATE POLICY "tdr_documents_region_upload" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'tdr_documents'
  AND public.region_tdr_courante() IS NOT NULL
  AND (storage.foldername(name))[1] = auth.uid()::text
  AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
);
DROP POLICY IF EXISTS "tdr_documents_region_ou_division_read" ON storage.objects;
CREATE POLICY "tdr_documents_region_ou_division_read" ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'tdr_documents'
  AND (
    (
      public.region_tdr_courante() IS NOT NULL
      AND (storage.foldername(name))[1] = auth.uid()::text
    )
    OR public.has_division_role(ARRAY['super_admin','administrator','secretary','training_manager','codifor']::text[])
  )
);
DROP POLICY IF EXISTS "tdr_documents_region_delete" ON storage.objects;
CREATE POLICY "tdr_documents_region_delete" ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'tdr_documents'
  AND public.region_tdr_courante() IS NOT NULL
  AND (storage.foldername(name))[1] = auth.uid()::text
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.tdr_comptes_region TO authenticated;
GRANT SELECT ON public.tdr_dossiers TO authenticated;
GRANT INSERT (titre, district, groupe, description, fichier_path)
ON public.tdr_dossiers TO authenticated;
GRANT UPDATE (statut, commentaire_division, traite_le, traite_par)
ON public.tdr_dossiers TO authenticated;

-- Après création d'un utilisateur dans Supabase Auth, rattacher son UUID à sa région :
-- INSERT INTO public.tdr_comptes_region(user_id, region)
-- SELECT id, 'Nom de la région' FROM auth.users WHERE lower(email) = lower('adresse-05@example.invalid');

-- ==============================================================================
-- PASS B2A: COACH WELCOME PACK LIBRARY & PRE-FILLED INVITES
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. public.trainer_library_documents + trigger + RLS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trainer_library_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  category text NOT NULL DEFAULT 'general' CHECK (
    category IN ('training_plan', 'nutrition_guide', 'check_in', 'protocol', 'general')
  ),
  storage_path text NOT NULL UNIQUE CHECK (
    storage_path ~ '^[0-9a-fA-F-]{36}/library/[0-9a-fA-F-]{36}\.pdf$'
  ),
  file_name text NOT NULL CHECK (char_length(trim(file_name)) BETWEEN 1 AND 180),
  mime_type text NOT NULL CHECK (mime_type = 'application/pdf'),
  file_size_bytes integer NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 10485760),
  include_in_welcome_pack boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trainer_library_documents_trainer_created
  ON public.trainer_library_documents (trainer_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.enforce_welcome_pack_limit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF NEW.include_in_welcome_pack = true THEN
    SELECT COUNT(*) INTO v_count
    FROM public.trainer_library_documents
    WHERE trainer_id = NEW.trainer_id
      AND include_in_welcome_pack = true
      AND id <> NEW.id;

    IF v_count >= 5 THEN
      RAISE EXCEPTION 'Maximum of 5 default welcome pack documents allowed per coach.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_welcome_pack_limit ON public.trainer_library_documents;
CREATE TRIGGER trg_enforce_welcome_pack_limit
  BEFORE INSERT OR UPDATE ON public.trainer_library_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_welcome_pack_limit();

ALTER TABLE public.trainer_library_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers can select own library documents" ON public.trainer_library_documents;
CREATE POLICY "Trainers can select own library documents"
  ON public.trainer_library_documents FOR SELECT TO authenticated
  USING (trainer_id = auth.uid());

DROP POLICY IF EXISTS "Trainers can insert own library documents" ON public.trainer_library_documents;
CREATE POLICY "Trainers can insert own library documents"
  ON public.trainer_library_documents FOR INSERT TO authenticated
  WITH CHECK (
    trainer_id = auth.uid()
    AND storage_path LIKE (auth.uid()::text || '/library/%')
  );

DROP POLICY IF EXISTS "Trainers can update own library documents" ON public.trainer_library_documents;
CREATE POLICY "Trainers can update own library documents"
  ON public.trainer_library_documents FOR UPDATE TO authenticated
  USING (trainer_id = auth.uid())
  WITH CHECK (
    trainer_id = auth.uid()
    AND storage_path LIKE (auth.uid()::text || '/library/%')
  );

DROP POLICY IF EXISTS "Trainers can delete own library documents" ON public.trainer_library_documents;
CREATE POLICY "Trainers can delete own library documents"
  ON public.trainer_library_documents FOR DELETE TO authenticated
  USING (trainer_id = auth.uid());

-- ------------------------------------------------------------------------------
-- 2. public.coach_documents reference model alterations
-- ------------------------------------------------------------------------------
ALTER TABLE public.coach_documents
  ADD COLUMN IF NOT EXISTS library_document_id uuid REFERENCES public.trainer_library_documents(id) ON DELETE SET NULL;

DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
  WHERE n.nspname = 'public'
    AND t.relname = 'coach_documents'
    AND c.contype = 'u'
    AND a.attname = 'storage_path'
  LIMIT 1;

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.coach_documents DROP CONSTRAINT %I', v_conname);
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_coach_documents_unique_library_attach
  ON public.coach_documents (trainer_id, client_id, library_document_id)
  WHERE library_document_id IS NOT NULL;

ALTER TABLE public.coach_documents
  DROP CONSTRAINT IF EXISTS coach_documents_storage_path_check;
ALTER TABLE public.coach_documents
  ADD CONSTRAINT coach_documents_storage_path_check
  CHECK (
    storage_path ~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}\.(pdf|jpg|jpeg|png|webp)$'
    OR storage_path ~ '^[0-9a-fA-F-]{36}/library/[0-9a-fA-F-]{36}\.pdf$'
  );

DROP POLICY IF EXISTS "Trainers can insert client coach documents" ON public.coach_documents;
CREATE POLICY "Trainers can insert client coach documents"
  ON public.coach_documents FOR INSERT TO authenticated
  WITH CHECK (
    trainer_id = auth.uid()
    AND (
      storage_path LIKE (auth.uid()::text || '/' || client_id::text || '/%')
      OR storage_path LIKE (auth.uid()::text || '/library/%')
    )
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = coach_documents.client_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
    )
  );

-- ------------------------------------------------------------------------------
-- 3. Private coach-documents Storage RLS for library paths
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Trainers can select library coach documents" ON storage.objects;
CREATE POLICY "Trainers can select library coach documents"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'coach-documents'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND (storage.foldername(name))[2] = 'library'
  );

DROP POLICY IF EXISTS "Trainers can upload library coach documents" ON storage.objects;
CREATE POLICY "Trainers can upload library coach documents"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'coach-documents'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND (storage.foldername(name))[2] = 'library'
  );

DROP POLICY IF EXISTS "Trainers can delete library coach documents" ON storage.objects;
CREATE POLICY "Trainers can delete library coach documents"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'coach-documents'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND (storage.foldername(name))[2] = 'library'
  );

DROP POLICY IF EXISTS "Clients can select shared library coach documents" ON storage.objects;
CREATE POLICY "Clients can select shared library coach documents"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'coach-documents'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[2] = 'library'
    AND EXISTS (
      SELECT 1 FROM public.coach_documents cd
      WHERE cd.client_id = auth.uid()
        AND cd.trainer_id = public.get_my_active_trainer_id()
        AND cd.storage_path = storage.objects.name
    )
  );

-- ------------------------------------------------------------------------------
-- 4. public.trainer_invites pre-fill columns
-- ------------------------------------------------------------------------------
ALTER TABLE public.trainer_invites
  ADD COLUMN IF NOT EXISTS client_name text,
  ADD COLUMN IF NOT EXISTS target_calories integer,
  ADD COLUMN IF NOT EXISTS target_protein integer,
  ADD COLUMN IF NOT EXISTS target_carbs integer,
  ADD COLUMN IF NOT EXISTS target_fats integer,
  ADD COLUMN IF NOT EXISTS welcome_doc_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];

ALTER TABLE public.trainer_invites
  DROP CONSTRAINT IF EXISTS trainer_invites_client_name_check;
ALTER TABLE public.trainer_invites
  ADD CONSTRAINT trainer_invites_client_name_check
  CHECK (client_name IS NULL OR char_length(trim(client_name)) <= 120);

ALTER TABLE public.trainer_invites
  DROP CONSTRAINT IF EXISTS trainer_invites_target_calories_check;
ALTER TABLE public.trainer_invites
  ADD CONSTRAINT trainer_invites_target_calories_check
  CHECK (target_calories IS NULL OR target_calories BETWEEN 1000 AND 8000);

ALTER TABLE public.trainer_invites
  DROP CONSTRAINT IF EXISTS trainer_invites_target_protein_check;
ALTER TABLE public.trainer_invites
  ADD CONSTRAINT trainer_invites_target_protein_check
  CHECK (target_protein IS NULL OR target_protein BETWEEN 30 AND 500);

ALTER TABLE public.trainer_invites
  DROP CONSTRAINT IF EXISTS trainer_invites_target_carbs_check;
ALTER TABLE public.trainer_invites
  ADD CONSTRAINT trainer_invites_target_carbs_check
  CHECK (target_carbs IS NULL OR target_carbs BETWEEN 0 AND 1000);

ALTER TABLE public.trainer_invites
  DROP CONSTRAINT IF EXISTS trainer_invites_target_fats_check;
ALTER TABLE public.trainer_invites
  ADD CONSTRAINT trainer_invites_target_fats_check
  CHECK (target_fats IS NULL OR target_fats BETWEEN 15 AND 300);

ALTER TABLE public.trainer_invites
  DROP CONSTRAINT IF EXISTS trainer_invites_welcome_doc_ids_check;
ALTER TABLE public.trainer_invites
  ADD CONSTRAINT trainer_invites_welcome_doc_ids_check
  CHECK (cardinality(welcome_doc_ids) <= 10);

-- ------------------------------------------------------------------------------
-- 5. RPCs: count_coach_storage_references & consume_trainer_invite
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.count_coach_storage_references(p_storage_path text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_docs_count integer := 0;
  v_lib_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT COUNT(*) INTO v_docs_count
  FROM public.coach_documents
  WHERE trainer_id = v_uid
    AND storage_path = p_storage_path;

  SELECT COUNT(*) INTO v_lib_count
  FROM public.trainer_library_documents
  WHERE trainer_id = v_uid
    AND storage_path = p_storage_path;

  RETURN v_docs_count + v_lib_count;
END;
$$;

REVOKE ALL ON FUNCTION public.count_coach_storage_references(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_coach_storage_references(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.consume_trainer_invite(
  p_invite_code text,
  p_user_id uuid DEFAULT NULL,
  p_consented_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_invite RECORD;
  v_max_clients integer := 1;
  v_occupied_seats integer := 0;
  v_has_prefilled_targets boolean := false;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NOT NULL AND p_user_id <> v_caller_id THEN
    RAISE EXCEPTION 'Forbidden: cannot consume invite for another user.' USING ERRCODE = '42501';
  END IF;

  IF p_consented_at IS NULL THEN
    RAISE EXCEPTION 'Data-sharing consent is required before linking with a coach.';
  END IF;

  SELECT * INTO v_invite
  FROM public.trainer_invites
  WHERE invite_code = UPPER(TRIM(p_invite_code))
    AND status = 'active'
    AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or expired invite code.';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('trainer_seat_cap:' || v_invite.trainer_id::text, 0)
  );

  SELECT COALESCE(tl.max_clients, 1) INTO v_max_clients
  FROM public.trainer_licenses tl
  WHERE tl.trainer_id = v_invite.trainer_id
    AND tl.is_active = true
    AND (tl.expires_at IS NULL OR tl.expires_at > now())
  LIMIT 1;

  IF NOT FOUND THEN
    v_max_clients := 1;
  END IF;

  SELECT COUNT(*) INTO v_occupied_seats
  FROM public.profiles p
  WHERE p.trainer_id = v_invite.trainer_id
    AND COALESCE(p.client_state, 'active') IN ('active', 'frozen')
    AND p.id <> v_caller_id;

  IF v_occupied_seats >= v_max_clients THEN
    RAISE EXCEPTION 'This coach has reached their active client seat limit.';
  END IF;

  v_has_prefilled_targets := (
    v_invite.target_calories IS NOT NULL
    OR v_invite.target_protein IS NOT NULL
    OR v_invite.target_carbs IS NOT NULL
    OR v_invite.target_fats IS NOT NULL
  );

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  UPDATE public.profiles
  SET
    trainer_id = v_invite.trainer_id,
    client_state = 'active',
    trainer_data_sharing_consented_at = COALESCE(p_consented_at, trainer_data_sharing_consented_at),
    full_name = COALESCE(
      NULLIF(TRIM(full_name), ''),
      NULLIF(TRIM(v_invite.client_name), ''),
      full_name
    ),
    target_calories = COALESCE(v_invite.target_calories, target_calories),
    target_protein = COALESCE(v_invite.target_protein, target_protein),
    target_carbs = COALESCE(v_invite.target_carbs, target_carbs),
    target_fats = COALESCE(v_invite.target_fats, target_fats),
    self_managed_macros = CASE
      WHEN v_has_prefilled_targets THEN false
      ELSE self_managed_macros
    END,
    updated_at = now()
  WHERE id = v_caller_id;

  UPDATE public.trainer_invites
  SET
    status = 'used',
    used_by_id = v_caller_id,
    used_at = now()
  WHERE id = v_invite.id;

  IF cardinality(v_invite.welcome_doc_ids) > 0 THEN
    INSERT INTO public.coach_documents (
      trainer_id,
      client_id,
      title,
      category,
      storage_path,
      file_name,
      mime_type,
      file_size_bytes,
      library_document_id
    )
    SELECT
      v_invite.trainer_id,
      v_caller_id,
      ld.title,
      ld.category,
      ld.storage_path,
      ld.file_name,
      ld.mime_type,
      ld.file_size_bytes,
      ld.id
    FROM public.trainer_library_documents ld
    WHERE ld.trainer_id = v_invite.trainer_id
      AND ld.id = ANY(v_invite.welcome_doc_ids)
    ON CONFLICT (trainer_id, client_id, library_document_id)
      WHERE library_document_id IS NOT NULL
      DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'trainer_id', v_invite.trainer_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_trainer_invite(text, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_trainer_invite(text, uuid, timestamptz) TO authenticated, service_role;

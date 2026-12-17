-- ==============================================================================
-- PASS 4A: HUMAN COACH HUB CORE (MANUAL SQL EDITOR EXECUTION ONLY)
-- Idempotent migration: IF NOT EXISTS / CREATE OR REPLACE / DROP POLICY IF EXISTS
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. public.profiles additions (Coach Check-In Days & Working Hours)
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS coach_check_in_days smallint[] NOT NULL DEFAULT '{}'::smallint[],
  ADD COLUMN IF NOT EXISTS coach_working_hours text;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_coach_check_in_days_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_coach_check_in_days_check
  CHECK (
    cardinality(coach_check_in_days) <= 7
    AND coach_check_in_days <@ ARRAY[0,1,2,3,4,5,6]::smallint[]
  );

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_coach_working_hours_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_coach_working_hours_check
  CHECK (coach_working_hours IS NULL OR char_length(coach_working_hours) <= 160);

-- ------------------------------------------------------------------------------
-- 2. Private coach-documents Storage Bucket + Storage RLS
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'coach-documents',
  'coach-documents',
  false,
  10485760,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Trainers can select coach documents" ON storage.objects;
CREATE POLICY "Trainers can select coach documents"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'coach-documents'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id::text = (storage.foldername(name))[2]
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Trainers can upload coach documents" ON storage.objects;
CREATE POLICY "Trainers can upload coach documents"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'coach-documents'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id::text = (storage.foldername(name))[2]
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Trainers can delete coach documents" ON storage.objects;
CREATE POLICY "Trainers can delete coach documents"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'coach-documents'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id::text = (storage.foldername(name))[2]
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
    )
  );
-- ------------------------------------------------------------------------------
-- 3. public.coach_documents table + indexes + RLS + RPC
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coach_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  category text NOT NULL DEFAULT 'general' CHECK (
    category IN ('training_plan', 'nutrition_guide', 'check_in', 'protocol', 'general')
  ),
  storage_path text NOT NULL UNIQUE CHECK (
    storage_path ~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}\.(pdf|jpg|jpeg|png|webp)$'
  ),
  file_name text NOT NULL CHECK (char_length(trim(file_name)) BETWEEN 1 AND 180),
  mime_type text NOT NULL CHECK (
    mime_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  ),
  file_size_bytes integer NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 10485760),
  viewed_by_client_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_coach_documents_client_created
  ON public.coach_documents (client_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_coach_documents_trainer_client_created
  ON public.coach_documents (trainer_id, client_id, created_at DESC);

ALTER TABLE public.coach_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers can select client coach documents" ON public.coach_documents;
CREATE POLICY "Trainers can select client coach documents"
  ON public.coach_documents FOR SELECT TO authenticated
  USING (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = coach_documents.client_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Trainers can insert client coach documents" ON public.coach_documents;
CREATE POLICY "Trainers can insert client coach documents"
  ON public.coach_documents FOR INSERT TO authenticated
  WITH CHECK (
    trainer_id = auth.uid()
    AND storage_path LIKE (auth.uid()::text || '/' || client_id::text || '/%')
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = coach_documents.client_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Trainers can delete client coach documents" ON public.coach_documents;
CREATE POLICY "Trainers can delete client coach documents"
  ON public.coach_documents FOR DELETE TO authenticated
  USING (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = coach_documents.client_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Clients can select own coach documents" ON public.coach_documents;
CREATE POLICY "Clients can select own coach documents"
  ON public.coach_documents FOR SELECT TO authenticated
  USING (
    client_id = auth.uid()
    AND trainer_id = public.get_my_active_trainer_id()
  );

CREATE OR REPLACE FUNCTION public.mark_coach_documents_viewed()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trainer_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  v_trainer_id := public.get_my_active_trainer_id();
  IF v_trainer_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.coach_documents
  SET viewed_by_client_at = now()
  WHERE client_id = v_uid
    AND trainer_id = v_trainer_id
    AND viewed_by_client_at IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_coach_documents_viewed() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_coach_documents_viewed() TO authenticated;

-- ------------------------------------------------------------------------------
-- 4. public.coach_qa_messages table + indexes + RLS + RPC
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coach_qa_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_role text NOT NULL CHECK (sender_role IN ('client', 'trainer')),
  body text NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 2000),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coach_qa_messages_sender_consistency CHECK (
    (sender_role = 'client' AND sender_id = client_id)
    OR (sender_role = 'trainer' AND sender_id = trainer_id)
  )
);

CREATE INDEX IF NOT EXISTS idx_coach_qa_messages_client_created
  ON public.coach_qa_messages (client_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_coach_qa_messages_unread
  ON public.coach_qa_messages (client_id, sender_role)
  WHERE read_at IS NULL;

ALTER TABLE public.coach_qa_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clients can select own coach qa messages" ON public.coach_qa_messages;
CREATE POLICY "Clients can select own coach qa messages"
  ON public.coach_qa_messages FOR SELECT TO authenticated
  USING (
    client_id = auth.uid()
    AND trainer_id = public.get_my_active_trainer_id()
  );

DROP POLICY IF EXISTS "Clients can insert own coach qa messages" ON public.coach_qa_messages;
CREATE POLICY "Clients can insert own coach qa messages"
  ON public.coach_qa_messages FOR INSERT TO authenticated
  WITH CHECK (
    client_id = auth.uid()
    AND sender_id = auth.uid()
    AND sender_role = 'client'
    AND trainer_id = public.get_my_active_trainer_id()
  );

DROP POLICY IF EXISTS "Trainers can select client coach qa messages" ON public.coach_qa_messages;
CREATE POLICY "Trainers can select client coach qa messages"
  ON public.coach_qa_messages FOR SELECT TO authenticated
  USING (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = coach_qa_messages.client_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Trainers can insert client coach qa messages" ON public.coach_qa_messages;
CREATE POLICY "Trainers can insert client coach qa messages"
  ON public.coach_qa_messages FOR INSERT TO authenticated
  WITH CHECK (
    trainer_id = auth.uid()
    AND sender_id = auth.uid()
    AND sender_role = 'trainer'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = coach_qa_messages.client_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
    )
  );

CREATE OR REPLACE FUNCTION public.mark_coach_qa_read(p_client_id uuid DEFAULT auth.uid())
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trainer_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_client_id IS NULL THEN
    RETURN;
  END IF;

  IF v_uid = p_client_id THEN
    v_trainer_id := public.get_my_active_trainer_id();
    IF v_trainer_id IS NULL THEN
      RETURN;
    END IF;

    UPDATE public.coach_qa_messages
    SET read_at = now()
    WHERE client_id = v_uid
      AND trainer_id = v_trainer_id
      AND sender_role = 'trainer'
      AND read_at IS NULL;
  ELSIF EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = p_client_id
      AND p.trainer_id = v_uid
      AND p.client_state <> 'deactivated'
  ) THEN
    UPDATE public.coach_qa_messages
    SET read_at = now()
    WHERE client_id = p_client_id
      AND trainer_id = v_uid
      AND sender_role = 'client'
      AND read_at IS NULL;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_coach_qa_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_coach_qa_read(uuid) TO authenticated;

-- ------------------------------------------------------------------------------
-- 5. RLS-Safe Clickable Notification Triggers
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_on_coach_document_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trainer_name text;
BEGIN
  SELECT COALESCE(NULLIF(trim(full_name), ''), 'Your Coach')
  INTO v_trainer_name
  FROM public.profiles
  WHERE id = NEW.trainer_id;

  v_trainer_name := COALESCE(v_trainer_name, 'Your Coach');

  INSERT INTO public.notifications (
    user_id,
    type,
    title,
    message,
    deep_link,
    action_payload,
    is_read
  )
  VALUES (
    NEW.client_id,
    'coach_document',
    'New document from ' || v_trainer_name,
    COALESCE(NULLIF(trim(NEW.title), ''), 'Shared a new document'),
    '/coach-hub?tab=documents',
    jsonb_build_object(
      'route', '/coach-hub',
      'tab', 'documents',
      'document_id', NEW.id
    ),
    false
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_coach_document_insert ON public.coach_documents;
CREATE TRIGGER trg_notify_coach_document_insert
  AFTER INSERT ON public.coach_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_on_coach_document_insert();

CREATE OR REPLACE FUNCTION public.notify_on_coach_qa_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trainer_name text;
  v_client_name text;
BEGIN
  IF NEW.sender_role = 'trainer' THEN
    SELECT COALESCE(NULLIF(trim(full_name), ''), 'Your Coach')
    INTO v_trainer_name
    FROM public.profiles
    WHERE id = NEW.trainer_id;

    v_trainer_name := COALESCE(v_trainer_name, 'Your Coach');

    INSERT INTO public.notifications (
      user_id,
      type,
      title,
      message,
      deep_link,
      action_payload,
      is_read
    )
    VALUES (
      NEW.client_id,
      'coach_qa_reply',
      'Reply from ' || v_trainer_name,
      left(trim(NEW.body), 140),
      '/coach-hub?tab=qa',
      jsonb_build_object(
        'route', '/coach-hub',
        'tab', 'qa',
        'message_id', NEW.id
      ),
      false
    );
  ELSIF NEW.sender_role = 'client' THEN
    SELECT COALESCE(NULLIF(trim(full_name), ''), 'Your Client')
    INTO v_client_name
    FROM public.profiles
    WHERE id = NEW.client_id;

    v_client_name := COALESCE(v_client_name, 'Your Client');

    INSERT INTO public.notifications (
      user_id,
      type,
      title,
      message,
      deep_link,
      action_payload,
      is_read
    )
    VALUES (
      NEW.trainer_id,
      'client_qa_question',
      'New question from ' || v_client_name,
      left(trim(NEW.body), 140),
      '/client/' || NEW.client_id::text,
      jsonb_build_object(
        'route', '/client/' || NEW.client_id::text,
        'client_id', NEW.client_id,
        'message_id', NEW.id
      ),
      false
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_coach_qa_insert ON public.coach_qa_messages;
CREATE TRIGGER trg_notify_coach_qa_insert
  AFTER INSERT ON public.coach_qa_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_on_coach_qa_insert();


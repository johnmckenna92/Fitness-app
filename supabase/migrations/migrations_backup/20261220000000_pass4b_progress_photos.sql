-- ==============================================================================
-- PASS 4B: PROGRESS PHOTO CHECK-INS, REQUESTS & PRIVATE STORAGE BUCKET
-- Manual execution ONLY in Supabase SQL Editor (idempotent)
-- ==============================================================================

-- 1. PRIVATE STORAGE BUCKET: progress-photos (5 MB cap, JPEG/WebP only)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'progress-photos',
  'progress-photos',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage RLS on storage.objects for progress-photos
-- Deterministic path: {user_id}/{YYYY-MM-DD}/{angle}_{photo_id}.jpg
DROP POLICY IF EXISTS "Clients can view own progress photos" ON storage.objects;
CREATE POLICY "Clients can view own progress photos"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'progress-photos'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND (storage.foldername(name))[2] ~ '^\d{4}-\d{2}-\d{2}$'
  );

DROP POLICY IF EXISTS "Clients can upload own progress photos" ON storage.objects;
CREATE POLICY "Clients can upload own progress photos"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'progress-photos'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND (storage.foldername(name))[2] ~ '^\d{4}-\d{2}-\d{2}$'
  );

DROP POLICY IF EXISTS "Clients can delete own progress photos" ON storage.objects;
CREATE POLICY "Clients can delete own progress photos"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'progress-photos'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND (storage.foldername(name))[2] ~ '^\d{4}-\d{2}-\d{2}$'
  );

DROP POLICY IF EXISTS "Active consented trainers can view client progress photos" ON storage.objects;
CREATE POLICY "Active consented trainers can view client progress photos"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'progress-photos'
    AND array_length(storage.foldername(name), 1) = 2
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id::text = (storage.foldername(name))[1]
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );

-- 2. TABLE: public.progress_photo_requests
CREATE TABLE IF NOT EXISTS public.progress_photo_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  due_date date,
  note text CHECK (note IS NULL OR char_length(note) <= 280),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'dismissed')),
  completed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_progress_photo_requests_client_status
  ON public.progress_photo_requests (client_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_progress_photo_requests_trainer_client
  ON public.progress_photo_requests (trainer_id, client_id, created_at DESC);

ALTER TABLE public.progress_photo_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers can view own client photo requests" ON public.progress_photo_requests;
CREATE POLICY "Trainers can view own client photo requests"
  ON public.progress_photo_requests FOR SELECT
  TO authenticated
  USING (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = progress_photo_requests.client_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );

DROP POLICY IF EXISTS "Trainers can create client photo requests" ON public.progress_photo_requests;
CREATE POLICY "Trainers can create client photo requests"
  ON public.progress_photo_requests FOR INSERT
  TO authenticated
  WITH CHECK (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = progress_photo_requests.client_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );

DROP POLICY IF EXISTS "Trainers can update client photo requests" ON public.progress_photo_requests;
CREATE POLICY "Trainers can update client photo requests"
  ON public.progress_photo_requests FOR UPDATE
  TO authenticated
  USING (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = progress_photo_requests.client_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  )
  WITH CHECK (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = progress_photo_requests.client_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );

DROP POLICY IF EXISTS "Clients can view own photo requests" ON public.progress_photo_requests;
CREATE POLICY "Clients can view own photo requests"
  ON public.progress_photo_requests FOR SELECT
  TO authenticated
  USING (
    client_id = auth.uid()
    AND trainer_id = public.get_my_active_trainer_id()
  );

DROP POLICY IF EXISTS "Clients can update own photo requests" ON public.progress_photo_requests;
CREATE POLICY "Clients can update own photo requests"
  ON public.progress_photo_requests FOR UPDATE
  TO authenticated
  USING (
    client_id = auth.uid()
    AND trainer_id = public.get_my_active_trainer_id()
  )
  WITH CHECK (
    client_id = auth.uid()
    AND trainer_id = public.get_my_active_trainer_id()
  );

-- Notification trigger on new progress photo request
CREATE OR REPLACE FUNCTION public.notify_progress_photo_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_coach_name text;
  v_message text;
  v_due_text text;
  v_note_snippet text;
BEGIN
  SELECT COALESCE(NULLIF(trim(full_name), ''), 'Your Coach')
  INTO v_coach_name
  FROM public.profiles
  WHERE id = NEW.trainer_id;

  v_coach_name := COALESCE(NULLIF(trim(v_coach_name), ''), 'Your Coach');

  v_message := v_coach_name || ' has requested a progress photo check-in.';
  IF NEW.due_date IS NOT NULL THEN
    v_due_text := to_char(NEW.due_date, 'DD Mon YYYY');
    v_message := v_coach_name || ' has requested a progress photo check-in by ' || v_due_text || '.';
  END IF;

  IF NEW.note IS NOT NULL AND char_length(trim(NEW.note)) > 0 THEN
    v_note_snippet := left(trim(NEW.note), 120);
    v_message := v_message || ' Note: ' || v_note_snippet;
  END IF;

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
    'progress_photo_request',
    'Progress Photo Check-In Requested',
    v_message,
    '/progress-photos?requestId=' || NEW.id::text,
    jsonb_build_object(
      'route', '/progress-photos',
      'request_id', NEW.id,
      'due_date', NEW.due_date
    ),
    false
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_progress_photo_request ON public.progress_photo_requests;
CREATE TRIGGER trg_notify_progress_photo_request
  AFTER INSERT ON public.progress_photo_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_progress_photo_request();

-- 3. TABLE: public.progress_photos
CREATE TABLE IF NOT EXISTS public.progress_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  check_in_date date NOT NULL,
  angle text NOT NULL CHECK (angle IN ('front', 'side', 'back')),
  storage_path text NOT NULL UNIQUE,
  weight_kg numeric(5,2) CHECK (weight_kg IS NULL OR (weight_kg > 0 AND weight_kg < 500)),
  social_sharing_consent boolean NOT NULL DEFAULT false,
  social_consent_updated_at timestamp with time zone,
  request_id uuid REFERENCES public.progress_photo_requests(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT progress_photos_storage_path_format CHECK (
    storage_path ~ ('^' || user_id::text || '/[0-9]{4}-[0-9]{2}-[0-9]{2}/(front|side|back)_[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.jpg$')
  )
);

CREATE INDEX IF NOT EXISTS idx_progress_photos_user_date_angle
  ON public.progress_photos (user_id, check_in_date DESC, angle);

CREATE INDEX IF NOT EXISTS idx_progress_photos_user_angle_date_asc
  ON public.progress_photos (user_id, angle, check_in_date ASC);

ALTER TABLE public.progress_photos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clients can view own progress photos rows" ON public.progress_photos;
CREATE POLICY "Clients can view own progress photos rows"
  ON public.progress_photos FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Clients can insert own progress photos rows" ON public.progress_photos;
CREATE POLICY "Clients can insert own progress photos rows"
  ON public.progress_photos FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND storage_path LIKE auth.uid()::text || '/%'
  );

DROP POLICY IF EXISTS "Clients can update own progress photos rows" ON public.progress_photos;
CREATE POLICY "Clients can update own progress photos rows"
  ON public.progress_photos FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND storage_path LIKE auth.uid()::text || '/%'
  );

DROP POLICY IF EXISTS "Clients can delete own progress photos rows" ON public.progress_photos;
CREATE POLICY "Clients can delete own progress photos rows"
  ON public.progress_photos FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Active consented trainers can view client progress photos rows" ON public.progress_photos;
CREATE POLICY "Active consented trainers can view client progress photos rows"
  ON public.progress_photos FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = progress_photos.user_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );
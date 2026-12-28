-- Pass 8: Ensure private 'pt-notes' Storage bucket exists for custom recipe photos
-- and harden storage.objects RLS policies with (select auth.uid()).
-- Manual execution only in Supabase SQL Editor.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'pt-notes',
  'pt-notes',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = GREATEST(COALESCE(storage.buckets.file_size_limit, 0), 10485760),
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

DROP POLICY IF EXISTS "Users manage own pt-notes" ON storage.objects;
DROP POLICY IF EXISTS "Users select own or client pt-notes" ON storage.objects;
DROP POLICY IF EXISTS "Users insert own pt-notes" ON storage.objects;
DROP POLICY IF EXISTS "Users update own pt-notes" ON storage.objects;
DROP POLICY IF EXISTS "Users delete own pt-notes" ON storage.objects;

CREATE POLICY "Users select own or client pt-notes"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'pt-notes'
    AND (
      (storage.foldername(name))[1] = (select auth.uid())::text
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id::text = (storage.foldername(name))[1]
          AND p.trainer_id = (select auth.uid())
          AND p.client_state <> 'deactivated'
          AND p.trainer_data_sharing_consented_at IS NOT NULL
      )
    )
  );

CREATE POLICY "Users insert own pt-notes"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'pt-notes'
    AND (storage.foldername(name))[1] = (select auth.uid())::text
  );

CREATE POLICY "Users update own pt-notes"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'pt-notes'
    AND (storage.foldername(name))[1] = (select auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'pt-notes'
    AND (storage.foldername(name))[1] = (select auth.uid())::text
  );

CREATE POLICY "Users delete own pt-notes"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'pt-notes'
    AND (storage.foldername(name))[1] = (select auth.uid())::text
  );

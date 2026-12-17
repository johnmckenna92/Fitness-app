-- ============================================================================
-- Pass B1: Progress Photos 2-Layer Privacy, Same-Day Angle Uniqueness &
-- Authenticated Blob Streaming Storage Hardening
-- Apply manually in Supabase SQL Editor (do NOT use `supabase db push`).
-- ============================================================================

-- 1. Add 2-layer privacy columns to public.progress_photos
ALTER TABLE public.progress_photos
  ADD COLUMN IF NOT EXISTS shared_with_trainer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS testimonial_consent boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS shared_updated_at timestamptz;

-- 2. Idempotent backfill from legacy social_sharing_consent / social_consent_updated_at
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'progress_photos'
      AND column_name = 'social_sharing_consent'
  ) THEN
    EXECUTE $sql$
      UPDATE public.progress_photos
      SET
        shared_with_trainer = COALESCE(social_sharing_consent, false),
        testimonial_consent = COALESCE(social_sharing_consent, false),
        shared_updated_at = social_consent_updated_at
    $sql$;
  END IF;
END $$;

ALTER TABLE public.progress_photos
  DROP COLUMN IF EXISTS social_sharing_consent,
  DROP COLUMN IF EXISTS social_consent_updated_at;

-- 3. Enforce testimonial_consent requires shared_with_trainer
ALTER TABLE public.progress_photos
  DROP CONSTRAINT IF EXISTS progress_photos_testimonial_requires_shared;

ALTER TABLE public.progress_photos
  ADD CONSTRAINT progress_photos_testimonial_requires_shared
  CHECK (testimonial_consent = false OR shared_with_trainer = true);

-- 4. Deterministically deduplicate same-day, same-angle rows (keep newest)
WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY user_id, check_in_date, angle
      ORDER BY created_at DESC, id DESC
    ) AS rn
  FROM public.progress_photos
)
DELETE FROM public.progress_photos p
USING ranked r
WHERE p.id = r.id
  AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_progress_photos_unique_user_date_angle
  ON public.progress_photos (user_id, check_in_date, angle);

-- 5. Tighten trainer SELECT RLS on public.progress_photos to shared_with_trainer = true
DROP POLICY IF EXISTS "Active consented trainers can view client progress photos rows" ON public.progress_photos;
CREATE POLICY "Active consented trainers can view client progress photos rows"
  ON public.progress_photos FOR SELECT
  TO authenticated
  USING (
    shared_with_trainer = true
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = progress_photos.user_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );

-- 6. Drop direct trainer SELECT policy on storage.objects so trainers must stream
--    shared photos through the authenticated get-client-progress-photo Edge Function
--    (preserves client's own storage.objects policies untouched).
DROP POLICY IF EXISTS "Active consented trainers can view client progress photos" ON storage.objects;

-- 7. Verification note:
--    public.user_meal_slots RLS already permits active linked trainers full CRUD
--    (created in 20261217000000_batch2_meal_slots_and_pt_recipe_lists.sql).

-- ==============================================================================
-- PHASE 2: SELF-HOSTED EXERCISE VISUALS (public.exercises.image_url + Storage)
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via `supabase db push` or `supabase migration up`.
-- ==============================================================================

-- 1. Add nullable self-hosted WebP image_url column to public.exercises
ALTER TABLE public.exercises
  ADD COLUMN IF NOT EXISTS image_url text;

-- Enforce self-hosted exercise-visuals WebP URLs only (zero third-party hotlinking)
ALTER TABLE public.exercises
  DROP CONSTRAINT IF EXISTS exercises_image_url_valid;

ALTER TABLE public.exercises
  ADD CONSTRAINT exercises_image_url_valid CHECK (
    image_url IS NULL
    OR image_url ~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/exercise-visuals/[a-z0-9-]+\.webp$'
  );

-- 2. Create public-read `exercise-visuals` Storage bucket (500 KB cap, WebP only)
-- Zero client INSERT/UPDATE/DELETE policies; uploads occur via offline service-role script only.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'exercise-visuals',
  'exercise-visuals',
  true,
  512000,
  ARRAY['image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public read access for exercise-visuals" ON storage.objects;
CREATE POLICY "Public read access for exercise-visuals"
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'exercise-visuals');

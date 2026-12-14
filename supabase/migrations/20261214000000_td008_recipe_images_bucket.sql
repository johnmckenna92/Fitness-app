-- ==============================================================================
-- TD-008: Public Storage Bucket & Read Policy for Owned UK Recipe Images
-- ==============================================================================
-- Run manually in the Supabase SQL Editor (do NOT run `supabase db push`).
-- Zero public write/update/delete policies; uploads happen via service-role CLI/scripts only.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'recipe-images',
  'recipe-images',
  true,
  2097152,
  ARRAY['image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public read access for recipe-images" ON storage.objects;
CREATE POLICY "Public read access for recipe-images"
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'recipe-images');

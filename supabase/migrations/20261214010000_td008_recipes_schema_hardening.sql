-- TD-008 Version-Control Record: public.recipes schema hardening + recipes_id_seq
-- Already executed live in Supabase; retained for migration history only.
BEGIN;

CREATE SEQUENCE IF NOT EXISTS public.recipes_id_seq;

ALTER TABLE public.recipes
  ALTER COLUMN id SET DEFAULT nextval('public.recipes_id_seq'::regclass);

SELECT setval(
  'public.recipes_id_seq',
  COALESCE((SELECT MAX(id) FROM public.recipes), 1),
  true
);

ALTER TABLE public.recipes
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS meal_types text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS allergens text[] NOT NULL DEFAULT '{}'::text[];

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'recipes'
      AND column_name = 'tags'
      AND data_type = 'jsonb'
  ) THEN
    ALTER TABLE public.recipes
      ALTER COLUMN tags DROP DEFAULT,
      ALTER COLUMN tags TYPE text[]
      USING COALESCE(
        ARRAY(SELECT jsonb_array_elements_text(tags)),
        '{}'::text[]
      ),
      ALTER COLUMN tags SET DEFAULT '{}'::text[],
      ALTER COLUMN tags SET NOT NULL;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_recipes_slug_unique
  ON public.recipes (slug)
  WHERE slug IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_recipes_tags_gin
  ON public.recipes USING gin (tags);

CREATE INDEX IF NOT EXISTS idx_recipes_meal_types_gin
  ON public.recipes USING gin (meal_types);

CREATE INDEX IF NOT EXISTS idx_recipes_allergens_gin
  ON public.recipes USING gin (allergens);

COMMIT;

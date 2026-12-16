-- Batch 1: Defence-in-depth hard_exclusions in match_recipes_vector + recipe_bookmarks uniqueness verification
-- Review carefully and execute manually in the Supabase SQL Editor.

BEGIN;

-- 1. Harden public.match_recipes_vector with title matching, term-specific *-free stripping, and singularised stems
DROP FUNCTION IF EXISTS public.match_recipes_vector(uuid, integer, numeric);

CREATE FUNCTION public.match_recipes_vector(
  p_user_id uuid DEFAULT auth.uid(),
  p_limit int DEFAULT 20,
  p_threshold numeric DEFAULT 0.0
)
RETURNS TABLE (
  id bigint,
  slug text,
  source text,
  title text,
  description text,
  images jsonb,
  tags text[],
  meal_types text[],
  allergens text[],
  ingredients jsonb,
  ingredient_quantities jsonb,
  instructions jsonb,
  calories numeric,
  protein numeric,
  carbs numeric,
  fats numeric,
  saturated_fats numeric,
  cholesterol numeric,
  sodium numeric,
  fiber numeric,
  sugar numeric,
  servings numeric,
  cook_time text,
  prep_time text,
  total_time text,
  image_url text,
  has_valid_image boolean,
  similarity numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_taste_profile extensions.vector(1536);
  v_hard_exclusions text[];
  v_limit int := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 200);
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;

  -- Defence-in-depth caller identity check: blocks anon and cross-user authenticated calls.
  IF session_user NOT IN ('postgres', 'supabase_admin')
    AND COALESCE(auth.role(), '') <> 'service_role'
    AND (auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid())
  THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT p.taste_profile, COALESCE(p.hard_exclusions, '{}'::text[])
  INTO v_taste_profile, v_hard_exclusions
  FROM public.profiles p
  WHERE p.id = p_user_id;

  -- Cold-start & legacy zero-vector guard: prevents NaN cosine distance in pgvector.
  IF v_taste_profile IS NULL OR (v_taste_profile <#> v_taste_profile) = 0 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.slug,
    r.source,
    r.title,
    r.description,
    r.images,
    r.tags,
    r.meal_types,
    r.allergens,
    r.ingredients,
    r.ingredient_quantities,
    r.instructions,
    r.calories,
    r.protein,
    r.carbs,
    r.fats,
    r.saturated_fats,
    r.cholesterol,
    r.sodium,
    r.fiber,
    r.sugar,
    r.servings,
    r.cook_time,
    r.prep_time,
    r.total_time,
    r.image_url,
    r.has_valid_image,
    (1 - (r.embedding <=> v_taste_profile))::numeric AS similarity
  FROM public.recipes r
  WHERE r.embedding IS NOT NULL
    AND r.source <> 'fatsecret_cache'
    AND (
      (r.source = 'macrostack_catalog' AND r.has_valid_image = true)
      OR (r.is_community = true AND r.moderation_status = 'approved' AND r.has_valid_image = true)
      OR r.user_id = p_user_id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.swipes s
      WHERE s.user_id = p_user_id
        AND s.recipe_id = r.id
        AND s.direction IN ('left', 'dislike')
    )
    -- Exclude recipes matching profiles.hard_exclusions (or singularised stems) against allergens[], ingredients, or title (with term-specific *-free stripping).
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(v_hard_exclusions) AS excl,
      LATERAL (
        SELECT
          lower(btrim(excl)) AS raw_term,
          regexp_replace(lower(btrim(excl)), 's$', '') AS stem_term
      ) AS terms
      WHERE terms.raw_term <> ''
        AND (
          EXISTS (
            SELECT 1
            FROM unnest(COALESCE(r.allergens, '{}'::text[])) AS a
            WHERE lower(a) = terms.raw_term
               OR (length(terms.stem_term) >= 3 AND lower(a) LIKE ('%' || terms.stem_term || '%'))
          )
          OR COALESCE(r.ingredients::text, '') ILIKE ('%' || terms.raw_term || '%')
          OR (length(terms.stem_term) >= 3 AND COALESCE(r.ingredients::text, '') ILIKE ('%' || terms.stem_term || '%'))
          OR (
            regexp_replace(
              lower(COALESCE(r.title, '')),
              '\m' || regexp_replace(terms.raw_term, '([.*+?^${}()|\[\]\\])', '\\\1', 'g') || '\s*[-\s]free\M',
              ' ',
              'gi'
            ) LIKE ('%' || terms.raw_term || '%')
          )
          OR (
            length(terms.stem_term) >= 3
            AND regexp_replace(
              lower(COALESCE(r.title, '')),
              '\m' || regexp_replace(terms.stem_term, '([.*+?^${}()|\[\]\\])', '\\\1', 'g') || '\s*[-\s]free\M',
              ' ',
              'gi'
            ) LIKE ('%' || terms.stem_term || '%')
          )
        )
    )
    AND (1 - (r.embedding <=> v_taste_profile))::numeric >= COALESCE(p_threshold, 0.0)
  ORDER BY r.embedding <=> v_taste_profile ASC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.match_recipes_vector(uuid, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_recipes_vector(uuid, integer, numeric) TO authenticated, service_role;

-- 2. Deduplicate any legacy duplicate rows in public.recipe_bookmarks and ensure UNIQUE (user_id, recipe_id)
DELETE FROM public.recipe_bookmarks a
USING public.recipe_bookmarks b
WHERE a.ctid < b.ctid
  AND a.user_id = b.user_id
  AND a.recipe_id = b.recipe_id;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'recipe_bookmarks'
      AND c.contype IN ('p', 'u')
  ) THEN
    ALTER TABLE public.recipe_bookmarks
      ADD CONSTRAINT recipe_bookmarks_user_recipe_unique UNIQUE (user_id, recipe_id);
  END IF;
END $$;

COMMIT;

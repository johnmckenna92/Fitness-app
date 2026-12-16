-- TD-009: Harden public.swipes RLS and public.match_recipes_vector
-- Review carefully and execute manually in the Supabase SQL Editor.

BEGIN;

-- 1. Least-privilege Row-Level Security on public.swipes
ALTER TABLE public.swipes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own swipes" ON public.swipes;
DROP POLICY IF EXISTS "Users can view their own swipes" ON public.swipes;
DROP POLICY IF EXISTS "Users can view own swipes" ON public.swipes;
CREATE POLICY "Users can view own swipes"
  ON public.swipes
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own swipes" ON public.swipes;
DROP POLICY IF EXISTS "Users can insert their own swipes" ON public.swipes;
DROP POLICY IF EXISTS "Users can insert own swipes" ON public.swipes;
CREATE POLICY "Users can insert own swipes"
  ON public.swipes
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own swipes" ON public.swipes;
CREATE POLICY "Users can delete own swipes"
  ON public.swipes
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- 2. Hardened match_recipes_vector RPC (drop legacy OUT row type first)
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
    -- fetch_catalog excludes only left/disliked swipes so right-swiped/liked recipes remain discoverable.
    AND NOT EXISTS (
      SELECT 1
      FROM public.swipes s
      WHERE s.user_id = p_user_id
        AND s.recipe_id = r.id
        AND s.direction IN ('left', 'dislike')
    )
    -- Exclude recipes matching profiles.hard_exclusions against allergens[] or ingredients jsonb.
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(v_hard_exclusions) AS excl
      WHERE btrim(excl) <> ''
        AND (
          EXISTS (
            SELECT 1
            FROM unnest(COALESCE(r.allergens, '{}'::text[])) AS a
            WHERE lower(a) = lower(btrim(excl))
          )
          OR COALESCE(r.ingredients::text, '') ILIKE ('%' || btrim(excl) || '%')
        )
    )
    AND (1 - (r.embedding <=> v_taste_profile))::numeric >= COALESCE(p_threshold, 0.0)
  ORDER BY r.embedding <=> v_taste_profile ASC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.match_recipes_vector(uuid, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_recipes_vector(uuid, integer, numeric) TO authenticated, service_role;

COMMIT;

-- Verification query
SELECT
  has_function_privilege('anon', 'public.match_recipes_vector(uuid, integer, numeric)', 'EXECUTE') AS anon_can_execute,
  has_function_privilege('authenticated', 'public.match_recipes_vector(uuid, integer, numeric)', 'EXECUTE') AS authenticated_can_execute,
  has_function_privilege('service_role', 'public.match_recipes_vector(uuid, integer, numeric)', 'EXECUTE') AS service_role_can_execute,
  (SELECT COUNT(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'swipes') AS swipes_policy_count;
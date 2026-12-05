-- ==============================================================================
-- STAGE 1: PGVECTOR, FEATURE FLAGS & SWIPE ENGINE FOUNDATION
-- Migration: 20261112000000_vector_and_feature_flags.sql
-- ==============================================================================

-- 1. Enable pgvector extension in extensions schema
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

-- 2. Feature Flags Architecture
CREATE TABLE IF NOT EXISTS public.feature_flags (
  feature_name TEXT PRIMARY KEY,
  is_active BOOLEAN NOT NULL DEFAULT false,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable RLS on feature_flags
ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;

-- Allow read access to all authenticated and anonymous clients
CREATE POLICY "Allow public read access to feature_flags"
ON public.feature_flags
FOR SELECT
TO authenticated, anon
USING (true);

-- Insert baseline marketplace feature flag
INSERT INTO public.feature_flags (feature_name, is_active, description)
VALUES ('marketplace', false, 'Client and Coach add-ons marketplace')
ON CONFLICT (feature_name) DO NOTHING;

-- 3. Enhance Profiles with beta_tester, target_macros, taste_profile, and hard_exclusions
ALTER TABLE public.profiles
ADD COLUMN IF NOT EXISTS beta_tester BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS target_macros JSONB DEFAULT NULL,
ADD COLUMN IF NOT EXISTS taste_profile extensions.vector(1536) DEFAULT NULL,
ADD COLUMN IF NOT EXISTS hard_exclusions TEXT[] DEFAULT '{}'::text[];

CREATE INDEX IF NOT EXISTS idx_profiles_beta_tester 
ON public.profiles(beta_tester) 
WHERE beta_tester = true;

-- 4. Feature Flag Evaluator RPC Function
CREATE OR REPLACE FUNCTION public.is_feature_enabled(
  p_feature_name TEXT,
  p_user_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_is_active BOOLEAN;
  v_is_beta BOOLEAN := false;
BEGIN
  SELECT is_active INTO v_is_active
  FROM public.feature_flags
  WHERE feature_name = p_feature_name;

  IF v_is_active IS TRUE THEN
    RETURN true;
  END IF;

  IF p_user_id IS NOT NULL THEN
    SELECT COALESCE(beta_tester, false) INTO v_is_beta
    FROM public.profiles
    WHERE id = p_user_id;

    IF v_is_beta IS TRUE THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION public.is_feature_enabled(TEXT, UUID) TO authenticated, anon;

-- 5. Enhance Recipes with 1536-dimension Embedding Vector
ALTER TABLE public.recipes
ADD COLUMN IF NOT EXISTS embedding extensions.vector(1536) DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_recipes_embedding_hnsw
ON public.recipes
USING hnsw (embedding extensions.vector_cosine_ops);

-- 6. Swipes Ledger Table
CREATE TABLE IF NOT EXISTS public.swipes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipe_id BIGINT NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('right', 'left', 'like', 'dislike')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_swipes_user_id ON public.swipes(user_id);
CREATE INDEX IF NOT EXISTS idx_swipes_recipe_id ON public.swipes(recipe_id);
CREATE INDEX IF NOT EXISTS idx_swipes_user_recipe ON public.swipes(user_id, recipe_id);
CREATE INDEX IF NOT EXISTS idx_swipes_created_at ON public.swipes(created_at DESC);

ALTER TABLE public.swipes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own swipes"
ON public.swipes
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own swipes"
ON public.swipes
FOR INSERT
TO authenticated


-- 7. RPC Matching Function: Vector Similarity & Hard Exclusions
CREATE OR REPLACE FUNCTION public.match_recipes_vector(
  p_user_id UUID DEFAULT auth.uid(),
  p_limit INT DEFAULT 20,
  p_threshold NUMERIC DEFAULT 0.0
)
RETURNS TABLE (
  id BIGINT,
  title TEXT,
  images JSONB,
  tags JSONB,
  ingredients JSONB,
  ingredient_quantities JSONB,
  instructions JSONB,
  calories NUMERIC,
  protein NUMERIC,
  carbs NUMERIC,
  fats NUMERIC,
  saturated_fats NUMERIC,
  cholesterol NUMERIC,
  sodium NUMERIC,
  fiber NUMERIC,
  sugar NUMERIC,
  servings NUMERIC,
  cook_time TEXT,
  prep_time TEXT,
  total_time TEXT,
  image_url TEXT,
  has_valid_image BOOLEAN,
  similarity NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id UUID;
  v_taste_profile extensions.vector(1536);
  v_hard_exclusions TEXT[];
BEGIN
  v_user_id := COALESCE(p_user_id, auth.uid());
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID not provided or unauthenticated';
  END IF;

  SELECT taste_profile, COALESCE(hard_exclusions, '{}'::text[])
  INTO v_taste_profile, v_hard_exclusions
  FROM public.profiles
  WHERE id = v_user_id;

  -- Fallback if user does not yet have a taste profile vector
  IF v_taste_profile IS NULL THEN
    RETURN QUERY
    SELECT 
      r.id,
      r.title,
      r.images,
      r.tags,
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
      0.0::numeric AS similarity
    FROM public.recipes r
    WHERE 
      NOT EXISTS (
        SELECT 1 FROM public.swipes s 
        WHERE s.user_id = v_user_id AND s.recipe_id = r.id
      )
      AND (
        cardinality(v_hard_exclusions) = 0
        OR NOT (
          EXISTS (
            SELECT 1 
            FROM jsonb_array_elements_text(COALESCE(r.ingredients, '[]'::jsonb)) ing
            CROSS JOIN unnest(v_hard_exclusions) excl
            WHERE LOWER(ing) LIKE '%' || LOWER(TRIM(excl)) || '%'
          )
          OR EXISTS (
            SELECT 1 
            FROM jsonb_array_elements_text(COALESCE(r.tags, '[]'::jsonb)) tag
            CROSS JOIN unnest(v_hard_exclusions) excl
            WHERE LOWER(tag) LIKE '%' || LOWER(TRIM(excl)) || '%'
          )
        )
      )
    ORDER BY r.id DESC
    LIMIT p_limit;
    RETURN;
  END IF;

  -- Vector Search with Cosine Similarity, Swipes Exclusion & Hard Exclusions Filter
  RETURN QUERY
  SELECT 
    r.id,
    r.title,
    r.images,
    r.tags,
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
  WHERE 
    r.embedding IS NOT NULL
    AND (1 - (r.embedding <=> v_taste_profile)) >= p_threshold
    AND NOT EXISTS (
      SELECT 1 FROM public.swipes s 
      WHERE s.user_id = v_user_id AND s.recipe_id = r.id
    )
    AND (
      cardinality(v_hard_exclusions) = 0
      OR NOT (
        EXISTS (
          SELECT 1 
          FROM jsonb_array_elements_text(COALESCE(r.ingredients, '[]'::jsonb)) ing
          CROSS JOIN unnest(v_hard_exclusions) excl
          WHERE LOWER(ing) LIKE '%' || LOWER(TRIM(excl)) || '%'
        )
        OR EXISTS (
          SELECT 1 
          FROM jsonb_array_elements_text(COALESCE(r.tags, '[]'::jsonb)) tag
          CROSS JOIN unnest(v_hard_exclusions) excl
          WHERE LOWER(tag) LIKE '%' || LOWER(TRIM(excl)) || '%'
        )
      )
    )
  ORDER BY r.embedding <=> v_taste_profile ASC
  LIMIT p_limit;
END;
$$;

GRANT EXECUTE ON FUNCTION public.match_recipes_vector(UUID, INT, NUMERIC) TO authenticated;

WITH CHECK (auth.uid() = user_id);

BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.uk_cofid_foods (
  food_code text PRIMARY KEY,
  food_name text NOT NULL,
  food_group text,
  calories_kcal numeric(7,2) NOT NULL,
  protein_g numeric(6,2) NOT NULL,
  carbs_g numeric(6,2) NOT NULL,
  fat_g numeric(6,2) NOT NULL,
  saturated_fat_g numeric(6,2),
  sugar_g numeric(6,2),
  fibre_g numeric(6,2),
  sodium_mg numeric(8,2),
  is_liquid boolean NOT NULL DEFAULT false,
  default_serving_g numeric(6,2),
  default_serving_desc text,
  search_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(food_name, '') || ' ' || coalesce(food_group, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_uk_cofid_foods_search_tsv
  ON public.uk_cofid_foods USING gin (search_tsv);

CREATE INDEX IF NOT EXISTS idx_uk_cofid_foods_name_trgm
  ON public.uk_cofid_foods USING gin (food_name extensions.gin_trgm_ops);

COMMENT ON TABLE public.uk_cofid_foods IS
  'Contains public sector information licensed under the Open Government Licence v3.0 (UK Composition of Foods Integrated Dataset - CoFID, PHE/FSA).';

ALTER TABLE public.uk_cofid_foods ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read UK CoFID foods" ON public.uk_cofid_foods;
CREATE POLICY "Authenticated users can read UK CoFID foods"
  ON public.uk_cofid_foods
  FOR SELECT
  TO authenticated
  USING (true);

CREATE OR REPLACE FUNCTION public.search_uk_cofid_foods(
  search_query text,
  match_limit integer DEFAULT 10
)
RETURNS TABLE (
  food_code text,
  food_name text,
  food_group text,
  calories_kcal numeric(7,2),
  protein_g numeric(6,2),
  carbs_g numeric(6,2),
  fat_g numeric(6,2),
  saturated_fat_g numeric(6,2),
  sugar_g numeric(6,2),
  fibre_g numeric(6,2),
  sodium_mg numeric(8,2),
  is_liquid boolean,
  default_serving_g numeric(6,2),
  default_serving_desc text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
  WITH params AS (
    SELECT
      trim(coalesce(search_query, '')) AS q,
      regexp_replace(trim(coalesce(search_query, '')), '([%_\\])', '\\\1', 'g') AS escaped_q,
      LEAST(30, GREATEST(1, coalesce(match_limit, 10))) AS lim
  )
  SELECT
    f.food_code,
    f.food_name,
    f.food_group,
    f.calories_kcal,
    f.protein_g,
    f.carbs_g,
    f.fat_g,
    f.saturated_fat_g,
    f.sugar_g,
    f.fibre_g,
    f.sodium_mg,
    f.is_liquid,
    f.default_serving_g,
    f.default_serving_desc
  FROM public.uk_cofid_foods f
  CROSS JOIN params p
  WHERE p.q <> ''
    AND (
      f.search_tsv @@ websearch_to_tsquery('english', p.q)
      OR f.food_name OPERATOR(extensions.%) p.q
      OR f.food_name ILIKE ('%' || p.escaped_q || '%') ESCAPE '\'
    )
  ORDER BY
    (lower(f.food_name) = lower(p.q)) DESC,
    (f.food_name ILIKE (p.escaped_q || '%') ESCAPE '\') DESC,
    ts_rank(f.search_tsv, websearch_to_tsquery('english', p.q)) DESC,
    extensions.similarity(f.food_name, p.q) DESC,
    length(f.food_name) ASC
  LIMIT (SELECT lim FROM params);
$$;

REVOKE ALL ON FUNCTION public.search_uk_cofid_foods(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_uk_cofid_foods(text, integer) TO authenticated, service_role;

COMMIT;

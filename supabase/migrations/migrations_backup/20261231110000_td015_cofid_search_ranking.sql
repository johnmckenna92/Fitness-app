-- TD-015: Refine UK CoFID search ranking so core lean/plain cuts and common whole foods
-- rank above offal, skin-only, bone-in, coated/breaded, pastry, and obscure prepared variants.
-- Manual execution only in Supabase SQL Editor.

BEGIN;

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
      lower(trim(coalesce(search_query, ''))) AS q_lower,
      replace(
        replace(
          replace(lower(trim(coalesce(search_query, ''))), '\', '\\'),
          '%',
          '\%'
        ),
        '_',
        '\_'
      ) AS escaped_q_lower,
      LEAST(30, GREATEST(1, coalesce(match_limit, 10))) AS lim
  ),
  candidates AS (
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
      f.default_serving_desc,
      f.search_tsv,
      lower(f.food_name) AS name_lower,
      p.q,
      p.q_lower,
      p.escaped_q_lower
    FROM public.uk_cofid_foods f
    CROSS JOIN params p
    WHERE p.q <> ''
      AND (
        f.search_tsv @@ websearch_to_tsquery('english', p.q)
        OR f.food_name OPERATOR(extensions.%) p.q
        OR lower(f.food_name) LIKE ('%' || p.escaped_q_lower || '%') ESCAPE '\'
      )
  ),
  scored AS (
    SELECT
      c.*,
      (
        -- 1. Exact & head-noun prefix match strength
        CASE
          WHEN c.name_lower = c.q_lower THEN 1000
          WHEN c.name_lower LIKE (c.escaped_q_lower || ',%') ESCAPE '\' THEN 420
          WHEN c.name_lower LIKE (c.escaped_q_lower || ' %') ESCAPE '\' THEN 340
          WHEN c.name_lower LIKE (c.escaped_q_lower || '%') ESCAPE '\' THEN 240
          ELSE 0
        END
        -- 2. Stored FTS & trigram relevance
        + (ts_rank(c.search_tsv, websearch_to_tsquery('english', c.q)) * 180.0)
        + (extensions.similarity(c.food_name, c.q) * 120.0)
        -- 3. Core staple & lean/plain cut boosts
        + CASE
            WHEN c.name_lower ~ '\m(breast|fillet|loin|sirloin|mince|steak|whole|rolled|porridge|basmati|brown|white|boiled|poached|scrambled|grilled|baked|raw|plain)\M'
            THEN 95
            ELSE 0
          END
        + CASE
            WHEN c.name_lower ~ '\m(meat only|without skin|lean|skinless|semi-skimmed|skimmed|0% fat)\M'
            THEN 55
            ELSE 0
          END
        -- 4. Penalties for skin-only, offal, bone-in, coated/battered, pastry & prepared dishes
        --    (skipped if the user explicitly searched for those terms)
        - CASE
            WHEN c.name_lower ~ '(,\s*skin\M|\mskin,\s*(raw|cooked|grilled|roasted)\M)'
                 AND NOT (c.name_lower ~ '\mwithout skin\M')
                 AND NOT (c.q_lower ~ '\mskin\M')
            THEN 380
            ELSE 0
          END
        - CASE
            WHEN c.name_lower ~ '\m(liver|kidney|heart|gizzard|tongue|tripe|brain|sweetbread|feet|neck|carcass|stock|broth|gravy|powder|dried|paste)\M'
                 AND NOT (c.q_lower ~ '\m(liver|kidney|heart|gizzard|tongue|tripe|stock|broth|gravy|powder|dried|paste)\M')
            THEN 380
            ELSE 0
          END
        - CASE
            WHEN c.name_lower ~ '\m(weighed with bone|weighed with shell|coated|breaded|battered|deep-fried|fried in|pastry|pasties|pie|nugget|goujon|kiev|curry|korma|tikka|chow mein|casserole|stew|soup|sandwich|roll|wrap|burger|sausage|frankfurter|luncheon|tinned in|in sauce|marinated|barbecued)\M'
                 AND NOT (c.q_lower ~ '\m(bone|coated|breaded|battered|fried|pastry|pie|nugget|goujon|kiev|curry|korma|tikka|soup|sandwich|burger|sausage|marinated|barbecued)\M')
            THEN 240
            ELSE 0
          END
        - CASE
            WHEN c.name_lower ~ '\m(corn-fed|dark meat|wing quarter|leg quarter|drumstick|meat and skin)\M'
                 AND NOT (c.q_lower ~ '\m(wing|drumstick|leg|thigh|dark|corn-fed|skin)\M')
            THEN 90
            ELSE 0
          END
        -- 5. Mild length tiebreaker so concise staples beat overly verbose variants
        - LEAST(40.0, length(c.food_name) * 0.45)
      ) AS rank_score
    FROM candidates c
  )
  SELECT
    s.food_code,
    s.food_name,
    s.food_group,
    s.calories_kcal,
    s.protein_g,
    s.carbs_g,
    s.fat_g,
    s.saturated_fat_g,
    s.sugar_g,
    s.fibre_g,
    s.sodium_mg,
    s.is_liquid,
    s.default_serving_g,
    s.default_serving_desc
  FROM scored s
  ORDER BY
    s.rank_score DESC,
    length(s.food_name) ASC,
    s.food_name ASC
  LIMIT (SELECT lim FROM params);
$$;

REVOKE ALL ON FUNCTION public.search_uk_cofid_foods(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_uk_cofid_foods(text, integer) TO authenticated, service_role;

COMMIT;

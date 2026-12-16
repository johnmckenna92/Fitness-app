-- Fix missing gram/ml quantities on live macrostack_catalog recipes.
-- Mobile UI (app/recipe/[id].tsx) and meal planner (addMealsToPlanner) render
-- public.recipes.ingredients directly; ingredient_quantities is retained for
-- backwards compatibility.

BEGIN;

UPDATE public.recipes
SET ingredients = ingredient_quantities
WHERE source = 'macrostack_catalog'
  AND ingredient_quantities IS NOT NULL
  AND jsonb_typeof(ingredient_quantities) = 'array'
  AND jsonb_array_length(ingredient_quantities) > 0;

COMMIT;

SELECT
  COUNT(*) FILTER (WHERE source = 'macrostack_catalog' AND ingredients = ingredient_quantities) AS synced_catalog_rows,
  COUNT(*) FILTER (WHERE source = 'macrostack_catalog') AS total_catalog_rows,
  (
    SELECT ingredients
    FROM public.recipes
    WHERE slug = 'high-protein-berry-skyr-porridge'
      AND source = 'macrostack_catalog'
    LIMIT 1
  ) AS sample_porridge_ingredients
FROM public.recipes;

-- ==============================================================================
-- RECIPE RECOMMENDATION ENGINE & DAILY ENGAGEMENT PUSH NOTIFICATION LOOP
-- Migration: 20261110010000_recipe_recommendation_and_swipe_push.sql
-- ==============================================================================

-- 1. DATA STRUCTURES
-- Add preferred_tags (JSONB weight dictionary) and last_swipe_timestamp to user_preferences
ALTER TABLE public.user_preferences 
ADD COLUMN IF NOT EXISTS preferred_tags JSONB DEFAULT '{}'::jsonb,
ADD COLUMN IF NOT EXISTS last_swipe_timestamp TIMESTAMPTZ DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_user_preferences_last_swipe_timestamp 
ON public.user_preferences (last_swipe_timestamp);

-- Add expo_push_token to profiles for push delivery
ALTER TABLE public.profiles
ADD COLUMN IF NOT EXISTS expo_push_token TEXT DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_expo_push_token 
ON public.profiles (expo_push_token) 
WHERE expo_push_token IS NOT NULL;


-- ==============================================================================
-- 2. THE ALGORITHM: RPC FUNCTIONS
-- ==============================================================================

-- RPC: record_swipe
-- Tracks swipe history (Right = Like, Left = Dislike), updates last_swipe_timestamp,
-- and increments/decrements tag weights in preferred_tags JSONB.
CREATE OR REPLACE FUNCTION public.record_swipe(
  p_recipe_id bigint,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_action text;
  v_recipe_tags jsonb;
  v_tag_elem jsonb;
  v_tag_key text;
  v_weight_delta numeric;
  v_preferred_tags jsonb;
  v_current_weight numeric;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_action := LOWER(TRIM(p_action));
  IF v_action NOT IN ('like', 'right', 'dislike', 'left') THEN
    RAISE EXCEPTION 'Invalid action. Must be like/right or dislike/left';
  END IF;

  IF v_action IN ('like', 'right') THEN
    v_weight_delta := 1.0;
  ELSE
    v_weight_delta := -1.0;
  END IF;

  -- Ensure user_preferences row exists
  INSERT INTO public.user_preferences (user_id, preferred_tags, last_swipe_timestamp)
  VALUES (v_user_id, '{}'::jsonb, now())
  ON CONFLICT (user_id) DO NOTHING;

  -- Fetch current preferred_tags
  SELECT COALESCE(preferred_tags, '{}'::jsonb)
  INTO v_preferred_tags
  FROM public.user_preferences
  WHERE user_id = v_user_id;

  -- Fetch tags of the recipe
  SELECT tags INTO v_recipe_tags
  FROM public.recipes
  WHERE id = p_recipe_id;

  -- Update weights for each tag
  IF v_recipe_tags IS NOT NULL AND jsonb_typeof(v_recipe_tags) = 'array' THEN
    FOR v_tag_elem IN SELECT * FROM jsonb_array_elements(v_recipe_tags)
    LOOP
      v_tag_key := LOWER(TRIM(v_tag_elem #>> '{}'));
      IF v_tag_key <> '' THEN
        v_current_weight := COALESCE((v_preferred_tags ->> v_tag_key)::numeric, 0);
        v_preferred_tags := jsonb_set(
          v_preferred_tags,
          ARRAY[v_tag_key],
          to_jsonb(v_current_weight + v_weight_delta)
        );
      END IF;
    END LOOP;
  END IF;

  -- Update user preferences with swipe history, new preferred_tags, and last_swipe_timestamp
  IF v_action IN ('like', 'right') THEN
    UPDATE public.user_preferences
    SET 
      liked_recipe_ids = ARRAY(
        SELECT DISTINCT e 
        FROM unnest(array_append(liked_recipe_ids, p_recipe_id)) AS e
      ),
      preferred_tags = v_preferred_tags,
      last_swipe_timestamp = now(),
      updated_at = now()
    WHERE user_id = v_user_id;
  ELSE
    UPDATE public.user_preferences
    SET 
      disliked_recipe_ids = ARRAY(
        SELECT DISTINCT e 
        FROM unnest(array_append(disliked_recipe_ids, p_recipe_id)) AS e
      ),
      preferred_tags = v_preferred_tags,
      last_swipe_timestamp = now(),
      updated_at = now()
    WHERE user_id = v_user_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,


-- RPC: get_recipe_recommendations
-- Dynamically matches recipe tags against the user's weighted preferred_tags JSONB,
-- excludes already swiped recipes (liked_recipe_ids + disliked_recipe_ids),
-- and returns recipes sorted by match_score DESC.
CREATE OR REPLACE FUNCTION public.get_recipe_recommendations(
  p_limit int DEFAULT 20
)
RETURNS TABLE (
  id bigint,
  title text,
  images jsonb,
  tags jsonb,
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
  match_score numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_liked_ids bigint[];
  v_disliked_ids bigint[];
  v_preferred_tags jsonb;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Get user preferences
  SELECT 
    COALESCE(liked_recipe_ids, '{}'::bigint[]),
    COALESCE(disliked_recipe_ids, '{}'::bigint[]),
    COALESCE(preferred_tags, '{}'::jsonb)
  INTO 
    v_liked_ids,
    v_disliked_ids,
    v_preferred_tags
  FROM public.user_preferences
  WHERE user_id = v_user_id;

  -- Return candidate recipes with match_score calculated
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
    COALESCE((
      SELECT SUM(COALESCE((v_preferred_tags ->> LOWER(TRIM(tag_elem.value #>> '{}')))::numeric, 0))
      FROM jsonb_array_elements(
        CASE 
          WHEN jsonb_typeof(r.tags) = 'array' THEN r.tags 
          ELSE '[]'::jsonb 
        END
      ) AS tag_elem
    ), 0)::numeric AS match_score
  FROM public.recipes r
  WHERE 
    NOT (r.id = ANY(v_liked_ids))
    AND NOT (r.id = ANY(v_disliked_ids))
  ORDER BY match_score DESC, r.id DESC
  LIMIT p_limit;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_recipe_recommendations(int) TO authenticated;


-- ==============================================================================
-- 3. THE AUTOMATION LOOP (pg_cron & pg_net)
-- ==============================================================================

-- Safe extension activation
CREATE EXTENSION IF NOT EXISTS pg_net;
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Trigger function for Edge Function invocation
CREATE OR REPLACE FUNCTION public.trigger_daily_swipe_reminders()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_supabase_url text;
  v_service_key text;
BEGIN
  v_supabase_url := coalesce(
    current_setting('app.settings.supabase_url', true),
    'https://' || current_setting('request.headers', true)::json->>'host'
  );
  v_service_key := coalesce(
    current_setting('app.settings.service_role_key', true),
    ''
  );

  IF v_supabase_url IS NOT NULL AND v_supabase_url <> '' THEN
    PERFORM net.http_post(
      url := v_supabase_url || '/functions/v1/swipe-reminder-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_service_key
      ),
      body := jsonb_build_object(
        'scheduled_time', '17:00:00',
        'triggered_at', now()
      )
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'trigger_daily_swipe_reminders exception: %', SQLERRM;
END;
$$;

-- Schedule the cron job to run daily at 17:00 UTC
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('daily-swipe-reminder-1700');
    PERFORM cron.schedule(
      'daily-swipe-reminder-1700',
      '0 17 * * *',
      'SELECT public.trigger_daily_swipe_reminders();'
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron schedule notice: %', SQLERRM;
END $$;

    'recipe_id', p_recipe_id,
    'action', v_action,
    'last_swipe_timestamp', now()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_swipe(bigint, text) TO authenticated;

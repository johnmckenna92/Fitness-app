-- ==============================================================================
-- PASS F2: SINGLE-STEP SWIPE UNDO, SAME-DAY WEIGHT UPSERT & DAILY-WEIGHER MUTE
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Profile columns for single-step swipe undo guard & daily-weigher mute pref
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS last_swipe_undone_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS last_swipe_undone_recipe_id bigint NULL,
  ADD COLUMN IF NOT EXISTS mute_scheduled_weigh_in_when_daily boolean NOT NULL DEFAULT false;

-- ------------------------------------------------------------------------------
-- 2. Single-step server-validated Swipe Undo RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.undo_last_recipe_swipe(p_recipe_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_banned boolean := false;
  v_swipes_today integer := 0;
  v_last_undone_at timestamptz;
  v_latest_swipe_id uuid;
  v_latest_swipe_recipe_id bigint;
  v_latest_swipe_at timestamptz;
  v_last_pref_swipe_at timestamptz;
  v_liked_ids bigint[];
  v_disliked_ids bigint[];
  v_effective_swipe_at timestamptz;
  v_new_swipes_today integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_recipe_id IS NULL OR p_recipe_id <= 0 THEN
    RAISE EXCEPTION 'Invalid recipe_id' USING ERRCODE = '22023';
  END IF;

  -- Lock profile row to prevent concurrent double-undo races
  SELECT
    COALESCE(is_banned, false),
    COALESCE(swipes_today, 0),
    last_swipe_undone_at
  INTO
    v_is_banned,
    v_swipes_today,
    v_last_undone_at
  FROM public.profiles
  WHERE id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_is_banned THEN
    RAISE EXCEPTION 'Account access is restricted.' USING ERRCODE = '42501';
  END IF;

  -- Inspect latest swipe ledger row
  SELECT id, recipe_id, created_at
  INTO v_latest_swipe_id, v_latest_swipe_recipe_id, v_latest_swipe_at
  FROM public.swipes
  WHERE user_id = v_user_id
  ORDER BY created_at DESC
  LIMIT 1;

  -- Inspect user_preferences row (handles cases where debounced sync-swipes hasn't flushed yet)
  SELECT last_swipe_timestamp, liked_recipe_ids, disliked_recipe_ids
  INTO v_last_pref_swipe_at, v_liked_ids, v_disliked_ids
  FROM public.user_preferences
  WHERE user_id = v_user_id
  FOR UPDATE;

  v_effective_swipe_at := CASE
    WHEN v_latest_swipe_at IS NOT NULL AND v_last_pref_swipe_at IS NOT NULL THEN GREATEST(v_latest_swipe_at, v_last_pref_swipe_at)
    ELSE COALESCE(v_latest_swipe_at, v_last_pref_swipe_at)
  END;

  -- Strictly cap to 1 undo per new swipe (prevents infinite undo quota farming)
  IF v_last_undone_at IS NOT NULL AND (v_effective_swipe_at IS NULL OR v_last_undone_at >= v_effective_swipe_at) THEN
    RETURN jsonb_build_object(
      'undone', false,
      'swipes_today', v_swipes_today,
      'reason', 'already_undone'
    );
  END IF;

  IF v_latest_swipe_id IS NOT NULL THEN
    IF v_latest_swipe_recipe_id IS DISTINCT FROM p_recipe_id THEN
      RETURN jsonb_build_object(
        'undone', false,
        'swipes_today', v_swipes_today,
        'reason', 'not_latest_swipe'
      );
    END IF;

    DELETE FROM public.swipes
    WHERE id = v_latest_swipe_id
      AND user_id = v_user_id;
  ELSE
    IF NOT (
      p_recipe_id = ANY(COALESCE(v_liked_ids, '{}'::bigint[]))
      OR p_recipe_id = ANY(COALESCE(v_disliked_ids, '{}'::bigint[]))
    ) THEN
      RETURN jsonb_build_object(
        'undone', false,
        'swipes_today', v_swipes_today,
        'reason', 'no_matching_swipe'
      );
    END IF;
  END IF;

  UPDATE public.user_preferences
  SET
    liked_recipe_ids = array_remove(COALESCE(liked_recipe_ids, '{}'::bigint[]), p_recipe_id),
    disliked_recipe_ids = array_remove(COALESCE(disliked_recipe_ids, '{}'::bigint[]), p_recipe_id),
    updated_at = now()
  WHERE user_id = v_user_id;

  v_new_swipes_today := GREATEST(0, v_swipes_today - 1);

  PERFORM set_config('app.bypass_profile_guard', 'true', true);
  UPDATE public.profiles
  SET
    swipes_today = v_new_swipes_today,
    last_swipe_undone_at = now(),
    last_swipe_undone_recipe_id = p_recipe_id
  WHERE id = v_user_id;

  RETURN jsonb_build_object(
    'undone', true,
    'swipes_today', v_new_swipes_today
  );
END;
$$;

REVOKE ALL ON FUNCTION public.undo_last_recipe_swipe(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_last_recipe_swipe(bigint) TO authenticated;

-- ------------------------------------------------------------------------------
-- 3. weight_logs UPDATE RLS + Same-Day Editable Weight Upsert RPC
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can update own weight logs" ON public.weight_logs;
CREATE POLICY "Users can update own weight logs"
  ON public.weight_logs
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.upsert_daily_weight_log(
  p_weight_kg numeric,
  p_logged_at timestamptz DEFAULT now(),
  p_update_profile_baseline boolean DEFAULT true
)
RETURNS public.weight_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_banned boolean := false;
  v_safe_weight numeric;
  v_ts timestamptz := COALESCE(p_logged_at, now());
  v_uk_day date;
  v_existing_id uuid;
  v_result public.weight_logs;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(is_banned, false)
  INTO v_is_banned
  FROM public.profiles
  WHERE id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_is_banned THEN
    RAISE EXCEPTION 'Account access is restricted.' USING ERRCODE = '42501';
  END IF;

  IF p_weight_kg IS NULL OR p_weight_kg <= 0 OR p_weight_kg >= 400 THEN
    RAISE EXCEPTION 'Please enter a valid body weight.' USING ERRCODE = '22023';
  END IF;

  v_safe_weight := ROUND(p_weight_kg, 1);
  v_uk_day := (v_ts AT TIME ZONE 'Europe/London')::date;

  -- Find latest entry for this user on the same local UK day
  SELECT id
  INTO v_existing_id
  FROM public.weight_logs
  WHERE user_id = v_user_id
    AND (logged_at AT TIME ZONE 'Europe/London')::date = v_uk_day
  ORDER BY logged_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.weight_logs
    SET
      weight_kg = v_safe_weight,
      logged_at = v_ts
    WHERE id = v_existing_id
      AND user_id = v_user_id
    RETURNING * INTO v_result;

    DELETE FROM public.weight_logs
    WHERE user_id = v_user_id
      AND (logged_at AT TIME ZONE 'Europe/London')::date = v_uk_day
      AND id <> v_existing_id;
  ELSE
    INSERT INTO public.weight_logs (user_id, weight_kg, logged_at)
    VALUES (v_user_id, v_safe_weight, v_ts)
    RETURNING * INTO v_result;
  END IF;

  IF COALESCE(p_update_profile_baseline, true) THEN
    UPDATE public.profiles
    SET
      weight = v_safe_weight,
      updated_at = now()
    WHERE id = v_user_id;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_daily_weight_log(numeric, timestamptz, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_daily_weight_log(numeric, timestamptz, boolean) TO authenticated;

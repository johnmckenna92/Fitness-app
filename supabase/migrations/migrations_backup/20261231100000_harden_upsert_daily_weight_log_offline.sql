-- ==============================================================================
-- PASS 1 OFFLINE HARDENING: public.upsert_daily_weight_log
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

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
  v_user_id uuid := (select auth.uid());
  v_is_banned boolean := false;
  v_account_status text := 'active';
  v_safe_weight numeric;
  v_ts timestamptz := COALESCE(p_logged_at, now());
  v_uk_day date;
  v_uk_tomorrow date := ((now() AT TIME ZONE 'Europe/London')::date + 1);
  v_existing_id uuid;
  v_existing_logged_at timestamptz;
  v_has_newer_log boolean := false;
  v_result public.weight_logs;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(is_banned, false), COALESCE(account_status, 'active')
  INTO v_is_banned, v_account_status
  FROM public.profiles
  WHERE id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_is_banned OR v_account_status <> 'active' THEN
    RAISE EXCEPTION 'Account access is restricted.' USING ERRCODE = '42501';
  END IF;

  IF p_weight_kg IS NULL THEN
    RAISE EXCEPTION 'Please enter a valid body weight.' USING ERRCODE = '22023';
  END IF;

  v_safe_weight := ROUND(p_weight_kg, 1);
  IF v_safe_weight <= 0 OR v_safe_weight >= 400 THEN
    RAISE EXCEPTION 'Please enter a valid body weight.' USING ERRCODE = '22023';
  END IF;

  v_uk_day := (v_ts AT TIME ZONE 'Europe/London')::date;
  IF v_uk_day < DATE '2020-01-01' OR v_uk_day > v_uk_tomorrow THEN
    RAISE EXCEPTION 'Weigh-in date is out of bounds.' USING ERRCODE = '22023';
  END IF;

  -- Lock latest entry for this user on the same local UK day
  SELECT id, logged_at
  INTO v_existing_id, v_existing_logged_at
  FROM public.weight_logs
  WHERE user_id = v_user_id
    AND (logged_at AT TIME ZONE 'Europe/London')::date = v_uk_day
  ORDER BY logged_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_existing_id IS NOT NULL THEN
    IF v_existing_logged_at > v_ts THEN
      -- A newer same-day weigh-in already exists; do not overwrite with stale replay
      SELECT *
      INTO v_result
      FROM public.weight_logs
      WHERE id = v_existing_id
        AND user_id = v_user_id;

      RETURN v_result;
    END IF;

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

  -- Only update profiles.weight if no newer weigh-in already exists
  IF COALESCE(p_update_profile_baseline, true) THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.weight_logs
      WHERE user_id = v_user_id
        AND logged_at > v_ts
    ) INTO v_has_newer_log;

    IF NOT v_has_newer_log THEN
      UPDATE public.profiles
      SET
        weight = v_safe_weight,
        updated_at = now()
      WHERE id = v_user_id;
    END IF;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_daily_weight_log(numeric, timestamptz, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_daily_weight_log(numeric, timestamptz, boolean) TO authenticated;

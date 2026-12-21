-- ==============================================================================
-- PRIORITY 1: INTERACTIVE BODY MEASUREMENTS & COACH CHECK-IN MAP
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. TABLE: public.coach_measurement_requests
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coach_measurement_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sites text[] NOT NULL,
  cadence text NOT NULL DEFAULT 'one_off',
  due_date date,
  note text,
  status text NOT NULL DEFAULT 'active',
  last_completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coach_measurement_requests_sites_valid CHECK (
    cardinality(sites) >= 1
    AND cardinality(sites) <= 11
    AND sites <@ ARRAY[
      'neck','shoulders','chest','waist','hips',
      'left_arm','right_arm','left_thigh','right_thigh','left_calf','right_calf'
    ]::text[]
  ),
  CONSTRAINT coach_measurement_requests_cadence_valid CHECK (
    cadence IN ('one_off', 'weekly', 'fortnightly', 'monthly')
  ),
  CONSTRAINT coach_measurement_requests_note_len CHECK (
    note IS NULL OR char_length(note) <= 280
  ),
  CONSTRAINT coach_measurement_requests_status_valid CHECK (
    status IN ('active', 'completed', 'dismissed', 'cancelled')
  )
);

CREATE INDEX IF NOT EXISTS idx_coach_measurement_requests_client_status
  ON public.coach_measurement_requests (client_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_coach_measurement_requests_trainer_client
  ON public.coach_measurement_requests (trainer_id, client_id, created_at DESC);

ALTER TABLE public.coach_measurement_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers can view own client measurement requests" ON public.coach_measurement_requests;
CREATE POLICY "Trainers can view own client measurement requests"
  ON public.coach_measurement_requests
  FOR SELECT
  TO authenticated
  USING (
    trainer_id = (select auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = coach_measurement_requests.client_id
        AND p.trainer_id = (select auth.uid())
        AND p.client_state <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );

DROP POLICY IF EXISTS "Clients can view own measurement requests" ON public.coach_measurement_requests;
CREATE POLICY "Clients can view own measurement requests"
  ON public.coach_measurement_requests
  FOR SELECT
  TO authenticated
  USING (
    client_id = (select auth.uid())
    AND trainer_id = public.get_my_active_trainer_id()
  );

-- ------------------------------------------------------------------------------
-- 2. TABLE: public.body_measurements
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.body_measurements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  site text NOT NULL,
  value_cm numeric(5, 1) NOT NULL,
  measured_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Europe/London')::date,
  note text,
  request_id uuid REFERENCES public.coach_measurement_requests(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT body_measurements_site_valid CHECK (
    site IN (
      'neck','shoulders','chest','waist','hips',
      'left_arm','right_arm','left_thigh','right_thigh','left_calf','right_calf'
    )
  ),
  CONSTRAINT body_measurements_value_cm_range CHECK (
    value_cm >= 10 AND value_cm <= 300
  ),
  CONSTRAINT body_measurements_note_len CHECK (
    note IS NULL OR char_length(note) <= 280
  ),
  CONSTRAINT body_measurements_user_site_date_unique UNIQUE (user_id, site, measured_date)
);

CREATE INDEX IF NOT EXISTS idx_body_measurements_user_date
  ON public.body_measurements (user_id, measured_date DESC);

CREATE INDEX IF NOT EXISTS idx_body_measurements_user_site_date
  ON public.body_measurements (user_id, site, measured_date DESC);

ALTER TABLE public.body_measurements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own body measurements" ON public.body_measurements;
CREATE POLICY "Users can view own body measurements"
  ON public.body_measurements
  FOR SELECT
  TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users can insert own body measurements" ON public.body_measurements;
CREATE POLICY "Users can insert own body measurements"
  ON public.body_measurements
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users can update own body measurements" ON public.body_measurements;
CREATE POLICY "Users can update own body measurements"
  ON public.body_measurements
  FOR UPDATE
  TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users can delete own body measurements" ON public.body_measurements;
CREATE POLICY "Users can delete own body measurements"
  ON public.body_measurements
  FOR DELETE
  TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Trainers can view consented active client body measurements" ON public.body_measurements;
CREATE POLICY "Trainers can view consented active client body measurements"
  ON public.body_measurements
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = body_measurements.user_id
        AND p.trainer_id = (select auth.uid())
        AND p.client_state <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );

-- ------------------------------------------------------------------------------
-- 3. Extend Coach Notification Rate-Limit RPC Allowlist for 'body_measurements'
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_and_increment_coach_notification_limits(
  p_coach_id uuid,
  p_client_id uuid,
  p_notif_type text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_db_role text := COALESCE(current_setting('role', true), '');
  v_now timestamptz := clock_timestamp();
  v_key_coach text;
  v_key_client text;
  v_key_type text;
  v_coach_count integer := 0;
  v_coach_start timestamptz;
  v_client_count integer := 0;
  v_client_start timestamptz;
  v_type_count integer := 0;
  v_type_start timestamptz;
  v_coach_expired boolean := false;
  v_client_expired boolean := false;
  v_type_expired boolean := false;
BEGIN
  IF v_db_role NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Forbidden: rate limit RPC requires service_role.'
      USING ERRCODE = '42501';
  END IF;

  IF p_coach_id IS NULL OR p_client_id IS NULL THEN
    RAISE EXCEPTION 'Coach ID and Client ID are required.' USING ERRCODE = '22023';
  END IF;

  IF p_notif_type IS NULL OR p_notif_type NOT IN (
    'check_in',
    'consistency_kudos',
    'steps_nudge',
    'hydration_reminder',
    'progress_photos',
    'body_measurements'
  ) THEN
    RAISE EXCEPTION 'Invalid coach notification type.' USING ERRCODE = '22023';
  END IF;

  v_key_coach := 'coach_notif_coach_hourly';
  v_key_client := 'coach_notif_client:' || p_client_id::text;
  v_key_type := 'coach_notif_type:' || p_client_id::text || ':' || p_notif_type;

  INSERT INTO public.api_rate_limits (user_id, endpoint, request_count, window_start)
  VALUES
    (p_coach_id, v_key_client, 0, v_now),
    (p_coach_id, v_key_coach, 0, v_now),
    (p_coach_id, v_key_type, 0, v_now)
  ON CONFLICT (user_id, endpoint) DO NOTHING;

  SELECT request_count, window_start
  INTO v_client_count, v_client_start
  FROM public.api_rate_limits
  WHERE user_id = p_coach_id AND endpoint = v_key_client
  FOR UPDATE;

  SELECT request_count, window_start
  INTO v_coach_count, v_coach_start
  FROM public.api_rate_limits
  WHERE user_id = p_coach_id AND endpoint = v_key_coach
  FOR UPDATE;

  SELECT request_count, window_start
  INTO v_type_count, v_type_start
  FROM public.api_rate_limits
  WHERE user_id = p_coach_id AND endpoint = v_key_type
  FOR UPDATE;

  v_coach_expired := v_now >= v_coach_start + interval '3600 seconds';
  v_client_expired := v_now >= v_client_start + interval '86400 seconds';
  v_type_expired := v_now >= v_type_start + interval '86400 seconds';

  IF NOT v_type_expired AND v_type_count >= 1 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'You have already sent this notification type to this client in the last 24 hours.'
    );
  END IF;

  IF NOT v_client_expired AND v_client_count >= 5 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'Daily notification limit (5 per client in 24 hours) reached for this client.'
    );
  END IF;

  IF NOT v_coach_expired AND v_coach_count >= 25 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'Hourly coach notification limit (25 per hour) reached. Please try again shortly.'
    );
  END IF;

  UPDATE public.api_rate_limits
  SET
    request_count = CASE WHEN v_coach_expired THEN 1 ELSE v_coach_count + 1 END,
    window_start = CASE WHEN v_coach_expired THEN v_now ELSE v_coach_start END
  WHERE user_id = p_coach_id AND endpoint = v_key_coach;

  UPDATE public.api_rate_limits
  SET
    request_count = CASE WHEN v_client_expired THEN 1 ELSE v_client_count + 1 END,
    window_start = CASE WHEN v_client_expired THEN v_now ELSE v_client_start END
  WHERE user_id = p_coach_id AND endpoint = v_key_client;

  UPDATE public.api_rate_limits
  SET
    request_count = CASE WHEN v_type_expired THEN 1 ELSE v_type_count + 1 END,
    window_start = CASE WHEN v_type_expired THEN v_now ELSE v_type_start END
  WHERE user_id = p_coach_id AND endpoint = v_key_type;

  RETURN jsonb_build_object('allowed', true);
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_increment_coach_notification_limits(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_coach_notification_limits(uuid, uuid, text) TO service_role;

-- ------------------------------------------------------------------------------
-- 4. Shared Deterministic UK Cycle-Window Helper + Measurement RPCs
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_measurement_cycle_start(
  p_cadence text,
  p_due_date date,
  p_created_at timestamptz,
  p_today date DEFAULT NULL
)
RETURNS date
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_today date := COALESCE(p_today, (now() AT TIME ZONE 'Europe/London')::date);
  v_created_uk date := (COALESCE(p_created_at, now()) AT TIME ZONE 'Europe/London')::date;
  v_anchor date;
  v_days_since integer;
BEGIN
  IF p_cadence = 'weekly' THEN
    RETURN date_trunc('week', v_today::timestamp)::date;
  ELSIF p_cadence = 'fortnightly' THEN
    v_anchor := COALESCE(p_due_date, v_created_uk);
    v_days_since := GREATEST(0, (v_today - v_anchor));
    RETURN v_anchor + ((v_days_since / 14) * 14);
  ELSIF p_cadence = 'monthly' THEN
    RETURN date_trunc('month', v_today::timestamp)::date;
  ELSE
    RETURN v_created_uk;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_measurement_cycle_start(text, date, timestamptz, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_measurement_cycle_start(text, date, timestamptz, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.upsert_daily_body_measurement(
  p_site text,
  p_value_cm numeric,
  p_measured_date date DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_request_id uuid DEFAULT NULL
)
RETURNS public.body_measurements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_banned boolean := false;
  v_uk_today date := (now() AT TIME ZONE 'Europe/London')::date;
  v_target_date date := COALESCE(p_measured_date, (now() AT TIME ZONE 'Europe/London')::date);
  v_safe_value numeric(5, 1);
  v_clean_note text;
  v_active_trainer_id uuid;
  v_valid_request_id uuid := NULL;
  v_result public.body_measurements;
  v_req record;
  v_cycle_start date;
  v_all_logged boolean;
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

  IF p_site IS NULL OR p_site NOT IN (
    'neck','shoulders','chest','waist','hips',
    'left_arm','right_arm','left_thigh','right_thigh','left_calf','right_calf'
  ) THEN
    RAISE EXCEPTION 'Invalid measurement site.' USING ERRCODE = '22023';
  END IF;

  IF p_value_cm IS NULL OR p_value_cm < 10 OR p_value_cm > 300 THEN
    RAISE EXCEPTION 'Measurement must be between 10 and 300 cm.' USING ERRCODE = '22023';
  END IF;

  IF v_target_date > v_uk_today THEN
    RAISE EXCEPTION 'Measurements cannot be logged for a future date.' USING ERRCODE = '22023';
  END IF;

  v_safe_value := ROUND(p_value_cm, 1);
  v_clean_note := NULLIF(left(trim(COALESCE(p_note, '')), 280), '');
  v_active_trainer_id := public.get_my_active_trainer_id();

  IF p_request_id IS NOT NULL AND v_active_trainer_id IS NOT NULL THEN
    SELECT id
    INTO v_valid_request_id
    FROM public.coach_measurement_requests
    WHERE id = p_request_id
      AND client_id = v_user_id
      AND trainer_id = v_active_trainer_id
      AND status = 'active'
    LIMIT 1;
  END IF;

  INSERT INTO public.body_measurements (
    user_id, site, value_cm, measured_date, note, request_id, updated_at
  )
  VALUES (
    v_user_id, p_site, v_safe_value, v_target_date, v_clean_note, v_valid_request_id, now()
  )
  ON CONFLICT (user_id, site, measured_date) DO UPDATE SET
    value_cm = EXCLUDED.value_cm,
    note = COALESCE(EXCLUDED.note, public.body_measurements.note),
    request_id = COALESCE(EXCLUDED.request_id, public.body_measurements.request_id),
    updated_at = now()
  RETURNING * INTO v_result;

  IF v_active_trainer_id IS NOT NULL THEN
    FOR v_req IN
      SELECT id, sites, cadence, due_date, created_at
      FROM public.coach_measurement_requests
      WHERE client_id = v_user_id
        AND trainer_id = v_active_trainer_id
        AND status = 'active'
        AND p_site = ANY(sites)
      FOR UPDATE
    LOOP
      v_cycle_start := public.get_measurement_cycle_start(
        v_req.cadence,
        v_req.due_date,
        v_req.created_at,
        v_uk_today
      );

      SELECT NOT EXISTS (
        SELECT 1
        FROM unnest(v_req.sites) AS req_site(site_name)
        WHERE NOT EXISTS (
          SELECT 1
          FROM public.body_measurements bm
          WHERE bm.user_id = v_user_id
            AND bm.site = req_site.site_name
            AND bm.measured_date >= v_cycle_start
        )
      )
      INTO v_all_logged;

      IF v_all_logged THEN
        UPDATE public.coach_measurement_requests
        SET
          last_completed_at = now(),
          status = CASE WHEN v_req.cadence = 'one_off' THEN 'completed' ELSE status END,
          updated_at = now()
        WHERE id = v_req.id;
      END IF;
    END LOOP;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_daily_body_measurement(text, numeric, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_daily_body_measurement(text, numeric, date, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.dismiss_coach_measurement_request(p_request_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_banned boolean := false;
  v_active_trainer_id uuid;
  v_updated integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(is_banned, false) INTO v_is_banned
  FROM public.profiles WHERE id = v_user_id;

  IF NOT FOUND OR v_is_banned THEN
    RAISE EXCEPTION 'Account access is restricted.' USING ERRCODE = '42501';
  END IF;

  v_active_trainer_id := public.get_my_active_trainer_id();
  IF v_active_trainer_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.coach_measurement_requests
  SET status = 'dismissed', updated_at = now()
  WHERE id = p_request_id
    AND client_id = v_user_id
    AND trainer_id = v_active_trainer_id
    AND status = 'active';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.dismiss_coach_measurement_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dismiss_coach_measurement_request(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_coach_measurement_request(p_request_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trainer_id uuid := auth.uid();
  v_is_banned boolean := false;
  v_updated integer := 0;
BEGIN
  IF v_trainer_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(is_banned, false) INTO v_is_banned
  FROM public.profiles WHERE id = v_trainer_id;

  IF NOT FOUND OR v_is_banned THEN
    RAISE EXCEPTION 'Account access is restricted.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.coach_measurement_requests r
  SET status = 'cancelled', updated_at = now()
  FROM public.profiles p
  WHERE r.id = p_request_id
    AND r.trainer_id = v_trainer_id
    AND r.status = 'active'
    AND p.id = r.client_id
    AND p.trainer_id = v_trainer_id
    AND p.client_state <> 'deactivated'
    AND p.trainer_data_sharing_consented_at IS NOT NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_coach_measurement_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_coach_measurement_request(uuid) TO authenticated;

-- ------------------------------------------------------------------------------
-- 5. In-App Notification Trigger on coach_measurement_requests
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_coach_measurement_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_coach_name text;
  v_zone_count integer := COALESCE(cardinality(NEW.sites), 0);
  v_message text;
BEGIN
  SELECT COALESCE(NULLIF(trim(full_name), ''), 'Your Coach')
  INTO v_coach_name
  FROM public.profiles
  WHERE id = NEW.trainer_id;

  IF NEW.due_date IS NOT NULL THEN
    v_message := format(
      '%s requested %s body measurement %s by %s.',
      v_coach_name,
      v_zone_count,
      CASE WHEN v_zone_count = 1 THEN 'zone' ELSE 'zones' END,
      to_char(NEW.due_date, 'DD Mon YYYY')
    );
  ELSE
    v_message := format(
      '%s requested %s body measurement %s.',
      v_coach_name,
      v_zone_count,
      CASE WHEN v_zone_count = 1 THEN 'zone' ELSE 'zones' END
    );
  END IF;

  INSERT INTO public.notifications (
    user_id, type, title, message, deep_link, action_payload, is_read
  )
  VALUES (
    NEW.client_id,
    'body_measurement_request',
    'Body Measurement Check-In Requested',
    v_message,
    '/body-measurements?requestId=' || NEW.id::text,
    jsonb_build_object(
      'route', '/body-measurements',
      'request_id', NEW.id,
      'due_date', NEW.due_date,
      'cadence', NEW.cadence
    ),
    false
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_coach_measurement_request ON public.coach_measurement_requests;
CREATE TRIGGER trg_notify_coach_measurement_request
  AFTER INSERT ON public.coach_measurement_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_coach_measurement_request();

-- ------------------------------------------------------------------------------
-- 6. Monthly Review Integration: public.monthly_reviews.measurement_summary
-- ------------------------------------------------------------------------------
ALTER TABLE public.monthly_reviews
  ADD COLUMN IF NOT EXISTS measurement_summary jsonb;

CREATE OR REPLACE FUNCTION public.compute_monthly_review_for_user(
  p_user_id uuid,
  p_month_start date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := p_user_id;
  v_uk_today date;
  v_current_uk_month date;
  v_month_start date;
  v_month_end date;
  v_release_date date;
  v_days_until_release integer := 0;

  v_target_calories integer := 2000;
  v_target_protein integer := 150;
  v_macro_variance integer := 20;

  v_days_logged integer := 0;
  v_on_track_days integer := 0;
  v_consistency_pct integer := 0;
  v_protein_hit_days integer := 0;
  v_longest_streak_days integer := 0;
  v_avg_calories integer := 0;
  v_avg_protein integer := 0;

  v_distinct_weekdays integer := 0;
  v_strongest_day_label text := NULL;
  v_trickiest_day_label text := NULL;

  v_weight_count integer := 0;
  v_weight_start_kg numeric(5, 2) := NULL;
  v_weight_end_kg numeric(5, 2) := NULL;
  v_weight_delta_kg numeric(5, 2) := NULL;

  v_top_meals jsonb := '[]'::jsonb;
  v_skipped_meals jsonb := '[]'::jsonb;
  v_next_month_focus jsonb := '{}'::jsonb;
  v_since_day_one jsonb := NULL;
  v_measurement_summary jsonb := NULL;

  v_waist_start_cm numeric(5, 1) := NULL;
  v_waist_end_cm numeric(5, 1) := NULL;
  v_waist_delta_cm numeric(5, 1) := NULL;
  v_site_deltas jsonb := '[]'::jsonb;

  v_distinct_months integer := 0;
  v_first_month date := NULL;
  v_total_days_logged integer := 0;
  v_all_time_weight_count integer := 0;
  v_all_time_start_kg numeric(5, 2) := NULL;
  v_all_time_latest_kg numeric(5, 2) := NULL;
  v_all_time_delta_kg numeric(5, 2) := NULL;

  v_row public.monthly_reviews%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id is required' USING ERRCODE = '22023';
  END IF;

  v_uk_today := (now() AT TIME ZONE 'Europe/London')::date;
  v_current_uk_month := date_trunc('month', v_uk_today)::date;
  v_month_start := date_trunc('month', COALESCE(p_month_start, v_uk_today))::date;
  v_month_end := (v_month_start + interval '1 month' - interval '1 day')::date;
  v_release_date := (v_month_start + interval '1 month')::date;
  v_days_until_release := GREATEST(1, (v_release_date - v_uk_today));

  IF v_month_start > v_current_uk_month THEN
    RAISE EXCEPTION 'Future calendar months are not available' USING ERRCODE = '22023';
  END IF;

  SELECT
    COALESCE(NULLIF(p.target_calories, 0), 2000),
    COALESCE(NULLIF(p.target_protein, 0), 150),
    COALESCE(NULLIF(p.macro_variance, 0), 20)
  INTO v_target_calories, v_target_protein, v_macro_variance
  FROM public.profiles p
  WHERE p.id = v_user_id;

  -- 1. Daily nutrition totals for the target calendar month (Europe/London)
  WITH day_totals AS (
    SELECT
      (dl.logged_at AT TIME ZONE 'Europe/London')::date AS log_date,
      SUM(GREATEST(COALESCE(dl.calories, 0), 0))::numeric AS day_calories,
      SUM(GREATEST(COALESCE(dl.protein, 0), 0))::numeric AS day_protein
    FROM public.daily_logs dl
    WHERE dl.user_id = v_user_id
      AND (dl.logged_at AT TIME ZONE 'Europe/London')::date >= v_month_start
      AND (dl.logged_at AT TIME ZONE 'Europe/London')::date <= v_month_end
    GROUP BY 1
    HAVING SUM(GREATEST(COALESCE(dl.calories, 0), 0)) > 0
  ),
  evaluated_days AS (
    SELECT
      log_date,
      day_calories,
      day_protein,
      (ABS(day_calories - v_target_calories) / GREATEST(v_target_calories::numeric, 1))
        <= (v_macro_variance::numeric / 100.0) AS is_on_track,
      day_protein >= (v_target_protein::numeric * 0.90) AS is_protein_hit
    FROM day_totals
  ),
  streak_groups AS (
    SELECT
      log_date,
      (log_date - (ROW_NUMBER() OVER (ORDER BY log_date))::integer) AS grp
    FROM evaluated_days
  ),
  streaks AS (
    SELECT COUNT(*)::integer AS streak_len
    FROM streak_groups
    GROUP BY grp
  )
  SELECT
    COALESCE((SELECT COUNT(*)::integer FROM evaluated_days), 0),
    COALESCE((SELECT COUNT(*) FILTER (WHERE is_on_track)::integer FROM evaluated_days), 0),
    COALESCE((SELECT COUNT(*) FILTER (WHERE is_protein_hit)::integer FROM evaluated_days), 0),
    COALESCE((SELECT ROUND(AVG(day_calories))::integer FROM evaluated_days), 0),
    COALESCE((SELECT ROUND(AVG(day_protein))::integer FROM evaluated_days), 0),
    COALESCE((SELECT MAX(streak_len) FROM streaks), 0)
  INTO
    v_days_logged,
    v_on_track_days,
    v_protein_hit_days,
    v_avg_calories,
    v_avg_protein,
    v_longest_streak_days;

  IF v_month_start = v_current_uk_month THEN
    RETURN jsonb_build_object(
      'unlocked', false,
      'status', CASE WHEN v_days_logged >= 10 THEN 'in_progress_qualified' ELSE 'in_progress_qualifying' END,
      'days_logged', v_days_logged,
      'required_days', 10,
      'month_start_date', v_month_start,
      'release_date', v_release_date,
      'days_until_release', v_days_until_release,
      'review', NULL
    );
  END IF;

  IF v_days_logged > 0 THEN
    v_consistency_pct := LEAST(
      100,
      GREATEST(0, ROUND((v_on_track_days::numeric / v_days_logged::numeric) * 100)::integer)
    );
  ELSE
    v_consistency_pct := 0;
  END IF;

  IF v_days_logged < 10 THEN
    RETURN jsonb_build_object(
      'unlocked', false,
      'status', 'locked_insufficient_days',
      'days_logged', v_days_logged,
      'required_days', 10,
      'month_start_date', v_month_start,
      'release_date', v_release_date,
      'days_until_release', 0,
      'review', NULL
    );
  END IF;

  -- 2. Strongest vs Trickiest weekday
  WITH day_totals AS (
    SELECT
      (dl.logged_at AT TIME ZONE 'Europe/London')::date AS log_date,
      SUM(GREATEST(COALESCE(dl.calories, 0), 0))::numeric AS day_calories,
      SUM(GREATEST(COALESCE(dl.protein, 0), 0))::numeric AS day_protein
    FROM public.daily_logs dl
    WHERE dl.user_id = v_user_id
      AND (dl.logged_at AT TIME ZONE 'Europe/London')::date >= v_month_start
      AND (dl.logged_at AT TIME ZONE 'Europe/London')::date <= v_month_end
    GROUP BY 1
    HAVING SUM(GREATEST(COALESCE(dl.calories, 0), 0)) > 0
  ),
  weekday_stats AS (
    SELECT
      trim(to_char(log_date, 'FMDay')) AS weekday_label,
      EXTRACT(ISODOW FROM log_date)::integer AS weekday_num,
      AVG(
        CASE
          WHEN (ABS(day_calories - v_target_calories) / GREATEST(v_target_calories::numeric, 1))
            <= (v_macro_variance::numeric / 100.0)
          THEN 1.0 ELSE 0.0
        END
      ) AS on_track_rate,
      AVG(
        CASE
          WHEN day_protein >= (v_target_protein::numeric * 0.90) THEN 1.0 ELSE 0.0
        END
      ) AS protein_rate,
      COUNT(*) AS sample_count
    FROM day_totals
    GROUP BY 1, 2
  )
  SELECT
    COUNT(*)::integer,
    (SELECT weekday_label FROM weekday_stats ORDER BY on_track_rate DESC, protein_rate DESC, sample_count DESC, weekday_num ASC LIMIT 1),
    (SELECT weekday_label FROM weekday_stats ORDER BY on_track_rate ASC, protein_rate ASC, sample_count DESC, weekday_num ASC LIMIT 1)
  INTO v_distinct_weekdays, v_strongest_day_label, v_trickiest_day_label
  FROM weekday_stats;

  IF v_distinct_weekdays < 2 OR v_trickiest_day_label = v_strongest_day_label THEN
    v_trickiest_day_label := NULL;
  END IF;

  -- 3. Monthly weight start, end & delta
  WITH month_weights AS (
    SELECT wl.weight_kg, wl.logged_at
    FROM public.weight_logs wl
    WHERE wl.user_id = v_user_id
      AND (wl.logged_at AT TIME ZONE 'Europe/London')::date >= v_month_start
      AND (wl.logged_at AT TIME ZONE 'Europe/London')::date <= v_month_end
    ORDER BY wl.logged_at ASC
  )
  SELECT
    COUNT(*)::integer,
    (SELECT ROUND(weight_kg::numeric, 2) FROM month_weights ORDER BY logged_at ASC LIMIT 1),
    (SELECT ROUND(weight_kg::numeric, 2) FROM month_weights ORDER BY logged_at DESC LIMIT 1)
  INTO v_weight_count, v_weight_start_kg, v_weight_end_kg
  FROM month_weights;

  IF v_weight_count >= 2 AND v_weight_start_kg IS NOT NULL AND v_weight_end_kg IS NOT NULL THEN
    v_weight_delta_kg := ROUND((v_weight_end_kg - v_weight_start_kg)::numeric, 2);
  ELSE
    v_weight_delta_kg := NULL;
  END IF;

  -- 3b. Monthly body measurement deltas (requires >= 2 readings in month for delta)
  WITH month_measurements AS (
    SELECT bm.site, bm.value_cm, bm.measured_date
    FROM public.body_measurements bm
    WHERE bm.user_id = v_user_id
      AND bm.measured_date >= v_month_start
      AND bm.measured_date <= v_month_end
  ),
  site_agg AS (
    SELECT
      site,
      COUNT(*)::integer AS readings_count,
      (ARRAY_AGG(value_cm ORDER BY measured_date ASC))[1] AS start_cm,
      (ARRAY_AGG(value_cm ORDER BY measured_date DESC))[1] AS end_cm
    FROM month_measurements
    GROUP BY site
  )
  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'site', sa.site,
          'start_cm', ROUND(sa.start_cm, 1),
          'end_cm', ROUND(sa.end_cm, 1),
          'delta_cm', CASE
            WHEN sa.readings_count >= 2 THEN ROUND((sa.end_cm - sa.start_cm)::numeric, 1)
            ELSE NULL
          END,
          'readings_count', sa.readings_count
        )
        ORDER BY CASE WHEN sa.site = 'waist' THEN 0 ELSE 1 END, sa.site ASC
      ),
      '[]'::jsonb
    ),
    (SELECT ROUND(start_cm, 1) FROM site_agg WHERE site = 'waist' LIMIT 1),
    (SELECT ROUND(end_cm, 1) FROM site_agg WHERE site = 'waist' LIMIT 1),
    (SELECT CASE WHEN readings_count >= 2 THEN ROUND((end_cm - start_cm)::numeric, 1) ELSE NULL END FROM site_agg WHERE site = 'waist' LIMIT 1)
  INTO v_site_deltas, v_waist_start_cm, v_waist_end_cm, v_waist_delta_cm
  FROM site_agg sa;

  IF jsonb_array_length(v_site_deltas) > 0 THEN
    v_measurement_summary := jsonb_build_object(
      'waist_start_cm', v_waist_start_cm,
      'waist_end_cm', v_waist_end_cm,
      'waist_delta_cm', v_waist_delta_cm,
      'sites', v_site_deltas
    );
  ELSE
    v_measurement_summary := NULL;
  END IF;

  -- 4. Top 5 most-logged meals
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'name', m.food_name,
        'count', m.log_count,
        'avg_calories', m.avg_calories,
        'avg_protein', m.avg_protein
      )
      ORDER BY m.log_count DESC, m.avg_protein DESC, m.food_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_top_meals
  FROM (
    SELECT
      trim(dl.food_name) AS food_name,
      COUNT(*)::integer AS log_count,
      ROUND(AVG(GREATEST(COALESCE(dl.calories, 0), 0)))::integer AS avg_calories,
      ROUND(AVG(GREATEST(COALESCE(dl.protein, 0), 0)))::integer AS avg_protein
    FROM public.daily_logs dl
    WHERE dl.user_id = v_user_id
      AND (dl.logged_at AT TIME ZONE 'Europe/London')::date >= v_month_start
      AND (dl.logged_at AT TIME ZONE 'Europe/London')::date <= v_month_end
      AND char_length(trim(COALESCE(dl.food_name, ''))) > 0
    GROUP BY trim(dl.food_name)
    ORDER BY COUNT(*) DESC, AVG(COALESCE(dl.protein, 0)) DESC, trim(dl.food_name) ASC
    LIMIT 5
  ) m;

  -- 5. Skipped meal slots & passed recipes
  WITH logged_dates AS (
    SELECT DISTINCT (dl.logged_at AT TIME ZONE 'Europe/London')::date AS log_date
    FROM public.daily_logs dl
    WHERE dl.user_id = v_user_id
      AND (dl.logged_at AT TIME ZONE 'Europe/London')::date >= v_month_start
      AND (dl.logged_at AT TIME ZONE 'Europe/London')::date <= v_month_end
  ),
  expected_slots AS (
    SELECT unnest(ARRAY['Breakfast', 'Lunch', 'Dinner', 'Snack']) AS slot_name
  ),
  slot_misses AS (
    SELECT
      es.slot_name AS label,
      'slot'::text AS kind,
      COUNT(*)::integer AS miss_count
    FROM logged_dates ld
    CROSS JOIN expected_slots es
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.daily_logs dl
      WHERE dl.user_id = v_user_id
        AND (dl.logged_at AT TIME ZONE 'Europe/London')::date = ld.log_date
        AND (
          lower(COALESCE(dl.meal_type, '')) = lower(es.slot_name)
          OR lower(COALESCE(dl.slot_label, '')) = lower(es.slot_name)
        )
    )
    GROUP BY es.slot_name
    HAVING COUNT(*) > 0
    ORDER BY COUNT(*) DESC, es.slot_name ASC
    LIMIT 3
  ),
  passed_recipes AS (
    SELECT
      r.title AS label,
      'passed_recipe'::text AS kind,
      COUNT(*)::integer AS miss_count
    FROM public.swipes s
    JOIN public.recipes r ON r.id = s.recipe_id
    WHERE s.user_id = v_user_id
      AND s.direction IN ('left', 'dislike')
      AND (s.created_at AT TIME ZONE 'Europe/London')::date >= v_month_start
      AND (s.created_at AT TIME ZONE 'Europe/London')::date <= v_month_end
    GROUP BY r.title
    ORDER BY COUNT(*) DESC, r.title ASC
    LIMIT 3
  ),
  combined_skips AS (
    SELECT label, kind, miss_count FROM slot_misses
    UNION ALL
    SELECT label, kind, miss_count FROM passed_recipes
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'label', cs.label,
        'kind', cs.kind,
        'count', cs.miss_count
      )
      ORDER BY cs.kind ASC, cs.miss_count DESC, cs.label ASC
    ),
    '[]'::jsonb
  )
  INTO v_skipped_meals
  FROM combined_skips cs;

  -- 6. Deterministic Next Month's Focus (Consistency / On-Track Days copy; lowercase mid-sentence "consistency")
  IF v_protein_hit_days < CEIL(v_days_logged * 0.60) THEN
    v_next_month_focus := jsonb_build_object(
      'key', 'protein_floor',
      'title', 'Anchor daily protein early',
      'detail', format(
        'You hit at least 90%% of your %sg protein target on %s of %s logged days. Front-loading 35g+ at your first meal makes hitting the daily target effortless.',
        v_target_protein, v_protein_hit_days, v_days_logged
      ),
      'metric_label', format('%s/%s protein days', v_protein_hit_days, v_days_logged)
    );
  ELSIF v_trickiest_day_label IN ('Saturday', 'Sunday') THEN
    v_next_month_focus := jsonb_build_object(
      'key', 'weekend_consistency',
      'title', format('Steady your %ss', v_trickiest_day_label),
      'detail', format(
        '%s was your trickiest day this month. Pre-logging breakfast and dinner on %ss keeps your weekly consistency high without restricting social meals.',
        v_trickiest_day_label, v_trickiest_day_label
      ),
      'metric_label', format('%s%% overall consistency', v_consistency_pct)
    );
  ELSIF v_consistency_pct < 70 THEN
    v_next_month_focus := jsonb_build_object(
      'key', 'calorie_band',
      'title', 'Tighten your daily calorie band',
      'detail', format(
        'You logged %s On-Track Days (%s%% consistency) within your +/-%s%% window. Aim for 2 extra On-Track Days next month by repeating your top meals.',
        v_on_track_days, v_consistency_pct, v_macro_variance
      ),
      'metric_label', format('%s On-Track Days', v_on_track_days)
    );
  ELSE
    v_next_month_focus := jsonb_build_object(
      'key', 'momentum',
      'title', 'Protect your logging rhythm',
      'detail', format(
        'Strong %s%% consistency with a %s-day streak. Keep your anchor meals rotating next month to sustain steady progress.',
        v_consistency_pct, v_longest_streak_days
      ),
      'metric_label', format('%s-day best streak', v_longest_streak_days)
    );
  END IF;

  -- 7. "Since Day One" milestone (only when >= 3 distinct calendar months exist)
  WITH all_activity_months AS (
    SELECT DISTINCT date_trunc('month', (dl.logged_at AT TIME ZONE 'Europe/London'))::date AS m_start
    FROM public.daily_logs dl
    WHERE dl.user_id = v_user_id
    UNION
    SELECT DISTINCT date_trunc('month', (wl.logged_at AT TIME ZONE 'Europe/London'))::date AS m_start
    FROM public.weight_logs wl
    WHERE wl.user_id = v_user_id
  )
  SELECT COUNT(*)::integer, MIN(m_start)
  INTO v_distinct_months, v_first_month
  FROM all_activity_months;

  IF v_distinct_months >= 3 AND v_first_month IS NOT NULL THEN
    SELECT COUNT(DISTINCT (dl.logged_at AT TIME ZONE 'Europe/London')::date)::integer
    INTO v_total_days_logged
    FROM public.daily_logs dl
    WHERE dl.user_id = v_user_id;

    SELECT
      COUNT(*)::integer,
      (SELECT ROUND(wl.weight_kg::numeric, 2) FROM public.weight_logs wl WHERE wl.user_id = v_user_id ORDER BY wl.logged_at ASC LIMIT 1),
      (SELECT ROUND(wl.weight_kg::numeric, 2) FROM public.weight_logs wl WHERE wl.user_id = v_user_id ORDER BY wl.logged_at DESC LIMIT 1)
    INTO v_all_time_weight_count, v_all_time_start_kg, v_all_time_latest_kg
    FROM public.weight_logs wl
    WHERE wl.user_id = v_user_id;

    IF v_all_time_weight_count >= 2 AND v_all_time_start_kg IS NOT NULL AND v_all_time_latest_kg IS NOT NULL THEN
      v_all_time_delta_kg := ROUND((v_all_time_latest_kg - v_all_time_start_kg)::numeric, 2);
    ELSE
      v_all_time_delta_kg := NULL;
    END IF;

    v_since_day_one := jsonb_build_object(
      'first_month', to_char(v_first_month, 'YYYY-MM-DD'),
      'months_active', v_distinct_months,
      'total_days_logged', v_total_days_logged,
      'starting_weight_kg', v_all_time_start_kg,
      'latest_weight_kg', v_all_time_latest_kg,
      'total_weight_delta_kg', v_all_time_delta_kg
    );
  ELSE
    v_since_day_one := NULL;
  END IF;

  -- 8. Upsert deterministic completed-month statement while preserving any cached headline
  INSERT INTO public.monthly_reviews (
    user_id, month_start_date, days_logged, on_track_days, consistency_pct,
    protein_hit_days, longest_streak_days, avg_calories, avg_protein,
    strongest_day_label, trickiest_day_label, weight_start_kg, weight_end_kg,
    weight_delta_kg, top_meals, skipped_meals, next_month_focus, since_day_one,
    measurement_summary, updated_at
  )
  VALUES (
    v_user_id, v_month_start, v_days_logged, v_on_track_days, v_consistency_pct,
    v_protein_hit_days, v_longest_streak_days, v_avg_calories, v_avg_protein,
    v_strongest_day_label, v_trickiest_day_label, v_weight_start_kg, v_weight_end_kg,
    v_weight_delta_kg, v_top_meals, v_skipped_meals, v_next_month_focus, v_since_day_one,
    v_measurement_summary, now()
  )
  ON CONFLICT (user_id, month_start_date) DO UPDATE SET
    days_logged = EXCLUDED.days_logged,
    on_track_days = EXCLUDED.on_track_days,
    consistency_pct = EXCLUDED.consistency_pct,
    protein_hit_days = EXCLUDED.protein_hit_days,
    longest_streak_days = EXCLUDED.longest_streak_days,
    avg_calories = EXCLUDED.avg_calories,
    avg_protein = EXCLUDED.avg_protein,
    strongest_day_label = EXCLUDED.strongest_day_label,
    trickiest_day_label = EXCLUDED.trickiest_day_label,
    weight_start_kg = EXCLUDED.weight_start_kg,
    weight_end_kg = EXCLUDED.weight_end_kg,
    weight_delta_kg = EXCLUDED.weight_delta_kg,
    top_meals = EXCLUDED.top_meals,
    skipped_meals = EXCLUDED.skipped_meals,
    next_month_focus = EXCLUDED.next_month_focus,
    since_day_one = EXCLUDED.since_day_one,
    measurement_summary = EXCLUDED.measurement_summary,
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'unlocked', true,
    'status', 'unlocked',
    'days_logged', v_days_logged,
    'required_days', 10,
    'month_start_date', v_month_start,
    'release_date', v_release_date,
    'days_until_release', 0,
    'review', to_jsonb(v_row)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.compute_monthly_review_for_user(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_monthly_review_for_user(uuid, date) TO service_role;
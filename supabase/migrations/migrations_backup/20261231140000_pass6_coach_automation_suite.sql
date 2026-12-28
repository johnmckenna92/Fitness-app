-- ==============================================================================
-- PASS 6: WEB COACH AUTOMATION SUITE OVERHAUL (£14.99/mo)
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & security-hardened.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Helper: Active Unexpired Coach Automation Entitlement Check
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trainer_has_coach_automation(p_trainer_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    INNER JOIN public.trainer_licenses tl
      ON tl.trainer_id = p.id
    WHERE p.id = p_trainer_id
      AND p.role = 'trainer'
      AND p.is_banned = false
      AND p.account_status = 'active'
      AND tl.is_active = true
      AND (tl.expires_at IS NULL OR tl.expires_at > now())
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(COALESCE(tl.add_ons, '[]'::jsonb)) AS elem(val)
        WHERE lower(trim(elem.val)) IN (
          'coach_automation',
          'telemetry_flags',
          'push_triggers',
          'intelligent_coach_chat'
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.trainer_has_coach_automation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trainer_has_coach_automation(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. Table: public.trainer_automation_rules (1 row per trainer)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trainer_automation_rules (
  trainer_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,

  -- Curated Risk Alert Rules & Thresholds (UK defaults)
  logging_dropoff_enabled boolean NOT NULL DEFAULT true,
  logging_dropoff_days smallint NOT NULL DEFAULT 2 CHECK (logging_dropoff_days BETWEEN 1 AND 7),

  protein_miss_enabled boolean NOT NULL DEFAULT true,
  protein_miss_pct smallint NOT NULL DEFAULT 80 CHECK (protein_miss_pct BETWEEN 50 AND 100),
  protein_miss_days smallint NOT NULL DEFAULT 3 CHECK (protein_miss_days BETWEEN 2 AND 7),

  calorie_drift_enabled boolean NOT NULL DEFAULT true,
  calorie_drift_days smallint NOT NULL DEFAULT 3 CHECK (calorie_drift_days BETWEEN 2 AND 7),

  overdue_checkin_enabled boolean NOT NULL DEFAULT true,
  overdue_checkin_days smallint NOT NULL DEFAULT 1 CHECK (overdue_checkin_days BETWEEN 1 AND 7),

  missed_training_enabled boolean NOT NULL DEFAULT true,
  missed_training_days smallint NOT NULL DEFAULT 5 CHECK (missed_training_days BETWEEN 3 AND 14),

  rapid_weight_shift_enabled boolean NOT NULL DEFAULT false,
  rapid_weight_shift_pct numeric(4, 2) NOT NULL DEFAULT 1.50 CHECK (rapid_weight_shift_pct >= 0.50 AND rapid_weight_shift_pct <= 5.00),

  -- Curated Positive Retention Alerts
  consistency_streak_enabled boolean NOT NULL DEFAULT true,
  new_gym_pb_enabled boolean NOT NULL DEFAULT true,

  -- Opt-In Scheduled Auto-Nudges (STRICTLY OFF BY DEFAULT)
  auto_nudge_logging_dropoff boolean NOT NULL DEFAULT false,
  auto_nudge_overdue_checkin boolean NOT NULL DEFAULT false,
  auto_nudge_protein_miss boolean NOT NULL DEFAULT false,
  auto_nudge_consistency_streak boolean NOT NULL DEFAULT false,
  auto_nudge_new_gym_pb boolean NOT NULL DEFAULT false,

  -- Low-Noise Coach Email Digests (Max 3 Toggles, STRICTLY OFF BY DEFAULT, Zero Client PII)
  digest_email_enabled boolean NOT NULL DEFAULT false,
  digest_day_of_week smallint NOT NULL DEFAULT 1 CHECK (digest_day_of_week BETWEEN 0 AND 6),
  digest_slot text NOT NULL DEFAULT 'morning_07' CHECK (digest_slot IN ('morning_07', 'evening_18')),
  midweek_dropoff_email_enabled boolean NOT NULL DEFAULT false,
  checkin_ready_batch_email_enabled boolean NOT NULL DEFAULT false,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.touch_trainer_automation_rules_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_touch_trainer_automation_rules_updated_at ON public.trainer_automation_rules;
CREATE TRIGGER trg_touch_trainer_automation_rules_updated_at
  BEFORE UPDATE ON public.trainer_automation_rules
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_trainer_automation_rules_updated_at();

ALTER TABLE public.trainer_automation_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers view own automation rules" ON public.trainer_automation_rules;
CREATE POLICY "Trainers view own automation rules"
  ON public.trainer_automation_rules FOR SELECT
  TO authenticated
  USING (trainer_id = (select auth.uid()));

DROP POLICY IF EXISTS "Trainers insert own automation rules" ON public.trainer_automation_rules;
CREATE POLICY "Trainers insert own automation rules"
  ON public.trainer_automation_rules FOR INSERT
  TO authenticated
  WITH CHECK (
    trainer_id = (select auth.uid())
    AND public.trainer_has_coach_automation((select auth.uid()))
  );

DROP POLICY IF EXISTS "Trainers update own automation rules" ON public.trainer_automation_rules;
CREATE POLICY "Trainers update own automation rules"
  ON public.trainer_automation_rules FOR UPDATE
  TO authenticated
  USING (trainer_id = (select auth.uid()))
  WITH CHECK (
    trainer_id = (select auth.uid())
    AND public.trainer_has_coach_automation((select auth.uid()))
  );


-- ------------------------------------------------------------------------------
-- 3. Table: public.trainer_alert_dismissals (48h snooze per client + rule)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trainer_alert_dismissals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  rule_key text NOT NULL CHECK (rule_key IN (
    'logging_dropoff',
    'protein_miss_streak',
    'calorie_drift',
    'overdue_checkin',
    'missed_training',
    'rapid_weight_shift',
    'consistency_streak',
    'new_gym_pb'
  )),
  dismissed_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trainer_alert_dismissals_unique UNIQUE (trainer_id, client_id, rule_key)
);

CREATE INDEX IF NOT EXISTS idx_trainer_alert_dismissals_lookup
  ON public.trainer_alert_dismissals (trainer_id, dismissed_until);

ALTER TABLE public.trainer_alert_dismissals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers select own alert dismissals" ON public.trainer_alert_dismissals;
CREATE POLICY "Trainers select own alert dismissals"
  ON public.trainer_alert_dismissals FOR SELECT
  TO authenticated
  USING (trainer_id = (select auth.uid()));

DROP POLICY IF EXISTS "Trainers insert own alert dismissals" ON public.trainer_alert_dismissals;
CREATE POLICY "Trainers insert own alert dismissals"
  ON public.trainer_alert_dismissals FOR INSERT
  TO authenticated
  WITH CHECK (
    trainer_id = (select auth.uid())
    AND public.trainer_has_coach_automation((select auth.uid()))
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = trainer_alert_dismissals.client_id
        AND p.trainer_id = (select auth.uid())
        AND p.client_state <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Trainers update own alert dismissals" ON public.trainer_alert_dismissals;
CREATE POLICY "Trainers update own alert dismissals"
  ON public.trainer_alert_dismissals FOR UPDATE
  TO authenticated
  USING (trainer_id = (select auth.uid()))
  WITH CHECK (
    trainer_id = (select auth.uid())
    AND public.trainer_has_coach_automation((select auth.uid()))
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = trainer_alert_dismissals.client_id
        AND p.trainer_id = (select auth.uid())
        AND p.client_state <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Trainers delete own alert dismissals" ON public.trainer_alert_dismissals;
CREATE POLICY "Trainers delete own alert dismissals"
  ON public.trainer_alert_dismissals FOR DELETE
  TO authenticated
  USING (trainer_id = (select auth.uid()));

-- ------------------------------------------------------------------------------
-- 4. Table: public.trainer_automation_logs (Zero-PII audit & dedupe ledger)
--    SELECT-only for trainers; writes strictly via service_role Edge Functions.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trainer_automation_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  rule_key text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('auto_nudge', 'manual_nudge', 'digest_email')),
  template_id text,
  dedupe_key text,
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('pending', 'sent', 'skipped_rate_limit', 'skipped_no_token', 'failed')),
  sent_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trainer_automation_logs_trainer_sent
  ON public.trainer_automation_logs (trainer_id, sent_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_trainer_automation_logs_dedupe
  ON public.trainer_automation_logs (trainer_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

ALTER TABLE public.trainer_automation_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers view own automation logs" ON public.trainer_automation_logs;
CREATE POLICY "Trainers view own automation logs"
  ON public.trainer_automation_logs FOR SELECT
  TO authenticated
  USING (trainer_id = (select auth.uid()));


-- ------------------------------------------------------------------------------
-- 5. Harden public.ai_roster_summaries & Create public.coach_checkin_preps
-- ------------------------------------------------------------------------------
ALTER TABLE public.ai_roster_summaries
  ADD COLUMN IF NOT EXISTS structured_brief jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DELETE FROM public.ai_roster_summaries a
USING public.ai_roster_summaries b
WHERE a.trainer_id = b.trainer_id
  AND a.summary_period_start = b.summary_period_start
  AND a.summary_period_end = b.summary_period_end
  AND a.generated_at < b.generated_at;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_roster_summaries_trainer_period
  ON public.ai_roster_summaries (trainer_id, summary_period_start, summary_period_end);

DROP POLICY IF EXISTS "Trainers view their own AI roster summaries" ON public.ai_roster_summaries;
CREATE POLICY "Trainers view their own AI roster summaries"
  ON public.ai_roster_summaries FOR SELECT
  TO authenticated
  USING (trainer_id = (select auth.uid()));

CREATE TABLE IF NOT EXISTS public.coach_checkin_preps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  window_days smallint NOT NULL CHECK (window_days IN (7, 14)),
  period_end date NOT NULL,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  talking_points jsonb NOT NULL DEFAULT '[]'::jsonb,
  generated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coach_checkin_preps_unique UNIQUE (trainer_id, client_id, window_days, period_end)
);

CREATE INDEX IF NOT EXISTS idx_coach_checkin_preps_lookup
  ON public.coach_checkin_preps (trainer_id, client_id, period_end DESC);

ALTER TABLE public.coach_checkin_preps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers view own checkin preps" ON public.coach_checkin_preps;
CREATE POLICY "Trainers view own checkin preps"
  ON public.coach_checkin_preps FOR SELECT
  TO authenticated
  USING (trainer_id = (select auth.uid()));


-- ------------------------------------------------------------------------------
-- 6. Extend Coach Notification Rate-Limit RPC Allowlist (service_role only)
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
    'logging_reminder',
    'protein_nudge',
    'overdue_checkin',
    'praise_streak',
    'praise_pb',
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

  SELECT request_count, window_start INTO v_client_count, v_client_start
  FROM public.api_rate_limits WHERE user_id = p_coach_id AND endpoint = v_key_client FOR UPDATE;

  SELECT request_count, window_start INTO v_coach_count, v_coach_start
  FROM public.api_rate_limits WHERE user_id = p_coach_id AND endpoint = v_key_coach FOR UPDATE;

  SELECT request_count, window_start INTO v_type_count, v_type_start
  FROM public.api_rate_limits WHERE user_id = p_coach_id AND endpoint = v_key_type FOR UPDATE;

  v_coach_expired := v_now >= v_coach_start + interval '3600 seconds';
  v_client_expired := v_now >= v_client_start + interval '86400 seconds';
  v_type_expired := v_now >= v_type_start + interval '86400 seconds';

  IF NOT v_type_expired AND v_type_count >= 1 THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'You have already sent this notification type to this client in the last 24 hours.');
  END IF;

  IF NOT v_client_expired AND v_client_count >= 5 THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'Daily notification limit (5 per client in 24 hours) reached for this client.');
  END IF;

  IF NOT v_coach_expired AND v_coach_count >= 25 THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'Hourly coach notification limit (25 per hour) reached. Please try again shortly.');
  END IF;

  UPDATE public.api_rate_limits
  SET request_count = CASE WHEN v_coach_expired THEN 1 ELSE v_coach_count + 1 END,
      window_start = CASE WHEN v_coach_expired THEN v_now ELSE v_coach_start END
  WHERE user_id = p_coach_id AND endpoint = v_key_coach;

  UPDATE public.api_rate_limits
  SET request_count = CASE WHEN v_client_expired THEN 1 ELSE v_client_count + 1 END,
      window_start = CASE WHEN v_client_expired THEN v_now ELSE v_client_start END
  WHERE user_id = p_coach_id AND endpoint = v_key_client;

  UPDATE public.api_rate_limits
  SET request_count = CASE WHEN v_type_expired THEN 1 ELSE v_type_count + 1 END,
      window_start = CASE WHEN v_type_expired THEN v_now ELSE v_type_start END
  WHERE user_id = p_coach_id AND endpoint = v_key_type;

  RETURN jsonb_build_object('allowed', true);
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_increment_coach_notification_limits(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_coach_notification_limits(uuid, uuid, text) TO service_role;

-- ------------------------------------------------------------------------------
-- 7. Deterministic RPC: public.evaluate_trainer_roster_alerts(p_trainer_id)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.evaluate_trainer_roster_alerts(
  p_trainer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_db_role text := COALESCE(current_setting('role', true), '');
  v_trainer_id uuid;
  v_uk_today date := (now() AT TIME ZONE 'Europe/London')::date;
  v_rules public.trainer_automation_rules%ROWTYPE;
  v_alerts jsonb := '[]'::jsonb;
  v_client record;
  v_flags jsonb;
  v_missed_days integer;
  v_protein_miss_days integer;
  v_drift_days integer;
  v_streak_days integer;
  v_has_active_prog boolean;
  v_recent_sessions integer;
  v_recent_pbs integer;
  v_w_recent numeric;
  v_w_prev numeric;
  v_w_delta_pct numeric;
  v_overdue_photo boolean;
  v_overdue_meas boolean;
  v_overdue_weighin boolean;
  v_dismissed text[];
BEGIN
  IF v_db_role IN ('service_role', 'postgres', 'supabase_admin') THEN
    v_trainer_id := COALESCE(p_trainer_id, auth.uid());
  ELSE
    v_trainer_id := auth.uid();
    IF p_trainer_id IS NOT NULL AND p_trainer_id <> v_trainer_id THEN
      RAISE EXCEPTION 'Forbidden.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_trainer_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized.' USING ERRCODE = '42501';
  END IF;

  IF NOT public.trainer_has_coach_automation(v_trainer_id) THEN
    RAISE EXCEPTION 'Coach Automation licence required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_rules FROM public.trainer_automation_rules WHERE trainer_id = v_trainer_id;

  IF NOT FOUND THEN
    v_rules.logging_dropoff_enabled := true;
    v_rules.logging_dropoff_days := 2;
    v_rules.protein_miss_enabled := true;
    v_rules.protein_miss_pct := 80;
    v_rules.protein_miss_days := 3;
    v_rules.calorie_drift_enabled := true;
    v_rules.calorie_drift_days := 3;
    v_rules.overdue_checkin_enabled := true;
    v_rules.overdue_checkin_days := 1;
    v_rules.missed_training_enabled := true;
    v_rules.missed_training_days := 5;
    v_rules.rapid_weight_shift_enabled := false;
    v_rules.rapid_weight_shift_pct := 1.50;
    v_rules.consistency_streak_enabled := true;
    v_rules.new_gym_pb_enabled := true;
  END IF;

  FOR v_client IN
    SELECT
      p.id,
      p.full_name,
      p.account_number,
      COALESCE(p.target_calories, 2000) AS target_calories,
      COALESCE(p.target_protein, 150) AS target_protein,
      COALESCE(p.macro_variance, 20) AS macro_variance,
      COALESCE(p.trainer_weigh_in_schedule, '{0}'::smallint[]) AS weigh_in_schedule
    FROM public.profiles p
    INNER JOIN public.trainer_client_suite_access tcsa
      ON tcsa.trainer_id = v_trainer_id
     AND tcsa.client_id = p.id
     AND tcsa.suite_key = 'coach_automation'
     AND tcsa.enabled = true
    WHERE p.trainer_id = v_trainer_id
      AND p.client_state = 'active'
      AND p.trainer_data_sharing_consented_at IS NOT NULL
      AND p.is_banned = false
      AND p.account_status = 'active'
    ORDER BY p.full_name NULLS LAST
  LOOP
    v_flags := '[]'::jsonb;

    SELECT COALESCE(array_agg(rule_key), '{}'::text[]) INTO v_dismissed
    FROM public.trainer_alert_dismissals
    WHERE trainer_id = v_trainer_id AND client_id = v_client.id AND dismissed_until > now();


    IF v_rules.logging_dropoff_enabled AND NOT ('logging_dropoff' = ANY(v_dismissed)) THEN
      SELECT COUNT(*) INTO v_missed_days
      FROM generate_series(v_uk_today - v_rules.logging_dropoff_days, v_uk_today - 1, interval '1 day') AS d(day_val)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.daily_logs dl
        WHERE dl.user_id = v_client.id AND (dl.logged_at AT TIME ZONE 'Europe/London')::date = d.day_val::date
      );
      IF v_missed_days >= v_rules.logging_dropoff_days THEN
        v_flags := v_flags || jsonb_build_object(
          'rule_key', 'logging_dropoff', 'category', 'risk', 'severity', 'high',
          'label', format('No meals logged for %s days', v_missed_days),
          'metric_value', v_missed_days, 'recommended_template', 'logging_reminder'
        );
      END IF;
    END IF;

    IF v_rules.protein_miss_enabled AND NOT ('protein_miss_streak' = ANY(v_dismissed)) AND v_client.target_protein > 0 THEN
      WITH day_totals AS (
        SELECT d.day_val::date AS uk_day, COALESCE(SUM(dl.protein), 0) AS total_protein, COUNT(dl.id) AS log_count
        FROM generate_series(v_uk_today - v_rules.protein_miss_days, v_uk_today - 1, interval '1 day') AS d(day_val)
        LEFT JOIN public.daily_logs dl ON dl.user_id = v_client.id AND (dl.logged_at AT TIME ZONE 'Europe/London')::date = d.day_val::date
        GROUP BY d.day_val::date
      )
      SELECT COUNT(*) INTO v_protein_miss_days FROM day_totals
      WHERE log_count > 0 AND total_protein < (v_client.target_protein * v_rules.protein_miss_pct / 100.0);
      IF v_protein_miss_days >= v_rules.protein_miss_days THEN
        v_flags := v_flags || jsonb_build_object(
          'rule_key', 'protein_miss_streak', 'category', 'risk', 'severity', 'medium',
          'label', format('Protein below %s%% for %s days', v_rules.protein_miss_pct, v_protein_miss_days),
          'metric_value', v_protein_miss_days, 'recommended_template', 'protein_nudge'
        );
      END IF;
    END IF;

    IF v_rules.calorie_drift_enabled AND NOT ('calorie_drift' = ANY(v_dismissed)) AND v_client.target_calories > 0 THEN
      WITH day_totals AS (
        SELECT d.day_val::date AS uk_day, COALESCE(SUM(dl.calories), 0) AS total_kcal, COUNT(dl.id) AS log_count
        FROM generate_series(v_uk_today - v_rules.calorie_drift_days, v_uk_today - 1, interval '1 day') AS d(day_val)
        LEFT JOIN public.daily_logs dl ON dl.user_id = v_client.id AND (dl.logged_at AT TIME ZONE 'Europe/London')::date = d.day_val::date
        GROUP BY d.day_val::date
      )
      SELECT COUNT(*) INTO v_drift_days FROM day_totals
      WHERE log_count > 0 AND ABS(total_kcal - v_client.target_calories)::numeric / v_client.target_calories > (v_client.macro_variance / 100.0);
      IF v_drift_days >= v_rules.calorie_drift_days THEN
        v_flags := v_flags || jsonb_build_object(
          'rule_key', 'calorie_drift', 'category', 'risk', 'severity', 'medium',
          'label', format('Calories outside ±%s%% for %s days', v_client.macro_variance, v_drift_days),
          'metric_value', v_drift_days, 'recommended_template', 'check_in'
        );
      END IF;
    END IF;

    IF v_rules.overdue_checkin_enabled AND NOT ('overdue_checkin' = ANY(v_dismissed)) THEN
      SELECT EXISTS (
        SELECT 1 FROM public.progress_photo_requests ppr
        WHERE ppr.client_id = v_client.id AND ppr.trainer_id = v_trainer_id AND ppr.status = 'pending'
          AND ppr.due_date IS NOT NULL AND ppr.due_date <= v_uk_today - v_rules.overdue_checkin_days
      ) INTO v_overdue_photo;

      SELECT EXISTS (
        SELECT 1 FROM public.coach_measurement_requests cmr
        WHERE cmr.client_id = v_client.id AND cmr.trainer_id = v_trainer_id AND cmr.status = 'active'
          AND cmr.due_date IS NOT NULL AND cmr.due_date <= v_uk_today - v_rules.overdue_checkin_days
      ) INTO v_overdue_meas;

      SELECT EXISTS (
        SELECT 1 FROM generate_series(v_uk_today - 7, v_uk_today - v_rules.overdue_checkin_days, interval '1 day') AS d(day_val)
        WHERE EXTRACT(DOW FROM d.day_val)::smallint = ANY(v_client.weigh_in_schedule)
          AND NOT EXISTS (
            SELECT 1 FROM public.weight_logs wl
            WHERE wl.user_id = v_client.id AND (wl.logged_at AT TIME ZONE 'Europe/London')::date >= d.day_val::date
          )
      ) INTO v_overdue_weighin;

      IF v_overdue_photo OR v_overdue_meas OR v_overdue_weighin THEN
        v_flags := v_flags || jsonb_build_object(
          'rule_key', 'overdue_checkin', 'category', 'risk', 'severity', 'medium',
          'label', CASE WHEN v_overdue_photo THEN 'Progress photos overdue' WHEN v_overdue_meas THEN 'Body measurements overdue' ELSE 'Scheduled weigh-in overdue' END,
          'metric_value', v_rules.overdue_checkin_days, 'recommended_template', 'overdue_checkin'
        );
      END IF;
    END IF;



    IF v_rules.missed_training_enabled AND NOT ('missed_training' = ANY(v_dismissed)) THEN
      SELECT EXISTS (
        SELECT 1 FROM public.workout_programmes wp
        WHERE wp.client_id = v_client.id AND wp.is_template = false AND wp.is_active = true
      ) INTO v_has_active_prog;
      IF v_has_active_prog THEN
        SELECT COUNT(*) INTO v_recent_sessions FROM public.workout_sessions ws
        WHERE ws.user_id = v_client.id AND ws.status = 'completed' AND ws.session_date >= v_uk_today - v_rules.missed_training_days;
        IF v_recent_sessions = 0 THEN
          v_flags := v_flags || jsonb_build_object(
            'rule_key', 'missed_training', 'category', 'risk', 'severity', 'medium',
            'label', format('No workouts logged in %s days', v_rules.missed_training_days),
            'metric_value', v_rules.missed_training_days, 'recommended_template', 'check_in'
          );
        END IF;
      END IF;
    END IF;

    IF v_rules.rapid_weight_shift_enabled AND NOT ('rapid_weight_shift' = ANY(v_dismissed)) THEN
      SELECT AVG(weight_kg) INTO v_w_recent FROM public.weight_logs
      WHERE user_id = v_client.id AND (logged_at AT TIME ZONE 'Europe/London')::date BETWEEN v_uk_today - 6 AND v_uk_today;
      SELECT AVG(weight_kg) INTO v_w_prev FROM public.weight_logs
      WHERE user_id = v_client.id AND (logged_at AT TIME ZONE 'Europe/London')::date BETWEEN v_uk_today - 13 AND v_uk_today - 7;
      IF v_w_recent IS NOT NULL AND v_w_prev IS NOT NULL AND v_w_prev > 0 THEN
        v_w_delta_pct := ROUND(((v_w_recent - v_w_prev) / v_w_prev) * 100.0, 2);
        IF ABS(v_w_delta_pct) >= v_rules.rapid_weight_shift_pct THEN
          v_flags := v_flags || jsonb_build_object(
            'rule_key', 'rapid_weight_shift', 'category', 'risk', 'severity', 'high',
            'label', format('7-day weight shift %s%s%%', CASE WHEN v_w_delta_pct > 0 THEN '+' ELSE '' END, v_w_delta_pct),
            'metric_value', v_w_delta_pct, 'recommended_template', 'check_in'
          );
        END IF;
      END IF;
    END IF;

    IF v_rules.consistency_streak_enabled AND NOT ('consistency_streak' = ANY(v_dismissed)) AND v_client.target_calories > 0 THEN
      WITH last30 AS (
        SELECT d.day_val::date AS uk_day, ROW_NUMBER() OVER (ORDER BY d.day_val DESC) AS rn,
          CASE WHEN COUNT(dl.id) > 0 AND ABS(COALESCE(SUM(dl.calories), 0) - v_client.target_calories)::numeric / v_client.target_calories <= (v_client.macro_variance / 100.0)
          THEN 1 ELSE 0 END AS on_track
        FROM generate_series(v_uk_today - 30, v_uk_today - 1, interval '1 day') AS d(day_val)
        LEFT JOIN public.daily_logs dl ON dl.user_id = v_client.id AND (dl.logged_at AT TIME ZONE 'Europe/London')::date = d.day_val::date
        GROUP BY d.day_val::date
      ),
      first_break AS (SELECT MIN(rn) AS break_rn FROM last30 WHERE on_track = 0)
      SELECT COALESCE((SELECT break_rn - 1 FROM first_break WHERE break_rn IS NOT NULL), 30) INTO v_streak_days;
      IF v_streak_days >= 7 THEN
        v_flags := v_flags || jsonb_build_object(
          'rule_key', 'consistency_streak', 'category', 'win', 'severity', 'positive',
          'label', format('%s-day on-track streak', CASE WHEN v_streak_days >= 30 THEN 30 WHEN v_streak_days >= 14 THEN 14 ELSE 7 END),
          'metric_value', v_streak_days, 'recommended_template', 'praise_streak'
        );
      END IF;
    END IF;

    IF v_rules.new_gym_pb_enabled AND NOT ('new_gym_pb' = ANY(v_dismissed)) THEN
      SELECT COUNT(*) INTO v_recent_pbs
      FROM public.workout_session_sets wss INNER JOIN public.workout_sessions ws ON ws.id = wss.session_id
      WHERE wss.user_id = v_client.id AND wss.is_pb = true AND ws.status = 'completed' AND ws.session_date >= v_uk_today - 6;
      IF v_recent_pbs > 0 THEN
        v_flags := v_flags || jsonb_build_object(
          'rule_key', 'new_gym_pb', 'category', 'win', 'severity', 'positive',
          'label', format('%s new gym PB%s this week', v_recent_pbs, CASE WHEN v_recent_pbs = 1 THEN '' ELSE 's' END),
          'metric_value', v_recent_pbs, 'recommended_template', 'praise_pb'
        );
      END IF;
    END IF;

    IF jsonb_array_length(v_flags) > 0 THEN
      v_alerts := v_alerts || jsonb_build_object(
        'client_id', v_client.id,
        'full_name', COALESCE(v_client.full_name, 'Unnamed Client'),
        'account_number', v_client.account_number,
        'flags', v_flags
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('evaluated_date_uk', v_uk_today, 'clients', v_alerts);
END;
$$;

REVOKE ALL ON FUNCTION public.evaluate_trainer_roster_alerts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.evaluate_trainer_roster_alerts(uuid) TO authenticated, service_role;


-- ------------------------------------------------------------------------------
-- 8. Deterministic RPC: public.get_trainer_roster_briefing(start, end, trainer)
--    Steps RAG included ONLY when share_activity_with_coach = true.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_trainer_roster_briefing(
  p_period_start date,
  p_period_end date,
  p_trainer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_db_role text := COALESCE(current_setting('role', true), '');
  v_trainer_id uuid;
  v_window_days integer;
  v_alerts_json jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_client record;
  v_days_logged integer;
  v_on_track_days integer;
  v_avg_cal integer;
  v_avg_prot integer;
  v_consistency_pct integer;
  v_weight_count integer;
  v_w_first numeric;
  v_w_last numeric;
  v_w_delta numeric;
  v_sessions integer;
  v_pbs integer;
  v_steps_rag text;
  v_checkin_ready boolean;
  v_client_flags jsonb;
  v_has_risk boolean;
  v_bucket text;
  v_needs_attention integer := 0;
  v_checkin_ready_count integer := 0;
  v_on_track_count integer := 0;
BEGIN
  IF v_db_role IN ('service_role', 'postgres', 'supabase_admin') THEN
    v_trainer_id := COALESCE(p_trainer_id, auth.uid());
  ELSE
    v_trainer_id := auth.uid();
    IF p_trainer_id IS NOT NULL AND p_trainer_id <> v_trainer_id THEN
      RAISE EXCEPTION 'Forbidden.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_trainer_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized.' USING ERRCODE = '42501';
  END IF;

  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start OR (p_period_end - p_period_start) > 62 THEN
    RAISE EXCEPTION 'Invalid briefing date range.' USING ERRCODE = '22023';
  END IF;

  IF NOT public.trainer_has_coach_automation(v_trainer_id) THEN
    RAISE EXCEPTION 'Coach Automation licence required.' USING ERRCODE = '42501';
  END IF;

  v_window_days := (p_period_end - p_period_start) + 1;
  v_alerts_json := public.evaluate_trainer_roster_alerts(v_trainer_id);

  FOR v_client IN
    SELECT
      p.id, p.full_name, p.account_number,
      COALESCE(p.target_calories, 2000) AS target_calories,
      COALESCE(p.target_protein, 150) AS target_protein,
      COALESCE(p.macro_variance, 20) AS macro_variance,
      COALESCE(p.share_activity_with_coach, false) AS share_activity_with_coach
    FROM public.profiles p
    INNER JOIN public.trainer_client_suite_access tcsa
      ON tcsa.trainer_id = v_trainer_id AND tcsa.client_id = p.id
     AND tcsa.suite_key = 'coach_automation' AND tcsa.enabled = true
    WHERE p.trainer_id = v_trainer_id
      AND p.client_state = 'active'
      AND p.trainer_data_sharing_consented_at IS NOT NULL
      AND p.is_banned = false
      AND p.account_status = 'active'
    ORDER BY p.full_name NULLS LAST
  LOOP


    WITH daily AS (
      SELECT (dl.logged_at AT TIME ZONE 'Europe/London')::date AS uk_day,
             SUM(dl.calories) AS kcal, SUM(dl.protein) AS prot
      FROM public.daily_logs dl
      WHERE dl.user_id = v_client.id
        AND (dl.logged_at AT TIME ZONE 'Europe/London')::date BETWEEN p_period_start AND p_period_end
      GROUP BY 1
    )
    SELECT COUNT(*),
      COALESCE(COUNT(*) FILTER (WHERE v_client.target_calories > 0 AND ABS(kcal - v_client.target_calories)::numeric / v_client.target_calories <= (v_client.macro_variance / 100.0)), 0),
      COALESCE(ROUND(AVG(kcal))::integer, 0),
      COALESCE(ROUND(AVG(prot))::integer, 0)
    INTO v_days_logged, v_on_track_days, v_avg_cal, v_avg_prot
    FROM daily;

    v_consistency_pct := CASE WHEN v_window_days > 0 THEN ROUND((v_on_track_days::numeric / v_window_days) * 100)::integer ELSE 0 END;

    SELECT COUNT(*) INTO v_weight_count FROM public.weight_logs
    WHERE user_id = v_client.id AND (logged_at AT TIME ZONE 'Europe/London')::date BETWEEN p_period_start AND p_period_end;

    IF v_weight_count >= 2 THEN
      SELECT weight_kg INTO v_w_first FROM public.weight_logs
      WHERE user_id = v_client.id AND (logged_at AT TIME ZONE 'Europe/London')::date BETWEEN p_period_start AND p_period_end
      ORDER BY logged_at ASC LIMIT 1;
      SELECT weight_kg INTO v_w_last FROM public.weight_logs
      WHERE user_id = v_client.id AND (logged_at AT TIME ZONE 'Europe/London')::date BETWEEN p_period_start AND p_period_end
      ORDER BY logged_at DESC LIMIT 1;
      v_w_delta := ROUND(v_w_last - v_w_first, 1);
    ELSE
      v_w_delta := NULL;
    END IF;

    SELECT COUNT(*) INTO v_sessions FROM public.workout_sessions
    WHERE user_id = v_client.id AND status = 'completed' AND session_date BETWEEN p_period_start AND p_period_end;

    SELECT COUNT(*) INTO v_pbs
    FROM public.workout_session_sets wss INNER JOIN public.workout_sessions ws ON ws.id = wss.session_id
    WHERE wss.user_id = v_client.id AND wss.is_pb = true AND ws.status = 'completed' AND ws.session_date BETWEEN p_period_start AND p_period_end;

    v_steps_rag := NULL;
    IF v_client.share_activity_with_coach THEN
      SELECT chm.steps_rag INTO v_steps_rag FROM public.client_health_metrics chm
      WHERE chm.user_id = v_client.id AND chm.date BETWEEN p_period_start AND p_period_end
      ORDER BY chm.date DESC LIMIT 1;
    END IF;

    SELECT (
      EXISTS (SELECT 1 FROM public.progress_photo_requests ppr WHERE ppr.client_id = v_client.id AND ppr.trainer_id = v_trainer_id AND ppr.status = 'completed' AND (ppr.completed_at AT TIME ZONE 'Europe/London')::date BETWEEN p_period_start AND p_period_end)
      OR EXISTS (SELECT 1 FROM public.coach_measurement_requests cmr WHERE cmr.client_id = v_client.id AND cmr.trainer_id = v_trainer_id AND cmr.last_completed_at IS NOT NULL AND (cmr.last_completed_at AT TIME ZONE 'Europe/London')::date BETWEEN p_period_start AND p_period_end)
    ) INTO v_checkin_ready;

    SELECT COALESCE(elem -> 'flags', '[]'::jsonb) INTO v_client_flags
    FROM jsonb_array_elements(v_alerts_json -> 'clients') AS elem
    WHERE (elem ->> 'client_id')::uuid = v_client.id LIMIT 1;
    v_client_flags := COALESCE(v_client_flags, '[]'::jsonb);

    SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(v_client_flags) AS f WHERE f ->> 'category' = 'risk') INTO v_has_risk;

    IF v_has_risk THEN v_bucket := 'needs_attention'; v_needs_attention := v_needs_attention + 1;
    ELSIF v_checkin_ready THEN v_bucket := 'checkin_ready'; v_checkin_ready_count := v_checkin_ready_count + 1;
    ELSE v_bucket := 'on_track'; v_on_track_count := v_on_track_count + 1;
    END IF;

    v_rows := v_rows || jsonb_build_object(
      'client_id', v_client.id, 'full_name', COALESCE(v_client.full_name, 'Unnamed Client'),
      'account_number', v_client.account_number, 'bucket', v_bucket,
      'days_logged', v_days_logged, 'window_days', v_window_days,
      'avg_calories', v_avg_cal, 'target_calories', v_client.target_calories,
      'avg_protein', v_avg_prot, 'target_protein', v_client.target_protein,
      'consistency_pct', v_consistency_pct, 'weight_delta_kg', v_w_delta,
      'training_sessions', v_sessions, 'pb_count', v_pbs,
      'steps_rag', v_steps_rag, 'checkin_ready', v_checkin_ready, 'flags', v_client_flags
    );
  END LOOP;

  RETURN jsonb_build_object(
    'period_start', p_period_start, 'period_end', p_period_end, 'window_days', v_window_days,
    'counts', jsonb_build_object('total', v_needs_attention + v_checkin_ready_count + v_on_track_count,
      'needs_attention', v_needs_attention, 'checkin_ready', v_checkin_ready_count, 'on_track', v_on_track_count),
    'rows', v_rows
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_trainer_roster_briefing(date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trainer_roster_briefing(date, date, uuid) TO authenticated, service_role;


-- ------------------------------------------------------------------------------
-- 9. Deterministic RPC: public.get_client_checkin_prep_snapshot(...)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_client_checkin_prep_snapshot(
  p_client_id uuid,
  p_window_days integer DEFAULT 7,
  p_trainer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_db_role text := COALESCE(current_setting('role', true), '');
  v_trainer_id uuid;
  v_uk_today date := (now() AT TIME ZONE 'Europe/London')::date;
  v_period_start date;
  v_client record;
  v_days_logged integer;
  v_on_track_days integer;
  v_avg_cal integer;
  v_avg_prot integer;
  v_avg_carbs integer;
  v_avg_fats integer;
  v_weight_count integer;
  v_w_first numeric;
  v_w_last numeric;
  v_sessions integer;
  v_pbs integer;
  v_swaps integer;
  v_meas_deltas jsonb;
  v_pending_photos integer;
  v_pending_meas integer;
  v_completed_photos integer;
  v_completed_meas integer;
BEGIN
  IF v_db_role IN ('service_role', 'postgres', 'supabase_admin') THEN
    v_trainer_id := COALESCE(p_trainer_id, auth.uid());
  ELSE
    v_trainer_id := auth.uid();
    IF p_trainer_id IS NOT NULL AND p_trainer_id <> v_trainer_id THEN
      RAISE EXCEPTION 'Forbidden.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_trainer_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized.' USING ERRCODE = '42501';
  END IF;

  IF p_window_days NOT IN (7, 14) THEN
    RAISE EXCEPTION 'Window must be 7 or 14 days.' USING ERRCODE = '22023';
  END IF;

  IF NOT public.trainer_has_coach_automation(v_trainer_id) THEN
    RAISE EXCEPTION 'Coach Automation licence required.' USING ERRCODE = '42501';
  END IF;

  SELECT
    p.id,
    COALESCE(p.target_calories, 2000) AS target_calories,
    COALESCE(p.target_protein, 150) AS target_protein,
    COALESCE(p.target_carbs, 0) AS target_carbs,
    COALESCE(p.target_fats, 0) AS target_fats,
    COALESCE(p.macro_variance, 20) AS macro_variance
  INTO v_client
  FROM public.profiles p
  INNER JOIN public.trainer_client_suite_access tcsa
    ON tcsa.trainer_id = v_trainer_id AND tcsa.client_id = p.id
   AND tcsa.suite_key = 'coach_automation' AND tcsa.enabled = true
  WHERE p.id = p_client_id
    AND p.trainer_id = v_trainer_id
    AND p.client_state <> 'deactivated'
    AND p.trainer_data_sharing_consented_at IS NOT NULL
    AND p.is_banned = false;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client is not eligible for Check-In Prep.' USING ERRCODE = '42501';
  END IF;

  v_period_start := v_uk_today - (p_window_days - 1);

  WITH daily AS (
    SELECT (dl.logged_at AT TIME ZONE 'Europe/London')::date AS uk_day,
           SUM(dl.calories) AS kcal, SUM(dl.protein) AS prot, SUM(dl.carbs) AS carbs, SUM(dl.fats) AS fats
    FROM public.daily_logs dl
    WHERE dl.user_id = p_client_id
      AND (dl.logged_at AT TIME ZONE 'Europe/London')::date BETWEEN v_period_start AND v_uk_today
    GROUP BY 1
  )
  SELECT COUNT(*),
    COALESCE(COUNT(*) FILTER (WHERE v_client.target_calories > 0 AND ABS(kcal - v_client.target_calories)::numeric / v_client.target_calories <= (v_client.macro_variance / 100.0)), 0),
    COALESCE(ROUND(AVG(kcal))::integer, 0), COALESCE(ROUND(AVG(prot))::integer, 0),
    COALESCE(ROUND(AVG(carbs))::integer, 0), COALESCE(ROUND(AVG(fats))::integer, 0)
  INTO v_days_logged, v_on_track_days, v_avg_cal, v_avg_prot, v_avg_carbs, v_avg_fats
  FROM daily;

  SELECT COUNT(*) INTO v_weight_count FROM public.weight_logs
  WHERE user_id = p_client_id AND (logged_at AT TIME ZONE 'Europe/London')::date BETWEEN v_period_start AND v_uk_today;

  SELECT weight_kg INTO v_w_first FROM public.weight_logs
  WHERE user_id = p_client_id AND (logged_at AT TIME ZONE 'Europe/London')::date BETWEEN v_period_start AND v_uk_today
  ORDER BY logged_at ASC LIMIT 1;

  SELECT weight_kg INTO v_w_last FROM public.weight_logs
  WHERE user_id = p_client_id AND (logged_at AT TIME ZONE 'Europe/London')::date BETWEEN v_period_start AND v_uk_today
  ORDER BY logged_at DESC LIMIT 1;

  SELECT COUNT(*) INTO v_sessions FROM public.workout_sessions
  WHERE user_id = p_client_id AND status = 'completed' AND session_date BETWEEN v_period_start AND v_uk_today;

  SELECT COUNT(*) FILTER (WHERE wss.is_pb = true),
         COUNT(*) FILTER (WHERE wss.planned_exercise_id IS NOT NULL AND wss.planned_exercise_id <> wss.exercise_id)
  INTO v_pbs, v_swaps
  FROM public.workout_session_sets wss INNER JOIN public.workout_sessions ws ON ws.id = wss.session_id
  WHERE wss.user_id = p_client_id AND ws.status = 'completed' AND ws.session_date BETWEEN v_period_start AND v_uk_today;

  WITH ranked_meas AS (
    SELECT site, value_cm, measured_date, ROW_NUMBER() OVER (PARTITION BY site ORDER BY measured_date DESC) AS rn
    FROM public.body_measurements WHERE user_id = p_client_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'site', cur.site, 'latest_cm', cur.value_cm,
    'delta_cm', CASE WHEN prev.value_cm IS NOT NULL THEN ROUND(cur.value_cm - prev.value_cm, 1) ELSE NULL END,
    'measured_date', cur.measured_date
  ) ORDER BY cur.site), '[]'::jsonb)
  INTO v_meas_deltas
  FROM ranked_meas cur LEFT JOIN ranked_meas prev ON prev.site = cur.site AND prev.rn = 2
  WHERE cur.rn = 1 AND cur.measured_date >= v_period_start;

  SELECT COUNT(*) FILTER (WHERE status = 'pending'),
         COUNT(*) FILTER (WHERE status = 'completed' AND (completed_at AT TIME ZONE 'Europe/London')::date BETWEEN v_period_start AND v_uk_today)
  INTO v_pending_photos, v_completed_photos
  FROM public.progress_photo_requests WHERE client_id = p_client_id AND trainer_id = v_trainer_id;

  SELECT COUNT(*) FILTER (WHERE status = 'active'),
         COUNT(*) FILTER (WHERE last_completed_at IS NOT NULL AND (last_completed_at AT TIME ZONE 'Europe/London')::date BETWEEN v_period_start AND v_uk_today)
  INTO v_pending_meas, v_completed_meas
  FROM public.coach_measurement_requests WHERE client_id = p_client_id AND trainer_id = v_trainer_id;

  RETURN jsonb_build_object(
    'window_days', p_window_days, 'period_start', v_period_start, 'period_end', v_uk_today,
    'days_logged', v_days_logged, 'on_track_days', v_on_track_days,
    'consistency_pct', ROUND((v_on_track_days::numeric / p_window_days) * 100)::integer,
    'avg_calories', v_avg_cal, 'target_calories', v_client.target_calories,
    'avg_protein', v_avg_prot, 'target_protein', v_client.target_protein,
    'avg_carbs', v_avg_carbs, 'target_carbs', v_client.target_carbs,
    'avg_fats', v_avg_fats, 'target_fats', v_client.target_fats,
    'weight_start_kg', v_w_first, 'weight_latest_kg', v_w_last,
    'weight_delta_kg', CASE WHEN v_weight_count >= 2 THEN ROUND(v_w_last - v_w_first, 1) ELSE NULL END,
    'completed_workouts', v_sessions, 'pb_count', v_pbs, 'mid_workout_swaps', v_swaps,
    'measurement_deltas', v_meas_deltas,
    'checkins', jsonb_build_object(
      'pending_photos', v_pending_photos, 'completed_photos', v_completed_photos,
      'pending_measurements', v_pending_meas, 'completed_measurements', v_completed_meas
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_client_checkin_prep_snapshot(uuid, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_client_checkin_prep_snapshot(uuid, integer, uuid) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 10. pg_cron Hourly Scheduling Snippet (Run AFTER deploying run-coach-automations)
-- ------------------------------------------------------------------------------
-- SELECT cron.unschedule('run-coach-automations-hourly')
-- WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'run-coach-automations-hourly');
--
-- SELECT cron.schedule(
--   'run-coach-automations-hourly',
--   '0 * * * *',
--   $$
--   SELECT net.http_post(
--     url := 'https://mdhacslestacihqwohop.supabase.co/functions/v1/run-coach-automations',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'CRON_SECRET' LIMIT 1)
--     ),
--     body := '{}'::jsonb
--   );
--   $$
-- );

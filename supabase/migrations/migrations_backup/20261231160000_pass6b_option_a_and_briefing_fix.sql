-- ==============================================================================
-- PASS 6B: ROSTER BRIEFING 42803 FIX + OPTION A (SILENT COACH-OPS AUTOMATION)
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Strip 'coach_automation' from pending_rollout_suites (coach-ops only)
-- ------------------------------------------------------------------------------
UPDATE public.trainer_licenses
SET
  pending_rollout_suites = array_remove(pending_rollout_suites, 'coach_automation'),
  updated_at = now()
WHERE 'coach_automation' = ANY(pending_rollout_suites);

-- ------------------------------------------------------------------------------
-- 2. Restrict get_my_effective_coach_suites() to client-facing suites only
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_effective_coach_suites()
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trainer_id uuid;
  v_client_state text;
  v_is_banned boolean;
  v_owned text[];
  v_effective text[];
BEGIN
  IF v_uid IS NULL THEN
    RETURN '{}'::text[];
  END IF;

  SELECT p.trainer_id, COALESCE(p.client_state, 'active'), COALESCE(p.is_banned, false)
  INTO v_trainer_id, v_client_state, v_is_banned
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF NOT FOUND OR v_is_banned OR v_trainer_id IS NULL OR v_client_state = 'deactivated' THEN
    RETURN '{}'::text[];
  END IF;

  SELECT public.normalize_trainer_owned_suites(tl.add_ons)
  INTO v_owned
  FROM public.trainer_licenses tl
  WHERE tl.trainer_id = v_trainer_id
    AND tl.is_active = true
    AND (tl.expires_at IS NULL OR tl.expires_at > now())
  LIMIT 1;

  IF v_owned IS NULL OR cardinality(v_owned) = 0 THEN
    RETURN '{}'::text[];
  END IF;

  SELECT COALESCE(ARRAY_AGG(t.suite_key ORDER BY t.suite_key), '{}'::text[])
  INTO v_effective
  FROM public.trainer_client_suite_access t
  WHERE t.trainer_id = v_trainer_id
    AND t.client_id = v_uid
    AND t.enabled = true
    AND t.suite_key IN ('smart_kitchen', 'adaptive_performance')
    AND t.suite_key = ANY(v_owned);

  RETURN COALESCE(v_effective, '{}'::text[]);
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_effective_coach_suites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_effective_coach_suites() TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. Restrict set_trainer_client_suite_access() to client-facing suites only
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_trainer_client_suite_access(p_updates jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trainer_id uuid := auth.uid();
  v_role text;
  v_is_banned boolean;
  v_owned text[];
  v_item jsonb;
  v_client_id uuid;
  v_suite_key text;
  v_enabled boolean;
  v_pair_key text;
  v_seen_pairs text[] := '{}'::text[];
  v_prev_enabled boolean;
  v_valid_client boolean;
  v_updated_count integer := 0;
  v_unlocked_map jsonb := '{}'::jsonb;
  v_existing_arr jsonb;
  v_unlocked_list jsonb;
BEGIN
  IF v_trainer_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT p.role, COALESCE(p.is_banned, false)
  INTO v_role, v_is_banned
  FROM public.profiles p
  WHERE p.id = v_trainer_id;

  IF NOT FOUND OR v_is_banned THEN
    RAISE EXCEPTION 'Forbidden: account access is restricted.' USING ERRCODE = '42501';
  END IF;

  IF v_role <> 'trainer' THEN
    RAISE EXCEPTION 'Forbidden: coach role required.' USING ERRCODE = '42501';
  END IF;

  IF p_updates IS NULL OR jsonb_typeof(p_updates) <> 'array' THEN
    RAISE EXCEPTION 'Invalid payload: updates must be a JSON array.';
  END IF;

  IF jsonb_array_length(p_updates) > 500 THEN
    RAISE EXCEPTION 'Too many updates in a single batch (max 500).';
  END IF;

  SELECT public.normalize_trainer_owned_suites(tl.add_ons)
  INTO v_owned
  FROM public.trainer_licenses tl
  WHERE tl.trainer_id = v_trainer_id
    AND tl.is_active = true
    AND (tl.expires_at IS NULL OR tl.expires_at > now())
  LIMIT 1;

  v_owned := COALESCE(v_owned, '{}'::text[]);

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_updates)
  LOOP
    IF jsonb_typeof(v_item) <> 'object' OR jsonb_typeof(v_item->'enabled') <> 'boolean' THEN
      RAISE EXCEPTION 'Invalid access update entry.';
    END IF;

    v_client_id := NULLIF(trim(COALESCE(v_item->>'client_id', '')), '')::uuid;
    v_suite_key := lower(trim(COALESCE(v_item->>'suite_key', '')));
    v_enabled := (v_item->>'enabled')::boolean;

    IF v_client_id IS NULL OR v_suite_key NOT IN ('smart_kitchen', 'adaptive_performance') THEN
      RAISE EXCEPTION 'Invalid access update entry.';
    END IF;

    v_pair_key := v_client_id::text || ':' || v_suite_key;
    IF v_pair_key = ANY(v_seen_pairs) THEN
      RAISE EXCEPTION 'Duplicate client and suite entry in batch: %.', v_pair_key;
    END IF;
    v_seen_pairs := array_append(v_seen_pairs, v_pair_key);

    IF v_enabled = true AND NOT (v_suite_key = ANY(v_owned)) THEN
      RAISE EXCEPTION 'Forbidden: you do not hold an active licence for suite %.', v_suite_key
        USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.profiles c
      WHERE c.id = v_client_id
        AND c.trainer_id = v_trainer_id
        AND COALESCE(c.client_state, 'active') <> 'deactivated'
        AND COALESCE(c.is_banned, false) = false
    ) INTO v_valid_client;

    IF NOT v_valid_client THEN
      RAISE EXCEPTION 'Forbidden: client % is not actively linked to your roster.', v_client_id
        USING ERRCODE = '42501';
    END IF;

    SELECT t.enabled INTO v_prev_enabled
    FROM public.trainer_client_suite_access t
    WHERE t.trainer_id = v_trainer_id
      AND t.client_id = v_client_id
      AND t.suite_key = v_suite_key;

    v_prev_enabled := COALESCE(v_prev_enabled, false);

    INSERT INTO public.trainer_client_suite_access (trainer_id, client_id, suite_key, enabled)
    VALUES (v_trainer_id, v_client_id, v_suite_key, v_enabled)
    ON CONFLICT (trainer_id, client_id, suite_key)
    DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now();

    v_updated_count := v_updated_count + 1;

    IF v_prev_enabled = false AND v_enabled = true THEN
      v_existing_arr := COALESCE(v_unlocked_map->(v_client_id::text), '[]'::jsonb);
      IF NOT (v_existing_arr @> to_jsonb(v_suite_key)) THEN
        v_unlocked_map := jsonb_set(
          v_unlocked_map,
          ARRAY[v_client_id::text],
          v_existing_arr || jsonb_build_array(v_suite_key),
          true
        );
      END IF;
    END IF;
  END LOOP;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('client_id', kv.key, 'unlocked_suites', kv.value)
    ),
    '[]'::jsonb
  )
  INTO v_unlocked_list
  FROM jsonb_each(v_unlocked_map) AS kv(key, value);

  RETURN jsonb_build_object(
    'updated_count', v_updated_count,
    'unlocked_by_client', v_unlocked_list
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_trainer_client_suite_access(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_trainer_client_suite_access(jsonb) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. Update consume_trainer_invite() to seed only client-facing suites
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.consume_trainer_invite(
  p_invite_code text,
  p_user_id uuid DEFAULT auth.uid(),
  p_consented_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_caller_banned boolean := false;
  v_trainer_banned boolean := false;
  v_invite public.trainer_invites%ROWTYPE;
  v_max_clients integer := 1;
  v_owned_suites text[] := '{}'::text[];
  v_selected_suites text[] := '{}'::text[];
  v_occupied_seats integer := 0;
  v_has_prefilled_targets boolean := false;
  v_suite text;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NOT NULL AND p_user_id <> v_caller_id THEN
    RAISE EXCEPTION 'Forbidden: cannot consume invite for another user.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(p.is_banned, false) INTO v_caller_banned
  FROM public.profiles p
  WHERE p.id = v_caller_id;

  IF v_caller_banned THEN
    RAISE EXCEPTION 'Forbidden: account access is restricted.' USING ERRCODE = '42501';
  END IF;

  IF p_consented_at IS NULL THEN
    RAISE EXCEPTION 'Data-sharing consent is required before linking with a coach.';
  END IF;

  SELECT * INTO v_invite
  FROM public.trainer_invites
  WHERE invite_code = UPPER(TRIM(p_invite_code))
    AND status = 'active'
    AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or expired invite code.';
  END IF;

  SELECT COALESCE(t.is_banned, false) INTO v_trainer_banned
  FROM public.profiles t
  WHERE t.id = v_invite.trainer_id;

  IF v_trainer_banned THEN
    RAISE EXCEPTION 'This invite code is no longer active.';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('trainer_seat_cap:' || v_invite.trainer_id::text, 0)
  );

  SELECT
    COALESCE(tl.max_clients, 1),
    public.normalize_trainer_owned_suites(tl.add_ons)
  INTO v_max_clients, v_owned_suites
  FROM public.trainer_licenses tl
  WHERE tl.trainer_id = v_invite.trainer_id
    AND tl.is_active = true
    AND (tl.expires_at IS NULL OR tl.expires_at > now())
  LIMIT 1;

  IF NOT FOUND THEN
    v_max_clients := 1;
    v_owned_suites := '{}'::text[];
  END IF;

  SELECT COUNT(*) INTO v_occupied_seats
  FROM public.profiles p
  WHERE p.trainer_id = v_invite.trainer_id
    AND COALESCE(p.client_state, 'active') IN ('active', 'frozen')
    AND p.id <> v_caller_id;

  IF v_occupied_seats >= v_max_clients THEN
    RAISE EXCEPTION 'This coach has reached their active client seat limit.';
  END IF;

  v_has_prefilled_targets := (
    v_invite.target_calories IS NOT NULL
    OR v_invite.target_protein IS NOT NULL
    OR v_invite.target_carbs IS NOT NULL
    OR v_invite.target_fats IS NOT NULL
  );

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  UPDATE public.profiles
  SET
    trainer_id = v_invite.trainer_id,
    client_state = 'active',
    trainer_data_sharing_consented_at = COALESCE(p_consented_at, trainer_data_sharing_consented_at),
    full_name = COALESCE(
      NULLIF(TRIM(full_name), ''),
      NULLIF(TRIM(v_invite.client_name), ''),
      full_name
    ),
    target_calories = COALESCE(v_invite.target_calories, target_calories),
    target_protein = COALESCE(v_invite.target_protein, target_protein),
    target_carbs = COALESCE(v_invite.target_carbs, target_carbs),
    target_fats = COALESCE(v_invite.target_fats, target_fats),
    meals_per_day = COALESCE(v_invite.meals_per_day, meals_per_day),
    self_managed_macros = CASE
      WHEN v_has_prefilled_targets THEN false
      ELSE self_managed_macros
    END,
    updated_at = now()
  WHERE id = v_caller_id;

  IF v_invite.meals_per_day IS NOT NULL AND v_invite.meals_per_day BETWEEN 3 AND 6 THEN
    PERFORM public.sync_client_meal_slots_for_count(v_caller_id, v_invite.meals_per_day);
  END IF;

  v_selected_suites := COALESCE(v_invite.initial_enabled_suites, v_owned_suites);

  FOREACH v_suite IN ARRAY ARRAY['smart_kitchen', 'adaptive_performance']::text[]
  LOOP
    IF v_suite = ANY(v_owned_suites) THEN
      INSERT INTO public.trainer_client_suite_access (trainer_id, client_id, suite_key, enabled)
      VALUES (v_invite.trainer_id, v_caller_id, v_suite, (v_suite = ANY(v_selected_suites)))
      ON CONFLICT (trainer_id, client_id, suite_key)
      DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now();
    END IF;
  END LOOP;

  UPDATE public.trainer_invites
  SET
    status = 'used',
    used_by_id = v_caller_id,
    used_at = now()
  WHERE id = v_invite.id;

  IF cardinality(v_invite.welcome_doc_ids) > 0 THEN
    INSERT INTO public.coach_documents (
      trainer_id,
      client_id,
      title,
      category,
      storage_path,
      file_name,
      mime_type,
      file_size_bytes,
      library_document_id
    )
    SELECT
      v_invite.trainer_id,
      v_caller_id,
      ld.title,
      ld.category,
      ld.storage_path,
      ld.file_name,
      ld.mime_type,
      ld.file_size_bytes,
      ld.id
    FROM public.trainer_library_documents ld
    WHERE ld.trainer_id = v_invite.trainer_id
      AND ld.id = ANY(v_invite.welcome_doc_ids)
    ON CONFLICT (trainer_id, client_id, library_document_id)
      WHERE library_document_id IS NOT NULL
      DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'trainer_id', v_invite.trainer_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_trainer_invite(text, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_trainer_invite(text, uuid, timestamptz) TO authenticated, service_role;


-- ------------------------------------------------------------------------------
-- 5. Fix evaluate_trainer_roster_alerts():
--    - Fix 42803 GROUP BY: ORDER BY d.day_val::date DESC
--    - Remove trainer_client_suite_access join (covers all active consented clients)
--    - Safe privileged role check supporting service_role + SQL Editor postgres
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
  v_is_privileged boolean := (
    v_db_role IN ('service_role', 'postgres', 'supabase_admin')
    OR (v_db_role IN ('', 'none') AND session_user IN ('postgres', 'supabase_admin'))
  );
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
  IF v_is_privileged THEN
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
        SELECT d.day_val::date AS uk_day, ROW_NUMBER() OVER (ORDER BY d.day_val::date DESC) AS rn,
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
-- 6. Fix get_trainer_roster_briefing():
--    - Remove trainer_client_suite_access join (covers all active consented clients)
--    - Safe privileged role check supporting service_role + SQL Editor postgres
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
  v_is_privileged boolean := (
    v_db_role IN ('service_role', 'postgres', 'supabase_admin')
    OR (v_db_role IN ('', 'none') AND session_user IN ('postgres', 'supabase_admin'))
  );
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
  IF v_is_privileged THEN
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
-- 7. Fix get_client_checkin_prep_snapshot():
--    - Remove trainer_client_suite_access join (covers all active consented clients)
--    - Safe privileged role check supporting service_role + SQL Editor postgres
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
  v_is_privileged boolean := (
    v_db_role IN ('service_role', 'postgres', 'supabase_admin')
    OR (v_db_role IN ('', 'none') AND session_user IN ('postgres', 'supabase_admin'))
  );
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
  IF v_is_privileged THEN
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



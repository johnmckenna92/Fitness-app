-- ==============================================================================
-- PASS 12C REMEDIATION (MANUAL EXECUTION ONLY)
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. MS-09: Reset PECR Marketing Flags on Coach Linkage + Idempotent Backfill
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
  v_caller_role text;
  v_caller_banned boolean := false;
  v_caller_super_admin boolean := false;
  v_caller_account_status text := 'active';
  v_caller_trainer_id uuid;
  v_caller_client_state text;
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

  SELECT
    p.role,
    COALESCE(p.is_banned, false),
    COALESCE(p.is_super_admin, false),
    COALESCE(p.account_status, 'active'),
    p.trainer_id,
    COALESCE(p.client_state, 'active')
  INTO
    v_caller_role,
    v_caller_banned,
    v_caller_super_admin,
    v_caller_account_status,
    v_caller_trainer_id,
    v_caller_client_state
  FROM public.profiles p
  WHERE p.id = v_caller_id;

  IF NOT FOUND OR v_caller_banned THEN
    RAISE EXCEPTION 'Forbidden: account access is restricted.' USING ERRCODE = '42501';
  END IF;

  IF v_caller_super_admin OR v_caller_role <> 'client' THEN
    RAISE EXCEPTION 'Only client accounts can link with a coach.' USING ERRCODE = '42501';
  END IF;

  IF v_caller_account_status <> 'active' THEN
    RAISE EXCEPTION 'Your account must be active before linking with a coach.' USING ERRCODE = '42501';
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

  IF v_caller_trainer_id IS NOT NULL
     AND v_caller_client_state <> 'deactivated'
     AND v_caller_trainer_id <> v_invite.trainer_id
  THEN
    RAISE EXCEPTION 'You are already linked to an active coach. Please unlink from your current coach in Profile -> My Coach before joining a new coach.';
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
    marketing_email_opt_in = false,
    marketing_email_updated_at = NULL,
    marketing_push_opt_in = false,
    marketing_push_updated_at = NULL,
    marketing_consent_source = NULL,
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

DO $$
BEGIN
  PERFORM set_config('app.bypass_profile_guard', 'true', true);
  UPDATE public.profiles
  SET
    marketing_email_opt_in = false,
    marketing_email_updated_at = NULL,
    marketing_push_opt_in = false,
    marketing_push_updated_at = NULL,
    marketing_consent_source = NULL,
    updated_at = now()
  WHERE trainer_id IS NOT NULL
    AND COALESCE(client_state, 'active') <> 'deactivated'
    AND (
      marketing_email_opt_in IS DISTINCT FROM false
      OR marketing_email_updated_at IS NOT NULL
      OR marketing_push_opt_in IS DISTINCT FROM false
      OR marketing_push_updated_at IS NOT NULL
      OR marketing_consent_source IS NOT NULL
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 2. MC-11: Body Measurements Weekly/Cycle Window Completion Fix
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_daily_body_measurement(
  p_site text,
  p_value_cm numeric,
  p_measured_date date DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_request_id uuid DEFAULT NULL,
  p_client_mutation_id uuid DEFAULT NULL
)
RETURNS public.body_measurements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_banned boolean := false;
  v_account_status text := 'active';
  v_uk_today date := (now() AT TIME ZONE 'Europe/London')::date;
  v_target_date date := COALESCE(p_measured_date, (now() AT TIME ZONE 'Europe/London')::date);
  v_safe_value numeric(5, 1);
  v_clean_note text;
  v_active_trainer_id uuid;
  v_valid_request_id uuid := NULL;
  v_existing public.body_measurements;
  v_result public.body_measurements;
  v_req record;
  v_cycle_start date;
  v_cycle_end date;
  v_all_logged boolean;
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

  IF p_client_mutation_id IS NOT NULL THEN
    SELECT *
    INTO v_existing
    FROM public.body_measurements
    WHERE user_id = v_user_id
      AND client_mutation_id = p_client_mutation_id
    LIMIT 1;

    IF FOUND THEN
      RETURN v_existing;
    END IF;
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

  IF v_target_date < (v_uk_today - interval '365 days')::date THEN
    RAISE EXCEPTION 'Measurements older than 365 days cannot be backdated.' USING ERRCODE = '22023';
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
    user_id, site, value_cm, measured_date, note, request_id, client_mutation_id, updated_at
  )
  VALUES (
    v_user_id, p_site, v_safe_value, v_target_date, v_clean_note, v_valid_request_id, p_client_mutation_id, now()
  )
  ON CONFLICT (user_id, site, measured_date) DO UPDATE SET
    value_cm = EXCLUDED.value_cm,
    note = COALESCE(EXCLUDED.note, public.body_measurements.note),
    request_id = COALESCE(EXCLUDED.request_id, public.body_measurements.request_id),
    client_mutation_id = COALESCE(EXCLUDED.client_mutation_id, public.body_measurements.client_mutation_id),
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
        v_target_date
      );

      IF v_req.cadence = 'weekly' THEN
        v_cycle_end := v_cycle_start + 6;
      ELSIF v_req.cadence = 'fortnightly' THEN
        v_cycle_end := v_cycle_start + 13;
      ELSIF v_req.cadence = 'monthly' THEN
        v_cycle_end := (date_trunc('month', v_cycle_start::timestamp) + interval '1 month' - interval '1 day')::date;
      ELSE
        v_cycle_end := v_uk_today;
      END IF;

      SELECT NOT EXISTS (
        SELECT 1
        FROM unnest(v_req.sites) AS req_site(site_name)
        WHERE NOT EXISTS (
          SELECT 1
          FROM public.body_measurements bm
          WHERE bm.user_id = v_user_id
            AND bm.site = req_site.site_name
            AND bm.measured_date >= v_cycle_start
            AND bm.measured_date <= v_cycle_end
        )
      )
      INTO v_all_logged;

      IF v_all_logged THEN
        UPDATE public.coach_measurement_requests
        SET
          last_completed_at = GREATEST(COALESCE(last_completed_at, to_timestamp(0)), now()),
          status = CASE WHEN v_req.cadence = 'one_off' THEN 'completed' ELSE status END,
          updated_at = now()
        WHERE id = v_req.id;
      END IF;
    END LOOP;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_daily_body_measurement(text, numeric, date, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_daily_body_measurement(text, numeric, date, text, uuid, uuid) TO authenticated;

-- ------------------------------------------------------------------------------
-- 3. MS-08: Non-Leaky Promo Offer Reason Codes
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_promo_offer_status(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_slug text := lower(trim(COALESCE(p_slug, '')));
  v_profile record;
  v_campaign record;
  v_existing record;
  v_has_recent_promo boolean := false;
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL OR v_slug = '' THEN
    RETURN jsonb_build_object('status', 'ineligible', 'reason', 'not_found');
  END IF;

  SELECT id, role, is_banned, account_status, trainer_id, client_state,
         subscription_tier, is_pro, trial_tier, trial_ends_at
    INTO v_profile
  FROM public.profiles
  WHERE id = v_uid;

  IF NOT FOUND
     OR v_profile.is_banned = true
     OR v_profile.account_status <> 'active'
     OR v_profile.role <> 'client'
  THEN
    RETURN jsonb_build_object('status', 'ineligible', 'reason', 'restricted');
  END IF;

  IF v_profile.trainer_id IS NOT NULL AND COALESCE(v_profile.client_state, 'active') <> 'deactivated' THEN
    RETURN jsonb_build_object('status', 'ineligible', 'reason', 'coach_linked');
  END IF;

  SELECT id, slug, title, headline, body, trial_days, max_redemptions,
         redemptions_count, starts_at, ends_at, status, restrict_to_recipients
    INTO v_campaign
  FROM public.promo_campaigns
  WHERE slug = v_slug;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'ineligible', 'reason', 'not_found');
  END IF;

  -- Check if user already redeemed this specific campaign
  SELECT trial_ends_at INTO v_existing
  FROM public.promo_redemptions
  WHERE campaign_id = v_campaign.id AND user_id = v_uid;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'already_claimed',
      'reason', 'already_redeemed',
      'title', v_campaign.title,
      'headline', v_campaign.headline,
      'body', v_campaign.body,
      'trial_days', v_campaign.trial_days,
      'ends_at', v_campaign.ends_at,
      'redeemed_trial_ends_at', v_existing.trial_ends_at
    );
  END IF;

  -- Never expose draft campaign titles, headlines, or targeting rules to callers
  IF v_campaign.status = 'draft' THEN
    RETURN jsonb_build_object('status', 'ineligible', 'reason', 'draft');
  END IF;

  -- Recipient gate when restrict_to_recipients = true
  IF v_campaign.restrict_to_recipients = true
     AND NOT EXISTS (
       SELECT 1 FROM public.promo_campaign_recipients r
       WHERE r.campaign_id = v_campaign.id AND r.user_id = v_uid
     )
  THEN
    RETURN jsonb_build_object('status', 'ineligible', 'reason', 'restricted');
  END IF;

  -- Block paid Pro/Athlete or users with another active trial
  IF COALESCE(v_profile.is_pro, false) = true
     OR lower(COALESCE(v_profile.subscription_tier, 'free')) IN ('pro', 'athlete')
  THEN
    RETURN jsonb_build_object('status', 'ineligible', 'reason', 'already_pro');
  END IF;

  IF v_profile.trial_tier IS NOT NULL
     AND v_profile.trial_ends_at IS NOT NULL
     AND v_profile.trial_ends_at > v_now
  THEN
    RETURN jsonb_build_object('status', 'ineligible', 'reason', 'active_trial');
  END IF;

  -- 12-month promo cooldown check
  SELECT EXISTS (
    SELECT 1
    FROM public.promo_redemptions
    WHERE user_id = v_uid
      AND redeemed_at > (v_now - interval '365 days')
  ) INTO v_has_recent_promo;

  IF v_has_recent_promo THEN
    RETURN jsonb_build_object('status', 'ineligible', 'reason', 'cooldown');
  END IF;

  IF v_campaign.status <> 'active' OR v_now < v_campaign.starts_at OR v_now > v_campaign.ends_at THEN
    RETURN jsonb_build_object(
      'status', 'expired',
      'reason', 'expired',
      'title', v_campaign.title,
      'headline', v_campaign.headline,
      'trial_days', v_campaign.trial_days
    );
  END IF;

  IF v_campaign.redemptions_count >= v_campaign.max_redemptions THEN
    RETURN jsonb_build_object(
      'status', 'sold_out',
      'reason', 'expired',
      'title', v_campaign.title,
      'headline', v_campaign.headline,
      'trial_days', v_campaign.trial_days
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'eligible',
    'title', v_campaign.title,
    'headline', v_campaign.headline,
    'body', v_campaign.body,
    'trial_days', v_campaign.trial_days,
    'ends_at', v_campaign.ends_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_promo_offer_status(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_promo_offer_status(text) TO authenticated;

-- ------------------------------------------------------------------------------
-- 4. MC-12: Idempotent Offline Food Diary Sync Column
-- ------------------------------------------------------------------------------
ALTER TABLE public.daily_logs
  ADD COLUMN IF NOT EXISTS client_mutation_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_logs_user_mutation_unique
  ON public.daily_logs (user_id, client_mutation_id)
  WHERE client_mutation_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 5. WC-14: Singular/Plural Day Fix in Roster Alerts RPC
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
          'label', format('No meals logged for %s %s', v_missed_days, CASE WHEN v_missed_days = 1 THEN 'day' ELSE 'days' END),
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
          'label', format('Protein below %s%% for %s %s', v_rules.protein_miss_pct, v_protein_miss_days, CASE WHEN v_protein_miss_days = 1 THEN 'day' ELSE 'days' END),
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
          'label', format('Calories outside ±%s%% for %s %s', v_client.macro_variance, v_drift_days, CASE WHEN v_drift_days = 1 THEN 'day' ELSE 'days' END),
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
            'label', format('No workouts logged in %s %s', v_rules.missed_training_days, CASE WHEN v_rules.missed_training_days = 1 THEN 'day' ELSE 'days' END),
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



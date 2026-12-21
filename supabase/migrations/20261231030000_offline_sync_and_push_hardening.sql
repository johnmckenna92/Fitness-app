-- ==============================================================================
-- OFFLINE-FIRST V1 SYNC IDEMPOTENCY, BOUNDS, RLS & PUSH TOKENS HARDENING
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. public.body_measurements: client_mutation_id + bounds + active/non-banned RLS
-- ------------------------------------------------------------------------------
ALTER TABLE public.body_measurements
  ADD COLUMN IF NOT EXISTS client_mutation_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_body_measurements_user_mutation_unique
  ON public.body_measurements (user_id, client_mutation_id)
  WHERE client_mutation_id IS NOT NULL;

DROP POLICY IF EXISTS "Users can insert own body measurements" ON public.body_measurements;
CREATE POLICY "Users can insert own body measurements"
  ON public.body_measurements
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND COALESCE(p.is_banned, false) = false
        AND COALESCE(p.account_status, 'active') = 'active'
    )
  );

DROP POLICY IF EXISTS "Users can update own body measurements" ON public.body_measurements;
CREATE POLICY "Users can update own body measurements"
  ON public.body_measurements
  FOR UPDATE
  TO authenticated
  USING (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND COALESCE(p.is_banned, false) = false
        AND COALESCE(p.account_status, 'active') = 'active'
    )
  )
  WITH CHECK (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND COALESCE(p.is_banned, false) = false
        AND COALESCE(p.account_status, 'active') = 'active'
    )
  );

DROP POLICY IF EXISTS "Users can delete own body measurements" ON public.body_measurements;
CREATE POLICY "Users can delete own body measurements"
  ON public.body_measurements
  FOR DELETE
  TO authenticated
  USING (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND COALESCE(p.is_banned, false) = false
        AND COALESCE(p.account_status, 'active') = 'active'
    )
  );

-- Drop legacy 5-arg overload cleanly so 6-arg overload with DEFAULT NULL is unambiguous
DROP FUNCTION IF EXISTS public.upsert_daily_body_measurement(text, numeric, date, text, uuid);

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

REVOKE ALL ON FUNCTION public.upsert_daily_body_measurement(text, numeric, date, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_daily_body_measurement(text, numeric, date, text, uuid, uuid) TO authenticated;

-- ------------------------------------------------------------------------------
-- 2. public.shopping_lists: client_mutation_id, client_updated_at, bounds & RLS
--    Guarded cleanly if table has not yet been created from migrations_backup.
-- ------------------------------------------------------------------------------
DO $shopping$
DECLARE
  v_rel regclass := to_regclass('public.shopping_lists');
BEGIN
  IF v_rel IS NULL THEN
    RAISE NOTICE 'public.shopping_lists does not exist yet — run migrations_backup/20261107010000_shopping_lists_persistence_and_analytics.sql first, then re-run this script.';
    RETURN;
  END IF;

  EXECUTE $ddl$
    ALTER TABLE public.shopping_lists
      ADD COLUMN IF NOT EXISTS client_mutation_id uuid,
      ADD COLUMN IF NOT EXISTS client_updated_at timestamptz
  $ddl$;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = v_rel
      AND conname = 'shopping_lists_total_items_bounds'
  ) THEN
    EXECUTE $ddl$
      ALTER TABLE public.shopping_lists
        ADD CONSTRAINT shopping_lists_total_items_bounds CHECK (
          total_items IS NULL OR (total_items >= 0 AND total_items <= 500)
        )
    $ddl$;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = v_rel
      AND conname = 'shopping_lists_checked_items_bounds'
  ) THEN
    EXECUTE $ddl$
      ALTER TABLE public.shopping_lists
        ADD CONSTRAINT shopping_lists_checked_items_bounds CHECK (
          checked_items IS NULL OR (
            checked_items >= 0
            AND (total_items IS NULL OR checked_items <= total_items)
          )
        )
    $ddl$;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = v_rel
      AND conname = 'shopping_lists_raw_ingredients_cap'
  ) THEN
    EXECUTE $ddl$
      ALTER TABLE public.shopping_lists
        ADD CONSTRAINT shopping_lists_raw_ingredients_cap CHECK (
          raw_ingredients IS NULL OR cardinality(raw_ingredients) <= 500
        )
    $ddl$;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = v_rel
      AND conname = 'shopping_lists_sections_size_cap'
  ) THEN
    EXECUTE $ddl$
      ALTER TABLE public.shopping_lists
        ADD CONSTRAINT shopping_lists_sections_size_cap CHECK (
          sections IS NULL OR pg_column_size(sections) <= 131072
        )
    $ddl$;
  END IF;

  EXECUTE 'ALTER TABLE public.shopping_lists ENABLE ROW LEVEL SECURITY';

  EXECUTE 'DROP POLICY IF EXISTS "Users and trainers can read shopping lists" ON public.shopping_lists';
  EXECUTE $ddl$
    CREATE POLICY "Users and trainers can read shopping lists"
      ON public.shopping_lists
      FOR SELECT
      TO authenticated
      USING (
        user_id = (select auth.uid())
        OR EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = shopping_lists.user_id
            AND p.trainer_id = (select auth.uid())
            AND p.client_state <> 'deactivated'
            AND p.trainer_data_sharing_consented_at IS NOT NULL
        )
      )
  $ddl$;

  EXECUTE 'DROP POLICY IF EXISTS "Users can insert own shopping list" ON public.shopping_lists';
  EXECUTE $ddl$
    CREATE POLICY "Users can insert own shopping list"
      ON public.shopping_lists
      FOR INSERT
      TO authenticated
      WITH CHECK (
        user_id = (select auth.uid())
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = (select auth.uid())
            AND COALESCE(p.is_banned, false) = false
            AND COALESCE(p.account_status, 'active') = 'active'
        )
      )
  $ddl$;

  EXECUTE 'DROP POLICY IF EXISTS "Users and trainers can update shopping lists" ON public.shopping_lists';
  EXECUTE $ddl$
    CREATE POLICY "Users and trainers can update shopping lists"
      ON public.shopping_lists
      FOR UPDATE
      TO authenticated
      USING (
        (
          user_id = (select auth.uid())
          AND EXISTS (
            SELECT 1
            FROM public.profiles p
            WHERE p.id = (select auth.uid())
              AND COALESCE(p.is_banned, false) = false
              AND COALESCE(p.account_status, 'active') = 'active'
          )
        )
        OR EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = shopping_lists.user_id
            AND p.trainer_id = (select auth.uid())
            AND p.client_state <> 'deactivated'
            AND p.trainer_data_sharing_consented_at IS NOT NULL
        )
      )
      WITH CHECK (
        (
          user_id = (select auth.uid())
          AND EXISTS (
            SELECT 1
            FROM public.profiles p
            WHERE p.id = (select auth.uid())
              AND COALESCE(p.is_banned, false) = false
              AND COALESCE(p.account_status, 'active') = 'active'
          )
        )
        OR EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = shopping_lists.user_id
            AND p.trainer_id = (select auth.uid())
            AND p.client_state <> 'deactivated'
            AND p.trainer_data_sharing_consented_at IS NOT NULL
        )
      )
  $ddl$;

  EXECUTE 'DROP POLICY IF EXISTS "Users can delete own shopping list" ON public.shopping_lists';
  EXECUTE $ddl$
    CREATE POLICY "Users can delete own shopping list"
      ON public.shopping_lists
      FOR DELETE
      TO authenticated
      USING (
        user_id = (select auth.uid())
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = (select auth.uid())
            AND COALESCE(p.is_banned, false) = false
            AND COALESCE(p.account_status, 'active') = 'active'
        )
      )
  $ddl$;
END $shopping$;

-- ------------------------------------------------------------------------------
-- 3. public.workout_sessions: static bounds + BEFORE trigger + active/non-banned RLS
-- ------------------------------------------------------------------------------
ALTER TABLE public.workout_sessions
  DROP CONSTRAINT IF EXISTS workout_sessions_duration_valid;

ALTER TABLE public.workout_sessions
  ADD CONSTRAINT workout_sessions_duration_valid CHECK (
    duration_seconds IS NULL OR (duration_seconds >= 0 AND duration_seconds <= 86400)
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.workout_sessions'::regclass
      AND conname = 'workout_sessions_min_date'
  ) THEN
    ALTER TABLE public.workout_sessions
      ADD CONSTRAINT workout_sessions_min_date CHECK (
        session_date >= DATE '2020-01-01'
      );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.guard_workout_session_date()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uk_tomorrow date := ((now() AT TIME ZONE 'Europe/London')::date + 1);
BEGIN
  IF NEW.session_date IS NOT NULL AND NEW.session_date > v_uk_tomorrow THEN
    RAISE EXCEPTION 'Workout session date cannot be in the future.'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_workout_session_date ON public.workout_sessions;
CREATE TRIGGER trg_guard_workout_session_date
  BEFORE INSERT OR UPDATE ON public.workout_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_workout_session_date();

DROP POLICY IF EXISTS "Clients can insert own workout sessions" ON public.workout_sessions;
CREATE POLICY "Clients can insert own workout sessions"
  ON public.workout_sessions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND COALESCE(p.is_banned, false) = false
        AND COALESCE(p.account_status, 'active') = 'active'
    )
  );

DROP POLICY IF EXISTS "Clients can update own workout sessions" ON public.workout_sessions;
CREATE POLICY "Clients can update own workout sessions"
  ON public.workout_sessions
  FOR UPDATE
  TO authenticated
  USING (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND COALESCE(p.is_banned, false) = false
        AND COALESCE(p.account_status, 'active') = 'active'
    )
  )
  WITH CHECK (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND COALESCE(p.is_banned, false) = false
        AND COALESCE(p.account_status, 'active') = 'active'
    )
  );

DROP POLICY IF EXISTS "Clients can delete own workout sessions" ON public.workout_sessions;
CREATE POLICY "Clients can delete own workout sessions"
  ON public.workout_sessions
  FOR DELETE
  TO authenticated
  USING (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND COALESCE(p.is_banned, false) = false
        AND COALESCE(p.account_status, 'active') = 'active'
    )
  );

-- ------------------------------------------------------------------------------
-- 4. public.push_tokens: Idempotent Owner-Only RLS Lockdown
-- ------------------------------------------------------------------------------
ALTER TABLE public.push_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own push tokens" ON public.push_tokens;
CREATE POLICY "Users can view own push tokens"
  ON public.push_tokens
  FOR SELECT
  TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users can insert own push tokens" ON public.push_tokens;
CREATE POLICY "Users can insert own push tokens"
  ON public.push_tokens
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users can update own push tokens" ON public.push_tokens;
CREATE POLICY "Users can update own push tokens"
  ON public.push_tokens
  FOR UPDATE
  TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users can delete own push tokens" ON public.push_tokens;
CREATE POLICY "Users can delete own push tokens"
  ON public.push_tokens
  FOR DELETE
  TO authenticated
  USING (user_id = (select auth.uid()));
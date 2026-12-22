-- ==============================================================================
-- PRIORITY 3B: WORKOUT SESSIONS (CLASSES & ATOMIC SYNC RPC),
-- SHOPPING LIST HISTORY RLS HARDENING & MONTHLY REVIEW UPGRADE
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- PART A: public.workout_sessions ADDITIONS & ATOMIC OFFLINE SYNC RPC
-- ------------------------------------------------------------------------------
ALTER TABLE public.workout_sessions
  ADD COLUMN IF NOT EXISTS session_type text NOT NULL DEFAULT 'resistance',
  ADD COLUMN IF NOT EXISTS estimated_kcal integer,
  ADD COLUMN IF NOT EXISTS rpe numeric(3, 1);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.workout_sessions'::regclass
      AND conname = 'workout_sessions_session_type_valid'
  ) THEN
    ALTER TABLE public.workout_sessions
      ADD CONSTRAINT workout_sessions_session_type_valid CHECK (
        session_type IN ('resistance', 'class_conditioning', 'cardio')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.workout_sessions'::regclass
      AND conname = 'workout_sessions_estimated_kcal_valid'
  ) THEN
    ALTER TABLE public.workout_sessions
      ADD CONSTRAINT workout_sessions_estimated_kcal_valid CHECK (
        estimated_kcal IS NULL OR (estimated_kcal >= 0 AND estimated_kcal <= 5000)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.workout_sessions'::regclass
      AND conname = 'workout_sessions_rpe_valid'
  ) THEN
    ALTER TABLE public.workout_sessions
      ADD CONSTRAINT workout_sessions_rpe_valid CHECK (
        rpe IS NULL OR (rpe >= 1.0 AND rpe <= 10.0)
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_workout_sessions_user_status_date
  ON public.workout_sessions (user_id, status, session_date DESC);

CREATE OR REPLACE FUNCTION public.upsert_offline_workout_session(
  p_session jsonb,
  p_sets jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := (select auth.uid());
  v_is_banned boolean := false;
  v_account_status text := 'active';
  v_active_trainer_id uuid := NULL;

  v_client_offline_id uuid;
  v_title text;
  v_session_type text;
  v_status text;
  v_programme_id uuid := NULL;
  v_programme_day_id uuid := NULL;
  v_trainer_id uuid := NULL;
  v_started_at timestamptz;
  v_completed_at timestamptz := NULL;
  v_session_date date;
  v_uk_tomorrow date := ((now() AT TIME ZONE 'Europe/London')::date + 1);
  v_duration_seconds integer := NULL;
  v_estimated_kcal integer := NULL;
  v_rpe numeric(3, 1) := NULL;
  v_notes text := NULL;

  v_session_id uuid;
  v_sets_arr jsonb := CASE
    WHEN p_sets IS NULL OR jsonb_typeof(p_sets) = 'null' THEN '[]'::jsonb
    ELSE p_sets
  END;
  v_sets_len integer := 0;
  v_set_item jsonb;
  v_ex_id uuid;
  v_planned_ex_id uuid;
  v_set_number integer;
  v_set_type text;
  v_weight_kg numeric(6, 2);
  v_reps integer;
  v_rir numeric(3, 1);
  v_set_rpe numeric(3, 1);
  v_is_completed boolean;
  v_is_pb boolean;
  v_exercise_note text;
  v_set_completed_at timestamptz;
  v_sets_saved integer := 0;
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

  IF p_session IS NULL OR jsonb_typeof(p_session) <> 'object' THEN
    RAISE EXCEPTION 'Invalid workout session payload.' USING ERRCODE = '22023';
  END IF;

  BEGIN
    v_client_offline_id := NULLIF(trim(COALESCE(p_session->>'client_offline_id', '')), '')::uuid;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Invalid client_offline_id.' USING ERRCODE = '22023';
  END;

  IF v_client_offline_id IS NULL THEN
    RAISE EXCEPTION 'client_offline_id is required.' USING ERRCODE = '22023';
  END IF;

  v_title := left(trim(COALESCE(p_session->>'title', '')), 120);
  IF char_length(v_title) < 1 THEN
    RAISE EXCEPTION 'Workout title is required.' USING ERRCODE = '22023';
  END IF;

  v_session_type := COALESCE(NULLIF(trim(COALESCE(p_session->>'session_type', '')), ''), 'resistance');
  IF v_session_type NOT IN ('resistance', 'class_conditioning', 'cardio') THEN
    RAISE EXCEPTION 'Invalid session_type.' USING ERRCODE = '22023';
  END IF;

  v_status := COALESCE(NULLIF(trim(COALESCE(p_session->>'status', '')), ''), 'completed');
  IF v_status NOT IN ('in_progress', 'completed', 'abandoned') THEN
    RAISE EXCEPTION 'Invalid workout status.' USING ERRCODE = '22023';
  END IF;

  v_active_trainer_id := public.get_my_active_trainer_id();

  IF NULLIF(trim(COALESCE(p_session->>'programme_id', '')), '') IS NOT NULL THEN
    BEGIN
      v_programme_id := (p_session->>'programme_id')::uuid;
      IF NOT EXISTS (
        SELECT 1 FROM public.workout_programmes wp
        WHERE wp.id = v_programme_id AND wp.client_id = v_user_id AND wp.is_template = false
      ) THEN
        v_programme_id := NULL;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_programme_id := NULL;
    END;
  END IF;

  IF v_programme_id IS NOT NULL AND NULLIF(trim(COALESCE(p_session->>'programme_day_id', '')), '') IS NOT NULL THEN
    BEGIN
      v_programme_day_id := (p_session->>'programme_day_id')::uuid;
      IF NOT EXISTS (
        SELECT 1 FROM public.workout_programme_days wpd
        WHERE wpd.id = v_programme_day_id AND wpd.programme_id = v_programme_id
      ) THEN
        v_programme_day_id := NULL;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_programme_day_id := NULL;
    END;
  END IF;

  IF v_active_trainer_id IS NOT NULL AND NULLIF(trim(COALESCE(p_session->>'trainer_id', '')), '') IS NOT NULL THEN
    BEGIN
      IF (p_session->>'trainer_id')::uuid = v_active_trainer_id THEN
        v_trainer_id := v_active_trainer_id;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_trainer_id := NULL;
    END;
  END IF;

  v_started_at := COALESCE(
    NULLIF(trim(COALESCE(p_session->>'started_at', '')), '')::timestamptz,
    now()
  );

  IF NULLIF(trim(COALESCE(p_session->>'completed_at', '')), '') IS NOT NULL THEN
    v_completed_at := (p_session->>'completed_at')::timestamptz;
  ELSIF v_status = 'completed' THEN
    v_completed_at := now();
  END IF;

  v_session_date := COALESCE(
    NULLIF(trim(COALESCE(p_session->>'session_date', '')), '')::date,
    (v_started_at AT TIME ZONE 'Europe/London')::date
  );

  IF v_session_date < DATE '2020-01-01' OR v_session_date > v_uk_tomorrow THEN
    RAISE EXCEPTION 'Workout session date is out of bounds.' USING ERRCODE = '22023';
  END IF;

  IF NULLIF(trim(COALESCE(p_session->>'duration_seconds', '')), '') IS NOT NULL THEN
    v_duration_seconds := GREATEST(0, LEAST(86400, ROUND(trim(p_session->>'duration_seconds')::numeric)::integer));
  END IF;

  IF NULLIF(trim(COALESCE(p_session->>'estimated_kcal', '')), '') IS NOT NULL THEN
    v_estimated_kcal := GREATEST(0, LEAST(5000, ROUND(trim(p_session->>'estimated_kcal')::numeric)::integer));
  END IF;

  IF NULLIF(trim(COALESCE(p_session->>'rpe', '')), '') IS NOT NULL THEN
    v_rpe := GREATEST(1.0, LEAST(10.0, ROUND(trim(p_session->>'rpe')::numeric, 1)));
  END IF;

  v_notes := NULLIF(left(trim(COALESCE(p_session->>'notes', '')), 500), '');

  INSERT INTO public.workout_sessions (
    user_id, programme_id, programme_day_id, trainer_id, title, session_type,
    status, started_at, completed_at, session_date, duration_seconds,
    estimated_kcal, rpe, notes, client_offline_id, updated_at
  )
  VALUES (
    v_user_id, v_programme_id, v_programme_day_id, v_trainer_id, v_title, v_session_type,
    v_status, v_started_at, v_completed_at, v_session_date, v_duration_seconds,
    v_estimated_kcal, v_rpe, v_notes, v_client_offline_id, now()
  )
  ON CONFLICT (user_id, client_offline_id) WHERE client_offline_id IS NOT NULL
  DO UPDATE SET
    programme_id = EXCLUDED.programme_id,
    programme_day_id = EXCLUDED.programme_day_id,
    trainer_id = COALESCE(EXCLUDED.trainer_id, public.workout_sessions.trainer_id),
    title = EXCLUDED.title,
    session_type = EXCLUDED.session_type,
    status = EXCLUDED.status,
    started_at = EXCLUDED.started_at,
    completed_at = EXCLUDED.completed_at,
    session_date = EXCLUDED.session_date,
    duration_seconds = EXCLUDED.duration_seconds,
    estimated_kcal = EXCLUDED.estimated_kcal,
    rpe = EXCLUDED.rpe,
    notes = EXCLUDED.notes,
    updated_at = now()
  RETURNING id INTO v_session_id;

  IF jsonb_typeof(v_sets_arr) <> 'array' THEN
    RAISE EXCEPTION 'Invalid sets array.' USING ERRCODE = '22023';
  END IF;

  v_sets_len := jsonb_array_length(v_sets_arr);
  IF v_sets_len > 300 THEN
    RAISE EXCEPTION 'Too many sets in a single session.' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.workout_session_sets
  WHERE session_id = v_session_id
    AND user_id = v_user_id;

  IF v_sets_len > 0 THEN
    FOR v_set_item IN SELECT value FROM jsonb_array_elements(v_sets_arr)
    LOOP
      v_ex_id := (v_set_item->>'exercise_id')::uuid;

      IF NOT EXISTS (
        SELECT 1
        FROM public.exercises e
        WHERE e.id = v_ex_id
          AND (
            e.is_system = true
            OR e.owner_id = v_user_id
            OR (v_active_trainer_id IS NOT NULL AND e.owner_id = v_active_trainer_id)
            OR EXISTS (
              SELECT 1
              FROM public.workout_programme_exercises wpe
              JOIN public.workout_programme_days wpd ON wpd.id = wpe.programme_day_id
              JOIN public.workout_programmes wp ON wp.id = wpd.programme_id
              WHERE wpe.exercise_id = e.id
                AND wp.client_id = v_user_id
                AND wp.is_template = false
            )
            OR EXISTS (
              SELECT 1
              FROM public.workout_session_sets wss
              WHERE (wss.exercise_id = e.id OR wss.planned_exercise_id = e.id)
                AND wss.user_id = v_user_id
            )
          )
      ) THEN
        RAISE EXCEPTION 'Referenced exercise is not accessible.' USING ERRCODE = '42501';
      END IF;

      v_planned_ex_id := NULL;
      IF NULLIF(trim(COALESCE(v_set_item->>'planned_exercise_id', '')), '') IS NOT NULL THEN
        v_planned_ex_id := (v_set_item->>'planned_exercise_id')::uuid;
        IF NOT EXISTS (
          SELECT 1
          FROM public.exercises e
          WHERE e.id = v_planned_ex_id
            AND (
              e.is_system = true
              OR e.owner_id = v_user_id
              OR (v_active_trainer_id IS NOT NULL AND e.owner_id = v_active_trainer_id)
              OR EXISTS (
                SELECT 1
                FROM public.workout_programme_exercises wpe
                JOIN public.workout_programme_days wpd ON wpd.id = wpe.programme_day_id
                JOIN public.workout_programmes wp ON wp.id = wpd.programme_id
                WHERE wpe.exercise_id = e.id
                  AND wp.client_id = v_user_id
                  AND wp.is_template = false
              )
              OR EXISTS (
                SELECT 1
                FROM public.workout_session_sets wss
                WHERE (wss.exercise_id = e.id OR wss.planned_exercise_id = e.id)
                  AND wss.user_id = v_user_id
              )
            )
        ) THEN
          v_planned_ex_id := NULL;
        END IF;
      END IF;

      v_set_number := GREATEST(1, LEAST(50, COALESCE((v_set_item->>'set_number')::integer, v_sets_saved + 1)));
      v_set_type := COALESCE(NULLIF(trim(COALESCE(v_set_item->>'set_type', '')), ''), 'working');
      IF v_set_type NOT IN ('warmup', 'working', 'drop', 'failure') THEN
        v_set_type := 'working';
      END IF;

      v_weight_kg := NULL;
      IF NULLIF(trim(COALESCE(v_set_item->>'weight_kg', '')), '') IS NOT NULL THEN
        v_weight_kg := GREATEST(0, LEAST(1000, ROUND(trim(v_set_item->>'weight_kg')::numeric, 2)));
      END IF;

      v_reps := NULL;
      IF NULLIF(trim(COALESCE(v_set_item->>'reps', '')), '') IS NOT NULL THEN
        v_reps := GREATEST(0, LEAST(500, ROUND(trim(v_set_item->>'reps')::numeric)::integer));
      END IF;

      v_rir := NULL;
      IF NULLIF(trim(COALESCE(v_set_item->>'rir', '')), '') IS NOT NULL THEN
        v_rir := GREATEST(0, LEAST(5, ROUND(trim(v_set_item->>'rir')::numeric, 1)));
      END IF;

      v_set_rpe := NULL;
      IF NULLIF(trim(COALESCE(v_set_item->>'rpe', '')), '') IS NOT NULL THEN
        v_set_rpe := GREATEST(5, LEAST(10, ROUND(trim(v_set_item->>'rpe')::numeric, 1)));
      END IF;

      v_is_completed := COALESCE((v_set_item->>'is_completed')::boolean, true);
      v_is_pb := COALESCE((v_set_item->>'is_pb')::boolean, false);
      v_exercise_note := NULLIF(left(trim(COALESCE(v_set_item->>'exercise_note', '')), 280), '');
      v_set_completed_at := COALESCE(
        NULLIF(trim(COALESCE(v_set_item->>'completed_at', '')), '')::timestamptz,
        COALESCE(v_completed_at, now())
      );

      INSERT INTO public.workout_session_sets (
        session_id, user_id, exercise_id, planned_exercise_id, set_number, set_type,
        weight_kg, reps, rir, rpe, is_completed, is_pb, exercise_note, completed_at
      )
      VALUES (
        v_session_id, v_user_id, v_ex_id, v_planned_ex_id, v_set_number, v_set_type,
        v_weight_kg, v_reps, v_rir, v_set_rpe, v_is_completed, v_is_pb, v_exercise_note, v_set_completed_at
      );

      v_sets_saved := v_sets_saved + 1;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'session_id', v_session_id,
    'client_offline_id', v_client_offline_id,
    'sets_saved', v_sets_saved
  );
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_offline_workout_session(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_offline_workout_session(jsonb, jsonb) TO authenticated;

-- ------------------------------------------------------------------------------
-- PART B: public.shopping_list_history RLS HARDENING
-- ------------------------------------------------------------------------------
DO $shophist$
DECLARE
  v_rel regclass := to_regclass('public.shopping_list_history');
BEGIN
  IF v_rel IS NULL THEN
    RAISE NOTICE 'public.shopping_list_history does not exist yet — skipping RLS hardening.';
    RETURN;
  END IF;

  EXECUTE 'ALTER TABLE public.shopping_list_history ENABLE ROW LEVEL SECURITY';

  EXECUTE 'DROP POLICY IF EXISTS "Users and trainers can read shopping list history" ON public.shopping_list_history';
  EXECUTE $ddl$
    CREATE POLICY "Users and trainers can read shopping list history"
      ON public.shopping_list_history
      FOR SELECT
      TO authenticated
      USING (
        user_id = (select auth.uid())
        OR EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = shopping_list_history.user_id
            AND p.trainer_id = (select auth.uid())
            AND p.client_state <> 'deactivated'
            AND p.trainer_data_sharing_consented_at IS NOT NULL
        )
      )
  $ddl$;

  EXECUTE 'DROP POLICY IF EXISTS "Users can insert own shopping list history" ON public.shopping_list_history';
  EXECUTE $ddl$
    CREATE POLICY "Users can insert own shopping list history"
      ON public.shopping_list_history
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

  EXECUTE 'DROP POLICY IF EXISTS "Users can delete own shopping list history" ON public.shopping_list_history';
  EXECUTE $ddl$
    CREATE POLICY "Users can delete own shopping list history"
      ON public.shopping_list_history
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
END $shophist$;

-- ------------------------------------------------------------------------------
-- PART C: public.monthly_reviews UPGRADE & compute_monthly_review_for_user
-- ------------------------------------------------------------------------------
ALTER TABLE public.monthly_reviews
  ADD COLUMN IF NOT EXISTS training_summary jsonb,
  ADD COLUMN IF NOT EXISTS weekday_stats jsonb,
  ADD COLUMN IF NOT EXISTS target_deltas jsonb,
  ADD COLUMN IF NOT EXISTS month_takeaway jsonb;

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
  v_is_trainer_linked boolean := false;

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
  v_best_day_rate numeric := 0;
  v_worst_day_rate numeric := 0;
  v_uniformly_consistent boolean := false;
  v_strongest_day_stats jsonb := NULL;
  v_trickiest_day_stats jsonb := NULL;
  v_weekday_days jsonb := '[]'::jsonb;
  v_weekday_stats jsonb := NULL;

  v_weight_count integer := 0;
  v_weight_start_kg numeric(5, 2) := NULL;
  v_weight_end_kg numeric(5, 2) := NULL;
  v_weight_delta_kg numeric(5, 2) := NULL;

  v_top_meals jsonb := '[]'::jsonb;
  v_skipped_meals jsonb := '[]'::jsonb;
  v_next_month_focus jsonb := '{}'::jsonb;
  v_since_day_one jsonb := NULL;
  v_measurement_summary jsonb := NULL;
  v_training_summary jsonb := NULL;
  v_target_deltas jsonb := NULL;
  v_month_takeaway jsonb := NULL;

  v_total_sessions integer := 0;
  v_resistance_sessions integer := 0;
  v_class_sessions integer := 0;
  v_cardio_sessions integer := 0;
  v_total_training_minutes integer := 0;
  v_total_training_sets integer := 0;
  v_pb_count integer := 0;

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

  v_went_well text := '';
  v_slipped text := '';
  v_next_focus_text text := '';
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
    COALESCE(NULLIF(p.macro_variance, 0), 20),
    (p.trainer_id IS NOT NULL AND COALESCE(p.client_state, 'active') <> 'deactivated')
  INTO v_target_calories, v_target_protein, v_macro_variance, v_is_trainer_linked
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

  v_target_deltas := jsonb_build_object(
    'target_calories', v_target_calories,
    'avg_calories_delta', v_avg_calories - v_target_calories,
    'target_protein', v_target_protein,
    'avg_protein_delta', v_avg_protein - v_target_protein,
    'macro_variance', v_macro_variance
  );



  -- 2. Pluralised Strongest vs Trickiest weekday + high-consistency safeguard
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
  weekday_agg AS (
    SELECT
      trim(to_char(log_date, 'FMDay')) || 's' AS weekday_label,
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
      ROUND(AVG(day_calories))::integer AS avg_calories,
      ROUND(AVG(day_protein))::integer AS avg_protein,
      COUNT(*)::integer AS sample_count
    FROM day_totals
    GROUP BY 1, 2
  )
  SELECT
    COUNT(*)::integer,
    (SELECT weekday_label FROM weekday_agg ORDER BY on_track_rate DESC, protein_rate DESC, sample_count DESC, weekday_num ASC LIMIT 1),
    (SELECT weekday_label FROM weekday_agg ORDER BY on_track_rate ASC, protein_rate ASC, sample_count DESC, weekday_num ASC LIMIT 1),
    COALESCE((SELECT MAX(on_track_rate) FROM weekday_agg), 0),
    COALESCE((SELECT MIN(on_track_rate) FROM weekday_agg), 0),
    (
      SELECT jsonb_build_object(
        'label', weekday_label,
        'on_track_pct', ROUND(on_track_rate * 100)::integer,
        'avg_calories', avg_calories,
        'avg_protein', avg_protein,
        'sample_count', sample_count
      )
      FROM weekday_agg
      ORDER BY on_track_rate DESC, protein_rate DESC, sample_count DESC, weekday_num ASC
      LIMIT 1
    ),
    (
      SELECT jsonb_build_object(
        'label', weekday_label,
        'on_track_pct', ROUND(on_track_rate * 100)::integer,
        'avg_calories', avg_calories,
        'avg_protein', avg_protein,
        'sample_count', sample_count
      )
      FROM weekday_agg
      ORDER BY on_track_rate ASC, protein_rate ASC, sample_count DESC, weekday_num ASC
      LIMIT 1
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'label', weekday_label,
            'on_track_pct', ROUND(on_track_rate * 100)::integer,
            'avg_calories', avg_calories,
            'avg_protein', avg_protein,
            'sample_count', sample_count
          )
          ORDER BY weekday_num ASC
        )
        FROM weekday_agg
      ),
      '[]'::jsonb
    )
  INTO
    v_distinct_weekdays,
    v_strongest_day_label,
    v_trickiest_day_label,
    v_best_day_rate,
    v_worst_day_rate,
    v_strongest_day_stats,
    v_trickiest_day_stats,
    v_weekday_days
  FROM weekday_agg;

  IF v_distinct_weekdays < 2
     OR v_trickiest_day_label = v_strongest_day_label
     OR v_worst_day_rate >= 0.80
     OR (v_consistency_pct >= 85 AND (v_best_day_rate - v_worst_day_rate) < 0.15) THEN
    v_trickiest_day_label := NULL;
    v_trickiest_day_stats := NULL;
    v_uniformly_consistent := (v_distinct_weekdays >= 2 AND (v_worst_day_rate >= 0.80 OR v_consistency_pct >= 85));
  END IF;

  v_weekday_stats := jsonb_build_object(
    'uniformly_consistent', v_uniformly_consistent,
    'strongest', v_strongest_day_stats,
    'trickiest', v_trickiest_day_stats,
    'days', v_weekday_days
  );

  -- 2b. Completed workout sessions summary for the month
  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE COALESCE(ws.session_type, 'resistance') = 'resistance')::integer,
    COUNT(*) FILTER (WHERE ws.session_type = 'class_conditioning')::integer,
    COUNT(*) FILTER (WHERE ws.session_type = 'cardio')::integer,
    COALESCE(ROUND(SUM(COALESCE(ws.duration_seconds, 0)) / 60.0)::integer, 0)
  INTO
    v_total_sessions,
    v_resistance_sessions,
    v_class_sessions,
    v_cardio_sessions,
    v_total_training_minutes
  FROM public.workout_sessions ws
  WHERE ws.user_id = v_user_id
    AND ws.status = 'completed'
    AND ws.session_date >= v_month_start
    AND ws.session_date <= v_month_end;

  SELECT
    COUNT(*) FILTER (WHERE wss.is_completed = true)::integer,
    COUNT(*) FILTER (WHERE wss.is_pb = true AND wss.is_completed = true)::integer
  INTO v_total_training_sets, v_pb_count
  FROM public.workout_session_sets wss
  JOIN public.workout_sessions ws ON ws.id = wss.session_id
  WHERE ws.user_id = v_user_id
    AND ws.status = 'completed'
    AND ws.session_date >= v_month_start
    AND ws.session_date <= v_month_end;

  v_training_summary := jsonb_build_object(
    'total_sessions', v_total_sessions,
    'resistance_sessions', v_resistance_sessions,
    'class_conditioning_sessions', v_class_sessions,
    'cardio_sessions', v_cardio_sessions,
    'total_minutes', v_total_training_minutes,
    'total_sets', v_total_training_sets,
    'pb_count', v_pb_count
  );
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
  ELSIF v_trickiest_day_label IN ('Saturdays', 'Sundays') THEN
    v_next_month_focus := jsonb_build_object(
      'key', 'weekend_consistency',
      'title', format('Steady your %s', v_trickiest_day_label),
      'detail', format(
        '%s were your trickiest days this month. Pre-logging breakfast and dinner on %s keeps your weekly consistency high without restricting social meals.',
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

  -- 6b. Deterministic £0-LLM 3-part Month Takeaway
  -- Hard Share-Safety Rule: went_well strictly references macro consistency, protein target hits, and/or training sessions (never weight, waist, sleep, or HR).
  IF v_total_sessions > 0 THEN
    v_went_well := format(
      'You logged %s On-Track Days (%s%% consistency), hit protein on %s days, and completed %s training %s.',
      v_on_track_days,
      v_consistency_pct,
      v_protein_hit_days,
      v_total_sessions,
      CASE WHEN v_total_sessions = 1 THEN 'session' ELSE 'sessions' END
    );
  ELSE
    v_went_well := format(
      'You logged %s On-Track Days (%s%% consistency) across %s days and hit your protein target on %s days.',
      v_on_track_days,
      v_consistency_pct,
      v_days_logged,
      v_protein_hit_days
    );
  END IF;

  IF v_uniformly_consistent THEN
    v_slipped := format(
      'Your consistency held steady across the week (%s%% overall), with no single weekday lagging behind.',
      v_consistency_pct
    );
  ELSIF v_trickiest_day_label IS NOT NULL THEN
    v_slipped := format(
      '%s were your trickiest days (%s%% on-track), pulling down an otherwise steady week.',
      v_trickiest_day_label,
      COALESCE((v_trickiest_day_stats->>'on_track_pct')::text, '0')
    );
  ELSIF v_protein_hit_days < CEIL(v_days_logged * 0.60) THEN
    v_slipped := format(
      'Protein targets were hit on %s of %s logged days, leaving room for earlier meal anchoring.',
      v_protein_hit_days,
      v_days_logged
    );
  ELSE
    v_slipped := format(
      'You averaged %s kcal against your %s kcal target across %s logged days.',
      v_avg_calories,
      v_target_calories,
      v_days_logged
    );
  END IF;

  IF v_is_trainer_linked THEN
    IF v_protein_hit_days < CEIL(v_days_logged * 0.60) THEN
      v_next_focus_text := 'Front-load 35g+ protein at breakfast and prep two go-to lunches to support your coach plan.';
    ELSIF v_trickiest_day_label IS NOT NULL THEN
      v_next_focus_text := format(
        'Pre-log your morning meal and evening dinner on %s to keep your weekly habit rhythm steady.',
        v_trickiest_day_label
      );
    ELSE
      v_next_focus_text := 'Keep rotating your top anchor meals and logging each training session to build momentum next month.';
    END IF;
  ELSE
    IF v_protein_hit_days < CEIL(v_days_logged * 0.60) THEN
      v_next_focus_text := format(
        'Anchor 35g+ protein at your first meal so hitting %sg daily feels automatic.',
        v_target_protein
      );
    ELSIF v_trickiest_day_label IS NOT NULL THEN
      v_next_focus_text := format(
        'Pre-log breakfast and dinner on %s to protect your weekly consistency without restricting social meals.',
        v_trickiest_day_label
      );
    ELSE
      v_next_focus_text := 'Repeat your highest-consistency meals and lock in your weekly training routine next month.';
    END IF;
  END IF;

  v_month_takeaway := jsonb_build_object(
    'went_well', v_went_well,
    'slipped', v_slipped,
    'next_focus', v_next_focus_text
  );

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
    measurement_summary, training_summary, weekday_stats, target_deltas, month_takeaway,
    updated_at
  )
  VALUES (
    v_user_id, v_month_start, v_days_logged, v_on_track_days, v_consistency_pct,
    v_protein_hit_days, v_longest_streak_days, v_avg_calories, v_avg_protein,
    v_strongest_day_label, v_trickiest_day_label, v_weight_start_kg, v_weight_end_kg,
    v_weight_delta_kg, v_top_meals, v_skipped_meals, v_next_month_focus, v_since_day_one,
    v_measurement_summary, v_training_summary, v_weekday_stats, v_target_deltas, v_month_takeaway,
    now()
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
    training_summary = EXCLUDED.training_summary,
    weekday_stats = EXCLUDED.weekday_stats,
    target_deltas = EXCLUDED.target_deltas,
    month_takeaway = EXCLUDED.month_takeaway,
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



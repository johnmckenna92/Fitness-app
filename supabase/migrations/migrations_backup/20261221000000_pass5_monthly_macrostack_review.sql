-- Pass 5: Monthly "MacroStack Review" Statement
-- Manual execution ONLY in Supabase SQL Editor. Idempotent.

CREATE TABLE IF NOT EXISTS public.monthly_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  month_start_date date NOT NULL CHECK (extract(day from month_start_date) = 1),
  days_logged integer NOT NULL DEFAULT 0,
  on_track_days integer NOT NULL DEFAULT 0,
  consistency_pct integer NOT NULL DEFAULT 0 CHECK (consistency_pct >= 0 AND consistency_pct <= 100),
  protein_hit_days integer NOT NULL DEFAULT 0,
  longest_streak_days integer NOT NULL DEFAULT 0,
  avg_calories integer NOT NULL DEFAULT 0,
  avg_protein integer NOT NULL DEFAULT 0,
  strongest_day_label text,
  trickiest_day_label text,
  weight_start_kg numeric(5, 2),
  weight_end_kg numeric(5, 2),
  weight_delta_kg numeric(5, 2),
  top_meals jsonb NOT NULL DEFAULT '[]'::jsonb,
  skipped_meals jsonb NOT NULL DEFAULT '[]'::jsonb,
  next_month_focus jsonb NOT NULL DEFAULT '{}'::jsonb,
  since_day_one jsonb,
  headline text,
  headline_generated_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT monthly_reviews_user_month_unique UNIQUE (user_id, month_start_date)
);

CREATE INDEX IF NOT EXISTS idx_monthly_reviews_user_month_desc
  ON public.monthly_reviews (user_id, month_start_date DESC);

ALTER TABLE public.monthly_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clients can select own monthly reviews" ON public.monthly_reviews;
CREATE POLICY "Clients can select own monthly reviews"
  ON public.monthly_reviews
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Trainers can select consented client monthly reviews" ON public.monthly_reviews;
CREATE POLICY "Trainers can select consented client monthly reviews"
  ON public.monthly_reviews
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = monthly_reviews.user_id
        AND p.trainer_id = auth.uid()
        AND p.client_state <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );

-- Zero client INSERT / UPDATE / DELETE policies: all writes route through
-- compute_monthly_review (SECURITY DEFINER) or monthly-review-headline (service_role).
CREATE OR REPLACE FUNCTION public.compute_monthly_review(p_month_start date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_month_start date;
  v_month_end date;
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
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  v_month_start := date_trunc(
    'month',
    COALESCE(p_month_start, (now() AT TIME ZONE 'Europe/London')::date)
  )::date;
  v_month_end := (v_month_start + interval '1 month' - interval '1 day')::date;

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
      'days_logged', v_days_logged,
      'required_days', 10,
      'month_start_date', v_month_start,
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
  -- 6. Deterministic Next Month's Focus (zero "adherence")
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
        '%s was your trickiest day this month. Pre-logging breakfast and dinner on %ss keeps your weekly Consistency high without restricting social meals.',
        v_trickiest_day_label, v_trickiest_day_label
      ),
      'metric_label', format('%s%% overall Consistency', v_consistency_pct)
    );
  ELSIF v_consistency_pct < 70 THEN
    v_next_month_focus := jsonb_build_object(
      'key', 'calorie_band',
      'title', 'Tighten your daily calorie band',
      'detail', format(
        'You logged %s On-Track Days (%s%% Consistency) within your +/-%s%% window. Aim for 2 extra On-Track Days next month by repeating your top meals.',
        v_on_track_days, v_consistency_pct, v_macro_variance
      ),
      'metric_label', format('%s On-Track Days', v_on_track_days)
    );
  ELSE
    v_next_month_focus := jsonb_build_object(
      'key', 'momentum',
      'title', 'Protect your logging rhythm',
      'detail', format(
        'Strong %s%% Consistency with a %s-day streak. Keep your anchor meals rotating next month to sustain steady progress.',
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
  -- 8. Upsert deterministic statement while strictly preserving any cached headline
  INSERT INTO public.monthly_reviews (
    user_id,
    month_start_date,
    days_logged,
    on_track_days,
    consistency_pct,
    protein_hit_days,
    longest_streak_days,
    avg_calories,
    avg_protein,
    strongest_day_label,
    trickiest_day_label,
    weight_start_kg,
    weight_end_kg,
    weight_delta_kg,
    top_meals,
    skipped_meals,
    next_month_focus,
    since_day_one,
    updated_at
  )
  VALUES (
    v_user_id,
    v_month_start,
    v_days_logged,
    v_on_track_days,
    v_consistency_pct,
    v_protein_hit_days,
    v_longest_streak_days,
    v_avg_calories,
    v_avg_protein,
    v_strongest_day_label,
    v_trickiest_day_label,
    v_weight_start_kg,
    v_weight_end_kg,
    v_weight_delta_kg,
    v_top_meals,
    v_skipped_meals,
    v_next_month_focus,
    v_since_day_one,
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
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'unlocked', true,
    'days_logged', v_days_logged,
    'required_days', 10,
    'month_start_date', v_month_start,
    'review', to_jsonb(v_row)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.compute_monthly_review(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compute_monthly_review(date) TO authenticated;
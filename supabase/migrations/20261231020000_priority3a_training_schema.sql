-- ==============================================================================
-- PRIORITY 3A: TRAINING SCHEMA, UK EXERCISE LIBRARY & COACH CLONE RPC
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. CREATE ALL 6 TABLES & INDEXES FIRST (Before Cross-Table RLS Policies)
-- ------------------------------------------------------------------------------

-- 1a. public.exercises
CREATE TABLE IF NOT EXISTS public.exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  is_system boolean NOT NULL DEFAULT false,
  owner_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  slug text,
  name text NOT NULL,
  movement_pattern text NOT NULL,
  primary_muscle text NOT NULL,
  secondary_muscles text[] NOT NULL DEFAULT '{}'::text[],
  equipment text NOT NULL,
  coach_cue text,
  external_form_url text,
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT exercises_system_owner_valid CHECK (
    (is_system = true AND owner_id IS NULL)
    OR (is_system = false AND owner_id IS NOT NULL)
  ),
  CONSTRAINT exercises_name_len CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
  CONSTRAINT exercises_movement_pattern_valid CHECK (
    movement_pattern IN (
      'push_horizontal', 'push_vertical', 'pull_horizontal', 'pull_vertical',
      'hinge', 'squat', 'lunge', 'core', 'carry', 'isolation', 'conditioning'
    )
  ),
  CONSTRAINT exercises_primary_muscle_len CHECK (char_length(trim(primary_muscle)) BETWEEN 1 AND 60),
  CONSTRAINT exercises_equipment_valid CHECK (
    equipment IN (
      'barbell', 'dumbbell', 'machine', 'cable', 'bodyweight',
      'kettlebell', 'band', 'cardio', 'other'
    )
  ),
  CONSTRAINT exercises_coach_cue_len CHECK (
    coach_cue IS NULL OR char_length(coach_cue) <= 200
  ),
  CONSTRAINT exercises_external_form_url_valid CHECK (
    external_form_url IS NULL
    OR external_form_url ~ '^https://((www|m)\.)?(youtube\.com|youtu\.be)/|^https://((www|player)\.)?vimeo\.com/'
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_exercises_slug_unique
  ON public.exercises (slug)
  WHERE slug IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_exercises_owner_id
  ON public.exercises (owner_id)
  WHERE owner_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_exercises_system_pattern
  ON public.exercises (is_system, is_archived, movement_pattern);

CREATE INDEX IF NOT EXISTS idx_exercises_equipment
  ON public.exercises (equipment);

-- 1b. public.workout_programmes
CREATE TABLE IF NOT EXISTS public.workout_programmes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  is_template boolean NOT NULL DEFAULT false,
  trainer_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  client_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  source_template_id uuid REFERENCES public.workout_programmes(id) ON DELETE SET NULL,
  title text NOT NULL,
  description text,
  days_per_week smallint NOT NULL DEFAULT 3,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workout_programmes_owner_valid CHECK (
    (is_template = true AND trainer_id IS NOT NULL AND client_id IS NULL)
    OR (is_template = false AND client_id IS NOT NULL)
  ),
  CONSTRAINT workout_programmes_title_len CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  CONSTRAINT workout_programmes_desc_len CHECK (description IS NULL OR char_length(description) <= 500),
  CONSTRAINT workout_programmes_days_valid CHECK (days_per_week BETWEEN 1 AND 7),
  CONSTRAINT workout_programmes_notes_len CHECK (notes IS NULL OR char_length(notes) <= 500)
);

CREATE INDEX IF NOT EXISTS idx_workout_programmes_trainer_template
  ON public.workout_programmes (trainer_id, is_template, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_workout_programmes_client_active
  ON public.workout_programmes (client_id, is_active, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_workout_programmes_source_template
  ON public.workout_programmes (source_template_id)
  WHERE source_template_id IS NOT NULL;

-- 1c. public.workout_programme_days
CREATE TABLE IF NOT EXISTS public.workout_programme_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  programme_id uuid NOT NULL REFERENCES public.workout_programmes(id) ON DELETE CASCADE,
  day_index smallint NOT NULL DEFAULT 0,
  title text NOT NULL,
  target_weekday smallint,
  sort_order integer NOT NULL DEFAULT 0,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workout_programme_days_day_index_valid CHECK (day_index BETWEEN 0 AND 6),
  CONSTRAINT workout_programme_days_title_len CHECK (char_length(trim(title)) BETWEEN 1 AND 80),
  CONSTRAINT workout_programme_days_weekday_valid CHECK (
    target_weekday IS NULL OR target_weekday BETWEEN 0 AND 6
  ),
  CONSTRAINT workout_programme_days_notes_len CHECK (notes IS NULL OR char_length(notes) <= 280)
);

-- 1d. public.workout_programme_exercises
CREATE TABLE IF NOT EXISTS public.workout_programme_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  programme_day_id uuid NOT NULL REFERENCES public.workout_programme_days(id) ON DELETE CASCADE,
  exercise_id uuid NOT NULL REFERENCES public.exercises(id) ON DELETE RESTRICT,
  sort_order integer NOT NULL DEFAULT 0,
  superset_group text,
  target_sets integer NOT NULL DEFAULT 3,
  rep_range_min integer NOT NULL DEFAULT 8,
  rep_range_max integer NOT NULL DEFAULT 12,
  target_rir numeric(3, 1),
  target_rpe numeric(3, 1),
  rest_seconds integer NOT NULL DEFAULT 90,
  coach_cue_override text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workout_programme_exercises_superset_valid CHECK (
    superset_group IS NULL OR superset_group ~ '^[A-Z][0-9]?$'
  ),
  CONSTRAINT workout_programme_exercises_sets_valid CHECK (target_sets BETWEEN 1 AND 20),
  CONSTRAINT workout_programme_exercises_rep_min_valid CHECK (rep_range_min BETWEEN 1 AND 100),
  CONSTRAINT workout_programme_exercises_rep_max_valid CHECK (
    rep_range_max >= rep_range_min AND rep_range_max <= 100
  ),
  CONSTRAINT workout_programme_exercises_rir_valid CHECK (
    target_rir IS NULL OR (target_rir >= 0 AND target_rir <= 5)
  ),
  CONSTRAINT workout_programme_exercises_rpe_valid CHECK (
    target_rpe IS NULL OR (target_rpe >= 5 AND target_rpe <= 10)
  ),
  CONSTRAINT workout_programme_exercises_rest_valid CHECK (rest_seconds BETWEEN 15 AND 600),
  CONSTRAINT workout_programme_exercises_cue_len CHECK (
    coach_cue_override IS NULL OR char_length(coach_cue_override) <= 200
  ),
  CONSTRAINT workout_programme_exercises_notes_len CHECK (
    notes IS NULL OR char_length(notes) <= 280
  )
);

CREATE INDEX IF NOT EXISTS idx_workout_programme_exercises_day_sort
  ON public.workout_programme_exercises (programme_day_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_workout_programme_exercises_exercise
  ON public.workout_programme_exercises (exercise_id);

-- 1e. public.workout_sessions
CREATE TABLE IF NOT EXISTS public.workout_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  programme_id uuid REFERENCES public.workout_programmes(id) ON DELETE SET NULL,
  programme_day_id uuid REFERENCES public.workout_programme_days(id) ON DELETE SET NULL,
  trainer_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'in_progress',
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  session_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Europe/London')::date,
  duration_seconds integer,
  notes text,
  client_offline_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workout_sessions_title_len CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  CONSTRAINT workout_sessions_status_valid CHECK (
    status IN ('in_progress', 'completed', 'abandoned')
  ),
  CONSTRAINT workout_sessions_duration_valid CHECK (
    duration_seconds IS NULL OR duration_seconds >= 0
  ),
  CONSTRAINT workout_sessions_notes_len CHECK (
    notes IS NULL OR char_length(notes) <= 500
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_workout_sessions_user_offline_unique
  ON public.workout_sessions (user_id, client_offline_id)
  WHERE client_offline_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_workout_sessions_user_date
  ON public.workout_sessions (user_id, session_date DESC, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_workout_sessions_programme
  ON public.workout_sessions (programme_id)
  WHERE programme_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_workout_sessions_trainer
  ON public.workout_sessions (trainer_id)
  WHERE trainer_id IS NOT NULL;


CREATE INDEX IF NOT EXISTS idx_workout_programme_days_programme_sort
  ON public.workout_programme_days (programme_id, sort_order);

-- 1f. public.workout_session_sets
CREATE TABLE IF NOT EXISTS public.workout_session_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.workout_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  exercise_id uuid NOT NULL REFERENCES public.exercises(id) ON DELETE RESTRICT,
  planned_exercise_id uuid REFERENCES public.exercises(id) ON DELETE SET NULL,
  set_number integer NOT NULL,
  set_type text NOT NULL DEFAULT 'working',
  weight_kg numeric(6, 2),
  reps integer,
  rir numeric(3, 1),
  rpe numeric(3, 1),
  is_completed boolean NOT NULL DEFAULT true,
  is_pb boolean NOT NULL DEFAULT false,
  exercise_note text,
  completed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workout_session_sets_num_valid CHECK (set_number BETWEEN 1 AND 50),
  CONSTRAINT workout_session_sets_type_valid CHECK (
    set_type IN ('warmup', 'working', 'drop', 'failure')
  ),
  CONSTRAINT workout_session_sets_weight_valid CHECK (
    weight_kg IS NULL OR (weight_kg >= 0 AND weight_kg <= 1000)
  ),
  CONSTRAINT workout_session_sets_reps_valid CHECK (
    reps IS NULL OR (reps >= 0 AND reps <= 500)
  ),
  CONSTRAINT workout_session_sets_rir_valid CHECK (
    rir IS NULL OR (rir >= 0 AND rir <= 5)
  ),
  CONSTRAINT workout_session_sets_rpe_valid CHECK (
    rpe IS NULL OR (rpe >= 5 AND rpe <= 10)
  ),
  CONSTRAINT workout_session_sets_note_len CHECK (
    exercise_note IS NULL OR char_length(exercise_note) <= 280
  )
);

CREATE INDEX IF NOT EXISTS idx_workout_session_sets_session_set
  ON public.workout_session_sets (session_id, set_number);

CREATE INDEX IF NOT EXISTS idx_workout_session_sets_user_exercise
  ON public.workout_session_sets (user_id, exercise_id, completed_at DESC);

-- ------------------------------------------------------------------------------
-- 2. ENABLE ROW LEVEL SECURITY ON ALL 6 TABLES
-- ------------------------------------------------------------------------------
ALTER TABLE public.exercises ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workout_programmes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workout_programme_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workout_programme_exercises ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workout_session_sets ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 3. RLS POLICIES (All auth.uid() wrapped in (select auth.uid()), zero circularity)
-- ------------------------------------------------------------------------------

-- 3a. public.exercises
DROP POLICY IF EXISTS "Users can view accessible exercises" ON public.exercises;
CREATE POLICY "Users can view accessible exercises"
  ON public.exercises
  FOR SELECT
  TO authenticated
  USING (
    is_system = true
    OR owner_id = (select auth.uid())
    OR owner_id = public.get_my_active_trainer_id()
    OR EXISTS (
      SELECT 1
      FROM public.workout_programme_exercises wpe
      JOIN public.workout_programme_days wpd ON wpd.id = wpe.programme_day_id
      JOIN public.workout_programmes wp ON wp.id = wpd.programme_id
      WHERE wpe.exercise_id = exercises.id
        AND wp.client_id = (select auth.uid())
    )
    OR EXISTS (
      SELECT 1
      FROM public.workout_session_sets wss
      WHERE (wss.exercise_id = exercises.id OR wss.planned_exercise_id = exercises.id)
        AND wss.user_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "Users can insert own custom exercises" ON public.exercises;
CREATE POLICY "Users can insert own custom exercises"
  ON public.exercises
  FOR INSERT
  TO authenticated
  WITH CHECK (
    is_system = false
    AND owner_id = (select auth.uid())
  );

DROP POLICY IF EXISTS "Users can update own custom exercises" ON public.exercises;
CREATE POLICY "Users can update own custom exercises"
  ON public.exercises
  FOR UPDATE
  TO authenticated
  USING (
    is_system = false
    AND owner_id = (select auth.uid())
  )
  WITH CHECK (
    is_system = false
    AND owner_id = (select auth.uid())
  );

DROP POLICY IF EXISTS "Users can delete own custom exercises" ON public.exercises;
CREATE POLICY "Users can delete own custom exercises"
  ON public.exercises
  FOR DELETE
  TO authenticated
  USING (
    is_system = false
    AND owner_id = (select auth.uid())
  );


-- 3b. public.workout_programmes
DROP POLICY IF EXISTS "Clients can view own workout programmes" ON public.workout_programmes;
CREATE POLICY "Clients can view own workout programmes"
  ON public.workout_programmes
  FOR SELECT
  TO authenticated
  USING (
    is_template = false
    AND client_id = (select auth.uid())
  );

DROP POLICY IF EXISTS "Clients can insert own standalone programmes" ON public.workout_programmes;
CREATE POLICY "Clients can insert own standalone programmes"
  ON public.workout_programmes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    is_template = false
    AND trainer_id IS NULL
    AND client_id = (select auth.uid())
  );

DROP POLICY IF EXISTS "Clients can update own standalone programmes" ON public.workout_programmes;
CREATE POLICY "Clients can update own standalone programmes"
  ON public.workout_programmes
  FOR UPDATE
  TO authenticated
  USING (
    is_template = false
    AND trainer_id IS NULL
    AND client_id = (select auth.uid())
  )
  WITH CHECK (
    is_template = false
    AND trainer_id IS NULL
    AND client_id = (select auth.uid())
  );

DROP POLICY IF EXISTS "Clients can delete own standalone programmes" ON public.workout_programmes;
CREATE POLICY "Clients can delete own standalone programmes"
  ON public.workout_programmes
  FOR DELETE
  TO authenticated
  USING (
    is_template = false
    AND trainer_id IS NULL
    AND client_id = (select auth.uid())
  );

DROP POLICY IF EXISTS "Trainers can view own templates and consented client programmes" ON public.workout_programmes;
CREATE POLICY "Trainers can view own templates and consented client programmes"
  ON public.workout_programmes
  FOR SELECT
  TO authenticated
  USING (
    trainer_id = (select auth.uid())
    AND (
      (is_template = true AND client_id IS NULL)
      OR (
        is_template = false
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = workout_programmes.client_id
            AND p.trainer_id = (select auth.uid())
            AND p.client_state <> 'deactivated'
            AND p.trainer_data_sharing_consented_at IS NOT NULL
        )
      )
    )
  );

DROP POLICY IF EXISTS "Trainers can insert own templates and consented client programmes" ON public.workout_programmes;
CREATE POLICY "Trainers can insert own templates and consented client programmes"
  ON public.workout_programmes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    trainer_id = (select auth.uid())
    AND (
      (is_template = true AND client_id IS NULL)
      OR (
        is_template = false
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = workout_programmes.client_id
            AND p.trainer_id = (select auth.uid())
            AND p.client_state <> 'deactivated'
            AND p.trainer_data_sharing_consented_at IS NOT NULL
        )
      )
    )
  );

DROP POLICY IF EXISTS "Trainers can update own templates and consented client programmes" ON public.workout_programmes;
CREATE POLICY "Trainers can update own templates and consented client programmes"
  ON public.workout_programmes
  FOR UPDATE
  TO authenticated
  USING (
    trainer_id = (select auth.uid())
    AND (
      (is_template = true AND client_id IS NULL)
      OR (
        is_template = false
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = workout_programmes.client_id
            AND p.trainer_id = (select auth.uid())
            AND p.client_state <> 'deactivated'
            AND p.trainer_data_sharing_consented_at IS NOT NULL
        )
      )
    )
  )
  WITH CHECK (
    trainer_id = (select auth.uid())
    AND (
      (is_template = true AND client_id IS NULL)
      OR (
        is_template = false
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = workout_programmes.client_id
            AND p.trainer_id = (select auth.uid())
            AND p.client_state <> 'deactivated'
            AND p.trainer_data_sharing_consented_at IS NOT NULL
        )
      )
    )
  );

DROP POLICY IF EXISTS "Trainers can delete own templates and consented client programmes" ON public.workout_programmes;
CREATE POLICY "Trainers can delete own templates and consented client programmes"
  ON public.workout_programmes
  FOR DELETE
  TO authenticated
  USING (
    trainer_id = (select auth.uid())
    AND (
      (is_template = true AND client_id IS NULL)
      OR (
        is_template = false
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = workout_programmes.client_id
            AND p.trainer_id = (select auth.uid())
            AND p.client_state <> 'deactivated'
            AND p.trainer_data_sharing_consented_at IS NOT NULL
        )
      )
    )
  );


-- 3c. public.workout_programme_days
DROP POLICY IF EXISTS "Users can view accessible programme days" ON public.workout_programme_days;
CREATE POLICY "Users can view accessible programme days"
  ON public.workout_programme_days
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workout_programmes wp
      WHERE wp.id = workout_programme_days.programme_id
        AND (
          (wp.is_template = false AND wp.client_id = (select auth.uid()))
          OR (
            wp.trainer_id = (select auth.uid())
            AND (
              (wp.is_template = true AND wp.client_id IS NULL)
              OR EXISTS (
                SELECT 1
                FROM public.profiles p
                WHERE p.id = wp.client_id
                  AND p.trainer_id = (select auth.uid())
                  AND p.client_state <> 'deactivated'
                  AND p.trainer_data_sharing_consented_at IS NOT NULL
              )
            )
          )
        )
    )
  );

DROP POLICY IF EXISTS "Owners and coaches can manage programme days" ON public.workout_programme_days;
CREATE POLICY "Owners and coaches can manage programme days"
  ON public.workout_programme_days
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workout_programmes wp
      WHERE wp.id = workout_programme_days.programme_id
        AND (
          (wp.is_template = false AND wp.trainer_id IS NULL AND wp.client_id = (select auth.uid()))
          OR (
            wp.trainer_id = (select auth.uid())
            AND (
              (wp.is_template = true AND wp.client_id IS NULL)
              OR EXISTS (
                SELECT 1
                FROM public.profiles p
                WHERE p.id = wp.client_id
                  AND p.trainer_id = (select auth.uid())
                  AND p.client_state <> 'deactivated'
                  AND p.trainer_data_sharing_consented_at IS NOT NULL
              )
            )
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.workout_programmes wp
      WHERE wp.id = workout_programme_days.programme_id
        AND (
          (wp.is_template = false AND wp.trainer_id IS NULL AND wp.client_id = (select auth.uid()))
          OR (
            wp.trainer_id = (select auth.uid())
            AND (
              (wp.is_template = true AND wp.client_id IS NULL)
              OR EXISTS (
                SELECT 1
                FROM public.profiles p
                WHERE p.id = wp.client_id
                  AND p.trainer_id = (select auth.uid())
                  AND p.client_state <> 'deactivated'
                  AND p.trainer_data_sharing_consented_at IS NOT NULL
              )
            )
          )
        )
    )
  );

-- 3d. public.workout_programme_exercises
DROP POLICY IF EXISTS "Users can view accessible programme exercises" ON public.workout_programme_exercises;
CREATE POLICY "Users can view accessible programme exercises"
  ON public.workout_programme_exercises
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workout_programme_days wpd
      JOIN public.workout_programmes wp ON wp.id = wpd.programme_id
      WHERE wpd.id = workout_programme_exercises.programme_day_id
        AND (
          (wp.is_template = false AND wp.client_id = (select auth.uid()))
          OR (
            wp.trainer_id = (select auth.uid())
            AND (
              (wp.is_template = true AND wp.client_id IS NULL)
              OR EXISTS (
                SELECT 1
                FROM public.profiles p
                WHERE p.id = wp.client_id
                  AND p.trainer_id = (select auth.uid())
                  AND p.client_state <> 'deactivated'
                  AND p.trainer_data_sharing_consented_at IS NOT NULL
              )
            )
          )
        )
    )
  );

DROP POLICY IF EXISTS "Owners and coaches can manage programme exercises" ON public.workout_programme_exercises;
CREATE POLICY "Owners and coaches can manage programme exercises"
  ON public.workout_programme_exercises
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workout_programme_days wpd
      JOIN public.workout_programmes wp ON wp.id = wpd.programme_id
      WHERE wpd.id = workout_programme_exercises.programme_day_id
        AND (
          (wp.is_template = false AND wp.trainer_id IS NULL AND wp.client_id = (select auth.uid()))
          OR (
            wp.trainer_id = (select auth.uid())
            AND (
              (wp.is_template = true AND wp.client_id IS NULL)
              OR EXISTS (
                SELECT 1
                FROM public.profiles p
                WHERE p.id = wp.client_id
                  AND p.trainer_id = (select auth.uid())
                  AND p.client_state <> 'deactivated'
                  AND p.trainer_data_sharing_consented_at IS NOT NULL
              )
            )
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.workout_programme_days wpd
      JOIN public.workout_programmes wp ON wp.id = wpd.programme_id
      WHERE wpd.id = workout_programme_exercises.programme_day_id
        AND (
          (wp.is_template = false AND wp.trainer_id IS NULL AND wp.client_id = (select auth.uid()))
          OR (
            wp.trainer_id = (select auth.uid())
            AND (
              (wp.is_template = true AND wp.client_id IS NULL)
              OR EXISTS (
                SELECT 1
                FROM public.profiles p
                WHERE p.id = wp.client_id
                  AND p.trainer_id = (select auth.uid())
                  AND p.client_state <> 'deactivated'
                  AND p.trainer_data_sharing_consented_at IS NOT NULL
              )
            )
          )
        )
    )
  );


-- 3e. public.workout_sessions
DROP POLICY IF EXISTS "Clients can view own workout sessions" ON public.workout_sessions;
CREATE POLICY "Clients can view own workout sessions"
  ON public.workout_sessions
  FOR SELECT
  TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Clients can insert own workout sessions" ON public.workout_sessions;
CREATE POLICY "Clients can insert own workout sessions"
  ON public.workout_sessions
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Clients can update own workout sessions" ON public.workout_sessions;
CREATE POLICY "Clients can update own workout sessions"
  ON public.workout_sessions
  FOR UPDATE
  TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Clients can delete own workout sessions" ON public.workout_sessions;
CREATE POLICY "Clients can delete own workout sessions"
  ON public.workout_sessions
  FOR DELETE
  TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Trainers can view consented active client workout sessions" ON public.workout_sessions;
CREATE POLICY "Trainers can view consented active client workout sessions"
  ON public.workout_sessions
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = workout_sessions.user_id
        AND p.trainer_id = (select auth.uid())
        AND p.client_state <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );

-- 3f. public.workout_session_sets
DROP POLICY IF EXISTS "Clients can view own workout session sets" ON public.workout_session_sets;
CREATE POLICY "Clients can view own workout session sets"
  ON public.workout_session_sets
  FOR SELECT
  TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Clients can insert own workout session sets" ON public.workout_session_sets;
CREATE POLICY "Clients can insert own workout session sets"
  ON public.workout_session_sets
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.workout_sessions ws
      WHERE ws.id = workout_session_sets.session_id
        AND ws.user_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "Clients can update own workout session sets" ON public.workout_session_sets;
CREATE POLICY "Clients can update own workout session sets"
  ON public.workout_session_sets
  FOR UPDATE
  TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.workout_sessions ws
      WHERE ws.id = workout_session_sets.session_id
        AND ws.user_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "Clients can delete own workout session sets" ON public.workout_session_sets;
CREATE POLICY "Clients can delete own workout session sets"
  ON public.workout_session_sets
  FOR DELETE
  TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Trainers can view consented active client workout session sets" ON public.workout_session_sets;
CREATE POLICY "Trainers can view consented active client workout session sets"
  ON public.workout_session_sets
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = workout_session_sets.user_id
        AND p.trainer_id = (select auth.uid())
        AND p.client_state <> 'deactivated'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );


-- ------------------------------------------------------------------------------
-- 4. ATOMIC COACH CLONE RPC: public.clone_workout_programme_to_client
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.clone_workout_programme_to_client(
  p_template_id uuid,
  p_client_id uuid,
  p_deactivate_existing boolean DEFAULT true
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trainer_id uuid := auth.uid();
  v_trainer_role text;
  v_trainer_banned boolean;
  v_trainer_name text;
  v_template public.workout_programmes%ROWTYPE;
  v_client_ok boolean := false;
  v_new_programme_id uuid;
  v_day record;
  v_new_day_id uuid;
BEGIN
  IF v_trainer_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT role, COALESCE(is_banned, false), full_name
  INTO v_trainer_role, v_trainer_banned, v_trainer_name
  FROM public.profiles
  WHERE id = v_trainer_id;

  IF v_trainer_banned THEN
    RAISE EXCEPTION 'Account suspended';
  END IF;

  IF v_trainer_role <> 'trainer' THEN
    RAISE EXCEPTION 'Only trainers can assign programmes';
  END IF;

  SELECT *
  INTO v_template
  FROM public.workout_programmes
  WHERE id = p_template_id
    AND is_template = true
    AND trainer_id = v_trainer_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Programme template not found or not owned by trainer';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = p_client_id
      AND p.trainer_id = v_trainer_id
      AND COALESCE(p.client_state, 'active') <> 'deactivated'
      AND p.trainer_data_sharing_consented_at IS NOT NULL
  )
  INTO v_client_ok;

  IF NOT v_client_ok THEN
    RAISE EXCEPTION 'Client is not actively linked or has not consented to data sharing';
  END IF;

  IF COALESCE(p_deactivate_existing, true) THEN
    UPDATE public.workout_programmes
    SET is_active = false,
        updated_at = now()
    WHERE client_id = p_client_id
      AND trainer_id = v_trainer_id
      AND is_template = false
      AND is_active = true;
  END IF;

  INSERT INTO public.workout_programmes (
    is_template,
    trainer_id,
    client_id,
    source_template_id,
    title,
    description,
    days_per_week,
    is_active,
    notes
  )
  VALUES (
    false,
    v_trainer_id,
    p_client_id,
    v_template.id,
    v_template.title,
    v_template.description,
    v_template.days_per_week,
    true,
    v_template.notes
  )
  RETURNING id INTO v_new_programme_id;

  FOR v_day IN
    SELECT *
    FROM public.workout_programme_days
    WHERE programme_id = v_template.id
    ORDER BY sort_order ASC, day_index ASC
  LOOP
    INSERT INTO public.workout_programme_days (
      programme_id,
      day_index,
      title,
      target_weekday,
      sort_order,
      notes
    )
    VALUES (
      v_new_programme_id,
      v_day.day_index,
      v_day.title,
      v_day.target_weekday,
      v_day.sort_order,
      v_day.notes
    )
    RETURNING id INTO v_new_day_id;

    INSERT INTO public.workout_programme_exercises (
      programme_day_id,
      exercise_id,
      sort_order,
      superset_group,
      target_sets,
      rep_range_min,
      rep_range_max,
      target_rir,
      target_rpe,
      rest_seconds,
      coach_cue_override,
      notes
    )
    SELECT
      v_new_day_id,
      wpe.exercise_id,
      wpe.sort_order,
      wpe.superset_group,
      wpe.target_sets,
      wpe.rep_range_min,
      wpe.rep_range_max,
      wpe.target_rir,
      wpe.target_rpe,
      wpe.rest_seconds,
      wpe.coach_cue_override,
      wpe.notes
    FROM public.workout_programme_exercises wpe
    WHERE wpe.programme_day_id = v_day.id
    ORDER BY wpe.sort_order ASC;
  END LOOP;

  INSERT INTO public.notifications (
    user_id,
    type,
    title,
    message,
    deep_link,
    action_payload,
    is_read
  )
  VALUES (
    p_client_id,
    'coach_programme_assigned',
    'New Training Programme',
    COALESCE(NULLIF(trim(v_trainer_name), ''), 'Your coach') || ' assigned "' || v_template.title || '" to your Training tab.',
    '/(tabs)/training',
    jsonb_build_object(
      'route', '/(tabs)/training',
      'programme_id', v_new_programme_id
    ),
    false
  );

  RETURN v_new_programme_id;
END;
$$;

REVOKE ALL ON FUNCTION public.clone_workout_programme_to_client(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clone_workout_programme_to_client(uuid, uuid, boolean) TO authenticated;


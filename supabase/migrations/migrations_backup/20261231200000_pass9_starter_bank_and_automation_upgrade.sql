-- ==============================================================================
-- PASS 9: STARTER PROGRAMME BANK CARDIO SEEDS + COACH AUTOMATION UPGRADE
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & security-hardened.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Seed 4 Curated UK Cardio Exercises for Starter Programme Bank
-- ------------------------------------------------------------------------------
INSERT INTO public.exercises (
  is_system, owner_id, slug, name, movement_pattern, primary_muscle, secondary_muscles, equipment, coach_cue
)
VALUES
  (true, NULL, 'outdoor-easy-run', 'Easy Aerobic Run', 'conditioning', 'Cardio', ARRAY['Quads', 'Calves', 'Glutes'], 'cardio', 'Hold a relaxed, conversational pace (RPE 5-6) with light cadence and tall posture.'),
  (true, NULL, 'run-walk-intervals', 'Run / Walk Intervals', 'conditioning', 'Cardio', ARRAY['Quads', 'Calves'], 'cardio', 'Keep jog efforts controlled and use brisk walk recoveries to bring breathing back under control.'),
  (true, NULL, 'tempo-threshold-run', 'Tempo / Pace Run', 'conditioning', 'Cardio', ARRAY['Quads', 'Hamstrings', 'Calves'], 'cardio', 'Settle into a comfortably hard rhythm (RPE 7-8) you could sustain in short sentences.'),
  (true, NULL, 'elliptical-cross-trainer', 'Cross-Trainer (Elliptical)', 'conditioning', 'Full Body', ARRAY['Quads', 'Glutes', 'Shoulders'], 'cardio', 'Keep heels flat on the pedals with smooth resistance and upright posture.')
ON CONFLICT (slug) WHERE slug IS NOT NULL DO UPDATE SET
  name = EXCLUDED.name,
  movement_pattern = EXCLUDED.movement_pattern,
  primary_muscle = EXCLUDED.primary_muscle,
  secondary_muscles = EXCLUDED.secondary_muscles,
  equipment = EXCLUDED.equipment,
  coach_cue = EXCLUDED.coach_cue,
  is_archived = false,
  updated_at = now();

-- ------------------------------------------------------------------------------
-- 2. Table: public.coach_checkin_schedules (Coach Automation Suite Only)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coach_checkin_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  request_type text NOT NULL CHECK (request_type IN ('progress_photos', 'body_measurements')),
  cadence_weeks smallint NOT NULL DEFAULT 2 CHECK (cadence_weeks IN (1, 2, 4)),
  day_of_week smallint NOT NULL DEFAULT 7 CHECK (day_of_week BETWEEN 1 AND 7),
  measurement_sites text[] NOT NULL DEFAULT ARRAY['waist', 'chest', 'hips']::text[],
  note text CHECK (note IS NULL OR char_length(note) <= 280),
  is_active boolean NOT NULL DEFAULT false,
  next_due_date date NOT NULL,
  last_dispatched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coach_checkin_schedules_unique UNIQUE (trainer_id, client_id, request_type),
  CONSTRAINT coach_checkin_schedules_sites_check CHECK (
    request_type = 'progress_photos'
    OR (
      cardinality(measurement_sites) BETWEEN 1 AND 11
      AND measurement_sites <@ ARRAY[
        'neck','shoulders','chest','waist','hips',
        'left_arm','right_arm','left_thigh','right_thigh','left_calf','right_calf'
      ]::text[]
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_coach_checkin_schedules_due
  ON public.coach_checkin_schedules (is_active, next_due_date)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_coach_checkin_schedules_trainer_client
  ON public.coach_checkin_schedules (trainer_id, client_id);

CREATE OR REPLACE FUNCTION public.touch_coach_checkin_schedules_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_touch_coach_checkin_schedules_updated_at ON public.coach_checkin_schedules;
CREATE TRIGGER trg_touch_coach_checkin_schedules_updated_at
  BEFORE UPDATE ON public.coach_checkin_schedules
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_coach_checkin_schedules_updated_at();

ALTER TABLE public.coach_checkin_schedules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers view own checkin schedules" ON public.coach_checkin_schedules;
CREATE POLICY "Trainers view own checkin schedules"
  ON public.coach_checkin_schedules FOR SELECT
  TO authenticated
  USING (trainer_id = (select auth.uid()));

DROP POLICY IF EXISTS "Trainers insert own checkin schedules" ON public.coach_checkin_schedules;
CREATE POLICY "Trainers insert own checkin schedules"
  ON public.coach_checkin_schedules FOR INSERT
  TO authenticated
  WITH CHECK (
    trainer_id = (select auth.uid())
    AND public.trainer_has_coach_automation((select auth.uid()))
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = coach_checkin_schedules.client_id
        AND p.trainer_id = (select auth.uid())
        AND p.client_state = 'active'
        AND p.is_banned = false
        AND p.account_status = 'active'
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );

DROP POLICY IF EXISTS "Trainers update own checkin schedules" ON public.coach_checkin_schedules;
CREATE POLICY "Trainers update own checkin schedules"
  ON public.coach_checkin_schedules FOR UPDATE
  TO authenticated
  USING (trainer_id = (select auth.uid()))
  WITH CHECK (
    trainer_id = (select auth.uid())
    AND (
      is_active = false
      OR (
        public.trainer_has_coach_automation((select auth.uid()))
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = coach_checkin_schedules.client_id
            AND p.trainer_id = (select auth.uid())
            AND p.client_state = 'active'
            AND p.is_banned = false
            AND p.account_status = 'active'
            AND p.trainer_data_sharing_consented_at IS NOT NULL
        )
      )
    )
  );

DROP POLICY IF EXISTS "Trainers delete own checkin schedules" ON public.coach_checkin_schedules;
CREATE POLICY "Trainers delete own checkin schedules"
  ON public.coach_checkin_schedules FOR DELETE
  TO authenticated
  USING (trainer_id = (select auth.uid()));

-- ------------------------------------------------------------------------------
-- 3. Widen trainer_automation_logs.channel CHECK for Bulk & Recurring Check-Ins
-- ------------------------------------------------------------------------------
ALTER TABLE public.trainer_automation_logs
  DROP CONSTRAINT IF EXISTS trainer_automation_logs_channel_check;

ALTER TABLE public.trainer_automation_logs
  ADD CONSTRAINT trainer_automation_logs_channel_check
  CHECK (channel IN ('auto_nudge', 'manual_nudge', 'bulk_nudge', 'digest_email', 'recurring_checkin'));

-- ------------------------------------------------------------------------------
-- 4. Temporary QA Promo Dispatch Unlock (TD-042)
-- ------------------------------------------------------------------------------
DELETE FROM public.api_rate_limits
WHERE endpoint ILIKE '%promo%';


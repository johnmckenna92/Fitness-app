-- ==============================================================================
-- NEON 4: PLAY BILLING, LOCAL-FIRST HEALTH SUMMARIES, COACH PROFILE RLS & WEIGHT BACKFILL
-- Manual execution only in Supabase SQL Editor. Idempotent & safe to re-run.
-- ==============================================================================

-- 1. PROFILES: PLAY BILLING METADATA & OPT-IN HEALTH CONSENT COLUMNS
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS billing_provider text DEFAULT 'stripe',
  ADD COLUMN IF NOT EXISTS play_product_id text,
  ADD COLUMN IF NOT EXISTS play_order_id text,
  ADD COLUMN IF NOT EXISTS subscription_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS enhanced_coach_context_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS enhanced_coach_context_consented_at timestamptz,
  ADD COLUMN IF NOT EXISTS share_activity_with_coach boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS share_activity_with_coach_consented_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_billing_provider_check'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_billing_provider_check
      CHECK (billing_provider IS NULL OR billing_provider = ANY (ARRAY['stripe'::text, 'google_play'::text, 'apple_iap'::text, 'coach'::text]));
  END IF;
END $$;

-- 2. PLAY BILLING EVENTS (SERVICE_ROLE ONLY — TOKEN HYGIENE & REPLAY GUARD)
CREATE TABLE IF NOT EXISTS public.play_billing_events (
  event_key text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  product_id text NOT NULL,
  purchase_token_hash text NOT NULL UNIQUE,
  purchase_token text,
  order_id text,
  purchase_state text NOT NULL,
  raw_status jsonb NOT NULL DEFAULT '{}'::jsonb,
  processed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_play_billing_events_user_id
  ON public.play_billing_events (user_id, processed_at DESC);

ALTER TABLE public.play_billing_events ENABLE ROW LEVEL SECURITY;

-- 3. EXTEND PRIVILEGED PROFILE COLUMN GUARD TRIGGER
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_db_role text := COALESCE(current_setting('role', true), '');
  v_bypass  text := COALESCE(current_setting('app.bypass_profile_guard', true), '');
BEGIN
  IF v_db_role IN ('service_role', 'postgres', 'supabase_admin') OR v_bypass = 'true' THEN
    RETURN NEW;
  END IF;

  IF NEW.is_super_admin IS DISTINCT FROM OLD.is_super_admin
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.subscription_tier IS DISTINCT FROM OLD.subscription_tier
     OR NEW.subscription_status IS DISTINCT FROM OLD.subscription_status
     OR NEW.is_pro IS DISTINCT FROM OLD.is_pro
     OR NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id
     OR NEW.stripe_subscription_id IS DISTINCT FROM OLD.stripe_subscription_id
     OR NEW.billing_provider IS DISTINCT FROM OLD.billing_provider
     OR NEW.play_product_id IS DISTINCT FROM OLD.play_product_id
     OR NEW.play_order_id IS DISTINCT FROM OLD.play_order_id
     OR NEW.subscription_expires_at IS DISTINCT FROM OLD.subscription_expires_at
     OR NEW.trial_tier IS DISTINCT FROM OLD.trial_tier
     OR NEW.trial_ends_at IS DISTINCT FROM OLD.trial_ends_at
     OR NEW.is_banned IS DISTINCT FROM OLD.is_banned
     OR NEW.banned_reason IS DISTINCT FROM OLD.banned_reason
     OR NEW.beta_tester IS DISTINCT FROM OLD.beta_tester
     OR NEW.trainer_id IS DISTINCT FROM OLD.trainer_id
  THEN
    RAISE EXCEPTION 'Permission denied: privileged profile columns cannot be modified by client.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_privileged_columns();

-- 4. OPT-IN DAILY ACTIVITY SUMMARIES (STRICT CLIENT + CONSENTED TRAINER RLS)
CREATE TABLE IF NOT EXISTS public.daily_activity_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  summary_date date NOT NULL,
  steps_total integer NOT NULL DEFAULT 0 CHECK (steps_total >= 0),
  active_calories_kcal integer NOT NULL DEFAULT 0 CHECK (active_calories_kcal >= 0),
  total_calories_kcal integer CHECK (total_calories_kcal IS NULL OR total_calories_kcal >= 0),
  workout_count integer NOT NULL DEFAULT 0 CHECK (workout_count >= 0),
  workout_minutes integer NOT NULL DEFAULT 0 CHECK (workout_minutes >= 0),
  workout_types text[] NOT NULL DEFAULT '{}'::text[],
  avg_heart_rate_bpm smallint CHECK (avg_heart_rate_bpm IS NULL OR (avg_heart_rate_bpm BETWEEN 30 AND 240)),
  max_heart_rate_bpm smallint CHECK (max_heart_rate_bpm IS NULL OR (max_heart_rate_bpm BETWEEN 30 AND 240)),
  resting_heart_rate_bpm smallint CHECK (resting_heart_rate_bpm IS NULL OR (resting_heart_rate_bpm BETWEEN 30 AND 180)),
  sleep_duration_minutes integer CHECK (sleep_duration_minutes IS NULL OR (sleep_duration_minutes BETWEEN 0 AND 1440)),
  source_summary text,
  synced_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT daily_activity_summaries_user_date_unique UNIQUE (user_id, summary_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_activity_summaries_user_date
  ON public.daily_activity_summaries (user_id, summary_date DESC);

ALTER TABLE public.daily_activity_summaries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own daily activity summaries" ON public.daily_activity_summaries;
CREATE POLICY "Users can manage own daily activity summaries"
  ON public.daily_activity_summaries
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Active linked trainers can view consented activity summaries" ON public.daily_activity_summaries;
CREATE POLICY "Active linked trainers can view consented activity summaries"
  ON public.daily_activity_summaries
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = daily_activity_summaries.user_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
        AND p.share_activity_with_coach = true
        AND p.trainer_data_sharing_consented_at IS NOT NULL
    )
  );

-- 5. NON-RECURSIVE LINKED COACH PROFILE READ HELPER & POLICY
CREATE OR REPLACE FUNCTION public.get_my_active_trainer_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.trainer_id
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.trainer_id IS NOT NULL
    AND COALESCE(p.client_state, 'active') <> 'deactivated'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_my_active_trainer_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_active_trainer_id() TO authenticated;

DROP POLICY IF EXISTS "Clients can view assigned active trainer profile" ON public.profiles;
CREATE POLICY "Clients can view assigned active trainer profile"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = public.get_my_active_trainer_id());

-- 6. BODY WEIGHT 2-LOG GRAPH BACKFILL (SEED ONBOARDING WEIGHT FOR EXISTING USERS)
INSERT INTO public.weight_logs (user_id, weight_kg, logged_at)
SELECT
  p.id,
  p.weight,
  LEAST(COALESCE(p.updated_at, now()), now() - interval '1 day')
FROM public.profiles p
WHERE p.weight IS NOT NULL
  AND p.weight > 0
  AND p.weight < 500
  AND NOT EXISTS (
    SELECT 1 FROM public.weight_logs wl WHERE wl.user_id = p.id
  );
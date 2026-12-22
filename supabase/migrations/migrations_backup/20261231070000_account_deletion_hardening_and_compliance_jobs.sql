-- ==============================================================================
-- 20261231070000_account_deletion_hardening_and_compliance_jobs.sql
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Extend public.guard_profile_privileged_columns() for supabase_auth_admin
--    Allows auth.admin.deleteUser() cascades (e.g. trainer_id ON DELETE SET NULL)
--    while preserving all Pass C1 and Priority 2 guards verbatim.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_db_role text := COALESCE(current_setting('role', true), '');
  v_bypass  text := COALESCE(current_setting('app.bypass_profile_guard', true), '');
  v_caller  uuid := auth.uid();
BEGIN
  IF v_db_role IN ('service_role', 'postgres', 'supabase_admin', 'supabase_auth_admin') OR v_bypass = 'true' THEN
    RETURN NEW;
  END IF;

  -- Globally immutable privileged columns for any non-service-role caller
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
     OR NEW.account_number IS DISTINCT FROM OLD.account_number
  THEN
    RAISE EXCEPTION 'Permission denied: privileged profile columns cannot be modified by client.'
      USING ERRCODE = '42501';
  END IF;

  -- Self-update protections (deletion & coach-unlinking must route via SECURITY DEFINER RPCs)
  IF v_caller = OLD.id THEN
    IF NEW.client_state IS DISTINCT FROM OLD.client_state
       OR NEW.account_status IS DISTINCT FROM OLD.account_status
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
    THEN
      RAISE EXCEPTION 'Permission denied: account state columns cannot be modified directly.'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.trainer_id IS NOT NULL
       AND COALESCE(OLD.client_state, 'active') <> 'deactivated'
       AND (
         NEW.self_managed_macros IS DISTINCT FROM OLD.self_managed_macros
         OR NEW.allow_flex_reserve IS DISTINCT FROM OLD.allow_flex_reserve
       )
    THEN
      RAISE EXCEPTION 'Permission denied: coach-governed macro mode cannot be modified by client.'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.trainer_id IS NOT NULL
       AND COALESCE(OLD.client_state, 'active') <> 'deactivated'
       AND NOT COALESCE(OLD.self_managed_macros, false)
       AND NOT COALESCE(OLD.allow_flex_reserve, false)
       AND (
         NEW.flex_reserve_enabled IS DISTINCT FROM OLD.flex_reserve_enabled
         OR NEW.flex_reserve_daily_kcal IS DISTINCT FROM OLD.flex_reserve_daily_kcal
         OR NEW.flex_reserve_day IS DISTINCT FROM OLD.flex_reserve_day
       )
    THEN
      RAISE EXCEPTION 'Permission denied: weekly flex reserve is managed by your coach.'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    -- Trainer updating an assigned client: block tampering with client GDPR consent or deletion fields
    IF NEW.trainer_data_sharing_consented_at IS DISTINCT FROM OLD.trainer_data_sharing_consented_at
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
       OR NEW.account_status IS DISTINCT FROM OLD.account_status
       OR NEW.enhanced_coach_context_enabled IS DISTINCT FROM OLD.enhanced_coach_context_enabled
       OR NEW.enhanced_coach_context_consented_at IS DISTINCT FROM OLD.enhanced_coach_context_consented_at
       OR NEW.share_activity_with_coach IS DISTINCT FROM OLD.share_activity_with_coach
       OR NEW.share_activity_with_coach_consented_at IS DISTINCT FROM OLD.share_activity_with_coach_consented_at
    THEN
      RAISE EXCEPTION 'Permission denied: trainers cannot modify client consent or deletion columns.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_privileged_columns();



-- ------------------------------------------------------------------------------
-- 2. Harden public.exercises deletion cascades (zero trigger-order race)
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'exercises'
      AND c.contype = 'f'
      AND array_length(c.conkey, 1) = 1
      AND a.attname = 'owner_id'
  LOOP
    EXECUTE format('ALTER TABLE public.exercises DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END
$$;

ALTER TABLE public.exercises
  DROP CONSTRAINT IF EXISTS exercises_owner_id_fkey;

ALTER TABLE public.exercises
  ADD CONSTRAINT exercises_owner_id_fkey
  FOREIGN KEY (owner_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.exercises
  DROP CONSTRAINT IF EXISTS exercises_system_owner_valid;

ALTER TABLE public.exercises
  ADD CONSTRAINT exercises_system_owner_valid CHECK (
    (is_system = true AND owner_id IS NULL)
    OR (is_system = false AND (owner_id IS NOT NULL OR is_archived = true))
  );

CREATE OR REPLACE FUNCTION public.archive_exercises_before_profile_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.exercises
  SET
    is_archived = true,
    updated_at = now()
  WHERE owner_id = OLD.id
    AND is_system = false;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_archive_exercises_before_profile_delete ON public.profiles;
CREATE TRIGGER trg_archive_exercises_before_profile_delete
  BEFORE DELETE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.archive_exercises_before_profile_delete();

CREATE OR REPLACE FUNCTION public.cleanup_orphaned_custom_exercises()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer := 0;
BEGIN
  DELETE FROM public.exercises e
  WHERE e.is_system = false
    AND e.owner_id IS NULL
    AND e.is_archived = true
    AND NOT EXISTS (
      SELECT 1
      FROM public.workout_programme_exercises wpe
      WHERE wpe.exercise_id = e.id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.workout_session_sets wss
      WHERE wss.exercise_id = e.id
         OR wss.planned_exercise_id = e.id
    );

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_orphaned_custom_exercises() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_orphaned_custom_exercises() TO service_role;


-- ------------------------------------------------------------------------------
-- 3. Drop unused legacy rate_limits table (superseded by public.api_rate_limits)
-- ------------------------------------------------------------------------------
DROP TABLE IF EXISTS public.rate_limits;


-- ------------------------------------------------------------------------------
-- 4. public.compliance_job_failures (Zero PII, Super-Admin SELECT-only RLS)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.compliance_job_failures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type text NOT NULL CHECK (job_type IN ('account_purge')),
  target_user_id uuid,
  status text NOT NULL DEFAULT 'failed' CHECK (status IN ('failed', 'warning_only', 'resolved')),
  failed_step text NOT NULL,
  sanitised_error text NOT NULL CHECK (char_length(sanitised_error) <= 500),
  attempt_count integer NOT NULL DEFAULT 1 CHECK (attempt_count >= 1),
  first_failed_at timestamptz NOT NULL DEFAULT now(),
  last_attempted_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_compliance_job_failures_active_unique
  ON public.compliance_job_failures (job_type, target_user_id)
  WHERE status = 'failed' AND target_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_compliance_job_failures_status_attempted
  ON public.compliance_job_failures (status, last_attempted_at DESC);

ALTER TABLE public.compliance_job_failures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Super admins can view compliance job failures" ON public.compliance_job_failures;
CREATE POLICY "Super admins can view compliance job failures"
  ON public.compliance_job_failures
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND p.is_super_admin = true
        AND p.is_banned = false
    )
  );


-- ==============================================================================
-- 5. MANUAL VAULT + pg_cron SETUP (RUN MANUALLY AFTER REVIEWING PLACEHOLDERS)
--    Replace <YOUR_SUPABASE_URL> (e.g. https://xxxx.supabase.co) and
--    <YOUR_CRON_SECRET> (matching the CRON_SECRET Edge Function secret) below,
--    then run in the Supabase SQL Editor.
-- ==============================================================================
--
-- -- 5a. Enable pg_cron and pg_net extensions
-- CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
-- CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
--
-- -- 5b. Store project URL and CRON_SECRET in Supabase Vault
-- SELECT vault.create_secret('<YOUR_SUPABASE_URL>', 'project_url');
-- SELECT vault.create_secret('<YOUR_CRON_SECRET>', 'cron_secret');
--
-- -- 5c. Schedule daily account deletion purge at 03:00 UTC
-- SELECT cron.schedule(
--   'purge-scheduled-accounts-daily',
--   '0 3 * * *',
--   $$
--   SELECT net.http_post(
--     url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url') || '/functions/v1/purge-scheduled-accounts',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')
--     ),
--     body := '{}'::jsonb
--   );
--   $$
-- );
--
-- -- 5d. Schedule weekly cron.job_run_details trimming (retain 30 days) at 04:00 UTC Sunday
-- SELECT cron.schedule(
--   'trim-cron-job-run-details',
--   '0 4 * * 0',
--   $$
--   DELETE FROM cron.job_run_details
--   WHERE end_time < now() - interval '30 days';
--   $$
-- );


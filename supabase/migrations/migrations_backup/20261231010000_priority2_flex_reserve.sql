-- ==============================================================================
-- PRIORITY 2: WEEKLY FLEX RESERVE & COACH FLEX GOVERNANCE
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Add Weekly Flex Reserve columns to public.profiles
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS flex_reserve_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS flex_reserve_daily_kcal integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS flex_reserve_day text NOT NULL DEFAULT 'sat',
  ADD COLUMN IF NOT EXISTS allow_flex_reserve boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_flex_reserve_daily_kcal_check'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_flex_reserve_daily_kcal_check
      CHECK (flex_reserve_daily_kcal IN (0, 50, 100, 150));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_flex_reserve_day_check'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_flex_reserve_day_check
      CHECK (flex_reserve_day IN ('sat', 'sun'));
  END IF;
END
$$;


-- ------------------------------------------------------------------------------
-- 2. Extend public.guard_profile_privileged_columns()
--    Preserves all existing privileged, lifecycle, and GDPR guards verbatim,
--    and adds coach governance protection for allow_flex_reserve & flex_reserve_*.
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
  IF v_db_role IN ('service_role', 'postgres', 'supabase_admin') OR v_bypass = 'true' THEN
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

-- ==============================================================================
-- PASS C1: P0/P1 SECURITY HARDENING, RLS LOCKDOWN & 3-DAY ACCOUNT DELETION
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Harden public.guard_profile_privileged_columns() & profiles UPDATE RLS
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
       AND NEW.self_managed_macros IS DISTINCT FROM OLD.self_managed_macros
    THEN
      RAISE EXCEPTION 'Permission denied: coach-governed macro mode cannot be modified by client.'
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

DROP POLICY IF EXISTS "Users can update own profile or assigned clients" ON public.profiles;
CREATE POLICY "Users can update own profile or assigned clients"
  ON public.profiles FOR UPDATE TO authenticated
  USING (
    auth.uid() = id
    OR (trainer_id = auth.uid() AND COALESCE(client_state, 'active') <> 'deactivated')
  )
  WITH CHECK (
    auth.uid() = id
    OR trainer_id = auth.uid()
  );

-- Safe self-unlink RPC for clients (since client_state self-updates are blocked by trigger)
CREATE OR REPLACE FUNCTION public.unlink_from_coach()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  UPDATE public.profiles
  SET
    client_state = 'deactivated',
    updated_at = now()
  WHERE id = v_uid
    AND trainer_id IS NOT NULL
    AND COALESCE(client_state, 'active') <> 'deactivated';

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.unlink_from_coach() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unlink_from_coach() TO authenticated;

-- ------------------------------------------------------------------------------
-- 2. RPC Permission Lock-Down
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.increment_rate_limit(
    p_user_id UUID,
    p_endpoint TEXT,
    p_limit INTEGER,
    p_window_seconds INTEGER
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_db_role TEXT := COALESCE(current_setting('role', true), '');
    v_now TIMESTAMPTZ := clock_timestamp();
    v_count INTEGER;
    v_window_start TIMESTAMPTZ;
BEGIN
    IF v_db_role NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
        RAISE EXCEPTION 'Forbidden: rate limit RPC requires service_role.'
            USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.api_rate_limits (user_id, endpoint, request_count, window_start)
    VALUES (p_user_id, p_endpoint, 0, v_now)
    ON CONFLICT (user_id, endpoint) DO NOTHING;

    SELECT request_count, window_start
    INTO v_count, v_window_start
    FROM public.api_rate_limits
    WHERE user_id = p_user_id AND endpoint = p_endpoint
    FOR UPDATE;

    IF v_now >= v_window_start + (p_window_seconds || ' seconds')::INTERVAL THEN
        UPDATE public.api_rate_limits
        SET request_count = 1,
            window_start = v_now
        WHERE user_id = p_user_id AND endpoint = p_endpoint;

        RETURN 1 <= p_limit;
    ELSIF v_count < p_limit THEN
        UPDATE public.api_rate_limits
        SET request_count = request_count + 1
        WHERE user_id = p_user_id AND endpoint = p_endpoint;

        RETURN TRUE;
    ELSE
        RETURN FALSE;
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_rate_limit(UUID, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_rate_limit(UUID, TEXT, INTEGER, INTEGER) TO service_role;

DO $$
BEGIN
  IF to_regprocedure('public.trigger_daily_swipe_reminders()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.trigger_daily_swipe_reminders() FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.trigger_daily_swipe_reminders() TO postgres, service_role';
  END IF;

  IF to_regprocedure('public.mark_notification_as_read(uuid)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.mark_notification_as_read(uuid) FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.mark_notification_as_read(uuid) TO authenticated';
  END IF;

  IF to_regprocedure('public.record_swipe(bigint, text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.record_swipe(bigint, text) FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.record_swipe(bigint, text) TO authenticated';
  END IF;

  IF to_regprocedure('public.get_recipe_recommendations(int)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.get_recipe_recommendations(int) FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_recipe_recommendations(int) TO authenticated';
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 3. Standardised 3-Day Account Deletion RPCs
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.schedule_account_deletion()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_super_admin boolean := false;
  v_scheduled_at timestamptz := now() + interval '3 days';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(is_super_admin, false)
  INTO v_is_super_admin
  FROM public.profiles
  WHERE id = v_uid;

  IF v_is_super_admin THEN
    RAISE EXCEPTION 'Super-admin accounts cannot be self-deleted.' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  UPDATE public.profiles
  SET
    account_status = 'pending_deletion',
    deleted_at = v_scheduled_at,
    updated_at = now()
  WHERE id = v_uid;

  RETURN v_scheduled_at;
END;
$$;

REVOKE ALL ON FUNCTION public.schedule_account_deletion() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_account_deletion() TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_account_deletion()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  UPDATE public.profiles
  SET
    account_status = 'active',
    deleted_at = NULL,
    updated_at = now()
  WHERE id = v_uid
    AND account_status = 'pending_deletion'
    AND deleted_at > now();

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_account_deletion() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_account_deletion() TO authenticated;

-- Ensure all foreign keys referencing public.profiles(id) or auth.users(id) support clean user deletion
DO $$
DECLARE
  v_con record;
  v_rules jsonb := '[
    {"table": "profiles", "col": "id", "action": "CASCADE"},
    {"table": "profiles", "col": "trainer_id", "action": "SET NULL"},
    {"table": "user_preferences", "col": "user_id", "action": "CASCADE"},
    {"table": "daily_logs", "col": "user_id", "action": "CASCADE"},
    {"table": "shopping_list_history", "col": "user_id", "action": "CASCADE"},
    {"table": "chat_sessions", "col": "user_id", "action": "CASCADE"},
    {"table": "chat_messages", "col": "session_id", "action": "CASCADE"},
    {"table": "chat_messages", "col": "user_id", "action": "CASCADE"},
    {"table": "trainer_licenses", "col": "trainer_id", "action": "CASCADE"},
    {"table": "trainer_ui_configs", "col": "trainer_id", "action": "CASCADE"},
    {"table": "client_health_metrics", "col": "user_id", "action": "CASCADE"},
    {"table": "trainer_invites", "col": "trainer_id", "action": "CASCADE"},
    {"table": "trainer_invites", "col": "used_by_id", "action": "SET NULL"},
    {"table": "client_achievements", "col": "user_id", "action": "CASCADE"},
    {"table": "ai_roster_summaries", "col": "trainer_id", "action": "CASCADE"},
    {"table": "ideas_hub", "col": "user_id", "action": "CASCADE"},
    {"table": "ideas_hub", "col": "dedup_group_id", "action": "SET NULL"},
    {"table": "ideas_hub_votes", "col": "idea_id", "action": "CASCADE"},
    {"table": "ideas_hub_votes", "col": "user_id", "action": "CASCADE"},
    {"table": "support_tickets", "col": "user_id", "action": "CASCADE"},
    {"table": "notifications", "col": "user_id", "action": "CASCADE"},
    {"table": "admin_audit_logs", "col": "admin_id", "action": "SET NULL"}
  ]'::jsonb;
  v_item jsonb;
  v_target_table text;
  v_target_col text;
  v_action text;
  v_desired_code char(1);
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'admin_audit_logs' AND column_name = 'admin_id' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.admin_audit_logs ALTER COLUMN admin_id DROP NOT NULL;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_rules)
  LOOP
    v_target_table := v_item->>'table';
    v_target_col := v_item->>'col';
    v_action := v_item->>'action';
    v_desired_code := CASE WHEN v_action = 'CASCADE' THEN 'c' ELSE 'n' END;

    FOR v_con IN
      SELECT
        c.conname,
        pg_get_constraintdef(c.oid) AS condef,
        c.confdeltype
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
      WHERE n.nspname = 'public'
        AND t.relname = v_target_table
        AND c.contype = 'f'
        AND array_length(c.conkey, 1) = 1
        AND a.attname = v_target_col
        AND c.confdeltype <> v_desired_code
    LOOP
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', v_target_table, v_con.conname);
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE %s',
        v_target_table,
        v_con.conname,
        regexp_replace(v_con.condef, '\s+ON DELETE\s+(NO ACTION|RESTRICT|CASCADE|SET NULL|SET DEFAULT)', '', 'gi'),
        v_action
      );
    END LOOP;
  END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 4. Database Hygiene & Privacy Lockdowns
-- ------------------------------------------------------------------------------
ALTER TABLE public.ideas_hub ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Authenticated users can view ideas" ON public.ideas_hub;
DROP POLICY IF EXISTS "Users can update their own ideas" ON public.ideas_hub;

CREATE POLICY "Authenticated users can view own or curated ideas"
  ON public.ideas_hub FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR status IN ('planned', 'in_progress', 'completed')
  );

DROP POLICY IF EXISTS "Trainers can view their clients' support tickets" ON public.support_tickets;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  v_role := CASE
    WHEN NEW.raw_user_meta_data->>'role' IN ('client', 'trainer') THEN NEW.raw_user_meta_data->>'role'
    ELSE 'client'
  END;

  INSERT INTO public.profiles (
    id, full_name, target_calories, target_protein, target_carbs, target_fats,
    meals_per_day, subscription_status, subscription_tier, is_pro, goals, role
  )
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE((NEW.raw_user_meta_data->>'target_calories')::integer, 2200),
    COALESCE((NEW.raw_user_meta_data->>'target_protein')::integer, 140),
    COALESCE((NEW.raw_user_meta_data->>'target_carbs')::integer, 200),
    COALESCE((NEW.raw_user_meta_data->>'target_fats')::integer, 65),
    COALESCE((NEW.raw_user_meta_data->>'meals_per_day')::integer, 4),
    'free', 'free', false,
    CASE
      WHEN NEW.raw_user_meta_data->'goals' IS NOT NULL
        AND jsonb_typeof(NEW.raw_user_meta_data->'goals') = 'array'
        AND jsonb_array_length(NEW.raw_user_meta_data->'goals') > 0
      THEN ARRAY(SELECT jsonb_array_elements_text(NEW.raw_user_meta_data->'goals'))
      ELSE ARRAY[]::text[]
    END,
    v_role
  );
  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. Daily pg_cron Template for purge-scheduled-accounts (CONFIGURE SECRETS BEFORE ENABLING)
-- ------------------------------------------------------------------------------
-- Run manually once SUPABASE_URL and CRON_SECRET are stored in Supabase Vault / settings:
--
-- SELECT cron.schedule(
--   'purge-scheduled-accounts-daily',
--   '15 3 * * *',
--   $$
--   SELECT net.http_post(
--     url := '<YOUR_SUPABASE_URL>/functions/v1/purge-scheduled-accounts',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-cron-secret', '<YOUR_CRON_SECRET>'
--     ),
--     body := '{}'::jsonb
--   );
--   $$
-- );




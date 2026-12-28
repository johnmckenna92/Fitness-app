-- ==============================================================================
-- PASS 10: SECURITY HARDENING (SEC-06, SEC-07, SEC-08, STORAGE BUCKET)
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. SEC-06: Client Support Ticket Privacy (Drop trainer SELECT policy)
--    Support tickets remain strictly private to the ticket owner + super-admin.
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Trainers can view their clients' support tickets" ON public.support_tickets;

-- ------------------------------------------------------------------------------
-- 2. SEC-07: Block Trainer Direct UPDATE on profiles.client_state
--    All coach-client state transitions must route through
--    trainer_set_client_state() or unlink_from_coach().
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
    -- Trainer updating an assigned client: block direct client_state mutations
    -- and tampering with client GDPR/PECR consent or deletion fields
    IF NEW.client_state IS DISTINCT FROM OLD.client_state
       OR NEW.trainer_data_sharing_consented_at IS DISTINCT FROM OLD.trainer_data_sharing_consented_at
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
       OR NEW.account_status IS DISTINCT FROM OLD.account_status
       OR NEW.enhanced_coach_context_enabled IS DISTINCT FROM OLD.enhanced_coach_context_enabled
       OR NEW.enhanced_coach_context_consented_at IS DISTINCT FROM OLD.enhanced_coach_context_consented_at
       OR NEW.share_activity_with_coach IS DISTINCT FROM OLD.share_activity_with_coach
       OR NEW.share_activity_with_coach_consented_at IS DISTINCT FROM OLD.share_activity_with_coach_consented_at
       OR NEW.marketing_email_opt_in IS DISTINCT FROM OLD.marketing_email_opt_in
       OR NEW.marketing_email_updated_at IS DISTINCT FROM OLD.marketing_email_updated_at
       OR NEW.marketing_push_opt_in IS DISTINCT FROM OLD.marketing_push_opt_in
       OR NEW.marketing_push_updated_at IS DISTINCT FROM OLD.marketing_push_updated_at
       OR NEW.marketing_consent_source IS DISTINCT FROM OLD.marketing_consent_source
    THEN
      RAISE EXCEPTION 'Permission denied: trainers cannot modify client state, consent, or deletion columns.'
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
-- 3. SEC-08: Harden consume_trainer_invite()
--    Enforce role = 'client', is_super_admin = false, account_status = 'active',
--    is_banned = false, and block overwriting an active different-coach link.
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

-- ------------------------------------------------------------------------------
-- 4. Storage Bucket Hardening: pt-plans (private, 10 MB cap, explicit MIME types)
-- ------------------------------------------------------------------------------
UPDATE storage.buckets
SET
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
WHERE id = 'pt-plans';

-- ==============================================================================
-- PASS D1: COACH LIFECYCLE RPC, ARCHIVED CLIENT MINIMISATION & PUSH TOKEN ISOLATION
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Safe Coach Lifecycle RPC: public.trainer_set_client_state
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trainer_set_client_state(
  p_client_id uuid,
  p_new_state text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_caller_banned boolean := false;
  v_client RECORD;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(is_banned, false)
  INTO v_caller_banned
  FROM public.profiles
  WHERE id = v_caller_id;

  IF v_caller_banned THEN
    RAISE EXCEPTION 'Account access is restricted.' USING ERRCODE = '42501';
  END IF;

  IF p_client_id IS NULL OR p_client_id = v_caller_id THEN
    RAISE EXCEPTION 'Invalid client target.' USING ERRCODE = '22023';
  END IF;

  IF p_new_state IS NULL OR p_new_state NOT IN ('active', 'frozen', 'deactivated') THEN
    RAISE EXCEPTION 'Invalid client state. Must be active, frozen, or deactivated.'
      USING ERRCODE = '22023';
  END IF;

  SELECT id, trainer_id, COALESCE(client_state, 'active') AS client_state
  INTO v_client
  FROM public.profiles
  WHERE id = p_client_id
    AND trainer_id = v_caller_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client not found on your roster.' USING ERRCODE = '42501';
  END IF;

  IF v_client.client_state = 'deactivated' THEN
    RAISE EXCEPTION 'Unlinked clients must accept a new invite code to re-link.'
      USING ERRCODE = '42501';
  END IF;

  IF v_client.client_state = p_new_state THEN
    RETURN jsonb_build_object(
      'success', true,
      'client_id', p_client_id,
      'client_state', p_new_state
    );
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  IF p_new_state = 'deactivated' THEN
    UPDATE public.profiles
    SET
      client_state = 'deactivated',
      share_activity_with_coach = false,
      share_activity_with_coach_consented_at = NULL,
      updated_at = now()
    WHERE id = p_client_id
      AND trainer_id = v_caller_id;
  ELSE
    UPDATE public.profiles
    SET
      client_state = p_new_state,
      updated_at = now()
    WHERE id = p_client_id
      AND trainer_id = v_caller_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'client_id', p_client_id,
    'client_state', p_new_state
  );
END;
$$;

REVOKE ALL ON FUNCTION public.trainer_set_client_state(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trainer_set_client_state(uuid, text) TO authenticated;

-- ------------------------------------------------------------------------------
-- 2. Update public.unlink_from_coach() to also revoke activity-sharing consent
-- ------------------------------------------------------------------------------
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
    share_activity_with_coach = false,
    share_activity_with_coach_consented_at = NULL,
    updated_at = now()
  WHERE id = v_uid
    AND trainer_id IS NOT NULL
    AND COALESCE(client_state, 'active') <> 'deactivated';

  RETURN FOUND;
END;
$$;


-- ------------------------------------------------------------------------------
-- 3. Profiles RLS Hygiene & UK GDPR Minimised Archived Clients RPC
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_pol record;
BEGIN
  FOR v_pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'profiles'
      AND cmd = 'UPDATE'
      AND policyname <> 'Users can update own profile or assigned clients'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.profiles', v_pol.policyname);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "Users can read own profile or assigned clients" ON public.profiles;
CREATE POLICY "Users can read own profile or assigned clients"
  ON public.profiles FOR SELECT TO authenticated
  USING (
    auth.uid() = id
    OR (trainer_id = auth.uid() AND COALESCE(client_state, 'active') <> 'deactivated')
  );

CREATE OR REPLACE FUNCTION public.get_trainer_archived_clients()
RETURNS TABLE (
  id uuid,
  full_name text,
  account_number text,
  client_state text,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_caller_banned boolean := false;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(p.is_banned, false)
  INTO v_caller_banned
  FROM public.profiles p
  WHERE p.id = v_caller_id;

  IF v_caller_banned THEN
    RAISE EXCEPTION 'Account access is restricted.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.full_name,
    p.account_number,
    p.client_state,
    p.updated_at
  FROM public.profiles p
  WHERE p.trainer_id = v_caller_id
    AND p.client_state = 'deactivated'
  ORDER BY p.updated_at DESC NULLS LAST, p.full_name ASC NULLS LAST;
END;
$$;

REVOKE ALL ON FUNCTION public.get_trainer_archived_clients() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trainer_archived_clients() TO authenticated;

-- ------------------------------------------------------------------------------
-- 4. Exclusive Single-Owner Device Push Token Isolation
-- ------------------------------------------------------------------------------
ALTER TABLE public.push_tokens
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.claim_device_push_token(
  p_token text,
  p_platform text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_banned boolean := false;
  v_clean_token text := TRIM(COALESCE(p_token, ''));
  v_clean_platform text := NULLIF(TRIM(COALESCE(p_platform, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(is_banned, false)
  INTO v_banned
  FROM public.profiles
  WHERE id = v_uid;

  IF v_banned THEN
    RAISE EXCEPTION 'Account access is restricted.' USING ERRCODE = '42501';
  END IF;

  IF LENGTH(v_clean_token) < 1 OR LENGTH(v_clean_token) > 256
     OR v_clean_token !~ '^(ExponentPushToken|ExpoPushToken)\[' THEN
    RAISE EXCEPTION 'Invalid push token format.' USING ERRCODE = '22023';
  END IF;

  -- Remove this physical device token from any previous account on shared devices
  DELETE FROM public.push_tokens
  WHERE token = v_clean_token
    AND user_id <> v_uid;

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  UPDATE public.profiles
  SET expo_push_token = NULL,
      updated_at = now()
  WHERE expo_push_token = v_clean_token
    AND id <> v_uid;

  -- Upsert active token for the current authenticated owner
  UPDATE public.push_tokens
  SET
    platform = COALESCE(v_clean_platform, platform),
    is_active = true,
    updated_at = now()
  WHERE user_id = v_uid
    AND token = v_clean_token;

  IF NOT FOUND THEN
    INSERT INTO public.push_tokens (user_id, token, platform, is_active, updated_at)
    VALUES (v_uid, v_clean_token, v_clean_platform, true, now());
  END IF;

  UPDATE public.profiles
  SET expo_push_token = v_clean_token,
      updated_at = now()
  WHERE id = v_uid;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_device_push_token(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_device_push_token(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.release_device_push_token(
  p_token text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_token text := NULLIF(TRIM(COALESCE(p_token, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF v_clean_token IS NOT NULL THEN
    DELETE FROM public.push_tokens
    WHERE user_id = v_uid
      AND token = v_clean_token;
  ELSE
    DELETE FROM public.push_tokens
    WHERE user_id = v_uid;
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  UPDATE public.profiles
  SET expo_push_token = NULL,
      updated_at = now()
  WHERE id = v_uid
    AND (v_clean_token IS NULL OR expo_push_token = v_clean_token);

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.release_device_push_token(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_device_push_token(text) TO authenticated;

-- Revoke direct authenticated access to legacy register_push_token so all claims go through claim_device_push_token
DO $$
DECLARE
  v_proc record;
BEGIN
  FOR v_proc IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'register_push_token'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_proc.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_proc.sig);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.unlink_from_coach() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unlink_from_coach() TO authenticated;

-- ==============================================================================
-- PASS 7B: RESTORE PRIVACY-SAFE validate_trainer_invite() RPC
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.validate_trainer_invite(p_invite_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code text := UPPER(TRIM(COALESCE(p_invite_code, '')));
  v_invite record;
  v_trainer_banned boolean := false;
  v_trainer_status text := 'active';
  v_max_clients integer := 1;
  v_occupied_seats integer := 0;
BEGIN
  IF LENGTH(v_code) < 5 OR LENGTH(v_code) > 20 THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'invalid_or_expired');
  END IF;

  SELECT ti.id, ti.trainer_id
  INTO v_invite
  FROM public.trainer_invites ti
  WHERE ti.invite_code = v_code
    AND ti.status = 'active'
    AND ti.expires_at > now()
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'invalid_or_expired');
  END IF;

  SELECT COALESCE(t.is_banned, false), COALESCE(t.account_status, 'active')
  INTO v_trainer_banned, v_trainer_status
  FROM public.profiles t
  WHERE t.id = v_invite.trainer_id;

  IF NOT FOUND OR v_trainer_banned OR v_trainer_status <> 'active' THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'invalid_or_expired');
  END IF;

  SELECT COALESCE(tl.max_clients, 1)
  INTO v_max_clients
  FROM public.trainer_licenses tl
  WHERE tl.trainer_id = v_invite.trainer_id
    AND tl.is_active = true
    AND (tl.expires_at IS NULL OR tl.expires_at > now())
  LIMIT 1;

  IF NOT FOUND THEN
    v_max_clients := 1;
  END IF;

  SELECT COUNT(*)
  INTO v_occupied_seats
  FROM public.profiles p
  WHERE p.trainer_id = v_invite.trainer_id
    AND COALESCE(p.client_state, 'active') IN ('active', 'frozen');

  IF v_occupied_seats >= v_max_clients THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'seat_limit_reached');
  END IF;

  -- Strictly zero PII / zero trainer_id returned to unauthenticated callers
  RETURN jsonb_build_object('valid', true);
END;
$$;

REVOKE ALL ON FUNCTION public.validate_trainer_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_trainer_invite(text) TO anon, authenticated, service_role;

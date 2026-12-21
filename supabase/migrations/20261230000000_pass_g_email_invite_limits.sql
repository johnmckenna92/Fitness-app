-- ==============================================================================
-- PASS G: BRANDED TRANSACTIONAL EMAILS & CLIENT INVITE EMAIL RATE LIMITS
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. GDPR-minimised audit column on public.trainer_invites
--    Stores timestamp only; never persists raw client email addresses.
-- ------------------------------------------------------------------------------
ALTER TABLE public.trainer_invites
  ADD COLUMN IF NOT EXISTS invited_email_sent_at timestamptz;

-- ------------------------------------------------------------------------------
-- 2. Service-role-only Recipient Hash Rate-Limit Table (zero raw PII)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invite_email_recipient_limits (
  recipient_hash text PRIMARY KEY,
  request_count integer NOT NULL DEFAULT 0,
  window_start timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.invite_email_recipient_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.invite_email_recipient_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.invite_email_recipient_limits TO service_role;

-- ------------------------------------------------------------------------------
-- 3. Atomic Fail-Closed Invite Email Rate-Limit RPC (service_role only)
--    1) Max 20 invite emails per coach per 24 hours (public.api_rate_limits)
--    2) Max 1 invite email per normalised recipient email hash per 24 hours
--    Evaluates BOTH windows before incrementing either counter.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_and_increment_invite_email_limits(
  p_coach_id uuid,
  p_recipient_email text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_db_role text := COALESCE(current_setting('role', true), '');
  v_now timestamptz := clock_timestamp();
  v_norm_email text;
  v_recipient_hash text;
  v_coach_endpoint text := 'coach_invite_email_daily';
  v_coach_count integer := 0;
  v_coach_start timestamptz;
  v_recip_count integer := 0;
  v_recip_start timestamptz;
  v_coach_expired boolean := false;
  v_recip_expired boolean := false;
BEGIN
  IF v_db_role NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Forbidden: invite email rate limit RPC requires service_role.'
      USING ERRCODE = '42501';
  END IF;

  IF p_coach_id IS NULL THEN
    RAISE EXCEPTION 'Coach ID is required.' USING ERRCODE = '22023';
  END IF;

  v_norm_email := lower(btrim(COALESCE(p_recipient_email, '')));
  IF char_length(v_norm_email) < 3 OR char_length(v_norm_email) > 254 THEN
    RAISE EXCEPTION 'Valid recipient email is required.' USING ERRCODE = '22023';
  END IF;

  v_recipient_hash := encode(sha256(convert_to(v_norm_email, 'UTF8')), 'hex');

  -- Upsert both rows before locking in deterministic order (coach first, then recipient hash)
  INSERT INTO public.api_rate_limits (user_id, endpoint, request_count, window_start)
  VALUES (p_coach_id, v_coach_endpoint, 0, v_now)
  ON CONFLICT (user_id, endpoint) DO NOTHING;

  INSERT INTO public.invite_email_recipient_limits (recipient_hash, request_count, window_start)
  VALUES (v_recipient_hash, 0, v_now)
  ON CONFLICT (recipient_hash) DO NOTHING;

  SELECT request_count, window_start
  INTO v_coach_count, v_coach_start
  FROM public.api_rate_limits
  WHERE user_id = p_coach_id AND endpoint = v_coach_endpoint
  FOR UPDATE;

  SELECT request_count, window_start
  INTO v_recip_count, v_recip_start
  FROM public.invite_email_recipient_limits
  WHERE recipient_hash = v_recipient_hash
  FOR UPDATE;

  v_coach_expired := v_now >= v_coach_start + interval '86400 seconds';
  v_recip_expired := v_now >= v_recip_start + interval '86400 seconds';

  IF NOT v_recip_expired AND v_recip_count >= 1 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'code', 'recipient_limit',
      'reason', 'An invite email was already sent to this address in the last 24 hours.'
    );
  END IF;

  IF NOT v_coach_expired AND v_coach_count >= 20 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'code', 'coach_limit',
      'reason', 'Daily invite email limit (20 per 24 hours) reached. You can still copy and share invite codes manually.'
    );
  END IF;

  UPDATE public.api_rate_limits
  SET
    request_count = CASE WHEN v_coach_expired THEN 1 ELSE v_coach_count + 1 END,
    window_start = CASE WHEN v_coach_expired THEN v_now ELSE v_coach_start END
  WHERE user_id = p_coach_id AND endpoint = v_coach_endpoint;

  UPDATE public.invite_email_recipient_limits
  SET
    request_count = CASE WHEN v_recip_expired THEN 1 ELSE v_recip_count + 1 END,
    window_start = CASE WHEN v_recip_expired THEN v_now ELSE v_recip_start END
  WHERE recipient_hash = v_recipient_hash;

  RETURN jsonb_build_object('allowed', true);
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_increment_invite_email_limits(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_invite_email_limits(uuid, text) TO service_role;

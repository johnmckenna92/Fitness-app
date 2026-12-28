-- ==============================================================================
-- 20261231150000_pass7_pecr_and_promo_campaigns.sql
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. UK PECR & UK GDPR Marketing Consent Columns on public.profiles
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS marketing_email_opt_in boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS marketing_email_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS marketing_push_opt_in boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS marketing_push_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS marketing_consent_source text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'profiles_marketing_consent_source_check'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_marketing_consent_source_check
      CHECK (
        marketing_consent_source IS NULL
        OR marketing_consent_source IN (
          'mobile_signup',
          'web_signup',
          'mobile_settings',
          'web_settings'
        )
      );
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 2. Extend public.guard_profile_privileged_columns()
--    Preserves all Pass C1, Priority 2, and supabase_auth_admin guards verbatim;
--    blocks trainers from mutating a client's PECR marketing consent columns
--    while allowing users to update their own consent freely.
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
    -- Trainer updating an assigned client: block tampering with client GDPR/PECR consent or deletion fields
    IF NEW.trainer_data_sharing_consented_at IS DISTINCT FROM OLD.trainer_data_sharing_consented_at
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
-- 3. Update public.handle_new_user() to capture optional PECR signup consent
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_mkt_email boolean := false;
  v_mkt_push boolean := false;
  v_mkt_source text := null;
  v_now timestamptz := now();
BEGIN
  v_role := CASE
    WHEN NEW.raw_user_meta_data->>'role' IN ('client', 'trainer') THEN NEW.raw_user_meta_data->>'role'
    ELSE 'client'
  END;

  IF lower(COALESCE(NEW.raw_user_meta_data->>'marketing_email_opt_in', 'false')) = 'true' THEN
    v_mkt_email := true;
  END IF;

  IF lower(COALESCE(NEW.raw_user_meta_data->>'marketing_push_opt_in', 'false')) = 'true' THEN
    v_mkt_push := true;
  END IF;

  IF NEW.raw_user_meta_data->>'marketing_consent_source' IN ('mobile_signup', 'web_signup') THEN
    v_mkt_source := NEW.raw_user_meta_data->>'marketing_consent_source';
  END IF;

  INSERT INTO public.profiles (
    id, full_name, target_calories, target_protein, target_carbs, target_fats,
    meals_per_day, subscription_status, subscription_tier, is_pro, goals, role,
    marketing_email_opt_in, marketing_email_updated_at,
    marketing_push_opt_in, marketing_push_updated_at,
    marketing_consent_source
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
    v_role,
    v_mkt_email,
    CASE WHEN v_mkt_email THEN v_now ELSE NULL END,
    v_mkt_push,
    CASE WHEN v_mkt_push THEN v_now ELSE NULL END,
    CASE WHEN (v_mkt_email OR v_mkt_push) THEN v_mkt_source ELSE NULL END
  );
  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. Atomic Admin Ban Blast-Radius Limiter (1/hr AND 3/24h, service_role only)
--    Pre-seeds both window rows before ordered SELECT ... FOR UPDATE to avoid
--    any first-insert race or lock-order deadlock.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_and_increment_admin_ban_limits(
  p_admin_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_db_role text := COALESCE(current_setting('role', true), '');
  v_now timestamptz := now();
  v_ep_1h text := 'admin_ban_1h';
  v_ep_24h text := 'admin_ban_24h';
  v_count_1h integer := 0;
  v_count_24h integer := 0;
  v_rec record;
BEGIN
  IF v_db_role NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Forbidden: service_role required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_admin_id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'invalid_admin');
  END IF;

  INSERT INTO public.api_rate_limits (user_id, endpoint, request_count, window_start)
  VALUES
    (p_admin_id, v_ep_1h, 0, v_now - interval '2 hours'),
    (p_admin_id, v_ep_24h, 0, v_now - interval '25 hours')
  ON CONFLICT (user_id, endpoint) DO NOTHING;

  FOR v_rec IN
    SELECT endpoint, request_count, window_start
    FROM public.api_rate_limits
    WHERE user_id = p_admin_id
      AND endpoint IN (v_ep_1h, v_ep_24h)
    ORDER BY endpoint ASC
    FOR UPDATE
  LOOP
    IF v_rec.endpoint = v_ep_1h AND v_rec.window_start > (v_now - interval '1 hour') THEN
      v_count_1h := v_rec.request_count;
    ELSIF v_rec.endpoint = v_ep_24h AND v_rec.window_start > (v_now - interval '24 hours') THEN
      v_count_24h := v_rec.request_count;
    END IF;
  END LOOP;

  IF v_count_1h >= 1 THEN
    RETURN jsonb_build_object('allowed', false, 'window', '1h', 'limit', 1);
  END IF;

  IF v_count_24h >= 3 THEN
    RETURN jsonb_build_object('allowed', false, 'window', '24h', 'limit', 3);
  END IF;

  UPDATE public.api_rate_limits
  SET
    request_count = CASE
      WHEN window_start <= (v_now - interval '1 hour') THEN 1
      ELSE request_count + 1
    END,
    window_start = CASE
      WHEN window_start <= (v_now - interval '1 hour') THEN v_now
      ELSE window_start
    END
  WHERE user_id = p_admin_id AND endpoint = v_ep_1h;

  UPDATE public.api_rate_limits
  SET
    request_count = CASE
      WHEN window_start <= (v_now - interval '24 hours') THEN 1
      ELSE request_count + 1
    END,
    window_start = CASE
      WHEN window_start <= (v_now - interval '24 hours') THEN v_now
      ELSE window_start
    END
  WHERE user_id = p_admin_id AND endpoint = v_ep_24h;

  RETURN jsonb_build_object('allowed', true);
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_increment_admin_ban_limits(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_admin_ban_limits(uuid) TO service_role;

-- ------------------------------------------------------------------------------
-- 5. In-App Promo Campaigns, Recipients & Redemptions Tables + RLS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.promo_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,48}[a-z0-9]$'),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  headline text NOT NULL CHECK (char_length(headline) BETWEEN 3 AND 160),
  body text NOT NULL CHECK (char_length(body) BETWEEN 10 AND 600),
  trial_days smallint NOT NULL DEFAULT 14 CHECK (trial_days BETWEEN 1 AND 30),
  max_redemptions integer NOT NULL CHECK (max_redemptions BETWEEN 1 AND 50000),
  redemptions_count integer NOT NULL DEFAULT 0 CHECK (redemptions_count >= 0),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'ended')),
  criteria jsonb NOT NULL DEFAULT '{}'::jsonb,
  send_push boolean NOT NULL DEFAULT false,
  restrict_to_recipients boolean NOT NULL DEFAULT true,
  dispatched_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT promo_campaigns_window_check CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_promo_campaigns_status_window
  ON public.promo_campaigns (status, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS public.promo_campaign_recipients (
  campaign_id uuid NOT NULL REFERENCES public.promo_campaigns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  notified_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT promo_campaign_recipients_pkey PRIMARY KEY (campaign_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_promo_campaign_recipients_user
  ON public.promo_campaign_recipients (user_id, campaign_id);

CREATE TABLE IF NOT EXISTS public.promo_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.promo_campaigns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  trial_ends_at timestamptz NOT NULL,
  CONSTRAINT promo_redemptions_campaign_user_unique UNIQUE (campaign_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_promo_redemptions_user_redeemed_at
  ON public.promo_redemptions (user_id, redeemed_at DESC);

ALTER TABLE public.promo_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promo_campaign_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promo_redemptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Super admins can view promo campaigns" ON public.promo_campaigns;
CREATE POLICY "Super admins can view promo campaigns"
  ON public.promo_campaigns
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND p.is_super_admin = true
        AND p.is_banned = false
    )
  );

DROP POLICY IF EXISTS "Users can view own promo campaign recipients" ON public.promo_campaign_recipients;
CREATE POLICY "Users can view own promo campaign recipients"
  ON public.promo_campaign_recipients
  FOR SELECT
  TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Super admins can view all promo campaign recipients" ON public.promo_campaign_recipients;
CREATE POLICY "Super admins can view all promo campaign recipients"
  ON public.promo_campaign_recipients
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND p.is_super_admin = true
        AND p.is_banned = false
    )
  );

DROP POLICY IF EXISTS "Users can view own promo redemptions" ON public.promo_redemptions;
CREATE POLICY "Users can view own promo redemptions"
  ON public.promo_redemptions
  FOR SELECT
  TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Super admins can view all promo redemptions" ON public.promo_redemptions;
CREATE POLICY "Super admins can view all promo redemptions"
  ON public.promo_redemptions
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND p.is_super_admin = true
        AND p.is_banned = false
    )
  );

-- ------------------------------------------------------------------------------
-- 6. public.evaluate_promo_campaign_audience(p_criteria, p_max_redemptions)
--    Strictly service_role-only, non-health metadata targeting, hardcoded
--    standalone-Free + non-banned + no-active-trial + 12-month-cooldown floor.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.evaluate_promo_campaign_audience(
  p_criteria jsonb DEFAULT '{}'::jsonb,
  p_max_redemptions integer DEFAULT 50000
)
RETURNS TABLE (
  user_id uuid,
  marketing_push_opt_in boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_db_role text := COALESCE(current_setting('role', true), '');
  v_min_age integer := GREATEST(0, LEAST(3650, COALESCE((p_criteria->>'min_account_age_days')::integer, 0)));
  v_min_active integer := GREATEST(0, LEAST(30, COALESCE((p_criteria->>'min_active_days_last_30')::integer, 0)));
  v_min_inactive integer := GREATEST(0, LEAST(365, COALESCE((p_criteria->>'min_inactive_days')::integer, 0)));
  v_sample_raw integer := CASE
    WHEN NULLIF(p_criteria->>'sample_limit', '') IS NOT NULL THEN (p_criteria->>'sample_limit')::integer
    ELSE NULL
  END;
  v_cap integer := GREATEST(1, LEAST(50000, COALESCE(p_max_redemptions, 50000)));
  v_limit integer;
  v_now timestamptz := now();
BEGIN
  IF v_db_role NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Forbidden: service_role required.'
      USING ERRCODE = '42501';
  END IF;

  v_limit := CASE
    WHEN v_sample_raw IS NOT NULL AND v_sample_raw > 0 THEN LEAST(v_sample_raw, v_cap)
    ELSE v_cap
  END;

  RETURN QUERY
  WITH log_activity AS (
    SELECT
      dl.user_id,
      COUNT(DISTINCT (dl.logged_at AT TIME ZONE 'Europe/London')::date)
        FILTER (WHERE dl.logged_at >= v_now - interval '30 days')::integer AS active_days_30,
      MAX(dl.logged_at) AS last_logged_at
    FROM public.daily_logs dl
    GROUP BY dl.user_id
  ),
  eligible AS (
    SELECT
      p.id AS uid,
      COALESCE(p.marketing_push_opt_in, false) AS push_opt_in
    FROM public.profiles p
    INNER JOIN auth.users u ON u.id = p.id
    LEFT JOIN log_activity la ON la.user_id = p.id
    WHERE p.role = 'client'
      AND p.is_banned = false
      AND p.account_status = 'active'
      AND (p.trainer_id IS NULL OR COALESCE(p.client_state, 'active') = 'deactivated')
      AND lower(COALESCE(p.subscription_tier, 'free')) = 'free'
      AND COALESCE(p.is_pro, false) = false
      AND (p.trial_ends_at IS NULL OR p.trial_ends_at <= v_now)
      AND NOT EXISTS (
        SELECT 1
        FROM public.promo_redemptions pr
        WHERE pr.user_id = p.id
          AND pr.redeemed_at > (v_now - interval '365 days')
      )
      AND (v_min_age = 0 OR u.created_at <= (v_now - make_interval(days => v_min_age)))
      AND (v_min_active = 0 OR COALESCE(la.active_days_30, 0) >= v_min_active)
      AND (
        v_min_inactive = 0
        OR COALESCE(la.last_logged_at, p.updated_at, u.created_at) <= (v_now - make_interval(days => v_min_inactive))
      )
  )
  SELECT e.uid AS user_id, e.push_opt_in AS marketing_push_opt_in
  FROM eligible e
  ORDER BY CASE WHEN v_sample_raw IS NOT NULL AND v_sample_raw > 0 THEN random() ELSE 0 END, e.uid
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.evaluate_promo_campaign_audience(jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evaluate_promo_campaign_audience(jsonb, integer) TO service_role;

-- ------------------------------------------------------------------------------
-- 7. public.get_promo_offer_status(p_slug text) — Privacy-Safe Offer Status RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_promo_offer_status(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_slug text := lower(trim(COALESCE(p_slug, '')));
  v_profile record;
  v_campaign record;
  v_existing record;
  v_has_recent_promo boolean := false;
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL OR v_slug = '' THEN
    RETURN jsonb_build_object('status', 'ineligible');
  END IF;

  SELECT id, role, is_banned, account_status, trainer_id, client_state,
         subscription_tier, is_pro, trial_tier, trial_ends_at
    INTO v_profile
  FROM public.profiles
  WHERE id = v_uid;

  IF NOT FOUND
     OR v_profile.is_banned = true
     OR v_profile.account_status <> 'active'
     OR v_profile.role <> 'client'
     OR (v_profile.trainer_id IS NOT NULL AND COALESCE(v_profile.client_state, 'active') <> 'deactivated')
  THEN
    RETURN jsonb_build_object('status', 'ineligible');
  END IF;

  SELECT id, slug, title, headline, body, trial_days, max_redemptions,
         redemptions_count, starts_at, ends_at, status, restrict_to_recipients
    INTO v_campaign
  FROM public.promo_campaigns
  WHERE slug = v_slug;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'ineligible');
  END IF;

  -- Check if user already redeemed this specific campaign
  SELECT trial_ends_at INTO v_existing
  FROM public.promo_redemptions
  WHERE campaign_id = v_campaign.id AND user_id = v_uid;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'already_claimed',
      'title', v_campaign.title,
      'headline', v_campaign.headline,
      'body', v_campaign.body,
      'trial_days', v_campaign.trial_days,
      'ends_at', v_campaign.ends_at,
      'redeemed_trial_ends_at', v_existing.trial_ends_at
    );
  END IF;

  -- Recipient gate when restrict_to_recipients = true
  IF v_campaign.restrict_to_recipients = true
     AND NOT EXISTS (
       SELECT 1 FROM public.promo_campaign_recipients r
       WHERE r.campaign_id = v_campaign.id AND r.user_id = v_uid
     )
  THEN
    RETURN jsonb_build_object('status', 'ineligible');
  END IF;

  -- Block paid Pro/Athlete or users with another active trial
  IF COALESCE(v_profile.is_pro, false) = true
     OR lower(COALESCE(v_profile.subscription_tier, 'free')) IN ('pro', 'athlete')
     OR (v_profile.trial_tier IS NOT NULL AND v_profile.trial_ends_at IS NOT NULL AND v_profile.trial_ends_at > v_now)
  THEN
    RETURN jsonb_build_object('status', 'ineligible');
  END IF;

  -- 12-month promo cooldown check
  SELECT EXISTS (
    SELECT 1
    FROM public.promo_redemptions
    WHERE user_id = v_uid
      AND redeemed_at > (v_now - interval '365 days')
  ) INTO v_has_recent_promo;

  IF v_has_recent_promo THEN
    RETURN jsonb_build_object('status', 'ineligible');
  END IF;

  IF v_campaign.status <> 'active' OR v_now < v_campaign.starts_at OR v_now > v_campaign.ends_at THEN
    RETURN jsonb_build_object(
      'status', 'expired',
      'title', v_campaign.title,
      'headline', v_campaign.headline,
      'trial_days', v_campaign.trial_days
    );
  END IF;

  IF v_campaign.redemptions_count >= v_campaign.max_redemptions THEN
    RETURN jsonb_build_object(
      'status', 'sold_out',
      'title', v_campaign.title,
      'headline', v_campaign.headline,
      'trial_days', v_campaign.trial_days
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'eligible',
    'title', v_campaign.title,
    'headline', v_campaign.headline,
    'body', v_campaign.body,
    'trial_days', v_campaign.trial_days,
    'ends_at', v_campaign.ends_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_promo_offer_status(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_promo_offer_status(text) TO authenticated;

-- ------------------------------------------------------------------------------
-- 8. public.redeem_promo_offer(p_slug text) — Atomic Redemption RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.redeem_promo_offer(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_slug text := lower(trim(COALESCE(p_slug, '')));
  v_campaign record;
  v_profile record;
  v_now timestamptz := now();
  v_trial_ends timestamptz;
BEGIN
  IF v_uid IS NULL OR v_slug = '' THEN
    RETURN jsonb_build_object('success', false, 'code', 'ineligible');
  END IF;

  -- Lock campaign row first to prevent overselling
  SELECT * INTO v_campaign
  FROM public.promo_campaigns
  WHERE slug = v_slug
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'ineligible');
  END IF;

  -- Lock caller profile row
  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND
     OR v_profile.is_banned = true
     OR v_profile.account_status <> 'active'
     OR v_profile.role <> 'client'
     OR (v_profile.trainer_id IS NOT NULL AND COALESCE(v_profile.client_state, 'active') <> 'deactivated')
     OR COALESCE(v_profile.is_pro, false) = true
     OR lower(COALESCE(v_profile.subscription_tier, 'free')) IN ('pro', 'athlete')
     OR (v_profile.trial_tier IS NOT NULL AND v_profile.trial_ends_at IS NOT NULL AND v_profile.trial_ends_at > v_now)
  THEN
    RETURN jsonb_build_object('success', false, 'code', 'ineligible');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.promo_redemptions
    WHERE campaign_id = v_campaign.id AND user_id = v_uid
  ) THEN
    RETURN jsonb_build_object('success', false, 'code', 'already_claimed');
  END IF;

  IF v_campaign.restrict_to_recipients = true
     AND NOT EXISTS (
       SELECT 1 FROM public.promo_campaign_recipients r
       WHERE r.campaign_id = v_campaign.id AND r.user_id = v_uid
     )
  THEN
    RETURN jsonb_build_object('success', false, 'code', 'ineligible');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.promo_redemptions
    WHERE user_id = v_uid AND redeemed_at > (v_now - interval '365 days')
  ) THEN
    RETURN jsonb_build_object('success', false, 'code', 'ineligible');
  END IF;

  IF v_campaign.status <> 'active' OR v_now < v_campaign.starts_at OR v_now > v_campaign.ends_at THEN
    RETURN jsonb_build_object('success', false, 'code', 'expired');
  END IF;

  IF v_campaign.redemptions_count >= v_campaign.max_redemptions THEN
    RETURN jsonb_build_object('success', false, 'code', 'sold_out');
  END IF;

  v_trial_ends := v_now + make_interval(days => v_campaign.trial_days);

  UPDATE public.promo_campaigns
  SET redemptions_count = redemptions_count + 1
  WHERE id = v_campaign.id;

  INSERT INTO public.promo_redemptions (campaign_id, user_id, redeemed_at, trial_ends_at)
  VALUES (v_campaign.id, v_uid, v_now, v_trial_ends);

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  UPDATE public.profiles
  SET
    trial_tier = 'pro',
    trial_ends_at = v_trial_ends,
    updated_at = v_now
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'success', true,
    'trial_days', v_campaign.trial_days,
    'trial_ends_at', v_trial_ends
  );
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_promo_offer(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_promo_offer(text) TO authenticated;

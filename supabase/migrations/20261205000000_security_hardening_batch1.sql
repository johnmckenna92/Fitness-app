-- ==============================================================================
-- BATCH 1: SECURITY, RLS, TRIGGERS & RPC HARDENING (MANUAL EXECUTION ONLY)
-- Run in Supabase SQL Editor. Idempotent & safe to re-run.
-- ==============================================================================

-- C1. CONSOLIDATE & HARDEN PROFILES PRIVILEGED COLUMN GUARD TRIGGER
DROP TRIGGER IF EXISTS tr_guard_privileged_profile_columns ON public.profiles;
DROP TRIGGER IF EXISTS trg_guard_profile_admin_columns ON public.profiles;
DROP TRIGGER IF EXISTS trg_guard_profile_privileged_columns ON public.profiles;

DROP FUNCTION IF EXISTS public.guard_privileged_profile_columns();
DROP FUNCTION IF EXISTS public.guard_profile_admin_columns();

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

CREATE TRIGGER trg_guard_profile_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_privileged_columns();

-- C2. LOCK PUBLIC.TRAINER_LICENSES TO SELECT-ONLY FOR AUTHENTICATED CLIENTS
ALTER TABLE public.trainer_licenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers manage their own license" ON public.trainer_licenses;
DROP POLICY IF EXISTS "Trainers can view their own license" ON public.trainer_licenses;
DROP POLICY IF EXISTS "Clients can view their trainer's license" ON public.trainer_licenses;

CREATE POLICY "Trainers can view their own license"
  ON public.trainer_licenses FOR SELECT TO authenticated
  USING (trainer_id = auth.uid());

CREATE POLICY "Clients can view their trainer's license"
  ON public.trainer_licenses FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.trainer_id = trainer_licenses.trainer_id
        AND p.client_state <> 'deactivated'
    )
  );

-- C6. STRIPE WEBHOOK IDEMPOTENCY LEDGER

-- C7 & L5. HARDEN SECURITY DEFINER RPCs
DROP FUNCTION IF EXISTS public.consume_trainer_invite(text, uuid);
DROP FUNCTION IF EXISTS public.consume_trainer_invite(text, uuid, timestamptz);

CREATE OR REPLACE FUNCTION public.consume_trainer_invite(
  p_invite_code text,
  p_user_id uuid DEFAULT NULL,
  p_consented_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_invite RECORD;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NOT NULL AND p_user_id <> v_caller_id THEN
    RAISE EXCEPTION 'Forbidden: cannot consume invite for another user.' USING ERRCODE = '42501';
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

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  UPDATE public.profiles
  SET
    trainer_id = v_invite.trainer_id,
    client_state = 'active',
    trainer_data_sharing_consented_at = COALESCE(p_consented_at, trainer_data_sharing_consented_at),
    updated_at = now()
  WHERE id = v_caller_id;

  UPDATE public.trainer_invites
  SET status = 'used', used_by_id = v_caller_id, used_at = now()
  WHERE id = v_invite.id;

  RETURN jsonb_build_object('success', true, 'trainer_id', v_invite.trainer_id);
END;
$$;

REVOKE ALL ON FUNCTION public.consume_trainer_invite(text, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_trainer_invite(text, uuid, timestamptz) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.validate_trainer_invite(p_invite_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invite RECORD;
BEGIN
  IF p_invite_code IS NULL OR LENGTH(TRIM(p_invite_code)) < 4 THEN
    RETURN jsonb_build_object('valid', false);
  END IF;

  SELECT id, trainer_id, expires_at
  INTO v_invite
  FROM public.trainer_invites
  WHERE invite_code = UPPER(TRIM(p_invite_code))
    AND status = 'active'
    AND expires_at > now()
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false);
  END IF;

  RETURN jsonb_build_object('valid', true, 'trainer_id', v_invite.trainer_id);
END;
$$;

REVOKE ALL ON FUNCTION public.validate_trainer_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_trainer_invite(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_feature_enabled(
  p_feature_name text,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_is_active boolean;
  v_is_beta   boolean := false;
  v_target_id uuid;
BEGIN
  IF COALESCE(current_setting('role', true), '') = 'service_role' THEN
    v_target_id := COALESCE(p_user_id, auth.uid());
  ELSE
    v_target_id := auth.uid();
  END IF;

  SELECT is_active INTO v_is_active
  FROM public.feature_flags
  WHERE feature_name = p_feature_name;

  IF v_is_active IS TRUE THEN
    RETURN true;
  END IF;

  IF v_target_id IS NOT NULL THEN
    SELECT COALESCE(beta_tester, false) INTO v_is_beta
    FROM public.profiles
    WHERE id = v_target_id;
    IF v_is_beta IS TRUE THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.is_feature_enabled(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_feature_enabled(text, uuid) TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.stripe_webhook_events (
  stripe_event_id text PRIMARY KEY,
  event_type text,
  processed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.match_recipes_vector(
  p_user_id uuid DEFAULT auth.uid(),
  p_limit int DEFAULT 20,
  p_threshold numeric DEFAULT 0.0
)
RETURNS TABLE (
  id bigint, title text, images jsonb, tags jsonb, ingredients jsonb,
  ingredient_quantities jsonb, instructions jsonb, calories numeric, protein numeric,
  carbs numeric, fats numeric, saturated_fats numeric, cholesterol numeric,
  sodium numeric, fiber numeric, sugar numeric, servings numeric,
  cook_time text, prep_time text, total_time text, image_url text,
  has_valid_image boolean, similarity numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id uuid;
  v_taste_profile extensions.vector(1536);
  v_hard_exclusions text[];
BEGIN
  IF COALESCE(current_setting('role', true), '') = 'service_role' THEN
    v_user_id := COALESCE(p_user_id, auth.uid());
  ELSE
    v_user_id := auth.uid();
  END IF;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID not provided or unauthenticated';
  END IF;

  SELECT taste_profile, COALESCE(hard_exclusions, '{}'::text[])
  INTO v_taste_profile, v_hard_exclusions
  FROM public.profiles WHERE profiles.id = v_user_id;

  IF v_taste_profile IS NULL THEN
    RETURN QUERY
    SELECT r.id, r.title, r.images, r.tags, r.ingredients, r.ingredient_quantities, r.instructions,
      r.calories, r.protein, r.carbs, r.fats, r.saturated_fats, r.cholesterol, r.sodium,
      r.fiber, r.sugar, r.servings, r.cook_time, r.prep_time, r.total_time, r.image_url,
      r.has_valid_image, 0.0::numeric AS similarity
    FROM public.recipes r
    WHERE NOT EXISTS (SELECT 1 FROM public.swipes s WHERE s.user_id = v_user_id AND s.recipe_id = r.id)
      AND (cardinality(v_hard_exclusions) = 0 OR NOT (
        EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(r.ingredients, '[]'::jsonb)) ing CROSS JOIN unnest(v_hard_exclusions) excl WHERE LOWER(ing) LIKE '%' || LOWER(TRIM(excl)) || '%')
        OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(r.tags, '[]'::jsonb)) tag CROSS JOIN unnest(v_hard_exclusions) excl WHERE LOWER(tag) LIKE '%' || LOWER(TRIM(excl)) || '%')
      ))
    ORDER BY r.id DESC LIMIT p_limit;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT r.id, r.title, r.images, r.tags, r.ingredients, r.ingredient_quantities, r.instructions,
    r.calories, r.protein, r.carbs, r.fats, r.saturated_fats, r.cholesterol, r.sodium,
    r.fiber, r.sugar, r.servings, r.cook_time, r.prep_time, r.total_time, r.image_url,
    r.has_valid_image, (1 - (r.embedding <=> v_taste_profile))::numeric AS similarity
  FROM public.recipes r
  WHERE r.embedding IS NOT NULL
    AND (1 - (r.embedding <=> v_taste_profile)) >= p_threshold
    AND NOT EXISTS (SELECT 1 FROM public.swipes s WHERE s.user_id = v_user_id AND s.recipe_id = r.id)
    AND (cardinality(v_hard_exclusions) = 0 OR NOT (
      EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(r.ingredients, '[]'::jsonb)) ing CROSS JOIN unnest(v_hard_exclusions) excl WHERE LOWER(ing) LIKE '%' || LOWER(TRIM(excl)) || '%')
      OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(r.tags, '[]'::jsonb)) tag CROSS JOIN unnest(v_hard_exclusions) excl WHERE LOWER(tag) LIKE '%' || LOWER(TRIM(excl)) || '%')
    ))
  ORDER BY r.embedding <=> v_taste_profile ASC LIMIT p_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.match_recipes_vector(uuid, int, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_recipes_vector(uuid, int, numeric) TO authenticated, service_role;

-- C8. HARDEN handle_new_user()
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
    'free', 'standard', false,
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

-- H1. ENFORCE client_state <> 'deactivated' ON ALL TRAINER-SIDE RLS POLICIES
DROP POLICY IF EXISTS "Users can read own profile or assigned clients" ON public.profiles;
CREATE POLICY "Users can read own profile or assigned clients"
  ON public.profiles FOR SELECT TO authenticated
  USING (auth.uid() = id OR (trainer_id = auth.uid() AND client_state <> 'deactivated'));

DROP POLICY IF EXISTS "Users can update own profile or assigned clients" ON public.profiles;
CREATE POLICY "Users can update own profile or assigned clients"
  ON public.profiles FOR UPDATE TO authenticated
  USING (auth.uid() = id OR (trainer_id = auth.uid() AND client_state <> 'deactivated'))
  WITH CHECK (auth.uid() = id OR (trainer_id = auth.uid() AND client_state <> 'deactivated'));

DROP POLICY IF EXISTS "Clients can read assigned trainer profile" ON public.profiles;
CREATE POLICY "Clients can read assigned trainer profile"
  ON public.profiles FOR SELECT TO authenticated
  USING (
    id = public.get_my_trainer_id()
    AND EXISTS (SELECT 1 FROM public.profiles me WHERE me.id = auth.uid() AND me.client_state <> 'deactivated')
  );

DROP POLICY IF EXISTS "Users and trainers can read daily logs" ON public.daily_logs;
CREATE POLICY "Users and trainers can read daily logs"
  ON public.daily_logs FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = daily_logs.user_id AND p.trainer_id = auth.uid() AND p.client_state <> 'deactivated')
  );

DROP POLICY IF EXISTS "Users and trainers can update daily logs" ON public.daily_logs;
CREATE POLICY "Users and trainers can update daily logs"
  ON public.daily_logs FOR UPDATE TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = daily_logs.user_id AND p.trainer_id = auth.uid() AND p.client_state <> 'deactivated')
  )
  WITH CHECK (
    auth.uid() = user_id
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = daily_logs.user_id AND p.trainer_id = auth.uid() AND p.client_state <> 'deactivated')
  );

DROP POLICY IF EXISTS "Trainers can view their clients' achievements" ON public.client_achievements;
CREATE POLICY "Trainers can view their clients' achievements"
  ON public.client_achievements FOR SELECT TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = client_achievements.user_id AND p.trainer_id = auth.uid() AND p.client_state <> 'deactivated')
  );

-- H2. FIX PUBLIC.SWIPES RLS POLICIES
ALTER TABLE public.swipes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view their own swipes" ON public.swipes;
DROP POLICY IF EXISTS "Users can insert their own swipes" ON public.swipes;

CREATE POLICY "Users can view their own swipes" ON public.swipes FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users can insert their own swipes" ON public.swipes FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

-- H7 & M7. DROP PUBLIC INVITE ENUMERATION & SPLIT FOR ALL POLICIES
ALTER TABLE public.trainer_invites ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read for active invite validation" ON public.trainer_invites;
DROP POLICY IF EXISTS "Trainers manage their own invite links" ON public.trainer_invites;
DROP POLICY IF EXISTS "Trainers select own invites" ON public.trainer_invites;
DROP POLICY IF EXISTS "Trainers insert own invites" ON public.trainer_invites;
DROP POLICY IF EXISTS "Trainers update own invites" ON public.trainer_invites;
DROP POLICY IF EXISTS "Trainers delete own invites" ON public.trainer_invites;

CREATE POLICY "Trainers select own invites" ON public.trainer_invites FOR SELECT TO authenticated USING (trainer_id = auth.uid());
CREATE POLICY "Trainers insert own invites" ON public.trainer_invites FOR INSERT TO authenticated WITH CHECK (trainer_id = auth.uid());
CREATE POLICY "Trainers update own invites" ON public.trainer_invites FOR UPDATE TO authenticated USING (trainer_id = auth.uid()) WITH CHECK (trainer_id = auth.uid());
CREATE POLICY "Trainers delete own invites" ON public.trainer_invites FOR DELETE TO authenticated USING (trainer_id = auth.uid());

ALTER TABLE public.trainer_ui_configs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Trainers manage their own UI config" ON public.trainer_ui_configs;
DROP POLICY IF EXISTS "Clients can view their trainer's UI config" ON public.trainer_ui_configs;
DROP POLICY IF EXISTS "Trainers select own UI config" ON public.trainer_ui_configs;
DROP POLICY IF EXISTS "Trainers insert own UI config" ON public.trainer_ui_configs;
DROP POLICY IF EXISTS "Trainers update own UI config" ON public.trainer_ui_configs;
DROP POLICY IF EXISTS "Trainers delete own UI config" ON public.trainer_ui_configs;

CREATE POLICY "Trainers select own UI config" ON public.trainer_ui_configs FOR SELECT TO authenticated USING (trainer_id = auth.uid());
CREATE POLICY "Trainers insert own UI config" ON public.trainer_ui_configs FOR INSERT TO authenticated WITH CHECK (trainer_id = auth.uid());
CREATE POLICY "Trainers update own UI config" ON public.trainer_ui_configs FOR UPDATE TO authenticated USING (trainer_id = auth.uid()) WITH CHECK (trainer_id = auth.uid());
CREATE POLICY "Trainers delete own UI config" ON public.trainer_ui_configs FOR DELETE TO authenticated USING (trainer_id = auth.uid());
CREATE POLICY "Clients can view their trainer's UI config" ON public.trainer_ui_configs FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.trainer_id = trainer_ui_configs.trainer_id AND p.client_state <> 'deactivated'));

ALTER TABLE public.client_health_metrics ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own health RAG metrics" ON public.client_health_metrics;
DROP POLICY IF EXISTS "Trainers can view their clients' health RAG metrics" ON public.client_health_metrics;

CREATE POLICY "Users select own health RAG metrics" ON public.client_health_metrics FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Users insert own health RAG metrics" ON public.client_health_metrics FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "Users update own health RAG metrics" ON public.client_health_metrics FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Users delete own health RAG metrics" ON public.client_health_metrics FOR DELETE TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Trainers can view their clients' health RAG metrics" ON public.client_health_metrics FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = client_health_metrics.user_id AND p.trainer_id = auth.uid() AND p.client_state <> 'deactivated'));

ALTER TABLE public.ideas_hub_votes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view and cast votes" ON public.ideas_hub_votes;
CREATE POLICY "Authenticated users select ideas votes" ON public.ideas_hub_votes FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Authenticated users insert ideas votes" ON public.ideas_hub_votes FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "Authenticated users delete ideas votes" ON public.ideas_hub_votes FOR DELETE TO authenticated USING (user_id = auth.uid());

ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage their own support tickets" ON public.support_tickets;
DROP POLICY IF EXISTS "Trainers can view their clients' support tickets" ON public.support_tickets;
CREATE POLICY "Users select own support tickets" ON public.support_tickets FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Users insert own support tickets" ON public.support_tickets FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "Users update own support tickets" ON public.support_tickets FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Trainers can view their clients' support tickets" ON public.support_tickets FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = support_tickets.user_id AND p.trainer_id = auth.uid() AND p.client_state <> 'deactivated'));

-- H6. PRIVATE 'pt-notes' & 'pt-plans' STORAGE BUCKET HARDENING
UPDATE storage.buckets SET public = false WHERE id IN ('pt-notes', 'pt-plans');
DROP POLICY IF EXISTS "Users manage own pt-notes" ON storage.objects;
DROP POLICY IF EXISTS "Users select own or client pt-notes" ON storage.objects;
DROP POLICY IF EXISTS "Users insert own pt-notes" ON storage.objects;
DROP POLICY IF EXISTS "Users update own pt-notes" ON storage.objects;
DROP POLICY IF EXISTS "Users delete own pt-notes" ON storage.objects;

CREATE POLICY "Users select own or client pt-notes" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'pt-notes' AND ((storage.foldername(name))[1] = auth.uid()::text OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id::text = (storage.foldername(name))[1] AND p.trainer_id = auth.uid() AND p.client_state <> 'deactivated')));
CREATE POLICY "Users insert own pt-notes" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'pt-notes' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "Users update own pt-notes" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'pt-notes' AND (storage.foldername(name))[1] = auth.uid()::text)
  WITH CHECK (bucket_id = 'pt-notes' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "Users delete own pt-notes" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'pt-notes' AND (storage.foldername(name))[1] = auth.uid()::text);

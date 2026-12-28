-- ==============================================================================
-- PASS 11B: PT-PLANS RLS, HIGHLIGHTS CONFIG, COACH FINANCE & LINKED TRAINERS
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. PT-PLANS STORAGE BUCKET & RLS POLICIES
--    Use safe ::text comparison on (storage.foldername(name))[1]; never cast to ::uuid.
-- ------------------------------------------------------------------------------
UPDATE storage.buckets
SET
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
WHERE id = 'pt-plans';

DROP POLICY IF EXISTS "pt_plans_select_own_or_consented_trainer" ON storage.objects;
CREATE POLICY "pt_plans_select_own_or_consented_trainer"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'pt-plans'
    AND (
      (storage.foldername(name))[1] = (select auth.uid())::text
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.profiles t ON t.id = (select auth.uid())
        WHERE p.id::text = (storage.foldername(name))[1]
          AND p.trainer_id = (select auth.uid())
          AND COALESCE(p.client_state, 'active') IN ('active', 'frozen')
          AND p.trainer_data_sharing_consented_at IS NOT NULL
          AND COALESCE(t.is_banned, false) = false
      )
    )
  );

DROP POLICY IF EXISTS "pt_plans_insert_own_or_active_trainer" ON storage.objects;
CREATE POLICY "pt_plans_insert_own_or_active_trainer"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'pt-plans'
    AND (
      (storage.foldername(name))[1] = (select auth.uid())::text
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.profiles t ON t.id = (select auth.uid())
        WHERE p.id::text = (storage.foldername(name))[1]
          AND p.trainer_id = (select auth.uid())
          AND COALESCE(p.client_state, 'active') = 'active'
          AND p.trainer_data_sharing_consented_at IS NOT NULL
          AND COALESCE(t.is_banned, false) = false
      )
    )
  );

DROP POLICY IF EXISTS "pt_plans_update_own_or_active_trainer" ON storage.objects;
CREATE POLICY "pt_plans_update_own_or_active_trainer"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'pt-plans'
    AND (
      (storage.foldername(name))[1] = (select auth.uid())::text
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.profiles t ON t.id = (select auth.uid())
        WHERE p.id::text = (storage.foldername(name))[1]
          AND p.trainer_id = (select auth.uid())
          AND COALESCE(p.client_state, 'active') = 'active'
          AND p.trainer_data_sharing_consented_at IS NOT NULL
          AND COALESCE(t.is_banned, false) = false
      )
    )
  )
  WITH CHECK (
    bucket_id = 'pt-plans'
    AND (
      (storage.foldername(name))[1] = (select auth.uid())::text
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.profiles t ON t.id = (select auth.uid())
        WHERE p.id::text = (storage.foldername(name))[1]
          AND p.trainer_id = (select auth.uid())
          AND COALESCE(p.client_state, 'active') = 'active'
          AND p.trainer_data_sharing_consented_at IS NOT NULL
          AND COALESCE(t.is_banned, false) = false
      )
    )
  );

DROP POLICY IF EXISTS "pt_plans_delete_own_or_consented_trainer" ON storage.objects;
CREATE POLICY "pt_plans_delete_own_or_consented_trainer"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'pt-plans'
    AND (
      (storage.foldername(name))[1] = (select auth.uid())::text
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.profiles t ON t.id = (select auth.uid())
        WHERE p.id::text = (storage.foldername(name))[1]
          AND p.trainer_id = (select auth.uid())
          AND COALESCE(p.client_state, 'active') IN ('active', 'frozen')
          AND p.trainer_data_sharing_consented_at IS NOT NULL
          AND COALESCE(t.is_banned, false) = false
      )
    )
  );

-- ------------------------------------------------------------------------------
-- 2. CUSTOMISABLE HIGHLIGHTS CONFIG ON public.profiles
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS client_highlights_config jsonb;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_client_highlights_config_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_client_highlights_config_check
  CHECK (
    client_highlights_config IS NULL
    OR (
      jsonb_typeof(client_highlights_config) = 'array'
      AND jsonb_array_length(client_highlights_config) <= 12
    )
  );

-- ------------------------------------------------------------------------------
-- 3. PRIVATE COACH FINANCE TABLE (public.coach_client_billing)
--    Zero client SELECT policy; strictly private to the trainer.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coach_client_billing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  payment_type text NOT NULL CHECK (payment_type IN ('recurring', 'upfront_block')),
  fee_pence integer CHECK (fee_pence IS NULL OR (fee_pence >= 0 AND fee_pence <= 100000000)),
  billing_cycle text CHECK (billing_cycle IS NULL OR billing_cycle IN ('monthly', 'four_weekly', 'weekly')),
  block_months integer CHECK (block_months IS NULL OR (block_months >= 1 AND block_months <= 24)),
  billing_start_date date,
  minimum_term_months integer CHECK (minimum_term_months IS NULL OR (minimum_term_months >= 1 AND minimum_term_months <= 36)),
  notes text CHECK (notes IS NULL OR char_length(notes) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coach_client_billing_trainer_client_unique UNIQUE (trainer_id, client_id),
  CONSTRAINT coach_client_billing_payment_shape_check CHECK (
    (payment_type = 'recurring' AND billing_cycle IS NOT NULL AND block_months IS NULL)
    OR (payment_type = 'upfront_block' AND block_months IS NOT NULL AND billing_cycle IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_coach_client_billing_trainer
  ON public.coach_client_billing (trainer_id);

CREATE INDEX IF NOT EXISTS idx_coach_client_billing_trainer_client
  ON public.coach_client_billing (trainer_id, client_id);

CREATE OR REPLACE FUNCTION public.touch_coach_client_billing_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_touch_coach_client_billing_updated_at ON public.coach_client_billing;
CREATE TRIGGER trg_touch_coach_client_billing_updated_at
  BEFORE UPDATE ON public.coach_client_billing
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_coach_client_billing_updated_at();

ALTER TABLE public.coach_client_billing ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "coach_client_billing_trainer_select" ON public.coach_client_billing;
CREATE POLICY "coach_client_billing_trainer_select"
  ON public.coach_client_billing FOR SELECT TO authenticated
  USING (
    trainer_id = (select auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.profiles t
      WHERE t.id = (select auth.uid()) AND t.role = 'trainer' AND COALESCE(t.is_banned, false) = false
    )
  );

DROP POLICY IF EXISTS "coach_client_billing_trainer_insert" ON public.coach_client_billing;
CREATE POLICY "coach_client_billing_trainer_insert"
  ON public.coach_client_billing FOR INSERT TO authenticated
  WITH CHECK (
    trainer_id = (select auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.profiles t
      WHERE t.id = (select auth.uid()) AND t.role = 'trainer' AND COALESCE(t.is_banned, false) = false
    )
    AND EXISTS (
      SELECT 1 FROM public.profiles c
      WHERE c.id = client_id AND c.trainer_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "coach_client_billing_trainer_update" ON public.coach_client_billing;
CREATE POLICY "coach_client_billing_trainer_update"
  ON public.coach_client_billing FOR UPDATE TO authenticated
  USING (
    trainer_id = (select auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.profiles t
      WHERE t.id = (select auth.uid()) AND t.role = 'trainer' AND COALESCE(t.is_banned, false) = false
    )
  )
  WITH CHECK (
    trainer_id = (select auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.profiles t
      WHERE t.id = (select auth.uid()) AND t.role = 'trainer' AND COALESCE(t.is_banned, false) = false
    )
    AND EXISTS (
      SELECT 1 FROM public.profiles c
      WHERE c.id = client_id AND c.trainer_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "coach_client_billing_trainer_delete" ON public.coach_client_billing;
CREATE POLICY "coach_client_billing_trainer_delete"
  ON public.coach_client_billing FOR DELETE TO authenticated
  USING (
    trainer_id = (select auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.profiles t
      WHERE t.id = (select auth.uid()) AND t.role = 'trainer' AND COALESCE(t.is_banned, false) = false
    )
  );


-- ------------------------------------------------------------------------------
-- 4. LINKED TRAINERS / STUDIO TEAMS (public.teams, public.team_members, public.team_invites)
--    Zero RLS recursion: team_members SELECT is strictly trainer_id = (select auth.uid()).
--    All teammate roster/aggregate reads & mutations execute via SECURITY DEFINER RPCs.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  billing_mode text NOT NULL DEFAULT 'individual' CHECK (billing_mode IN ('individual', 'pooled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.team_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'coach')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  share_revenue_with_team boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT team_members_team_trainer_unique UNIQUE (team_id, trainer_id)
);

CREATE INDEX IF NOT EXISTS idx_team_members_trainer_status
  ON public.team_members (trainer_id, status);

CREATE TABLE IF NOT EXISTS public.team_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  invited_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  invite_code text NOT NULL UNIQUE,
  invited_email text,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  consumed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_team_invites_team_created
  ON public.team_invites (team_id, created_at DESC);

ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "team_members_select_own" ON public.team_members;
CREATE POLICY "team_members_select_own"
  ON public.team_members FOR SELECT TO authenticated
  USING (trainer_id = (select auth.uid()));

DROP POLICY IF EXISTS "teams_select_member_or_owner" ON public.teams;
CREATE POLICY "teams_select_member_or_owner"
  ON public.teams FOR SELECT TO authenticated
  USING (
    owner_id = (select auth.uid())
    OR id IN (
      SELECT tm.team_id
      FROM public.team_members tm
      WHERE tm.trainer_id = (select auth.uid()) AND tm.status = 'active'
    )
  );

DROP POLICY IF EXISTS "team_invites_select_owner" ON public.team_invites;
CREATE POLICY "team_invites_select_owner"
  ON public.team_invites FOR SELECT TO authenticated
  USING (
    invited_by = (select auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.teams t
      WHERE t.id = team_invites.team_id AND t.owner_id = (select auth.uid())
    )
  );

-- ------------------------------------------------------------------------------
-- 5. TEAM SECURITY DEFINER RPCs
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_team(p_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_role text;
  v_banned boolean := false;
  v_status text := 'active';
  v_super boolean := false;
  v_clean_name text := trim(COALESCE(p_name, ''));
  v_existing_team uuid;
  v_team_id uuid;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT role, COALESCE(is_banned, false), COALESCE(account_status, 'active'), COALESCE(is_super_admin, false)
  INTO v_role, v_banned, v_status, v_super
  FROM public.profiles WHERE id = v_caller;

  IF NOT FOUND OR v_banned OR v_super OR v_role <> 'trainer' OR v_status <> 'active' THEN
    RAISE EXCEPTION 'Only active coaches can create a studio team.' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_clean_name) < 2 OR char_length(v_clean_name) > 80 THEN
    RAISE EXCEPTION 'Team name must be between 2 and 80 characters.';
  END IF;

  SELECT tm.team_id INTO v_existing_team
  FROM public.team_members tm
  WHERE tm.trainer_id = v_caller AND tm.status = 'active'
  LIMIT 1;

  IF v_existing_team IS NOT NULL THEN
    RAISE EXCEPTION 'You are already an active member of a studio team.';
  END IF;

  INSERT INTO public.teams (name, owner_id, billing_mode)
  VALUES (v_clean_name, v_caller, 'individual')
  RETURNING id INTO v_team_id;

  INSERT INTO public.team_members (team_id, trainer_id, role, status, share_revenue_with_team)
  VALUES (v_team_id, v_caller, 'owner', 'active', false)
  ON CONFLICT (team_id, trainer_id)
  DO UPDATE SET role = 'owner', status = 'active', joined_at = now();

  RETURN jsonb_build_object('team_id', v_team_id, 'name', v_clean_name);
END;
$$;

REVOKE ALL ON FUNCTION public.create_team(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_team(text) TO authenticated;


CREATE OR REPLACE FUNCTION public.create_team_invite(
  p_team_id uuid,
  p_invited_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_owner uuid;
  v_banned boolean := false;
  v_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_bytes bytea;
  v_code text;
  v_idx integer;
  v_i integer;
  v_attempt integer := 0;
  v_invite_id uuid;
  v_expires_at timestamptz := now() + interval '7 days';
  v_clean_email text := NULLIF(lower(trim(COALESCE(p_invited_email, ''))), '');
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(is_banned, false) INTO v_banned FROM public.profiles WHERE id = v_caller;
  IF v_banned THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT owner_id INTO v_owner FROM public.teams WHERE id = p_team_id;
  IF NOT FOUND OR v_owner <> v_caller THEN
    RAISE EXCEPTION 'Only the team owner can generate invites.' USING ERRCODE = '42501';
  END IF;

  LOOP
    v_attempt := v_attempt + 1;
    v_bytes := extensions.gen_random_bytes(6);
    v_code := 'TM-';
    FOR v_i IN 0..5 LOOP
      v_idx := (get_byte(v_bytes, v_i) % 30) + 1;
      v_code := v_code || substr(v_alphabet, v_idx, 1);
    END LOOP;

    IF NOT EXISTS (SELECT 1 FROM public.team_invites WHERE invite_code = v_code) THEN
      INSERT INTO public.team_invites (team_id, invited_by, invite_code, invited_email, expires_at)
      VALUES (p_team_id, v_caller, v_code, v_clean_email, v_expires_at)
      RETURNING id INTO v_invite_id;
      EXIT;
    END IF;

    IF v_attempt >= 12 THEN
      RAISE EXCEPTION 'Could not generate a unique team invite code.';
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'id', v_invite_id,
    'invite_code', v_code,
    'expires_at', v_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_team_invite(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_team_invite(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_team_invite(p_invite_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_deleted uuid;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.team_invites ti
  USING public.teams t
  WHERE ti.id = p_invite_id
    AND t.id = ti.team_id
    AND t.owner_id = v_caller
    AND ti.consumed_at IS NULL
  RETURNING ti.id INTO v_deleted;

  IF v_deleted IS NULL THEN
    RAISE EXCEPTION 'Invite not found or cannot be revoked.';
  END IF;

  RETURN jsonb_build_object('revoked', true, 'id', v_deleted);
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_team_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_team_invite(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.consume_team_invite(p_invite_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_role text;
  v_banned boolean := false;
  v_status text := 'active';
  v_super boolean := false;
  v_invite public.team_invites%ROWTYPE;
  v_existing_team uuid;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT role, COALESCE(is_banned, false), COALESCE(account_status, 'active'), COALESCE(is_super_admin, false)
  INTO v_role, v_banned, v_status, v_super
  FROM public.profiles WHERE id = v_caller;

  IF NOT FOUND OR v_banned OR v_super OR v_role <> 'trainer' OR v_status <> 'active' THEN
    RAISE EXCEPTION 'Only active coach accounts can join a studio team.' USING ERRCODE = '42501';
  END IF;

  SELECT tm.team_id INTO v_existing_team
  FROM public.team_members tm
  WHERE tm.trainer_id = v_caller AND tm.status = 'active'
  LIMIT 1;

  IF v_existing_team IS NOT NULL THEN
    RAISE EXCEPTION 'You are already an active member of a studio team.';
  END IF;

  SELECT * INTO v_invite
  FROM public.team_invites
  WHERE invite_code = UPPER(TRIM(COALESCE(p_invite_code, '')))
    AND consumed_at IS NULL
    AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or expired team invite code.';
  END IF;

  INSERT INTO public.team_members (team_id, trainer_id, role, status, share_revenue_with_team)
  VALUES (v_invite.team_id, v_caller, 'coach', 'active', false)
  ON CONFLICT (team_id, trainer_id)
  DO UPDATE SET role = 'coach', status = 'active', share_revenue_with_team = false, joined_at = now();

  UPDATE public.team_invites
  SET consumed_by = v_caller, consumed_at = now()
  WHERE id = v_invite.id;

  RETURN jsonb_build_object('joined', true, 'team_id', v_invite.team_id);
END;
$$;

REVOKE ALL ON FUNCTION public.consume_team_invite(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_team_invite(text) TO authenticated;


CREATE OR REPLACE FUNCTION public.leave_or_remove_team_member(
  p_team_id uuid,
  p_target_trainer_id uuid DEFAULT auth.uid()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_owner uuid;
  v_other_active integer := 0;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT owner_id INTO v_owner FROM public.teams WHERE id = p_team_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team not found.';
  END IF;

  IF p_target_trainer_id <> v_caller AND v_owner <> v_caller THEN
    RAISE EXCEPTION 'Only the team owner can remove another coach.' USING ERRCODE = '42501';
  END IF;

  IF p_target_trainer_id = v_owner THEN
    SELECT COUNT(*) INTO v_other_active
    FROM public.team_members
    WHERE team_id = p_team_id
      AND status = 'active'
      AND trainer_id <> v_owner;

    IF v_other_active > 0 THEN
      RAISE EXCEPTION 'Remove active team coaches before closing or leaving this studio team.';
    END IF;

    DELETE FROM public.teams WHERE id = p_team_id;
    RETURN jsonb_build_object('team_deleted', true);
  END IF;

  UPDATE public.team_members
  SET status = 'removed', share_revenue_with_team = false
  WHERE team_id = p_team_id
    AND trainer_id = p_target_trainer_id
    AND status = 'active';

  RETURN jsonb_build_object('removed', true, 'trainer_id', p_target_trainer_id);
END;
$$;

REVOKE ALL ON FUNCTION public.leave_or_remove_team_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_or_remove_team_member(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_team_revenue_sharing(
  p_team_id uuid,
  p_share boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  UPDATE public.team_members
  SET share_revenue_with_team = COALESCE(p_share, false)
  WHERE team_id = p_team_id
    AND trainer_id = v_caller
    AND status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active team membership not found.' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object('share_revenue_with_team', COALESCE(p_share, false));
END;
$$;

REVOKE ALL ON FUNCTION public.update_team_revenue_sharing(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_team_revenue_sharing(uuid, boolean) TO authenticated;


CREATE OR REPLACE FUNCTION public.get_team_dashboard_summary(p_team_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_team public.teams%ROWTYPE;
  v_uk_today date := (now() AT TIME ZONE 'Europe/London')::date;
  v_uk_start date := ((now() AT TIME ZONE 'Europe/London')::date - 6);
  v_members jsonb := '[]'::jsonb;
  v_row record;
  v_active_clients integer;
  v_paused_clients integer;
  v_seat_limit integer;
  v_suites jsonb;
  v_consented_active integer;
  v_logged_client_days integer;
  v_checkin_clients integer;
  v_log_pct integer;
  v_checkin_pct integer;
  v_est_income_pence bigint;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.team_members
    WHERE team_id = p_team_id AND trainer_id = v_caller AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Forbidden: you are not an active member of this team.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_team FROM public.teams WHERE id = p_team_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team not found.';
  END IF;

  FOR v_row IN
    SELECT
      tm.trainer_id,
      tm.role,
      tm.share_revenue_with_team,
      tm.joined_at,
      COALESCE(NULLIF(TRIM(p.full_name), ''), 'Coach') AS coach_name,
      p.account_number
    FROM public.team_members tm
    JOIN public.profiles p ON p.id = tm.trainer_id
    WHERE tm.team_id = p_team_id
      AND tm.status = 'active'
    ORDER BY (tm.role = 'owner') DESC, tm.joined_at ASC
  LOOP
    SELECT
      COUNT(*) FILTER (WHERE COALESCE(c.client_state, 'active') = 'active'),
      COUNT(*) FILTER (WHERE c.client_state = 'frozen'),
      COUNT(*) FILTER (
        WHERE COALESCE(c.client_state, 'active') = 'active'
          AND c.trainer_data_sharing_consented_at IS NOT NULL
      )
    INTO v_active_clients, v_paused_clients, v_consented_active
    FROM public.profiles c
    WHERE c.trainer_id = v_row.trainer_id;

    SELECT
      COALESCE(tl.max_clients, 1),
      CASE
        WHEN tl.is_active = true AND (tl.expires_at IS NULL OR tl.expires_at > now())
        THEN COALESCE(tl.add_ons, '[]'::jsonb)
        ELSE '[]'::jsonb
      END
    INTO v_seat_limit, v_suites
    FROM public.trainer_licenses tl
    WHERE tl.trainer_id = v_row.trainer_id
    LIMIT 1;

    IF NOT FOUND THEN
      v_seat_limit := 1;
      v_suites := '[]'::jsonb;
    END IF;

    IF v_consented_active > 0 THEN
      SELECT COUNT(DISTINCT (dl.user_id::text || ':' || ((dl.logged_at AT TIME ZONE 'Europe/London')::date)::text))
      INTO v_logged_client_days
      FROM public.daily_logs dl
      JOIN public.profiles c ON c.id = dl.user_id
      WHERE c.trainer_id = v_row.trainer_id
        AND COALESCE(c.client_state, 'active') = 'active'
        AND c.trainer_data_sharing_consented_at IS NOT NULL
        AND (dl.logged_at AT TIME ZONE 'Europe/London')::date BETWEEN v_uk_start AND v_uk_today;

      SELECT COUNT(DISTINCT wl.user_id)
      INTO v_checkin_clients
      FROM public.weight_logs wl
      JOIN public.profiles c ON c.id = wl.user_id
      WHERE c.trainer_id = v_row.trainer_id
        AND COALESCE(c.client_state, 'active') = 'active'
        AND c.trainer_data_sharing_consented_at IS NOT NULL
        AND (wl.logged_at AT TIME ZONE 'Europe/London')::date BETWEEN v_uk_start AND v_uk_today;

      v_log_pct := LEAST(100, ROUND((v_logged_client_days::numeric / (v_consented_active * 7.0)) * 100)::integer);
      v_checkin_pct := LEAST(100, ROUND((v_checkin_clients::numeric / v_consented_active::numeric) * 100)::integer);
    ELSE
      v_log_pct := NULL;
      v_checkin_pct := NULL;
    END IF;

    IF v_row.share_revenue_with_team THEN
      SELECT COALESCE(SUM(
        CASE
          WHEN b.fee_pence IS NULL THEN 0
          WHEN b.payment_type = 'recurring' AND b.billing_cycle = 'weekly' THEN ROUND((b.fee_pence * 52.0) / 12.0)
          WHEN b.payment_type = 'recurring' AND b.billing_cycle = 'four_weekly' THEN ROUND((b.fee_pence * 13.0) / 12.0)
          WHEN b.payment_type = 'recurring' AND b.billing_cycle = 'monthly' THEN b.fee_pence
          WHEN b.payment_type = 'upfront_block' AND COALESCE(b.block_months, 0) > 0 THEN ROUND(b.fee_pence::numeric / b.block_months)
          ELSE 0
        END
      ), 0)::bigint
      INTO v_est_income_pence
      FROM public.coach_client_billing b
      JOIN public.profiles c ON c.id = b.client_id
      WHERE b.trainer_id = v_row.trainer_id
        AND c.trainer_id = v_row.trainer_id
        AND COALESCE(c.client_state, 'active') = 'active';
    ELSE
      v_est_income_pence := NULL;
    END IF;

    v_members := v_members || jsonb_build_object(
      'trainer_id', v_row.trainer_id,
      'coach_name', v_row.coach_name,
      'account_number', v_row.account_number,
      'role', v_row.role,
      'share_revenue_with_team', v_row.share_revenue_with_team,
      'active_clients', COALESCE(v_active_clients, 0),
      'paused_clients', COALESCE(v_paused_clients, 0),
      'seat_limit', COALESCE(v_seat_limit, 1),
      'active_suites', COALESCE(v_suites, '[]'::jsonb),
      'weekly_logging_consistency_pct', v_log_pct,
      'weekly_checkin_consistency_pct', v_checkin_pct,
      'estimated_monthly_income_pence', v_est_income_pence
    );
  END LOOP;

  RETURN jsonb_build_object(
    'team', jsonb_build_object(
      'id', v_team.id,
      'name', v_team.name,
      'owner_id', v_team.owner_id,
      'billing_mode', v_team.billing_mode,
      'created_at', v_team.created_at
    ),
    'members', v_members
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_team_dashboard_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_team_dashboard_summary(uuid) TO authenticated;


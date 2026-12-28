-- ==============================================================================
-- PASS 5A: PER-CLIENT SUITE ACCESS MATRIX, INVITE DEFAULTS & ROLLOUT TRACKING
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Canonical suite normalisation helper (maps legacy granular keys -> 3 suites)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalize_trainer_owned_suites(p_add_ons jsonb)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT mapped.suite_key
      FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(p_add_ons) = 'array' THEN p_add_ons ELSE '[]'::jsonb END
      ) AS raw_key(val)
      CROSS JOIN LATERAL (
        SELECT CASE lower(trim(raw_key.val))
          WHEN 'smart_kitchen' THEN 'smart_kitchen'
          WHEN 'smart_label_scanner' THEN 'smart_kitchen'
          WHEN 'recipe_ocr' THEN 'smart_kitchen'
          WHEN 'web_recipe_importer' THEN 'smart_kitchen'
          WHEN 'cooking_mode' THEN 'smart_kitchen'
          WHEN 'ai_meal_planner' THEN 'smart_kitchen'
          WHEN 'grocery_analytics' THEN 'smart_kitchen'
          WHEN 'flex_stack_builder' THEN 'smart_kitchen'
          WHEN 'coach_automation' THEN 'coach_automation'
          WHEN 'telemetry_flags' THEN 'coach_automation'
          WHEN 'push_triggers' THEN 'coach_automation'
          WHEN 'intelligent_coach_chat' THEN 'coach_automation'
          WHEN 'adaptive_performance' THEN 'adaptive_performance'
          WHEN 'adaptive_training_blueprint' THEN 'adaptive_performance'
          WHEN 'dynamic_activity_level' THEN 'adaptive_performance'
          ELSE NULL
        END AS suite_key
      ) AS mapped
      WHERE mapped.suite_key IS NOT NULL
      ORDER BY mapped.suite_key
    ),
    '{}'::text[]
  );
$$;

REVOKE ALL ON FUNCTION public.normalize_trainer_owned_suites(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.normalize_trainer_owned_suites(jsonb) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. Self-contained updated_at trigger & per-client suite access table
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.touch_tcsa_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.trainer_client_suite_access (
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  suite_key text NOT NULL CHECK (
    suite_key IN ('smart_kitchen', 'coach_automation', 'adaptive_performance')
  ),
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trainer_client_suite_access_pkey PRIMARY KEY (trainer_id, client_id, suite_key)
);

CREATE INDEX IF NOT EXISTS idx_tcsa_client_enabled
  ON public.trainer_client_suite_access (client_id, suite_key)
  WHERE enabled = true;

CREATE INDEX IF NOT EXISTS idx_tcsa_trainer_client
  ON public.trainer_client_suite_access (trainer_id, client_id);

DROP TRIGGER IF EXISTS trg_tcsa_updated_at ON public.trainer_client_suite_access;
CREATE TRIGGER trg_tcsa_updated_at
  BEFORE UPDATE ON public.trainer_client_suite_access
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_tcsa_updated_at();

ALTER TABLE public.trainer_client_suite_access ENABLE ROW LEVEL SECURITY;

-- Coaches can SELECT only their own rows; zero direct INSERT/UPDATE/DELETE policies.
-- Clients have zero direct SELECT policy (must call get_my_effective_coach_suites()).
DROP POLICY IF EXISTS "Trainers select own client suite access" ON public.trainer_client_suite_access;
CREATE POLICY "Trainers select own client suite access"
  ON public.trainer_client_suite_access
  FOR SELECT
  TO authenticated
  USING (trainer_id = (SELECT auth.uid()));


-- ------------------------------------------------------------------------------
-- 3. Lock down public.trainer_licenses so clients cannot inspect coach licences
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_pol record;
BEGIN
  FOR v_pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'trainer_licenses'
      AND cmd = 'SELECT'
      AND policyname <> 'Trainers can select own license'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.trainer_licenses', v_pol.policyname);
  END LOOP;
END
$$;

DROP POLICY IF EXISTS "Trainers can select own license" ON public.trainer_licenses;
CREATE POLICY "Trainers can select own license"
  ON public.trainer_licenses
  FOR SELECT
  TO authenticated
  USING (trainer_id = (SELECT auth.uid()));

-- ------------------------------------------------------------------------------
-- 4. Invite default-ON column & post-checkout rollout tracking column
-- ------------------------------------------------------------------------------
ALTER TABLE public.trainer_invites
  ADD COLUMN IF NOT EXISTS initial_enabled_suites text[] NULL;

ALTER TABLE public.trainer_invites
  DROP CONSTRAINT IF EXISTS trainer_invites_initial_enabled_suites_check;
ALTER TABLE public.trainer_invites
  ADD CONSTRAINT trainer_invites_initial_enabled_suites_check
  CHECK (
    initial_enabled_suites IS NULL
    OR initial_enabled_suites <@ ARRAY['smart_kitchen', 'coach_automation', 'adaptive_performance']::text[]
  );

ALTER TABLE public.trainer_licenses
  ADD COLUMN IF NOT EXISTS pending_rollout_suites text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.trainer_licenses
  DROP CONSTRAINT IF EXISTS trainer_licenses_pending_rollout_suites_check;
ALTER TABLE public.trainer_licenses
  ADD CONSTRAINT trainer_licenses_pending_rollout_suites_check
  CHECK (
    pending_rollout_suites <@ ARRAY['smart_kitchen', 'coach_automation', 'adaptive_performance']::text[]
  );

-- ------------------------------------------------------------------------------
-- 5. Safe client effective-suite RPC (exposes ONLY trainer_owns AND client_enabled)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_effective_coach_suites()
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trainer_id uuid;
  v_client_state text;
  v_is_banned boolean;
  v_owned text[];
  v_effective text[];
BEGIN
  IF v_uid IS NULL THEN
    RETURN '{}'::text[];
  END IF;

  SELECT p.trainer_id, COALESCE(p.client_state, 'active'), COALESCE(p.is_banned, false)
  INTO v_trainer_id, v_client_state, v_is_banned
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF NOT FOUND OR v_is_banned OR v_trainer_id IS NULL OR v_client_state = 'deactivated' THEN
    RETURN '{}'::text[];
  END IF;

  SELECT public.normalize_trainer_owned_suites(tl.add_ons)
  INTO v_owned
  FROM public.trainer_licenses tl
  WHERE tl.trainer_id = v_trainer_id
    AND tl.is_active = true
    AND (tl.expires_at IS NULL OR tl.expires_at > now())
  LIMIT 1;

  IF v_owned IS NULL OR cardinality(v_owned) = 0 THEN
    RETURN '{}'::text[];
  END IF;

  SELECT COALESCE(ARRAY_AGG(t.suite_key ORDER BY t.suite_key), '{}'::text[])
  INTO v_effective
  FROM public.trainer_client_suite_access t
  WHERE t.trainer_id = v_trainer_id
    AND t.client_id = v_uid
    AND t.enabled = true
    AND t.suite_key = ANY(v_owned);

  RETURN COALESCE(v_effective, '{}'::text[]);
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_effective_coach_suites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_effective_coach_suites() TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 6. Batched trainer matrix mutation RPC (deterministic diff + OFF -> ON list)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_trainer_client_suite_access(p_updates jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trainer_id uuid := auth.uid();
  v_role text;
  v_is_banned boolean;
  v_owned text[];
  v_item jsonb;
  v_client_id uuid;
  v_suite_key text;
  v_enabled boolean;
  v_pair_key text;
  v_seen_pairs text[] := '{}'::text[];
  v_prev_enabled boolean;
  v_valid_client boolean;
  v_updated_count integer := 0;
  v_unlocked_map jsonb := '{}'::jsonb;
  v_existing_arr jsonb;
  v_unlocked_list jsonb;
BEGIN
  IF v_trainer_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT p.role, COALESCE(p.is_banned, false)
  INTO v_role, v_is_banned
  FROM public.profiles p
  WHERE p.id = v_trainer_id;

  IF NOT FOUND OR v_is_banned THEN
    RAISE EXCEPTION 'Forbidden: account access is restricted.' USING ERRCODE = '42501';
  END IF;

  IF v_role <> 'trainer' THEN
    RAISE EXCEPTION 'Forbidden: coach role required.' USING ERRCODE = '42501';
  END IF;

  IF p_updates IS NULL OR jsonb_typeof(p_updates) <> 'array' THEN
    RAISE EXCEPTION 'Invalid payload: updates must be a JSON array.';
  END IF;

  IF jsonb_array_length(p_updates) > 500 THEN
    RAISE EXCEPTION 'Too many updates in a single batch (max 500).';
  END IF;

  SELECT public.normalize_trainer_owned_suites(tl.add_ons)
  INTO v_owned
  FROM public.trainer_licenses tl
  WHERE tl.trainer_id = v_trainer_id
    AND tl.is_active = true
    AND (tl.expires_at IS NULL OR tl.expires_at > now())
  LIMIT 1;

  v_owned := COALESCE(v_owned, '{}'::text[]);

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_updates)
  LOOP
    IF jsonb_typeof(v_item) <> 'object' OR jsonb_typeof(v_item->'enabled') <> 'boolean' THEN
      RAISE EXCEPTION 'Invalid access update entry.';
    END IF;

    v_client_id := NULLIF(trim(COALESCE(v_item->>'client_id', '')), '')::uuid;
    v_suite_key := lower(trim(COALESCE(v_item->>'suite_key', '')));
    v_enabled := (v_item->>'enabled')::boolean;

    IF v_client_id IS NULL OR v_suite_key NOT IN ('smart_kitchen', 'coach_automation', 'adaptive_performance') THEN
      RAISE EXCEPTION 'Invalid access update entry.';
    END IF;

    v_pair_key := v_client_id::text || ':' || v_suite_key;
    IF v_pair_key = ANY(v_seen_pairs) THEN
      RAISE EXCEPTION 'Duplicate client and suite entry in batch: %.', v_pair_key;
    END IF;
    v_seen_pairs := array_append(v_seen_pairs, v_pair_key);

    IF v_enabled = true AND NOT (v_suite_key = ANY(v_owned)) THEN
      RAISE EXCEPTION 'Forbidden: you do not hold an active licence for suite %.', v_suite_key
        USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.profiles c
      WHERE c.id = v_client_id
        AND c.trainer_id = v_trainer_id
        AND COALESCE(c.client_state, 'active') <> 'deactivated'
        AND COALESCE(c.is_banned, false) = false
    ) INTO v_valid_client;

    IF NOT v_valid_client THEN
      RAISE EXCEPTION 'Forbidden: client % is not actively linked to your roster.', v_client_id
        USING ERRCODE = '42501';
    END IF;

    SELECT t.enabled INTO v_prev_enabled
    FROM public.trainer_client_suite_access t
    WHERE t.trainer_id = v_trainer_id
      AND t.client_id = v_client_id
      AND t.suite_key = v_suite_key;

    v_prev_enabled := COALESCE(v_prev_enabled, false);

    INSERT INTO public.trainer_client_suite_access (trainer_id, client_id, suite_key, enabled)
    VALUES (v_trainer_id, v_client_id, v_suite_key, v_enabled)
    ON CONFLICT (trainer_id, client_id, suite_key)
    DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now();

    v_updated_count := v_updated_count + 1;

    IF v_prev_enabled = false AND v_enabled = true THEN
      v_existing_arr := COALESCE(v_unlocked_map->(v_client_id::text), '[]'::jsonb);
      IF NOT (v_existing_arr @> to_jsonb(v_suite_key)) THEN
        v_unlocked_map := jsonb_set(
          v_unlocked_map,
          ARRAY[v_client_id::text],
          v_existing_arr || jsonb_build_array(v_suite_key),
          true
        );
      END IF;
    END IF;
  END LOOP;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('client_id', kv.key, 'unlocked_suites', kv.value)
    ),
    '[]'::jsonb
  )
  INTO v_unlocked_list
  FROM jsonb_each(v_unlocked_map) AS kv(key, value);

  RETURN jsonb_build_object(
    'updated_count', v_updated_count,
    'unlocked_by_client', v_unlocked_list
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_trainer_client_suite_access(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_trainer_client_suite_access(jsonb) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 7. Dismiss pending post-checkout rollout suites RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dismiss_pending_rollout_suites(p_suites text[])
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trainer_id uuid := auth.uid();
  v_role text;
  v_is_banned boolean;
  v_remaining text[];
BEGIN
  IF v_trainer_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT p.role, COALESCE(p.is_banned, false)
  INTO v_role, v_is_banned
  FROM public.profiles p
  WHERE p.id = v_trainer_id;

  IF NOT FOUND OR v_is_banned THEN
    RAISE EXCEPTION 'Forbidden: account access is restricted.' USING ERRCODE = '42501';
  END IF;

  IF v_role <> 'trainer' THEN
    RAISE EXCEPTION 'Forbidden: coach role required.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.trainer_licenses tl
  SET
    pending_rollout_suites = COALESCE(
      ARRAY(
        SELECT s
        FROM unnest(tl.pending_rollout_suites) AS s
        WHERE NOT (s = ANY(COALESCE(p_suites, '{}'::text[])))
      ),
      '{}'::text[]
    ),
    updated_at = now()
  WHERE tl.trainer_id = v_trainer_id
  RETURNING tl.pending_rollout_suites INTO v_remaining;

  RETURN COALESCE(v_remaining, '{}'::text[]);
END;
$$;

REVOKE ALL ON FUNCTION public.dismiss_pending_rollout_suites(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dismiss_pending_rollout_suites(text[]) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 8. Update consume_trainer_invite() to apply initial_enabled_suites atomically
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
  v_caller_banned boolean := false;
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

  SELECT COALESCE(p.is_banned, false) INTO v_caller_banned
  FROM public.profiles p
  WHERE p.id = v_caller_id;

  IF v_caller_banned THEN
    RAISE EXCEPTION 'Forbidden: account access is restricted.' USING ERRCODE = '42501';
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

  FOREACH v_suite IN ARRAY ARRAY['smart_kitchen', 'coach_automation', 'adaptive_performance']::text[]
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
-- 9. One-time idempotent backfill for currently active/frozen linked clients
-- ------------------------------------------------------------------------------
INSERT INTO public.trainer_client_suite_access (trainer_id, client_id, suite_key, enabled)
SELECT
  c.trainer_id,
  c.id AS client_id,
  s.suite_key,
  true AS enabled
FROM public.profiles c
JOIN public.trainer_licenses tl
  ON tl.trainer_id = c.trainer_id
  AND tl.is_active = true
  AND (tl.expires_at IS NULL OR tl.expires_at > now())
CROSS JOIN LATERAL unnest(public.normalize_trainer_owned_suites(tl.add_ons)) AS s(suite_key)
WHERE c.trainer_id IS NOT NULL
  AND COALESCE(c.client_state, 'active') <> 'deactivated'
ON CONFLICT (trainer_id, client_id, suite_key) DO NOTHING;




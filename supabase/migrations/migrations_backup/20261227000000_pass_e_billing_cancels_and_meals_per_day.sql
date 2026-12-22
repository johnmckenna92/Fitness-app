-- ==============================================================================
-- PASS E1: BILLING CANCELLATION METADATA & MEALS PER DAY SYNC
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Scheduled cancellation metadata on public.trainer_licenses
-- ------------------------------------------------------------------------------
ALTER TABLE public.trainer_licenses
  ADD COLUMN IF NOT EXISTS seats_cancel_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS addon_cancel_at jsonb NOT NULL DEFAULT '{}'::jsonb;

-- ------------------------------------------------------------------------------
-- 2. meals_per_day on public.trainer_invites & defensive check on public.profiles
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS meals_per_day integer DEFAULT 4;

ALTER TABLE public.trainer_invites
  ADD COLUMN IF NOT EXISTS meals_per_day integer NULL;

ALTER TABLE public.trainer_invites
  DROP CONSTRAINT IF EXISTS trainer_invites_meals_per_day_check;
ALTER TABLE public.trainer_invites
  ADD CONSTRAINT trainer_invites_meals_per_day_check
  CHECK (meals_per_day IS NULL OR meals_per_day BETWEEN 3 AND 6);

-- ------------------------------------------------------------------------------
-- 3. Safe Meal Slot Sync RPC (soft-deactivates old slots, preserves daily_logs)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_client_meal_slots_for_count(
  p_client_id uuid,
  p_meals_per_day integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_is_banned boolean := false;
  v_is_linked_trainer boolean := false;
BEGIN
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'Client ID is required.';
  END IF;

  IF p_meals_per_day IS NULL OR p_meals_per_day < 3 OR p_meals_per_day > 6 THEN
    RAISE EXCEPTION 'Meals per day must be between 3 and 6.';
  END IF;

  IF v_caller_id IS NOT NULL THEN
    SELECT COALESCE(p.is_banned, false) INTO v_is_banned
    FROM public.profiles p
    WHERE p.id = v_caller_id;

    IF v_is_banned THEN
      RAISE EXCEPTION 'Forbidden: account access is restricted.' USING ERRCODE = '42501';
    END IF;

    IF v_caller_id <> p_client_id THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.profiles c
        WHERE c.id = p_client_id
          AND c.trainer_id = v_caller_id
          AND COALESCE(c.client_state, 'active') <> 'deactivated'
      ) INTO v_is_linked_trainer;

      IF NOT v_is_linked_trainer THEN
        RAISE EXCEPTION 'Forbidden: not authorised to update meal slots for this client.' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  -- Soft-deactivate existing active slots (preserves daily_logs.slot_id FK rows
  -- and clears the partial unique index idx_user_meal_slots_unique_active_name)
  UPDATE public.user_meal_slots
  SET is_active = false, updated_at = now()
  WHERE user_id = p_client_id
    AND is_active = true;

  IF p_meals_per_day = 3 THEN
    INSERT INTO public.user_meal_slots (user_id, name, base_category, calorie_share_pct, sort_order, is_active)
    VALUES
      (p_client_id, 'Breakfast', 'breakfast', 30.00, 0, true),
      (p_client_id, 'Lunch',     'lunch',     35.00, 1, true),
      (p_client_id, 'Dinner',    'dinner',    35.00, 2, true);
  ELSIF p_meals_per_day = 4 THEN
    INSERT INTO public.user_meal_slots (user_id, name, base_category, calorie_share_pct, sort_order, is_active)
    VALUES
      (p_client_id, 'Breakfast', 'breakfast', 25.00, 0, true),
      (p_client_id, 'Lunch',     'lunch',     35.00, 1, true),
      (p_client_id, 'Dinner',    'dinner',    30.00, 2, true),
      (p_client_id, 'Snack',     'snack',     10.00, 3, true);
  ELSIF p_meals_per_day = 5 THEN
    INSERT INTO public.user_meal_slots (user_id, name, base_category, calorie_share_pct, sort_order, is_active)
    VALUES
      (p_client_id, 'Breakfast',         'breakfast', 20.00, 0, true),
      (p_client_id, 'Mid-Morning Snack', 'snack',     10.00, 1, true),
      (p_client_id, 'Lunch',             'lunch',     30.00, 2, true),
      (p_client_id, 'Afternoon Snack',   'snack',     10.00, 3, true),
      (p_client_id, 'Dinner',            'dinner',    30.00, 4, true);
  ELSE
    INSERT INTO public.user_meal_slots (user_id, name, base_category, calorie_share_pct, sort_order, is_active)
    VALUES
      (p_client_id, 'Breakfast',     'breakfast', 20.00, 0, true),
      (p_client_id, 'Mid-Morning',   'snack',     10.00, 1, true),
      (p_client_id, 'Lunch',         'lunch',     25.00, 2, true),
      (p_client_id, 'Afternoon',     'snack',     10.00, 3, true),
      (p_client_id, 'Dinner',        'dinner',    25.00, 4, true),
      (p_client_id, 'Evening Snack', 'snack',     10.00, 5, true);
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'true', true);
  UPDATE public.profiles
  SET meals_per_day = p_meals_per_day, updated_at = now()
  WHERE id = p_client_id;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_client_meal_slots_for_count(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_client_meal_slots_for_count(uuid, integer) TO authenticated, service_role;


-- ------------------------------------------------------------------------------
-- 4. Update public.consume_trainer_invite (preserving exact parameter signature)
-- ------------------------------------------------------------------------------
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
  v_max_clients integer := 1;
  v_occupied_seats integer := 0;
  v_has_prefilled_targets boolean := false;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NOT NULL AND p_user_id <> v_caller_id THEN
    RAISE EXCEPTION 'Forbidden: cannot consume invite for another user.' USING ERRCODE = '42501';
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

  PERFORM pg_advisory_xact_lock(
    hashtextextended('trainer_seat_cap:' || v_invite.trainer_id::text, 0)
  );

  SELECT COALESCE(tl.max_clients, 1) INTO v_max_clients
  FROM public.trainer_licenses tl
  WHERE tl.trainer_id = v_invite.trainer_id
    AND tl.is_active = true
    AND (tl.expires_at IS NULL OR tl.expires_at > now())
  LIMIT 1;

  IF NOT FOUND THEN
    v_max_clients := 1;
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

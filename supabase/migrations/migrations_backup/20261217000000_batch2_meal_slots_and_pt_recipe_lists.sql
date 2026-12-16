-- ==============================================================================
-- BATCH 2: CUSTOM MEAL SLOTS & PT CURATED RECIPE LISTS (MANUAL EXECUTION ONLY)
-- Run in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- 0. Shared updated_at trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ==============================================================================
-- 1. CUSTOM MEAL SLOTS (public.user_meal_slots) & DAILY LOGS BRIDGE
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.user_meal_slots (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 40),
  base_category text NOT NULL CHECK (base_category IN ('breakfast', 'lunch', 'dinner', 'snack')),
  calorie_share_pct numeric(5, 2) NOT NULL DEFAULT 25.00 CHECK (calorie_share_pct >= 0 AND calorie_share_pct <= 100),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT user_meal_slots_pkey PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_user_meal_slots_user_active_order
  ON public.user_meal_slots (user_id, is_active, sort_order, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_meal_slots_unique_active_name
  ON public.user_meal_slots (user_id, lower(trim(name)))
  WHERE is_active = true;

DROP TRIGGER IF EXISTS trg_user_meal_slots_updated_at ON public.user_meal_slots;
CREATE TRIGGER trg_user_meal_slots_updated_at
  BEFORE UPDATE ON public.user_meal_slots
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.user_meal_slots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users and linked trainers select user_meal_slots" ON public.user_meal_slots;
CREATE POLICY "Users and linked trainers select user_meal_slots"
  ON public.user_meal_slots FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = user_meal_slots.user_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Users and linked trainers insert user_meal_slots" ON public.user_meal_slots;
CREATE POLICY "Users and linked trainers insert user_meal_slots"
  ON public.user_meal_slots FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = user_meal_slots.user_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Users and linked trainers update user_meal_slots" ON public.user_meal_slots;
CREATE POLICY "Users and linked trainers update user_meal_slots"
  ON public.user_meal_slots FOR UPDATE TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = user_meal_slots.user_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
    )
  )
  WITH CHECK (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = user_meal_slots.user_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Users and linked trainers delete user_meal_slots" ON public.user_meal_slots;
CREATE POLICY "Users and linked trainers delete user_meal_slots"
  ON public.user_meal_slots FOR DELETE TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = user_meal_slots.user_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
    )
  );

-- Food logging bridge on public.daily_logs (preserves meal_type CHECK constraint & legacy rows)
ALTER TABLE public.daily_logs
  ADD COLUMN IF NOT EXISTS slot_id uuid REFERENCES public.user_meal_slots(id) ON DELETE SET NULL;

ALTER TABLE public.daily_logs
  ADD COLUMN IF NOT EXISTS slot_label text;

CREATE INDEX IF NOT EXISTS idx_daily_logs_user_slot_logged_at
  ON public.daily_logs (user_id, slot_id, logged_at DESC)
  WHERE slot_id IS NOT NULL;

-- Auto-seed helper & trigger for new users + idempotent backfill for existing users
CREATE OR REPLACE FUNCTION public.seed_default_user_meal_slots(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.user_meal_slots WHERE user_id = p_user_id
  ) THEN
    INSERT INTO public.user_meal_slots (user_id, name, base_category, calorie_share_pct, sort_order, is_active)
    VALUES
      (p_user_id, 'Breakfast', 'breakfast', 25.00, 0, true),
      (p_user_id, 'Lunch',     'lunch',     35.00, 1, true),
      (p_user_id, 'Dinner',    'dinner',    30.00, 2, true),
      (p_user_id, 'Snack',     'snack',     10.00, 3, true);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.seed_default_user_meal_slots(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seed_default_user_meal_slots(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.trg_fn_seed_default_user_meal_slots()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.seed_default_user_meal_slots(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seed_default_user_meal_slots ON public.profiles;
CREATE TRIGGER trg_seed_default_user_meal_slots
  AFTER INSERT ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_seed_default_user_meal_slots();

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT p.id
    FROM public.profiles p
    WHERE NOT EXISTS (
      SELECT 1 FROM public.user_meal_slots ums WHERE ums.user_id = p.id
    )
  LOOP
    PERFORM public.seed_default_user_meal_slots(r.id);
  END LOOP;
END $$;

-- ==============================================================================
-- 2. SMART KITCHEN ENTITLEMENT HELPER FOR PT CURATED LISTS
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.trainer_has_smart_kitchen(p_trainer_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    JOIN public.trainer_licenses tl ON tl.trainer_id = p.id
    WHERE p.id = p_trainer_id
      AND p.role = 'trainer'
      AND COALESCE(p.is_banned, false) = false
      AND tl.is_active = true
      AND (tl.expires_at IS NULL OR tl.expires_at > now())
      AND tl.add_ons ?| ARRAY[
        'smart_kitchen',
        'ai_meal_planner',
        'smart_label_scanner',
        'recipe_ocr',
        'web_recipe_importer',
        'cooking_mode',
        'grocery_analytics'
      ]
  );
$$;

REVOKE ALL ON FUNCTION public.trainer_has_smart_kitchen(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trainer_has_smart_kitchen(uuid) TO authenticated, service_role;

-- ==============================================================================
-- 3. PT CURATED RECIPE LISTS (trainer_recipe_lists, trainer_recipe_list_items, client_assigned_lists)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.trainer_recipe_lists (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  description text,
  base_category text CHECK (base_category IS NULL OR base_category IN ('breakfast', 'lunch', 'dinner', 'snack')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT trainer_recipe_lists_pkey PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_trainer_recipe_lists_trainer_active
  ON public.trainer_recipe_lists (trainer_id, is_active, updated_at DESC);

DROP TRIGGER IF EXISTS trg_trainer_recipe_lists_updated_at ON public.trainer_recipe_lists;
CREATE TRIGGER trg_trainer_recipe_lists_updated_at
  BEFORE UPDATE ON public.trainer_recipe_lists
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.trainer_recipe_list_items (
  list_id uuid NOT NULL REFERENCES public.trainer_recipe_lists(id) ON DELETE CASCADE,
  recipe_id bigint NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  notes text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT trainer_recipe_list_items_pkey PRIMARY KEY (list_id, recipe_id)
);

CREATE INDEX IF NOT EXISTS idx_trainer_recipe_list_items_recipe
  ON public.trainer_recipe_list_items (recipe_id);

CREATE TABLE IF NOT EXISTS public.client_assigned_lists (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  list_id uuid NOT NULL REFERENCES public.trainer_recipe_lists(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'boost' CHECK (mode IN ('boost', 'restrict')),
  is_active boolean NOT NULL DEFAULT true,
  assigned_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT client_assigned_lists_pkey PRIMARY KEY (id),
  CONSTRAINT client_assigned_lists_client_list_unique UNIQUE (client_id, list_id)
);

-- Enable RLS
ALTER TABLE public.trainer_recipe_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trainer_recipe_list_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_assigned_lists ENABLE ROW LEVEL SECURITY;

-- RLS: public.client_assigned_lists
-- Guardrail: SELECT policy MUST NOT reference public.trainer_recipe_lists to prevent 42P17 infinite recursion.
DROP POLICY IF EXISTS "Trainers and active linked clients select client_assigned_lists" ON public.client_assigned_lists;
CREATE POLICY "Trainers and active linked clients select client_assigned_lists"
  ON public.client_assigned_lists FOR SELECT TO authenticated
  USING (
    trainer_id = auth.uid()
    OR (
      client_id = auth.uid()
      AND EXISTS (
        SELECT 1 FROM public.profiles me
        WHERE me.id = auth.uid()
          AND me.trainer_id = client_assigned_lists.trainer_id
          AND COALESCE(me.client_state, 'active') <> 'deactivated'
      )
    )
  );

DROP POLICY IF EXISTS "Entitled trainers insert client_assigned_lists" ON public.client_assigned_lists;
CREATE POLICY "Entitled trainers insert client_assigned_lists"
  ON public.client_assigned_lists FOR INSERT TO authenticated
  WITH CHECK (
    trainer_id = auth.uid()
    AND public.trainer_has_smart_kitchen(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.trainer_recipe_lists l
      WHERE l.id = client_assigned_lists.list_id
        AND l.trainer_id = auth.uid()
        AND l.is_active = true
    )
    AND EXISTS (
      SELECT 1 FROM public.profiles c
      WHERE c.id = client_assigned_lists.client_id
        AND c.trainer_id = auth.uid()
        AND COALESCE(c.client_state, 'active') <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Entitled trainers update client_assigned_lists" ON public.client_assigned_lists;
CREATE POLICY "Entitled trainers update client_assigned_lists"
  ON public.client_assigned_lists FOR UPDATE TO authenticated
  USING (trainer_id = auth.uid())
  WITH CHECK (
    trainer_id = auth.uid()
    AND public.trainer_has_smart_kitchen(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.trainer_recipe_lists l
      WHERE l.id = client_assigned_lists.list_id
        AND l.trainer_id = auth.uid()
        AND l.is_active = true
    )
    AND EXISTS (
      SELECT 1 FROM public.profiles c
      WHERE c.id = client_assigned_lists.client_id
        AND c.trainer_id = auth.uid()
        AND COALESCE(c.client_state, 'active') <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Trainers delete client_assigned_lists" ON public.client_assigned_lists;
CREATE POLICY "Trainers delete client_assigned_lists"
  ON public.client_assigned_lists FOR DELETE TO authenticated
  USING (trainer_id = auth.uid());

-- RLS: public.trainer_recipe_lists
DROP POLICY IF EXISTS "Trainers and assigned active clients select trainer_recipe_lists" ON public.trainer_recipe_lists;
CREATE POLICY "Trainers and assigned active clients select trainer_recipe_lists"
  ON public.trainer_recipe_lists FOR SELECT TO authenticated
  USING (
    trainer_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.client_assigned_lists cal
      JOIN public.profiles me ON me.id = auth.uid()
      WHERE cal.list_id = trainer_recipe_lists.id
        AND cal.client_id = auth.uid()
        AND cal.is_active = true
        AND me.trainer_id = trainer_recipe_lists.trainer_id
        AND COALESCE(me.client_state, 'active') <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Entitled trainers insert trainer_recipe_lists" ON public.trainer_recipe_lists;
CREATE POLICY "Entitled trainers insert trainer_recipe_lists"
  ON public.trainer_recipe_lists FOR INSERT TO authenticated
  WITH CHECK (
    trainer_id = auth.uid()
    AND public.trainer_has_smart_kitchen(auth.uid())
  );

DROP POLICY IF EXISTS "Entitled trainers update trainer_recipe_lists" ON public.trainer_recipe_lists;
CREATE POLICY "Entitled trainers update trainer_recipe_lists"
  ON public.trainer_recipe_lists FOR UPDATE TO authenticated
  USING (trainer_id = auth.uid())
  WITH CHECK (
    trainer_id = auth.uid()
    AND public.trainer_has_smart_kitchen(auth.uid())
  );

DROP POLICY IF EXISTS "Trainers delete trainer_recipe_lists" ON public.trainer_recipe_lists;
CREATE POLICY "Trainers delete trainer_recipe_lists"
  ON public.trainer_recipe_lists FOR DELETE TO authenticated
  USING (trainer_id = auth.uid());

-- RLS: public.trainer_recipe_list_items
DROP POLICY IF EXISTS "Trainers and assigned active clients select trainer_recipe_list_items" ON public.trainer_recipe_list_items;
CREATE POLICY "Trainers and assigned active clients select trainer_recipe_list_items"
  ON public.trainer_recipe_list_items FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.trainer_recipe_lists l
      WHERE l.id = trainer_recipe_list_items.list_id
        AND l.trainer_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.client_assigned_lists cal
      JOIN public.profiles me ON me.id = auth.uid()
      WHERE cal.list_id = trainer_recipe_list_items.list_id
        AND cal.client_id = auth.uid()
        AND cal.is_active = true
        AND me.trainer_id = cal.trainer_id
        AND COALESCE(me.client_state, 'active') <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Entitled trainers insert trainer_recipe_list_items" ON public.trainer_recipe_list_items;
CREATE POLICY "Entitled trainers insert trainer_recipe_list_items"
  ON public.trainer_recipe_list_items FOR INSERT TO authenticated
  WITH CHECK (
    public.trainer_has_smart_kitchen(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.trainer_recipe_lists l
      WHERE l.id = trainer_recipe_list_items.list_id
        AND l.trainer_id = auth.uid()
    )
    AND EXISTS (
      SELECT 1 FROM public.recipes r
      WHERE r.id = trainer_recipe_list_items.recipe_id
        AND r.source <> 'fatsecret_cache'
        AND (
          (r.source = 'macrostack_catalog' AND r.has_valid_image = true)
          OR (r.is_community = true AND r.moderation_status = 'approved' AND r.has_valid_image = true)
          OR r.user_id = auth.uid()
        )
    )
  );

DROP POLICY IF EXISTS "Entitled trainers update trainer_recipe_list_items" ON public.trainer_recipe_list_items;
CREATE POLICY "Entitled trainers update trainer_recipe_list_items"
  ON public.trainer_recipe_list_items FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.trainer_recipe_lists l
      WHERE l.id = trainer_recipe_list_items.list_id
        AND l.trainer_id = auth.uid()
    )
  )
  WITH CHECK (
    public.trainer_has_smart_kitchen(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.trainer_recipe_lists l
      WHERE l.id = trainer_recipe_list_items.list_id
        AND l.trainer_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Trainers delete trainer_recipe_list_items" ON public.trainer_recipe_list_items;
CREATE POLICY "Trainers delete trainer_recipe_list_items"
  ON public.trainer_recipe_list_items FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.trainer_recipe_lists l
      WHERE l.id = trainer_recipe_list_items.list_id
        AND l.trainer_id = auth.uid()
    )
  );



CREATE INDEX IF NOT EXISTS idx_client_assigned_lists_client_active
  ON public.client_assigned_lists (client_id, is_active);

CREATE INDEX IF NOT EXISTS idx_client_assigned_lists_trainer
  ON public.client_assigned_lists (trainer_id, list_id);

DROP TRIGGER IF EXISTS trg_client_assigned_lists_updated_at ON public.client_assigned_lists;
CREATE TRIGGER trg_client_assigned_lists_updated_at
  BEFORE UPDATE ON public.client_assigned_lists
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Track B: The Meal Engine (Coach Master Templates -> Client Daily Instances)
-- Note: Apply manually via Supabase SQL Editor or reviewable migration workflow.

-- 1. Ensure RLS & Coach access on existing public.meal_plans (backward compatible)
ALTER TABLE IF EXISTS public.meal_plans ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'meal_plans' AND policyname = 'Users manage own meal_plans'
  ) THEN
    CREATE POLICY "Users manage own meal_plans"
      ON public.meal_plans
      FOR ALL
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'meal_plans' AND policyname = 'Linked trainers manage client meal_plans'
  ) THEN
    CREATE POLICY "Linked trainers manage client meal_plans"
      ON public.meal_plans
      FOR ALL
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = meal_plans.user_id
            AND p.trainer_id = auth.uid()
            AND COALESCE(p.client_state, 'active') <> 'deactivated'
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = meal_plans.user_id
            AND p.trainer_id = auth.uid()
            AND COALESCE(p.client_state, 'active') <> 'deactivated'
        )
      );
  END IF;
END $$;

-- 2. Coach Master Templates
CREATE TABLE IF NOT EXISTS public.coach_meal_templates (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  target_calories integer,
  target_protein integer,
  target_carbs integer,
  target_fats integer,
  training_day_slots jsonb NOT NULL DEFAULT '[]'::jsonb,
  rest_day_slots jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT coach_meal_templates_pkey PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_coach_meal_templates_trainer
  ON public.coach_meal_templates(trainer_id, is_active);

ALTER TABLE public.coach_meal_templates ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'coach_meal_templates' AND policyname = 'Trainers manage own meal templates'
  ) THEN
    CREATE POLICY "Trainers manage own meal templates"
      ON public.coach_meal_templates
      FOR ALL
      USING (auth.uid() = trainer_id)
      WITH CHECK (auth.uid() = trainer_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'coach_meal_templates' AND policyname = 'Assigned clients read coach meal templates'
  ) THEN
    CREATE POLICY "Assigned clients read coach meal templates"
      ON public.coach_meal_templates
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.trainer_id = coach_meal_templates.trainer_id
            AND COALESCE(p.client_state, 'active') <> 'deactivated'
        )
      );
  END IF;
END $$;

-- 3. Link assigned template on profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS assigned_meal_template_id uuid REFERENCES public.coach_meal_templates(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_assigned_meal_template
  ON public.profiles(assigned_meal_template_id)
  WHERE assigned_meal_template_id IS NOT NULL;

-- 4. Client Daily Meal Instances (materialized per client + date)
CREATE TABLE IF NOT EXISTS public.client_daily_meal_instances (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  trainer_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  template_id uuid REFERENCES public.coach_meal_templates(id) ON DELETE SET NULL,
  instance_date date NOT NULL,
  is_training_day boolean NOT NULL DEFAULT true,
  target_calories integer NOT NULL DEFAULT 2200,
  target_protein integer NOT NULL DEFAULT 140,
  target_carbs integer NOT NULL DEFAULT 200,
  target_fats integer NOT NULL DEFAULT 65,
  slots jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT client_daily_meal_instances_pkey PRIMARY KEY (id),
  CONSTRAINT client_daily_meal_instances_user_date_unique UNIQUE (user_id, instance_date)
);

CREATE INDEX IF NOT EXISTS idx_client_daily_meal_instances_user_date
  ON public.client_daily_meal_instances(user_id, instance_date DESC);

CREATE INDEX IF NOT EXISTS idx_client_daily_meal_instances_trainer_date
  ON public.client_daily_meal_instances(trainer_id, instance_date DESC);

ALTER TABLE public.client_daily_meal_instances ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'client_daily_meal_instances' AND policyname = 'Clients manage own daily meal instances'
  ) THEN
    CREATE POLICY "Clients manage own daily meal instances"
      ON public.client_daily_meal_instances
      FOR ALL
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'client_daily_meal_instances' AND policyname = 'Linked trainers manage client daily meal instances'
  ) THEN
    CREATE POLICY "Linked trainers manage client daily meal instances"
      ON public.client_daily_meal_instances
      FOR ALL
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = client_daily_meal_instances.user_id
            AND p.trainer_id = auth.uid()
            AND COALESCE(p.client_state, 'active') <> 'deactivated'
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = client_daily_meal_instances.user_id
            AND p.trainer_id = auth.uid()
            AND COALESCE(p.client_state, 'active') <> 'deactivated'
        )
      );
  END IF;
END $$;

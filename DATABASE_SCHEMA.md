-- WARNING: This schema is for context only and is not meant to be run.
-- Table order and constraints may not be valid for execution.

-- Extensions
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

CREATE TABLE public.profiles (
  id uuid NOT NULL,
  full_name text,
  target_calories integer DEFAULT 2000,
  target_protein integer DEFAULT 150,
  meals_per_day integer DEFAULT 4,
  subscription_status text DEFAULT 'free'::text,
  updated_at timestamp with time zone DEFAULT now(),
  pt_notes text,
  target_carbs integer,
  target_fats integer,
  is_pro boolean DEFAULT false,
  avatar_url text,
  goals ARRAY,
  macro_variance integer DEFAULT 20,
  height numeric,
  weight numeric,
  trainer_id uuid,
  age integer,
  sex text,
  activity_level text,
  role text NOT NULL DEFAULT 'client'::text CHECK (role = ANY (ARRAY['client'::text, 'trainer'::text])),
  stripe_customer_id text,
  subscription_tier text,
  account_status text NOT NULL DEFAULT 'active'::text CHECK (account_status = ANY (ARRAY['active'::text, 'pending'::text, 'inactive'::text, 'pending_deletion'::text, 'locked_trainer_revoked'::text])),
  trainer_bio text,
  protocol_notes text,
  account_number text UNIQUE,
  client_state text NOT NULL DEFAULT 'active'::text CHECK (client_state = ANY (ARRAY['active'::text, 'frozen'::text, 'deactivated'::text])),
  use_custom_layout boolean DEFAULT false,
  custom_home_layout jsonb DEFAULT '[]'::jsonb,
  credentials ARRAY DEFAULT '{}'::text[],
  certification_links jsonb DEFAULT '[]'::jsonb,
  self_managed_macros boolean DEFAULT false,
  expo_push_token text,
  deleted_at timestamp with time zone,
  beta_tester boolean DEFAULT false,
  target_macros jsonb,
  taste_profile extensions.vector(1536),
  hard_exclusions ARRAY DEFAULT '{}'::text[],
  daily_url_extractions_used integer DEFAULT 0,
  daily_image_extractions_used integer DEFAULT 0,
  last_extraction_date date DEFAULT CURRENT_DATE,
  training_days smallint[] NOT NULL DEFAULT '{1,3,5}'::smallint[],
  training_day_mode text NOT NULL DEFAULT 'manual'::text CHECK (training_day_mode = ANY (ARRAY['manual'::text, 'adaptive'::text])),
  dynamic_activity_enabled boolean NOT NULL DEFAULT false,
  coach_memory_summary text,
  is_banned boolean NOT NULL DEFAULT false,
  banned_reason text,
  trial_tier text CHECK (trial_tier IS NULL OR trial_tier = ANY (ARRAY['pro'::text, 'athlete'::text])),
  trial_ends_at timestamp with time zone,
  is_super_admin boolean NOT NULL DEFAULT false,
  dietary_preferences text[] DEFAULT '{}'::text[],
  CONSTRAINT profiles_pkey PRIMARY KEY (id),
  CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id),
  CONSTRAINT profiles_trainer_id_fkey FOREIGN KEY (trainer_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.user_preferences (
  user_id uuid NOT NULL,
  liked_recipe_ids ARRAY DEFAULT '{}'::bigint[],
  disliked_recipe_ids ARRAY DEFAULT '{}'::bigint[],
  liked_tags ARRAY DEFAULT '{}'::text[],
  disliked_tags ARRAY DEFAULT '{}'::text[],
  liked_ingredients ARRAY DEFAULT '{}'::text[],
  disliked_ingredients ARRAY DEFAULT '{}'::text[],
  preferred_tags jsonb DEFAULT '{}'::jsonb,
  last_swipe_timestamp timestamp with time zone,
  look_alike_dictionary jsonb DEFAULT '{"avgProtein": 0, "avgCalories": 0, "preferredTags": [], "preferredCuisines": [], "preferredIngredients": []}'::jsonb,
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT user_preferences_pkey PRIMARY KEY (user_id),
  CONSTRAINT user_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.recipes (
  id bigint NOT NULL,
  title text NOT NULL,
  images jsonb,
  tags jsonb,
  ingredients jsonb,
  ingredient_quantities jsonb,
  instructions jsonb,
  calories numeric,
  fats numeric,
  saturated_fats numeric,
  cholesterol numeric,
  sodium numeric,
  carbs numeric,
  fiber numeric,
  sugar numeric,
  protein numeric,
  servings numeric,
  cook_time text,
  prep_time text,
  total_time text,
  image_url text,
  has_valid_image boolean DEFAULT false,
  fatsecret_recipe_id text UNIQUE,
  embedding extensions.vector(1536),
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  visibility text DEFAULT 'public'::text CHECK (visibility = ANY (ARRAY['public'::text, 'private'::text])),
  image_type text,
  CONSTRAINT recipes_pkey PRIMARY KEY (id)
);

-- Row-Level Security (RLS) Policies: recipes (Private vs Community Sharing)
-- - Insert: auth.uid() = user_id
-- - Select: visibility = 'public' OR auth.uid() = user_id
-- - Update: auth.uid() = user_id
-- - Delete: auth.uid() = user_id

CREATE TABLE public.daily_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  meal_type text NOT NULL CHECK (meal_type = ANY (ARRAY['Breakfast'::text, 'Lunch'::text, 'Dinner'::text, 'Snack'::text])),
  food_name text NOT NULL,
  barcode text,
  calories integer NOT NULL,
  protein numeric NOT NULL,
  carbs numeric NOT NULL,
  fats numeric NOT NULL,
  serving_size numeric NOT NULL,
  serving_unit text NOT NULL DEFAULT 'g'::text CHECK (serving_unit = ANY (ARRAY['g'::text, 'serving'::text])),
  logged_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT daily_logs_pkey PRIMARY KEY (id),
  CONSTRAINT daily_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.shopping_list_history (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text NOT NULL,
  raw_ingredients ARRAY DEFAULT '{}'::text[],
  sections jsonb DEFAULT '[]'::jsonb,
  total_items integer DEFAULT 0,
  checked_items integer DEFAULT 0,
  adherence_rate numeric DEFAULT 0.00,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT shopping_list_history_pkey PRIMARY KEY (id),
  CONSTRAINT shopping_list_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.chat_sessions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text NOT NULL DEFAULT 'New Coaching Chat'::text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT chat_sessions_pkey PRIMARY KEY (id),
  CONSTRAINT chat_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.chat_messages (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role = ANY (ARRAY['user'::text, 'model'::text, 'assistant'::text])),
  content text NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT chat_messages_pkey PRIMARY KEY (id),
  CONSTRAINT chat_messages_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.chat_sessions(id),
  CONSTRAINT chat_messages_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.trainer_licenses (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL UNIQUE,
  tier text NOT NULL DEFAULT 'pro'::text CHECK (tier = ANY (ARRAY['starter'::text, 'pro'::text, 'enterprise'::text])),
  max_clients integer NOT NULL DEFAULT 10,
  add_ons jsonb NOT NULL DEFAULT '[]'::jsonb,
  billing_cycle text DEFAULT 'monthly'::text CHECK (billing_cycle = ANY (ARRAY['monthly'::text, 'yearly'::text])),
  is_active boolean NOT NULL DEFAULT true,
  expires_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT trainer_licenses_pkey PRIMARY KEY (id),
  CONSTRAINT trainer_licenses_trainer_id_fkey FOREIGN KEY (trainer_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.trainer_ui_configs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL UNIQUE,
  home_layout jsonb NOT NULL DEFAULT '[{"id": "macros_summary", "type": "MacrosWidget", "order": 0, "props": {"showRemaining": true}, "visible": true}, {"id": "steps_rag_card", "type": "StepsRAGWidget", "order": 1, "props": {"colorScheme": "traffic"}, "visible": true}, {"id": "cooking_mode_banner", "type": "CookingModeBanner", "order": 2, "props": {}, "visible": true, "requiredAddon": "cooking_mode"}, {"id": "recent_meals", "type": "RecentMealsWidget", "order": 3, "props": {"maxItems": 4}, "visible": true}]'::jsonb,
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT trainer_ui_configs_pkey PRIMARY KEY (id),
  CONSTRAINT trainer_ui_configs_trainer_id_fkey FOREIGN KEY (trainer_id) REFERENCES public.profiles(id)
);
-- Zero-Medical-Data Telemetry: Tracks only the abstract RAG compliance status string computed locally on-device.
-- Rows are upserted strictly when wearable permissions are active and valid steps are evaluated (never on permission denial).
CREATE TABLE public.client_health_metrics (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  date date NOT NULL DEFAULT CURRENT_DATE,
  steps_rag text NOT NULL CHECK (steps_rag = ANY (ARRAY['red'::text, 'amber'::text, 'green'::text])),
  synced_at timestamp with time zone DEFAULT now(),
  CONSTRAINT client_health_metrics_pkey PRIMARY KEY (id),
  CONSTRAINT client_health_metrics_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.trainer_invites (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL,
  invite_code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active'::text CHECK (status = ANY (ARRAY['active'::text, 'used'::text, 'expired'::text, 'revoked'::text])),
  used_by_id uuid,
  used_at timestamp with time zone,
  expires_at timestamp with time zone NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT trainer_invites_pkey PRIMARY KEY (id),
  CONSTRAINT trainer_invites_trainer_id_fkey FOREIGN KEY (trainer_id) REFERENCES public.profiles(id),
  CONSTRAINT trainer_invites_used_by_id_fkey FOREIGN KEY (used_by_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.client_achievements (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  achievement_type text NOT NULL,
  title text NOT NULL,
  description text,
  server_verified boolean NOT NULL DEFAULT false,
  metadata jsonb DEFAULT '{}'::jsonb,
  earned_at timestamp with time zone DEFAULT now(),
  CONSTRAINT client_achievements_pkey PRIMARY KEY (id),
  CONSTRAINT client_achievements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.ai_roster_summaries (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  trainer_id uuid NOT NULL,
  summary_period_start date NOT NULL,
  summary_period_end date NOT NULL,
  metrics_overview jsonb NOT NULL DEFAULT '{}'::jsonb,
  ai_summary_text text NOT NULL,
  action_items jsonb DEFAULT '[]'::jsonb,
  generated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT ai_roster_summaries_pkey PRIMARY KEY (id),
  CONSTRAINT ai_roster_summaries_trainer_id_fkey FOREIGN KEY (trainer_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.ideas_hub (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  dedup_group_id uuid,
  category text NOT NULL DEFAULT 'feature'::text CHECK (category = ANY (ARRAY['feature'::text, 'ui'::text, 'recipe'::text, 'bug'::text])),
  upvotes_count integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'submitted'::text CHECK (status = ANY (ARRAY['submitted'::text, 'under_review'::text, 'planned'::text, 'in_progress'::text, 'completed'::text, 'duplicate'::text])),
  ai_similarity_score numeric,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT ideas_hub_pkey PRIMARY KEY (id),
  CONSTRAINT ideas_hub_dedup_group_id_fkey FOREIGN KEY (dedup_group_id) REFERENCES public.ideas_hub(id),
  CONSTRAINT ideas_hub_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.ideas_hub_votes (
  idea_id uuid NOT NULL,
  user_id uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT ideas_hub_votes_pkey PRIMARY KEY (idea_id, user_id),
  CONSTRAINT ideas_hub_votes_idea_id_fkey FOREIGN KEY (idea_id) REFERENCES public.ideas_hub(id),
  CONSTRAINT ideas_hub_votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.support_tickets (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  subject text NOT NULL,
  message text NOT NULL,
  ai_reply text,
  status text NOT NULL DEFAULT 'open'::text CHECK (status = ANY (ARRAY['open'::text, 'ai_resolved'::text, 'human_needed'::text, 'closed'::text])),
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT support_tickets_pkey PRIMARY KEY (id),
  CONSTRAINT support_tickets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id)
);
CREATE TABLE public.rate_limits (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  endpoint text NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT rate_limits_pkey PRIMARY KEY (id)
);
CREATE TABLE public.notifications (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  type text NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  action_payload jsonb,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT notifications_pkey PRIMARY KEY (id),
  CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id)
);

-- RPC Functions
CREATE OR REPLACE FUNCTION public.mark_notification_as_read(p_notification_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
AS $$
  UPDATE public.notifications 
  SET is_read = true 
  WHERE id = p_notification_id 
  AND user_id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.record_swipe(p_recipe_id bigint, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
-- Tracks swipe history (Right/Like vs Left/Dislike), updates last_swipe_timestamp,
-- and increments/decrements tag weights in user_preferences.preferred_tags JSONB.
$$;

CREATE OR REPLACE FUNCTION public.get_recipe_recommendations(p_limit int DEFAULT 20)
RETURNS TABLE (
  id bigint,
  title text,
  images jsonb,
  tags jsonb,
  ingredients jsonb,
  ingredient_quantities jsonb,
  instructions jsonb,
  calories numeric,
  protein numeric,
  carbs numeric,
  fats numeric,
  saturated_fats numeric,
  cholesterol numeric,
  sodium numeric,
  fiber numeric,
  sugar numeric,
  servings numeric,
  cook_time text,
  prep_time text,
  total_time text,
  image_url text,
  has_valid_image boolean,
  match_score numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
-- Calculates match_score between user's weighted preferred_tags and recipe tags,
-- excludes swiped recipes (liked_recipe_ids + disliked_recipe_ids), and sorts by match_score DESC.
$$;

CREATE OR REPLACE FUNCTION public.trigger_daily_swipe_reminders()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
-- Invoked by pg_cron at 17:00 daily via net.http_post to trigger swipe-reminder-push Edge Function.
$$;

-- Cron Automation (pg_cron)
-- Scheduled: '0 17 * * *' (Daily at 17:00 UTC)
-- Job: 'daily-swipe-reminder-1700'
-- Target: Evaluates users with no swipe in 24 hours and dispatches Expo Push Notifications.


-- ==============================================================================
-- MACROSTACK REBRAND: ACCOUNT NUMBER SEQUENCE & TRIGGER MIGRATION (KL- -> MS-)
-- ==============================================================================
CREATE SEQUENCE IF NOT EXISTS public.ms_account_number_seq START 1;

CREATE OR REPLACE FUNCTION public.set_account_number()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.account_number IS NULL THEN
    NEW.account_number := 'MS-' || LPAD(nextval('public.ms_account_number_seq')::text, 5, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_set_account_number ON public.profiles;
CREATE TRIGGER tr_set_account_number
BEFORE INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.set_account_number();

-- Retroactive migration for existing KL- accounts to MS-
UPDATE public.profiles
SET account_number = REPLACE(account_number, 'KL-', 'MS-')
WHERE account_number LIKE 'KL-%';



-- ==============================================================================
-- PGVECTOR, FEATURE FLAGS & SWIPE ENGINE (20261112000000)
-- ==============================================================================
CREATE TABLE public.feature_flags (
  feature_name text NOT NULL,
  is_active boolean NOT NULL DEFAULT false,
  description text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT feature_flags_pkey PRIMARY KEY (feature_name)
);

CREATE TABLE public.swipes (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  recipe_id bigint NOT NULL,
  direction text NOT NULL CHECK (direction = ANY (ARRAY['right'::text, 'left'::text, 'like'::text, 'dislike'::text])),
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT swipes_pkey PRIMARY KEY (id),
  CONSTRAINT swipes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE,
  CONSTRAINT swipes_recipe_id_fkey FOREIGN KEY (recipe_id) REFERENCES public.recipes(id) ON DELETE CASCADE
);

CREATE INDEX idx_recipes_embedding_hnsw ON public.recipes USING hnsw (embedding extensions.vector_cosine_ops);
CREATE INDEX idx_swipes_user_recipe ON public.swipes(user_id, recipe_id);
CREATE INDEX idx_profiles_beta_tester ON public.profiles(beta_tester) WHERE beta_tester = true;

CREATE OR REPLACE FUNCTION public.is_feature_enabled(p_feature_name text, p_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
-- Returns true if feature_flags.is_active = true OR profile.beta_tester = true
$$;

CREATE OR REPLACE FUNCTION public.match_recipes_vector(
  p_user_id uuid DEFAULT auth.uid(),
  p_limit int DEFAULT 20,
  p_threshold numeric DEFAULT 0.0
)
RETURNS TABLE (
  id bigint,
  title text,
  images jsonb,
  tags jsonb,
  ingredients jsonb,
  ingredient_quantities jsonb,
  instructions jsonb,
  calories numeric,
  protein numeric,
  carbs numeric,
  fats numeric,
  saturated_fats numeric,
  cholesterol numeric,
  sodium numeric,
  fiber numeric,
  sugar numeric,
  servings numeric,
  cook_time text,
  prep_time text,
  total_time text,
  image_url text,
  has_valid_image boolean,
  similarity numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
CREATE TABLE public.recipe_bookmarks (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipe_id text NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT recipe_bookmarks_pkey PRIMARY KEY (user_id, recipe_id)
);

CREATE TABLE public.weight_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  weight_kg numeric NOT NULL,
  logged_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT weight_logs_pkey PRIMARY KEY (id)
);

CREATE TABLE public.ai_usage_daily (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  usage_date date NOT NULL DEFAULT CURRENT_DATE,
  feature text NOT NULL,
  count integer NOT NULL DEFAULT 0,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ai_usage_daily_pkey PRIMARY KEY (user_id, usage_date, feature)
);

CREATE TABLE public.system_config (
  key text NOT NULL,
  value jsonb NOT NULL,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT system_config_pkey PRIMARY KEY (key)
);

CREATE TABLE public.admin_audit_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  action text NOT NULL,
  target_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT admin_audit_logs_pkey PRIMARY KEY (id)
);

CREATE OR REPLACE FUNCTION public.increment_ai_usage_daily(
  p_user_id uuid,
  p_feature text,
  p_limit integer
)
RETURNS TABLE (allowed boolean, current_count integer, daily_limit integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
-- Atomically checks and increments daily feature usage for service_role only.
$$;

-- ==============================================================================
-- WEEKLY MEAL PLANNER (public.meal_plans)
-- ==============================================================================
CREATE TABLE public.meal_plans (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  week_start_date date NOT NULL,
  title text NOT NULL DEFAULT 'Weekly Plan'::text,
  meals jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT meal_plans_pkey PRIMARY KEY (id),
  CONSTRAINT meal_plans_user_week_unique UNIQUE (user_id, week_start_date)
);

-- Row-Level Security (RLS) Policies: meal_plans
-- - Clients: full CRUD where auth.uid() = user_id
-- - Trainers: SELECT where EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = meal_plans.user_id AND profiles.trainer_id = auth.uid() AND profiles.client_state <> 'deactivated')

-- ==============================================================================
-- DETERMINISTIC WEEKLY REPORTS (public.weekly_reports)
-- ==============================================================================
CREATE TABLE public.weekly_reports (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  week_start_date date NOT NULL,
  avg_calories integer NOT NULL DEFAULT 0,
  avg_protein integer NOT NULL DEFAULT 0,
  avg_steps integer NOT NULL DEFAULT 0,
  weight_start_kg numeric(5, 2),
  weight_end_kg numeric(5, 2),
  weight_delta_kg numeric(5, 2),
  days_logged integer NOT NULL DEFAULT 0,
  adherence_pct integer NOT NULL DEFAULT 0,
  daily_series jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT weekly_reports_pkey PRIMARY KEY (id),
  CONSTRAINT weekly_reports_user_week_unique UNIQUE (user_id, week_start_date)
);

-- Row-Level Security (RLS) Policies: weekly_reports
-- - Clients: SELECT only where auth.uid() = user_id (writes performed server-side by admin-ops-trigger)

-- ==============================================================================
-- MULTI-DEVICE EXPO PUSH TOKENS (public.push_tokens)
-- ==============================================================================
CREATE TABLE public.push_tokens (
  token text NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT push_tokens_pkey PRIMARY KEY (token)
);

-- Row-Level Security (RLS) Policies: push_tokens
-- - Clients: manage own tokens where auth.uid() = user_id (registered via register_push_token(p_token, p_platform) RPC)



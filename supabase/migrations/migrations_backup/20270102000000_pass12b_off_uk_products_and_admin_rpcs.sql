-- ============================================================================
-- Pass 12B: Isolated UK Open Food Facts Pre-Seed Table (ODbL 1.0),
--           10k-Scale Service-Role Admin RPCs & Legacy Brief Cleanup
-- Manual execution ONLY in Supabase SQL Editor.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- 1. Isolated UK Open Food Facts Pre-Seed Table (ODbL 1.0 Share-Alike separation
--    from public.uk_cofid_foods and all proprietary MacroStack tables)
CREATE TABLE IF NOT EXISTS public.off_uk_products (
  barcode text PRIMARY KEY,
  product_name text NOT NULL,
  brands text,
  quantity text,
  serving_size text,
  serving_quantity numeric,
  nutrition_data_per text,
  calories_kcal numeric(7,2) NOT NULL,
  protein_g numeric(6,2) NOT NULL,
  carbs_g numeric(6,2) NOT NULL,
  fat_g numeric(6,2) NOT NULL,
  saturated_fat_g numeric(6,2),
  sugar_g numeric(6,2),
  fibre_g numeric(6,2),
  sodium_mg numeric(8,2),
  is_liquid boolean NOT NULL DEFAULT false,
  image_url text,
  categories_tags text[] NOT NULL DEFAULT '{}'::text[],
  search_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(brands, '') || ' ' || coalesce(product_name, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_off_uk_products_search_tsv
  ON public.off_uk_products USING gin (search_tsv);

CREATE INDEX IF NOT EXISTS idx_off_uk_products_name_trgm
  ON public.off_uk_products USING gin (product_name extensions.gin_trgm_ops);

ALTER TABLE public.off_uk_products ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.off_uk_products FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.off_uk_products IS
  'Pre-seeded UK Open Food Facts branded product dataset isolated under ODbL 1.0 (service_role only via food-lookup; zero client RLS policies).';

-- Service-role-only full-text + pg_trgm search RPC for public.off_uk_products
CREATE OR REPLACE FUNCTION public.search_off_uk_products(
  search_query text,
  match_limit integer DEFAULT 12
)
RETURNS TABLE (
  barcode text,
  product_name text,
  brands text,
  quantity text,
  serving_size text,
  serving_quantity numeric,
  nutrition_data_per text,
  calories_kcal numeric,
  protein_g numeric,
  carbs_g numeric,
  fat_g numeric,
  saturated_fat_g numeric,
  sugar_g numeric,
  fibre_g numeric,
  sodium_mg numeric,
  is_liquid boolean,
  image_url text,
  categories_tags text[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_raw text := trim(coalesce(search_query, ''));
  v_limit integer := LEAST(GREATEST(coalesce(match_limit, 12), 1), 30);
  v_escaped text;
  v_tsquery tsquery;
BEGIN
  IF v_raw = '' THEN
    RETURN;
  END IF;

  v_escaped := replace(replace(replace(v_raw, '\', '\\'), '%', '\%'), '_', '\_');
  v_tsquery := websearch_to_tsquery('english', v_raw);

  RETURN QUERY
  SELECT
    p.barcode,
    p.product_name,
    p.brands,
    p.quantity,
    p.serving_size,
    p.serving_quantity,
    p.nutrition_data_per,
    p.calories_kcal,
    p.protein_g,
    p.carbs_g,
    p.fat_g,
    p.saturated_fat_g,
    p.sugar_g,
    p.fibre_g,
    p.sodium_mg,
    p.is_liquid,
    p.image_url,
    p.categories_tags
  FROM public.off_uk_products p
  WHERE
    (v_tsquery IS NOT NULL AND p.search_tsv @@ v_tsquery)
    OR p.product_name ILIKE ('%' || v_escaped || '%') ESCAPE '\'
    OR coalesce(p.brands, '') ILIKE ('%' || v_escaped || '%') ESCAPE '\'
    OR extensions.similarity(p.product_name, v_raw) >= 0.28
  ORDER BY
    CASE WHEN lower(p.product_name) = lower(v_raw) THEN 0
         WHEN lower(p.product_name) LIKE (lower(v_escaped) || '%') ESCAPE '\' THEN 1
         ELSE 2 END,
    CASE WHEN v_tsquery IS NOT NULL AND p.search_tsv @@ v_tsquery
         THEN ts_rank_cd(p.search_tsv, v_tsquery)
         ELSE 0 END DESC,
    extensions.similarity(p.product_name, v_raw) DESC,
    length(p.product_name) ASC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.search_off_uk_products(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_off_uk_products(text, integer) TO service_role;

-- 2. Supporting Indexes for 10k+ User Admin Queries
CREATE INDEX IF NOT EXISTS idx_profiles_trainer_state
  ON public.profiles (trainer_id, client_state)
  WHERE trainer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_role_updated
  ON public.profiles (role, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_profiles_full_name_trgm
  ON public.profiles USING gin (full_name extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_profiles_account_number_trgm
  ON public.profiles USING gin (account_number extensions.gin_trgm_ops);

-- 3. Service-Role-Only 10k-Scale Admin RPCs (Zero Client Health PII)

-- 3a. Paginated User Directory + Summary Counts
CREATE OR REPLACE FUNCTION public.admin_list_users_paginated(
  p_search text DEFAULT '',
  p_filter text DEFAULT 'all',
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 25
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_raw_search text := trim(coalesce(p_search, ''));
  v_like text := '%' || replace(replace(replace(trim(coalesce(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_filter text := lower(trim(coalesce(p_filter, 'all')));
  v_page integer := GREATEST(coalesce(p_page, 1), 1);
  v_page_size integer := LEAST(GREATEST(coalesce(p_page_size, 25), 1), 100);
  v_offset integer := (v_page - 1) * v_page_size;
  v_thirty_days_ago date := (now() AT TIME ZONE 'UTC')::date - 30;
  v_total_count integer := 0;
  v_rows jsonb := '[]'::jsonb;
  v_summary jsonb := '{}'::jsonb;
BEGIN
  WITH base AS (
    SELECT
      p.id,
      u.email::text AS email,
      u.last_sign_in_at,
      p.full_name,
      coalesce(p.role, 'client') AS role,
      p.account_number,
      p.trainer_id,
      coalesce(p.client_state, 'active') AS client_state,
      t.full_name AS trainer_name,
      t.account_number AS trainer_account_number,
      coalesce(p.beta_tester, false) AS beta_tester,
      coalesce(p.is_pro, false) AS is_pro,
      CASE WHEN lower(coalesce(p.subscription_tier, 'free')) = 'standard' THEN 'free'
           ELSE lower(coalesce(p.subscription_tier, 'free')) END AS normalized_tier,
      p.trial_tier,
      p.trial_ends_at,
      (p.trial_tier IS NOT NULL AND p.trial_ends_at IS NOT NULL AND p.trial_ends_at > now()) AS has_active_trial,
      coalesce(p.is_banned, false) AS is_banned,
      p.banned_reason,
      coalesce(p.is_super_admin, false) AS is_super_admin,
      p.updated_at,
      (p.trainer_id IS NOT NULL AND coalesce(p.client_state, 'active') <> 'deactivated') AS is_active_coach_client
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    LEFT JOIN public.profiles t ON t.id = p.trainer_id
  ),
  classified AS (
    SELECT
      b.*,
      CASE
        WHEN b.role = 'trainer' THEN 'trainer'
        WHEN b.has_active_trial THEN lower(b.trial_tier)
        WHEN b.normalized_tier IN ('pro', 'athlete') OR b.is_pro THEN
          CASE WHEN b.normalized_tier = 'athlete' THEN 'athlete' ELSE 'pro' END
        ELSE 'free'
      END AS effective_tier
    FROM base b
  ),
  summary_agg AS (
    SELECT
      count(*)::integer AS all_count,
      count(*) FILTER (
        WHERE NOT is_super_admin AND role <> 'trainer' AND NOT is_active_coach_client
          AND NOT has_active_trial AND NOT is_pro AND effective_tier = 'free'
      )::integer AS free_count,
      count(*) FILTER (
        WHERE NOT is_super_admin AND role <> 'trainer' AND NOT is_active_coach_client
          AND NOT has_active_trial AND (is_pro OR effective_tier IN ('pro', 'athlete'))
      )::integer AS pro_count,
      count(*) FILTER (WHERE is_active_coach_client)::integer AS coach_clients_count,
      count(*) FILTER (WHERE role = 'trainer')::integer AS trainers_count,
      count(*) FILTER (WHERE has_active_trial)::integer AS trial_count,
      count(*) FILTER (WHERE is_banned)::integer AS suspended_count
    FROM classified
  ),
  filtered AS (
    SELECT c.*
    FROM classified c
    WHERE (
      v_raw_search = ''
      OR coalesce(c.full_name, '') ILIKE v_like ESCAPE '\'
      OR coalesce(c.email, '') ILIKE v_like ESCAPE '\'
      OR coalesce(c.account_number, '') ILIKE v_like ESCAPE '\'
      OR coalesce(c.trainer_name, '') ILIKE v_like ESCAPE '\'
      OR coalesce(c.trainer_account_number, '') ILIKE v_like ESCAPE '\'
      OR c.id::text = v_raw_search
    )
    AND (
      v_filter = 'all'
      OR (v_filter = 'suspended' AND c.is_banned)
      OR (v_filter = 'trial' AND c.has_active_trial)
      OR (v_filter IN ('trainers', 'trainer') AND c.role = 'trainer')
      OR (v_filter = 'coach_clients' AND c.is_active_coach_client)
      OR (v_filter IN ('standalone_pro', 'pro') AND NOT c.is_super_admin AND c.role <> 'trainer'
          AND NOT c.is_active_coach_client AND NOT c.has_active_trial
          AND (c.is_pro OR c.effective_tier IN ('pro', 'athlete')))
      OR (v_filter IN ('standalone_free', 'free') AND NOT c.is_super_admin AND c.role <> 'trainer'
          AND NOT c.is_active_coach_client AND NOT c.has_active_trial
          AND NOT c.is_pro AND c.effective_tier = 'free')
      OR (v_filter = 'athlete' AND c.effective_tier = 'athlete')
    )
  ),
  counted AS (
    SELECT count(*)::integer AS total_count FROM filtered
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY updated_at DESC NULLS LAST, id ASC
    LIMIT v_page_size OFFSET v_offset
  ),
  usage_slice AS (
    SELECT a.user_id, coalesce(sum(a.count), 0)::integer AS usage_30d
    FROM public.ai_usage_daily a
    WHERE a.usage_date >= v_thirty_days_ago
      AND a.user_id IN (SELECT id FROM paged)
    GROUP BY a.user_id
  )
  SELECT
    (SELECT total_count FROM counted),
    jsonb_build_object(
      'all', (SELECT all_count FROM summary_agg),
      'free', (SELECT free_count FROM summary_agg),
      'pro', (SELECT pro_count FROM summary_agg),
      'coach_clients', (SELECT coach_clients_count FROM summary_agg),
      'trainers', (SELECT trainers_count FROM summary_agg),
      'trial', (SELECT trial_count FROM summary_agg),
      'suspended', (SELECT suspended_count FROM summary_agg),
      'total_users', (SELECT all_count FROM summary_agg),
      'active_trials', (SELECT trial_count FROM summary_agg),
      'suspended_accounts', (SELECT suspended_count FROM summary_agg)
    ),
    coalesce(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pg.id,
            'email', pg.email,
            'full_name', pg.full_name,
            'role', pg.role,
            'account_number', pg.account_number,
            'trainer_id', pg.trainer_id,
            'client_state', pg.client_state,
            'trainer_name', pg.trainer_name,
            'trainer_account_number', pg.trainer_account_number,
            'beta_tester', pg.beta_tester,
            'is_pro', pg.is_pro,
            'subscription_tier', pg.normalized_tier,
            'effective_tier', pg.effective_tier,
            'trial_tier', pg.trial_tier,
            'trial_ends_at', pg.trial_ends_at,
            'has_active_trial', pg.has_active_trial,
            'is_banned', pg.is_banned,
            'banned_reason', pg.banned_reason,
            'is_super_admin', pg.is_super_admin,
            'last_active_at', coalesce(pg.last_sign_in_at, pg.updated_at),
            'usage_30d', coalesce(us.usage_30d, 0)
          )
          ORDER BY pg.updated_at DESC NULLS LAST, pg.id ASC
        )
        FROM paged pg
        LEFT JOIN usage_slice us ON us.user_id = pg.id
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_summary, v_rows;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total_count', v_total_count,
    'page', v_page,
    'page_size', v_page_size,
    'summary_counts', v_summary
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_users_paginated(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_users_paginated(text, text, integer, integer) TO service_role;

-- 3b. Paginated Trainers with Aggregate Client Counts
CREATE OR REPLACE FUNCTION public.admin_list_trainers_paginated(
  p_search text DEFAULT '',
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 25
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_raw_search text := trim(coalesce(p_search, ''));
  v_like text := '%' || replace(replace(replace(trim(coalesce(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_page integer := GREATEST(coalesce(p_page, 1), 1);
  v_page_size integer := LEAST(GREATEST(coalesce(p_page_size, 25), 1), 100);
  v_offset integer := (v_page - 1) * v_page_size;
  v_thirty_days_ago date := (now() AT TIME ZONE 'UTC')::date - 30;
  v_total_count integer := 0;
  v_rows jsonb := '[]'::jsonb;
BEGIN
  WITH trainers_filtered AS (
    SELECT
      p.id,
      u.email::text AS email,
      u.last_sign_in_at,
      p.full_name,
      p.account_number,
      coalesce(p.beta_tester, false) AS beta_tester,
      coalesce(p.is_banned, false) AS is_banned,
      p.banned_reason,
      p.updated_at
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    WHERE p.role = 'trainer'
      AND (
        v_raw_search = ''
        OR coalesce(p.full_name, '') ILIKE v_like ESCAPE '\'
        OR coalesce(u.email, '') ILIKE v_like ESCAPE '\'
        OR coalesce(p.account_number, '') ILIKE v_like ESCAPE '\'
        OR p.id::text = v_raw_search
      )
  ),
  counted AS (
    SELECT count(*)::integer AS total_count FROM trainers_filtered
  ),
  paged AS (
    SELECT *
    FROM trainers_filtered
    ORDER BY updated_at DESC NULLS LAST, id ASC
    LIMIT v_page_size OFFSET v_offset
  ),
  client_counts AS (
    SELECT
      c.trainer_id,
      count(*) FILTER (WHERE coalesce(c.client_state, 'active') = 'active')::integer AS active_clients_count,
      count(*) FILTER (WHERE c.client_state = 'frozen')::integer AS paused_clients_count,
      count(*) FILTER (WHERE c.client_state = 'deactivated')::integer AS unlinked_clients_count
    FROM public.profiles c
    WHERE c.trainer_id IN (SELECT id FROM paged)
      AND coalesce(c.role, 'client') <> 'trainer'
    GROUP BY c.trainer_id
  ),
  usage_slice AS (
    SELECT a.user_id, coalesce(sum(a.count), 0)::integer AS calls_30d
    FROM public.ai_usage_daily a
    WHERE a.usage_date >= v_thirty_days_ago
      AND a.user_id IN (SELECT id FROM paged)
    GROUP BY a.user_id
  )
  SELECT
    (SELECT total_count FROM counted),
    coalesce(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pg.id,
            'email', pg.email,
            'full_name', pg.full_name,
            'role', 'trainer',
            'account_number', pg.account_number,
            'beta_tester', pg.beta_tester,
            'is_banned', pg.is_banned,
            'banned_reason', pg.banned_reason,
            'is_super_admin', false,
            'last_active_at', coalesce(pg.last_sign_in_at, pg.updated_at),
            'active_clients_count', coalesce(cc.active_clients_count, 0),
            'paused_clients_count', coalesce(cc.paused_clients_count, 0),
            'unlinked_clients_count', coalesce(cc.unlinked_clients_count, 0),
            'calls_30d', coalesce(us.calls_30d, 0)
          )
          ORDER BY pg.updated_at DESC NULLS LAST, pg.id ASC
        )
        FROM paged pg
        LEFT JOIN client_counts cc ON cc.trainer_id = pg.id
        LEFT JOIN usage_slice us ON us.user_id = pg.id
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_rows;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total_count', v_total_count,
    'page', v_page,
    'page_size', v_page_size
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_trainers_paginated(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_trainers_paginated(text, integer, integer) TO service_role;

-- 3c. Lazy-Loaded Paginated Clients for a Specific Trainer
CREATE OR REPLACE FUNCTION public.admin_list_trainer_clients(
  p_trainer_id uuid,
  p_search text DEFAULT '',
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 25
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_raw_search text := trim(coalesce(p_search, ''));
  v_like text := '%' || replace(replace(replace(trim(coalesce(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_page integer := GREATEST(coalesce(p_page, 1), 1);
  v_page_size integer := LEAST(GREATEST(coalesce(p_page_size, 25), 1), 100);
  v_offset integer := (v_page - 1) * v_page_size;
  v_thirty_days_ago date := (now() AT TIME ZONE 'UTC')::date - 30;
  v_total_count integer := 0;
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF p_trainer_id IS NULL THEN
    RETURN jsonb_build_object('rows', '[]'::jsonb, 'total_count', 0, 'page', v_page, 'page_size', v_page_size);
  END IF;

  WITH clients_filtered AS (
    SELECT
      p.id,
      u.email::text AS email,
      u.last_sign_in_at,
      p.full_name,
      coalesce(p.role, 'client') AS role,
      p.account_number,
      p.trainer_id,
      coalesce(p.client_state, 'active') AS client_state,
      coalesce(p.beta_tester, false) AS beta_tester,
      coalesce(p.is_pro, false) AS is_pro,
      CASE WHEN lower(coalesce(p.subscription_tier, 'free')) = 'standard' THEN 'free'
           ELSE lower(coalesce(p.subscription_tier, 'free')) END AS normalized_tier,
      p.trial_tier,
      p.trial_ends_at,
      (p.trial_tier IS NOT NULL AND p.trial_ends_at IS NOT NULL AND p.trial_ends_at > now()) AS has_active_trial,
      coalesce(p.is_banned, false) AS is_banned,
      p.banned_reason,
      p.updated_at
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    WHERE p.trainer_id = p_trainer_id
      AND coalesce(p.role, 'client') <> 'trainer'
      AND (
        v_raw_search = ''
        OR coalesce(p.full_name, '') ILIKE v_like ESCAPE '\'
        OR coalesce(u.email, '') ILIKE v_like ESCAPE '\'
        OR coalesce(p.account_number, '') ILIKE v_like ESCAPE '\'
        OR p.id::text = v_raw_search
      )
  ),
  counted AS (
    SELECT count(*)::integer AS total_count FROM clients_filtered
  ),
  paged AS (
    SELECT *
    FROM clients_filtered
    ORDER BY updated_at DESC NULLS LAST, id ASC
    LIMIT v_page_size OFFSET v_offset
  ),
  usage_slice AS (
    SELECT a.user_id, coalesce(sum(a.count), 0)::integer AS calls_30d
    FROM public.ai_usage_daily a
    WHERE a.usage_date >= v_thirty_days_ago
      AND a.user_id IN (SELECT id FROM paged)
    GROUP BY a.user_id
  )
  SELECT
    (SELECT total_count FROM counted),
    coalesce(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pg.id,
            'email', pg.email,
            'full_name', pg.full_name,
            'role', pg.role,
            'account_number', pg.account_number,
            'trainer_id', pg.trainer_id,
            'client_state', pg.client_state,
            'beta_tester', pg.beta_tester,
            'is_pro', pg.is_pro,
            'subscription_tier', pg.normalized_tier,
            'effective_tier', CASE
              WHEN pg.has_active_trial THEN lower(pg.trial_tier)
              WHEN pg.normalized_tier IN ('pro', 'athlete') OR pg.is_pro THEN
                CASE WHEN pg.normalized_tier = 'athlete' THEN 'athlete' ELSE 'pro' END
              ELSE 'free'
            END,
            'trial_tier', pg.trial_tier,
            'trial_ends_at', pg.trial_ends_at,
            'has_active_trial', pg.has_active_trial,
            'is_banned', pg.is_banned,
            'banned_reason', pg.banned_reason,
            'is_super_admin', false,
            'last_active_at', coalesce(pg.last_sign_in_at, pg.updated_at),
            'calls_30d', coalesce(us.calls_30d, 0),
            'usage_30d', coalesce(us.calls_30d, 0)
          )
          ORDER BY pg.updated_at DESC NULLS LAST, pg.id ASC
        )
        FROM paged pg
        LEFT JOIN usage_slice us ON us.user_id = pg.id
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_rows;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total_count', v_total_count,
    'page', v_page,
    'page_size', v_page_size
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_trainer_clients(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_trainer_clients(uuid, text, integer, integer) TO service_role;

-- 3d. Search-First Ops Target Picker (Beta Testers Only on Mount, >= 2 Chars on Search)
CREATE OR REPLACE FUNCTION public.admin_search_ops_targets(
  p_query text DEFAULT '',
  p_beta_only boolean DEFAULT false,
  p_limit integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_raw text := trim(coalesce(p_query, ''));
  v_like text := '%' || replace(replace(replace(trim(coalesce(p_query, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_beta_only boolean := coalesce(p_beta_only, false);
  v_limit integer := CASE
    WHEN v_beta_only THEN LEAST(GREATEST(coalesce(p_limit, 15), 1), 15)
    ELSE LEAST(GREATEST(coalesce(p_limit, 20), 1), 20)
  END;
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF NOT v_beta_only AND char_length(v_raw) < 2 THEN
    RETURN '[]'::jsonb;
  END IF;

  WITH matched AS (
    SELECT
      p.id,
      u.email::text AS email,
      p.full_name,
      coalesce(p.role, 'client') AS role,
      p.account_number,
      p.trainer_id,
      coalesce(p.client_state, 'active') AS client_state,
      t.full_name AS trainer_name,
      t.account_number AS trainer_account_number,
      coalesce(p.is_super_admin, false) AS is_super_admin,
      CASE WHEN lower(coalesce(p.subscription_tier, 'free')) = 'standard' THEN 'free'
           ELSE lower(coalesce(p.subscription_tier, 'free')) END AS subscription_tier,
      p.trial_tier,
      p.trial_ends_at,
      coalesce(p.is_pro, false) AS is_pro,
      coalesce(p.is_banned, false) AS is_banned,
      coalesce(p.beta_tester, false) AS beta_tester,
      p.updated_at
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    LEFT JOIN public.profiles t ON t.id = p.trainer_id
    WHERE (
      v_beta_only AND p.beta_tester = true
    ) OR (
      NOT v_beta_only AND (
        coalesce(p.full_name, '') ILIKE v_like ESCAPE '\'
        OR coalesce(p.account_number, '') ILIKE v_like ESCAPE '\'
        OR coalesce(u.email, '') ILIKE v_like ESCAPE '\'
        OR p.id::text = v_raw
      )
    )
    ORDER BY p.updated_at DESC NULLS LAST, p.id ASC
    LIMIT v_limit
  ),
  token_counts AS (
    SELECT pt.user_id, count(*)::integer AS active_push_token_count
    FROM public.push_tokens pt
    WHERE pt.is_active = true
      AND pt.user_id IN (SELECT id FROM matched)
    GROUP BY pt.user_id
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'email', m.email,
        'full_name', m.full_name,
        'role', m.role,
        'account_number', m.account_number,
        'trainer_id', m.trainer_id,
        'client_state', m.client_state,
        'trainer_name', m.trainer_name,
        'trainer_account_number', m.trainer_account_number,
        'is_super_admin', m.is_super_admin,
        'subscription_tier', m.subscription_tier,
        'trial_tier', m.trial_tier,
        'trial_ends_at', m.trial_ends_at,
        'is_pro', m.is_pro,
        'is_banned', m.is_banned,
        'beta_tester', m.beta_tester,
        'active_push_token_count', coalesce(tc.active_push_token_count, 0)
      )
      ORDER BY m.updated_at DESC NULLS LAST, m.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_rows
  FROM matched m
  LEFT JOIN token_counts tc ON tc.user_id = m.id;

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_search_ops_targets(text, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_search_ops_targets(text, boolean, integer) TO service_role;

-- 3e. Scoped Email Lookup Helper (Replaces auth.admin.listUsers loops)
CREATE OR REPLACE FUNCTION public.admin_get_user_emails(p_user_ids uuid[])
RETURNS TABLE (user_id uuid, email text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT u.id AS user_id, u.email::text AS email
  FROM auth.users u
  WHERE u.id = ANY(coalesce(p_user_ids, '{}'::uuid[]));
$$;

REVOKE ALL ON FUNCTION public.admin_get_user_emails(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_user_emails(uuid[]) TO service_role;

-- 4. Purge Legacy Unversioned Roster Briefs (P12B-07)
DELETE FROM public.ai_roster_summaries
WHERE (structured_brief->>'brief_version') IS NULL;

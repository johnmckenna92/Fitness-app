-- ============================================================================
-- Pass 12: Isolated Open Food Facts Read-Through Cache (TD-012 Phase 2B)
--          & 18+ Profile Age Constraint (P12-12)
-- Manual execution ONLY in Supabase SQL Editor.
-- ============================================================================

-- 1. Isolated Open Food Facts read-through cache (ODbL 1.0 Share-Alike separation
--    from public.uk_cofid_foods and all proprietary MacroStack tables)
CREATE TABLE IF NOT EXISTS public.barcode_cache (
  barcode text PRIMARY KEY,
  raw_payload jsonb NOT NULL CHECK (pg_column_size(raw_payload) <= 65536),
  source text NOT NULL DEFAULT 'open_food_facts' CHECK (source IN ('open_food_facts')),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '90 days'),
  hit_count integer NOT NULL DEFAULT 1 CHECK (hit_count >= 0),
  last_hit_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_barcode_cache_expires_at
  ON public.barcode_cache (expires_at);

ALTER TABLE public.barcode_cache ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.barcode_cache FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.barcode_cache IS
  'Unmodified Open Food Facts read-through cache isolated under ODbL 1.0 (service_role only; zero client RLS policies).';

-- 2. 18+ Profile Age Constraint
DO $$
BEGIN
  UPDATE public.profiles
  SET age = NULL
  WHERE age IS NOT NULL
    AND (age < 18 OR age > 120);

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_age_18_plus_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_age_18_plus_check
      CHECK (age IS NULL OR (age >= 18 AND age <= 120));
  END IF;
END
$$;

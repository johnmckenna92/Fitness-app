-- ==============================================================================
-- ENSURE public.api_rate_limits TABLE & SERVICE_ROLE LOCKDOWN (ITEM 2)
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  request_count integer NOT NULL DEFAULT 0,
  window_start timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, endpoint)
);

ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.api_rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.api_rate_limits TO service_role;

DO $$
BEGIN
  IF to_regprocedure('public.increment_rate_limit(uuid, text, integer, integer)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.increment_rate_limit(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.increment_rate_limit(uuid, text, integer, integer) TO service_role';
  END IF;
END $$;

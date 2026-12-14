-- TD-010: Drop unused feature_flags table/RPC and normalise legacy 'standard' tier rows to 'free'.
-- Note: profiles.beta_tester is intentionally retained.

DROP FUNCTION IF EXISTS public.is_feature_enabled(text, uuid);
DROP FUNCTION IF EXISTS public.is_feature_enabled(text);
DROP TABLE IF EXISTS public.feature_flags;

UPDATE public.profiles
SET subscription_tier = 'free'
WHERE subscription_tier = 'standard';

UPDATE public.profiles
SET subscription_status = 'free'
WHERE subscription_status = 'standard';

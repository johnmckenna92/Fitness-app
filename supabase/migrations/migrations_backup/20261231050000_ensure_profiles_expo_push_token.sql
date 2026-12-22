-- Ensure profiles.expo_push_token exists for claim_device_push_token() / release_device_push_token()
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS expo_push_token text;

CREATE INDEX IF NOT EXISTS idx_profiles_expo_push_token
  ON public.profiles (expo_push_token)
  WHERE expo_push_token IS NOT NULL;
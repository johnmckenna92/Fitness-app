-- ==============================================================================
-- PASS 5B: TRAINER COACHING TITLE & CIMSPA PRACTITIONER DIRECTORY URL
-- Manual execution in Supabase SQL Editor only. Fully idempotent.
-- ==============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS coaching_title text,
  ADD COLUMN IF NOT EXISTS cimspa_directory_url text;

-- Enforce 35-character cap and block UK HCPC protected clinical / misleading verification titles
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_coaching_title_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_coaching_title_check
  CHECK (
    coaching_title IS NULL
    OR (
      char_length(trim(coaching_title)) BETWEEN 1 AND 35
      AND coaching_title !~* '\m(dietitian|dietician|nutritionist|doctor|physician|clinician|medical|therapist|physiotherapist|verified)\M'
    )
  );

-- Enforce strict HTTPS CIMSPA Practitioner Directory domain allowlist
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_cimspa_directory_url_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_cimspa_directory_url_check
  CHECK (
    cimspa_directory_url IS NULL
    OR (
      char_length(cimspa_directory_url) <= 300
      AND cimspa_directory_url ~ '^https://(www\.|members\.|directory\.|register\.)?cimspa\.co\.uk(/[^\s"''<>]*)?$'
    )
  );

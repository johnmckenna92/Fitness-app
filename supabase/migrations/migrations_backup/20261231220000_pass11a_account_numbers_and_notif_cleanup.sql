-- Pass 11A: Random Crockford Base32 Account Numbers (MS-XXXXXX) & Stale MacroStack Coach Notification Cleanup
-- Manual SQL ONLY (execute in Supabase SQL Editor)

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- 1. Idempotent cleanup of stale "MacroStack Coach" notifications for coach-linked clients
DELETE FROM public.notifications n
USING public.profiles p
WHERE n.user_id = p.id
  AND p.trainer_id IS NOT NULL
  AND (
    n.title ILIKE '%MacroStack Coach%'
    OR n.message ILIKE '%MacroStack Coach%'
    OR n.deep_link = '/coach/chat'
    OR (n.action_payload ->> 'route') = '/coach/chat'
  );

-- 2. Random 6-character Crockford Base32 account number generator (omits 0, O, 1, I, L)
CREATE OR REPLACE FUNCTION public.generate_random_account_number()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_alphabet CONSTANT text := '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_alphabet_len CONSTANT integer := 30;
  v_bytes bytea;
  v_code text;
  v_i integer;
  v_idx integer;
  v_exists boolean;
BEGIN
  LOOP
    v_bytes := extensions.gen_random_bytes(6);
    v_code := 'MS-';
    FOR v_i IN 0..5 LOOP
      v_idx := (get_byte(v_bytes, v_i) % v_alphabet_len) + 1;
      v_code := v_code || substr(v_alphabet, v_idx, 1);
    END LOOP;

    SELECT EXISTS (
      SELECT 1 FROM public.profiles WHERE account_number = v_code
    ) INTO v_exists;

    EXIT WHEN NOT v_exists;
  END LOOP;

  RETURN v_code;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_random_account_number() FROM PUBLIC, anon, authenticated;

-- 3. Update BEFORE INSERT trigger function on public.profiles
CREATE OR REPLACE FUNCTION public.set_account_number()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.account_number IS NULL THEN
    NEW.account_number := public.generate_random_account_number();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_account_number() FROM PUBLIC, anon, authenticated;

-- 4. Idempotent re-mint for NULL or legacy sequential MS-00001..MS-99999 rows
-- Scoped disable/re-enable of guard_profile_privileged_columns inside an atomic DO block
DO $$
DECLARE
  v_trig RECORD;
  v_row RECORD;
BEGIN
  FOR v_trig IN
    SELECT t.tgname
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgrelid = 'public.profiles'::regclass
      AND p.proname = 'guard_profile_privileged_columns'
      AND NOT t.tgisinternal
  LOOP
    EXECUTE format('ALTER TABLE public.profiles DISABLE TRIGGER %I', v_trig.tgname);
  END LOOP;

  FOR v_row IN
    SELECT id
    FROM public.profiles
    WHERE account_number IS NULL
       OR account_number ~ '^MS-[0-9]{5}$'
  LOOP
    UPDATE public.profiles
    SET account_number = public.generate_random_account_number()
    WHERE id = v_row.id;
  END LOOP;

  FOR v_trig IN
    SELECT t.tgname
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgrelid = 'public.profiles'::regclass
      AND p.proname = 'guard_profile_privileged_columns'
      AND NOT t.tgisinternal
  LOOP
    EXECUTE format('ALTER TABLE public.profiles ENABLE TRIGGER %I', v_trig.tgname);
  END LOOP;
END;
$$;
-- ==============================================================================
-- MACROSTACK REBRAND MIGRATION: KL- -> MS- PREFIX
-- ==============================================================================

-- 1. Create the new MacroStack sequence
CREATE SEQUENCE IF NOT EXISTS public.ms_account_number_seq START 1;

-- 2. Update account number trigger function
CREATE OR REPLACE FUNCTION public.set_account_number()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.account_number IS NULL THEN
    NEW.account_number := 'MS-' || LPAD(nextval('public.ms_account_number_seq')::text, 5, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 3. Ensure trigger is attached
DROP TRIGGER IF EXISTS trigger_set_account_number ON public.profiles;
DROP TRIGGER IF EXISTS tr_set_account_number ON public.profiles;

CREATE TRIGGER trigger_set_account_number
  BEFORE INSERT ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_account_number();

-- 4. Retroactively rebrand existing account numbers from KL- to MS-
UPDATE public.profiles 
SET account_number = REPLACE(account_number, 'KL-', 'MS-') 
WHERE account_number LIKE 'KL-%';

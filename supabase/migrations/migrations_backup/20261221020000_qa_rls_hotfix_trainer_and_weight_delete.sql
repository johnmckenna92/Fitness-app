-- ============================================================================
-- QA RLS Hotfix: Active Trainer Profile Read + Weight Logs Delete
-- Apply manually in Supabase SQL Editor (do NOT use `supabase db push`).
-- ============================================================================

-- 1. Non-recursive active trainer lookup helper
CREATE OR REPLACE FUNCTION public.get_my_active_trainer_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.trainer_id
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.trainer_id IS NOT NULL
    AND COALESCE(p.client_state, 'active') <> 'deactivated'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_my_active_trainer_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_active_trainer_id() TO authenticated;

-- 2. Allow active trainer-linked clients to read their assigned coach's profile
DROP POLICY IF EXISTS "Clients can view assigned active trainer profile" ON public.profiles;
CREATE POLICY "Clients can view assigned active trainer profile"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = public.get_my_active_trainer_id());

-- 3. Allow authenticated users to delete their own weight_logs entries
DROP POLICY IF EXISTS "Users can delete own weight logs" ON public.weight_logs;
CREATE POLICY "Users can delete own weight logs"
  ON public.weight_logs
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

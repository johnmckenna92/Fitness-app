-- 20261231060000_account_deletion_30_day_grace.sql
-- Manual execution in Supabase SQL Editor only.
-- Extends account deletion grace window from 3 days to 30 days while preserving all Pass F1 security guards.

CREATE OR REPLACE FUNCTION public.schedule_account_deletion()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_super_admin boolean := false;
  v_role text;
  v_has_active_clients boolean := false;
  v_scheduled_at timestamptz := now() + interval '30 days';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(is_super_admin, false), role
  INTO v_is_super_admin, v_role
  FROM public.profiles
  WHERE id = v_uid;

  IF v_is_super_admin THEN
    RAISE EXCEPTION 'Super-admin accounts cannot be self-deleted.' USING ERRCODE = '42501';
  END IF;

  IF v_role = 'trainer' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE trainer_id = v_uid
        AND COALESCE(client_state, 'active') <> 'deactivated'
    ) INTO v_has_active_clients;

    IF v_has_active_clients THEN
      RAISE EXCEPTION 'Unlink all active clients before scheduling account deletion.' USING ERRCODE = '42501';
    END IF;
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  UPDATE public.profiles
  SET
    account_status = 'pending_deletion',
    deleted_at = v_scheduled_at,
    updated_at = now()
  WHERE id = v_uid;

  RETURN v_scheduled_at;
END;
$$;

REVOKE ALL ON FUNCTION public.schedule_account_deletion() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_account_deletion() TO authenticated;

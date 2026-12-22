-- Pass B2b: Two-Tier Maintenance Mode, Scheduled Notice & Public System Status RPC
-- Run manually in the Supabase SQL Editor. Idempotent and safe to re-run.

-- 1. Seed default maintenance keys in public.system_config
INSERT INTO public.system_config (key, value, updated_at)
VALUES
  ('app_maintenance_lockout', 'false'::jsonb, now()),
  ('maintenance_notice_active', 'false'::jsonb, now()),
  ('maintenance_message', '""'::jsonb, now()),
  ('maintenance_starts_at', 'null'::jsonb, now()),
  ('maintenance_ends_at', 'null'::jsonb, now())
ON CONFLICT (key) DO NOTHING;

-- 2. Public system status RPC (SECURITY DEFINER, strictly scoped to the 6 maintenance keys)
CREATE OR REPLACE FUNCTION public.get_public_system_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ai_enabled boolean := true;
  v_lockout boolean := false;
  v_notice_raw boolean := false;
  v_message text := '';
  v_starts_at timestamptz := NULL;
  v_ends_at timestamptz := NULL;
  v_notice_active boolean := false;
  v_now timestamptz := now();
  v_row record;
  v_str text;
BEGIN
  FOR v_row IN
    SELECT key, value
    FROM public.system_config
    WHERE key = ANY (ARRAY[
      'ai_enabled',
      'app_maintenance_lockout',
      'maintenance_notice_active',
      'maintenance_message',
      'maintenance_starts_at',
      'maintenance_ends_at'
    ])
  LOOP
    IF v_row.key = 'ai_enabled' THEN
      IF v_row.value = 'false'::jsonb OR v_row.value = '"false"'::jsonb THEN
        v_ai_enabled := false;
      ELSIF v_row.value = 'true'::jsonb OR v_row.value = '"true"'::jsonb THEN
        v_ai_enabled := true;
      END IF;
    ELSIF v_row.key = 'app_maintenance_lockout' THEN
      IF v_row.value = 'true'::jsonb OR v_row.value = '"true"'::jsonb THEN
        v_lockout := true;
      ELSIF v_row.value = 'false'::jsonb OR v_row.value = '"false"'::jsonb THEN
        v_lockout := false;
      END IF;
    ELSIF v_row.key = 'maintenance_notice_active' THEN
      IF v_row.value = 'true'::jsonb OR v_row.value = '"true"'::jsonb THEN
        v_notice_raw := true;
      ELSIF v_row.value = 'false'::jsonb OR v_row.value = '"false"'::jsonb THEN
        v_notice_raw := false;
      END IF;
    ELSIF v_row.key = 'maintenance_message' THEN
      IF jsonb_typeof(v_row.value) = 'string' THEN
        v_message := COALESCE(v_row.value #>> '{}', '');
      END IF;
    ELSIF v_row.key = 'maintenance_starts_at' THEN
      IF jsonb_typeof(v_row.value) = 'string' THEN
        v_str := NULLIF(BTRIM(v_row.value #>> '{}'), '');
        IF v_str IS NOT NULL THEN
          BEGIN
            v_starts_at := v_str::timestamptz;
          EXCEPTION WHEN OTHERS THEN
            v_starts_at := NULL;
          END;
        END IF;
      END IF;
    ELSIF v_row.key = 'maintenance_ends_at' THEN
      IF jsonb_typeof(v_row.value) = 'string' THEN
        v_str := NULLIF(BTRIM(v_row.value #>> '{}'), '');
        IF v_str IS NOT NULL THEN
          BEGIN
            v_ends_at := v_str::timestamptz;
          EXCEPTION WHEN OTHERS THEN
            v_ends_at := NULL;
          END;
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- Evaluate notice visibility against current time window
  IF v_notice_raw THEN
    IF v_ends_at IS NOT NULL AND v_now >= v_ends_at THEN
      v_notice_active := false;
    ELSIF v_starts_at IS NOT NULL AND v_now < v_starts_at THEN
      v_notice_active := false;
    ELSE
      v_notice_active := true;
    END IF;
  ELSE
    v_notice_active := false;
  END IF;

  RETURN jsonb_build_object(
    'ai_paused', NOT v_ai_enabled,
    'app_maintenance_lockout', v_lockout,
    'maintenance_notice_active', v_notice_active,
    'maintenance_message', v_message,
    'maintenance_starts_at', CASE WHEN v_starts_at IS NOT NULL THEN to_char(v_starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
    'maintenance_ends_at', CASE WHEN v_ends_at IS NOT NULL THEN to_char(v_ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_system_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_system_status() TO anon, authenticated;

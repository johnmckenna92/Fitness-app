-- ==============================================================================
-- PASS C2: COACH Q&A DORMANT LOCKDOWN & SERVER-FILTERED COACH CONTACT DETAILS
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Dormant Coach Q&A Lock-Down (Keep Table & Historical Rows Intact)
-- ------------------------------------------------------------------------------
ALTER TABLE public.coach_qa_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clients can select own coach qa messages" ON public.coach_qa_messages;
DROP POLICY IF EXISTS "Clients can insert own coach qa messages" ON public.coach_qa_messages;
DROP POLICY IF EXISTS "Trainers can select client coach qa messages" ON public.coach_qa_messages;
DROP POLICY IF EXISTS "Trainers can insert client coach qa messages" ON public.coach_qa_messages;

DO $$
BEGIN
  IF to_regprocedure('public.mark_coach_qa_read(uuid)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.mark_coach_qa_read(uuid) FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.mark_coach_qa_read(uuid) TO service_role';
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 2. public.trainer_contact_settings (Trainer-Only Table — Zero Client SELECT)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trainer_contact_settings (
  trainer_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  contact_email text,
  contact_phone text,
  contact_whatsapp text,
  contact_website text,
  contact_instagram text,
  contact_note text,
  show_email boolean NOT NULL DEFAULT false,
  show_phone boolean NOT NULL DEFAULT false,
  show_whatsapp boolean NOT NULL DEFAULT false,
  show_website boolean NOT NULL DEFAULT false,
  show_instagram boolean NOT NULL DEFAULT false,
  show_note boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trainer_contact_email_len CHECK (contact_email IS NULL OR char_length(contact_email) <= 160),
  CONSTRAINT trainer_contact_phone_len CHECK (contact_phone IS NULL OR char_length(contact_phone) <= 32),
  CONSTRAINT trainer_contact_whatsapp_len CHECK (contact_whatsapp IS NULL OR char_length(contact_whatsapp) <= 32),
  CONSTRAINT trainer_contact_website_valid CHECK (
    contact_website IS NULL
    OR btrim(contact_website) = ''
    OR (char_length(contact_website) <= 240 AND btrim(contact_website) LIKE 'https://%')
  ),
  CONSTRAINT trainer_contact_instagram_len CHECK (contact_instagram IS NULL OR char_length(contact_instagram) <= 64),
  CONSTRAINT trainer_contact_note_len CHECK (contact_note IS NULL OR char_length(contact_note) <= 280)
);

ALTER TABLE public.trainer_contact_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers can select own contact settings" ON public.trainer_contact_settings;
CREATE POLICY "Trainers can select own contact settings"
  ON public.trainer_contact_settings FOR SELECT TO authenticated
  USING (trainer_id = auth.uid());

DROP POLICY IF EXISTS "Trainers can insert own contact settings" ON public.trainer_contact_settings;
CREATE POLICY "Trainers can insert own contact settings"
  ON public.trainer_contact_settings FOR INSERT TO authenticated
  WITH CHECK (trainer_id = auth.uid());

DROP POLICY IF EXISTS "Trainers can update own contact settings" ON public.trainer_contact_settings;
CREATE POLICY "Trainers can update own contact settings"
  ON public.trainer_contact_settings FOR UPDATE TO authenticated
  USING (trainer_id = auth.uid())
  WITH CHECK (trainer_id = auth.uid());

DROP POLICY IF EXISTS "Trainers can delete own contact settings" ON public.trainer_contact_settings;
CREATE POLICY "Trainers can delete own contact settings"
  ON public.trainer_contact_settings FOR DELETE TO authenticated
  USING (trainer_id = auth.uid());

-- ------------------------------------------------------------------------------
-- 3. public.trainer_client_contact_overrides (Trainer-Only Table — Zero Client SELECT)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trainer_client_contact_overrides (
  trainer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  email_override text NOT NULL DEFAULT 'inherit' CHECK (email_override IN ('inherit', 'show', 'hide')),
  phone_override text NOT NULL DEFAULT 'inherit' CHECK (phone_override IN ('inherit', 'show', 'hide')),
  whatsapp_override text NOT NULL DEFAULT 'inherit' CHECK (whatsapp_override IN ('inherit', 'show', 'hide')),
  website_override text NOT NULL DEFAULT 'inherit' CHECK (website_override IN ('inherit', 'show', 'hide')),
  instagram_override text NOT NULL DEFAULT 'inherit' CHECK (instagram_override IN ('inherit', 'show', 'hide')),
  note_override text NOT NULL DEFAULT 'inherit' CHECK (note_override IN ('inherit', 'show', 'hide')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (trainer_id, client_id)
);

ALTER TABLE public.trainer_client_contact_overrides ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Trainers can select client contact overrides" ON public.trainer_client_contact_overrides;
CREATE POLICY "Trainers can select client contact overrides"
  ON public.trainer_client_contact_overrides FOR SELECT TO authenticated
  USING (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = trainer_client_contact_overrides.client_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Trainers can insert client contact overrides" ON public.trainer_client_contact_overrides;
CREATE POLICY "Trainers can insert client contact overrides"
  ON public.trainer_client_contact_overrides FOR INSERT TO authenticated
  WITH CHECK (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = trainer_client_contact_overrides.client_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Trainers can update client contact overrides" ON public.trainer_client_contact_overrides;
CREATE POLICY "Trainers can update client contact overrides"
  ON public.trainer_client_contact_overrides FOR UPDATE TO authenticated
  USING (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = trainer_client_contact_overrides.client_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
    )
  )
  WITH CHECK (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = trainer_client_contact_overrides.client_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
    )
  );

DROP POLICY IF EXISTS "Trainers can delete client contact overrides" ON public.trainer_client_contact_overrides;
CREATE POLICY "Trainers can delete client contact overrides"
  ON public.trainer_client_contact_overrides FOR DELETE TO authenticated
  USING (
    trainer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = trainer_client_contact_overrides.client_id
        AND p.trainer_id = auth.uid()
        AND COALESCE(p.client_state, 'active') <> 'deactivated'
    )
  );

-- ------------------------------------------------------------------------------
-- 4. Server-Filtered RPC: public.get_my_coach_contact_details()
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_coach_contact_details()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_banned boolean := false;
  v_trainer_id uuid;
  v_cfg public.trainer_contact_settings%ROWTYPE;
  v_ovr public.trainer_client_contact_overrides%ROWTYPE;
  v_has_ovr boolean := false;

  v_show_email boolean := false;
  v_show_phone boolean := false;
  v_show_whatsapp boolean := false;
  v_show_website boolean := false;
  v_show_instagram boolean := false;
  v_show_note boolean := false;

  v_email text := NULL;
  v_phone text := NULL;
  v_whatsapp text := NULL;
  v_website text := NULL;
  v_instagram text := NULL;
  v_note text := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;

  SELECT COALESCE(is_banned, false)
  INTO v_is_banned
  FROM public.profiles
  WHERE id = v_uid;

  IF v_is_banned THEN
    RETURN '{}'::jsonb;
  END IF;

  v_trainer_id := public.get_my_active_trainer_id();
  IF v_trainer_id IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;

  SELECT *
  INTO v_cfg
  FROM public.trainer_contact_settings
  WHERE trainer_id = v_trainer_id;

  IF NOT FOUND THEN
    RETURN '{}'::jsonb;
  END IF;

  SELECT *
  INTO v_ovr
  FROM public.trainer_client_contact_overrides
  WHERE trainer_id = v_trainer_id
    AND client_id = v_uid;

  v_has_ovr := FOUND;

  v_show_email := CASE WHEN v_has_ovr THEN
    CASE v_ovr.email_override WHEN 'show' THEN true WHEN 'hide' THEN false ELSE COALESCE(v_cfg.show_email, false) END
    ELSE COALESCE(v_cfg.show_email, false)
  END;

  v_show_phone := CASE WHEN v_has_ovr THEN
    CASE v_ovr.phone_override WHEN 'show' THEN true WHEN 'hide' THEN false ELSE COALESCE(v_cfg.show_phone, false) END
    ELSE COALESCE(v_cfg.show_phone, false)
  END;

  v_show_whatsapp := CASE WHEN v_has_ovr THEN
    CASE v_ovr.whatsapp_override WHEN 'show' THEN true WHEN 'hide' THEN false ELSE COALESCE(v_cfg.show_whatsapp, false) END
    ELSE COALESCE(v_cfg.show_whatsapp, false)
  END;

  v_show_website := CASE WHEN v_has_ovr THEN
    CASE v_ovr.website_override WHEN 'show' THEN true WHEN 'hide' THEN false ELSE COALESCE(v_cfg.show_website, false) END
    ELSE COALESCE(v_cfg.show_website, false)
  END;

  v_show_instagram := CASE WHEN v_has_ovr THEN
    CASE v_ovr.instagram_override WHEN 'show' THEN true WHEN 'hide' THEN false ELSE COALESCE(v_cfg.show_instagram, false) END
    ELSE COALESCE(v_cfg.show_instagram, false)
  END;

  v_show_note := CASE WHEN v_has_ovr THEN
    CASE v_ovr.note_override WHEN 'show' THEN true WHEN 'hide' THEN false ELSE COALESCE(v_cfg.show_note, false) END
    ELSE COALESCE(v_cfg.show_note, false)
  END;

  IF v_show_email AND NULLIF(btrim(COALESCE(v_cfg.contact_email, '')), '') IS NOT NULL THEN
    v_email := btrim(v_cfg.contact_email);
  END IF;

  IF v_show_phone AND NULLIF(btrim(COALESCE(v_cfg.contact_phone, '')), '') IS NOT NULL THEN
    v_phone := btrim(v_cfg.contact_phone);
  END IF;

  IF v_show_whatsapp AND NULLIF(btrim(COALESCE(v_cfg.contact_whatsapp, '')), '') IS NOT NULL THEN
    v_whatsapp := btrim(v_cfg.contact_whatsapp);
  END IF;

  IF v_show_website AND NULLIF(btrim(COALESCE(v_cfg.contact_website, '')), '') IS NOT NULL THEN
    v_website := btrim(v_cfg.contact_website);
  END IF;

  IF v_show_instagram AND NULLIF(btrim(COALESCE(v_cfg.contact_instagram, '')), '') IS NOT NULL THEN
    v_instagram := btrim(v_cfg.contact_instagram);
  END IF;

  IF v_show_note AND NULLIF(btrim(COALESCE(v_cfg.contact_note, '')), '') IS NOT NULL THEN
    v_note := btrim(v_cfg.contact_note);
  END IF;

  RETURN jsonb_strip_nulls(
    jsonb_build_object(
      'email', v_email,
      'phone', v_phone,
      'whatsapp', v_whatsapp,
      'website', v_website,
      'instagram', v_instagram,
      'note', v_note
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_coach_contact_details() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_coach_contact_details() TO authenticated;

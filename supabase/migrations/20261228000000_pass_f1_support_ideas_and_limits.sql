-- ==============================================================================
-- PASS F1: COACH NOTIFICATION RATE LIMITS, UNLINK GUARD, SUPPORT THREADS & IDEAS VOTING
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Never run via supabase db push.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Atomic 3-Tier Coach Notification Rate-Limit RPC (service_role only)
--    1) Max 1 per notification type per client per 24h
--    2) Max 5 total notifications per client per 24h
--    3) Max 25 total notifications per coach per hour
--    Checks ALL 3 windows before incrementing any counter.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_and_increment_coach_notification_limits(
  p_coach_id uuid,
  p_client_id uuid,
  p_notif_type text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_db_role text := COALESCE(current_setting('role', true), '');
  v_now timestamptz := clock_timestamp();
  v_key_coach text;
  v_key_client text;
  v_key_type text;
  v_coach_count integer := 0;
  v_coach_start timestamptz;
  v_client_count integer := 0;
  v_client_start timestamptz;
  v_type_count integer := 0;
  v_type_start timestamptz;
  v_coach_expired boolean := false;
  v_client_expired boolean := false;
  v_type_expired boolean := false;
BEGIN
  IF v_db_role NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Forbidden: rate limit RPC requires service_role.'
      USING ERRCODE = '42501';
  END IF;

  IF p_coach_id IS NULL OR p_client_id IS NULL THEN
    RAISE EXCEPTION 'Coach ID and Client ID are required.' USING ERRCODE = '22023';
  END IF;

  IF p_notif_type IS NULL OR p_notif_type NOT IN (
    'check_in',
    'consistency_kudos',
    'steps_nudge',
    'hydration_reminder',
    'progress_photos'
  ) THEN
    RAISE EXCEPTION 'Invalid coach notification type.' USING ERRCODE = '22023';
  END IF;

  v_key_coach := 'coach_notif_coach_hourly';
  v_key_client := 'coach_notif_client:' || p_client_id::text;
  v_key_type := 'coach_notif_type:' || p_client_id::text || ':' || p_notif_type;

  -- Upsert all 3 rows in fixed deterministic key order to avoid deadlocks
  INSERT INTO public.api_rate_limits (user_id, endpoint, request_count, window_start)
  VALUES
    (p_coach_id, v_key_client, 0, v_now),
    (p_coach_id, v_key_coach, 0, v_now),
    (p_coach_id, v_key_type, 0, v_now)
  ON CONFLICT (user_id, endpoint) DO NOTHING;

  -- Lock in fixed deterministic order
  SELECT request_count, window_start
  INTO v_client_count, v_client_start
  FROM public.api_rate_limits
  WHERE user_id = p_coach_id AND endpoint = v_key_client
  FOR UPDATE;

  SELECT request_count, window_start
  INTO v_coach_count, v_coach_start
  FROM public.api_rate_limits
  WHERE user_id = p_coach_id AND endpoint = v_key_coach
  FOR UPDATE;

  SELECT request_count, window_start
  INTO v_type_count, v_type_start
  FROM public.api_rate_limits
  WHERE user_id = p_coach_id AND endpoint = v_key_type
  FOR UPDATE;

  v_coach_expired := v_now >= v_coach_start + interval '3600 seconds';
  v_client_expired := v_now >= v_client_start + interval '86400 seconds';
  v_type_expired := v_now >= v_type_start + interval '86400 seconds';

  IF NOT v_type_expired AND v_type_count >= 1 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'You have already sent this notification type to this client in the last 24 hours.'
    );
  END IF;

  IF NOT v_client_expired AND v_client_count >= 5 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'Daily notification limit (5 per client in 24 hours) reached for this client.'
    );
  END IF;

  IF NOT v_coach_expired AND v_coach_count >= 25 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'Hourly coach notification limit (25 per hour) reached. Please try again shortly.'
    );
  END IF;

  -- All 3 checks passed; atomically increment/reset all 3
  UPDATE public.api_rate_limits
  SET
    request_count = CASE WHEN v_coach_expired THEN 1 ELSE v_coach_count + 1 END,
    window_start = CASE WHEN v_coach_expired THEN v_now ELSE v_coach_start END
  WHERE user_id = p_coach_id AND endpoint = v_key_coach;

  UPDATE public.api_rate_limits
  SET
    request_count = CASE WHEN v_client_expired THEN 1 ELSE v_client_count + 1 END,
    window_start = CASE WHEN v_client_expired THEN v_now ELSE v_client_start END
  WHERE user_id = p_coach_id AND endpoint = v_key_client;

  UPDATE public.api_rate_limits
  SET
    request_count = CASE WHEN v_type_expired THEN 1 ELSE v_type_count + 1 END,
    window_start = CASE WHEN v_type_expired THEN v_now ELSE v_type_start END
  WHERE user_id = p_coach_id AND endpoint = v_key_type;

  RETURN jsonb_build_object('allowed', true);
END;
$$;

-- ------------------------------------------------------------------------------
-- 2. Close direct PostgREST INSERT bypass on public.progress_photo_requests
--    All new requests must route through coach-request-progress-photos (service_role).
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Trainers can create client photo requests" ON public.progress_photo_requests;

-- ------------------------------------------------------------------------------
-- 3. Coach Bulk Unlink RPC & Account Deletion Active-Client Guard
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trainer_unlink_all_active_clients()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
  v_banned boolean := false;
  v_unlinked_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT role, COALESCE(is_banned, false)
  INTO v_role, v_banned
  FROM public.profiles
  WHERE id = v_uid;

  IF v_banned THEN
    RAISE EXCEPTION 'Account access is restricted.' USING ERRCODE = '42501';
  END IF;

  IF v_role <> 'trainer' THEN
    RAISE EXCEPTION 'Forbidden: Coach access required.' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'true', true);

  UPDATE public.profiles
  SET
    client_state = 'deactivated',
    share_activity_with_coach = false,
    share_activity_with_coach_consented_at = NULL,
    updated_at = now()
  WHERE trainer_id = v_uid
    AND COALESCE(client_state, 'active') <> 'deactivated';

  GET DIAGNOSTICS v_unlinked_count = ROW_COUNT;

  -- Revoke any active unused invites so no pending invite can re-link mid-deletion
  UPDATE public.trainer_invites
  SET status = 'revoked'
  WHERE trainer_id = v_uid
    AND status = 'active';

  RETURN v_unlinked_count;
END;
$$;

REVOKE ALL ON FUNCTION public.trainer_unlink_all_active_clients() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trainer_unlink_all_active_clients() TO authenticated;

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
  v_scheduled_at timestamptz := now() + interval '3 days';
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
-- ------------------------------------------------------------------------------
-- 4. Support Ticket Threads, Status Expansion & Stale Test Data Cleanup
-- ------------------------------------------------------------------------------
DELETE FROM public.support_tickets
WHERE subject ILIKE '%v2.4+%'
   OR message ILIKE '%v2.4+%'
   OR ai_reply ILIKE '%v2.4+%';

-- Replace inline status check constraint on public.support_tickets safely
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'support_tickets'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.support_tickets DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.support_tickets
  ADD CONSTRAINT support_tickets_status_check
  CHECK (status IN ('open', 'replied', 'resolved', 'ai_resolved', 'human_needed', 'closed'));

CREATE TABLE IF NOT EXISTS public.support_ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_role text NOT NULL CHECK (sender_role IN ('user', 'admin')),
  body text NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_ticket_messages_ticket_created
  ON public.support_ticket_messages (ticket_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_support_ticket_messages_sender_created
  ON public.support_ticket_messages (sender_id, created_at DESC);

-- Rate-limit user replies (max 5 per 60s, max 30 per 24h)
CREATE OR REPLACE FUNCTION public.enforce_support_message_rate_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_recent_min integer := 0;
  v_recent_day integer := 0;
BEGIN
  IF NEW.sender_role = 'user' THEN
    SELECT COUNT(*) INTO v_recent_min
    FROM public.support_ticket_messages
    WHERE sender_id = NEW.sender_id
      AND sender_role = 'user'
      AND created_at > now() - interval '60 seconds';

    IF v_recent_min >= 5 THEN
      RAISE EXCEPTION 'Too many replies sent. Please wait a minute before sending another.'
        USING ERRCODE = '42501';
    END IF;

    SELECT COUNT(*) INTO v_recent_day
    FROM public.support_ticket_messages
    WHERE sender_id = NEW.sender_id
      AND sender_role = 'user'
      AND created_at > now() - interval '24 hours';

    IF v_recent_day >= 30 THEN
      RAISE EXCEPTION 'Daily support reply limit reached. Please try again tomorrow.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_support_message_rate_limit ON public.support_ticket_messages;
CREATE TRIGGER trg_enforce_support_message_rate_limit
  BEFORE INSERT ON public.support_ticket_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_support_message_rate_limit();


REVOKE ALL ON FUNCTION public.schedule_account_deletion() FROM PUBLIC, anon;
-- Flip replied tickets back to open when the user follows up
CREATE OR REPLACE FUNCTION public.reopen_ticket_on_user_reply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.sender_role = 'user' THEN
    UPDATE public.support_tickets
    SET
      status = CASE WHEN status = 'replied' THEN 'open' ELSE status END,
      updated_at = now()
    WHERE id = NEW.ticket_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reopen_ticket_on_user_reply ON public.support_ticket_messages;
CREATE TRIGGER trg_reopen_ticket_on_user_reply
  AFTER INSERT ON public.support_ticket_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.reopen_ticket_on_user_reply();

ALTER TABLE public.support_ticket_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Ticket owners and admins can view support messages" ON public.support_ticket_messages;
CREATE POLICY "Ticket owners and admins can view support messages"
  ON public.support_ticket_messages FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.support_tickets st
      WHERE st.id = support_ticket_messages.ticket_id
        AND st.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.is_super_admin = true
        AND COALESCE(p.is_banned, false) = false
    )
  );

DROP POLICY IF EXISTS "Ticket owners can reply to open tickets" ON public.support_ticket_messages;
CREATE POLICY "Ticket owners can reply to open tickets"
  ON public.support_ticket_messages FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND sender_role = 'user'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND COALESCE(p.is_banned, false) = false
    )
    AND EXISTS (
      SELECT 1 FROM public.support_tickets st
      WHERE st.id = support_ticket_messages.ticket_id
        AND st.user_id = auth.uid()
        AND st.status NOT IN ('resolved', 'closed')
    )
  );

DROP POLICY IF EXISTS "Super admins can reply to any support ticket" ON public.support_ticket_messages;
CREATE POLICY "Super admins can reply to any support ticket"
  ON public.support_ticket_messages FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND sender_role = 'admin'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.is_super_admin = true
        AND COALESCE(p.is_banned, false) = false
    )
  );

DROP POLICY IF EXISTS "Super admins can view all support tickets" ON public.support_tickets;
CREATE POLICY "Super admins can view all support tickets"
  ON public.support_tickets FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.is_super_admin = true
        AND COALESCE(p.is_banned, false) = false
    )
  );

DROP POLICY IF EXISTS "Super admins can update support tickets" ON public.support_tickets;
CREATE POLICY "Super admins can update support tickets"
  ON public.support_tickets FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.is_super_admin = true
        AND COALESCE(p.is_banned, false) = false
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.is_super_admin = true
        AND COALESCE(p.is_banned, false) = false
    )
  );

GRANT EXECUTE ON FUNCTION public.schedule_account_deletion() TO authenticated;
-- ------------------------------------------------------------------------------
-- 5. Ideas Hub Anti-Abuse Voting, Roadmap Publishing & Submitter Credit
-- ------------------------------------------------------------------------------
ALTER TABLE public.ideas_hub
  ADD COLUMN IF NOT EXISTS admin_note text,
  ADD COLUMN IF NOT EXISTS show_submitter_credit boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS submitter_first_name text,
  ADD COLUMN IF NOT EXISTS reward_granted_at timestamptz,
  ADD COLUMN IF NOT EXISTS reward_note text;

ALTER TABLE public.ideas_hub
  DROP CONSTRAINT IF EXISTS ideas_hub_admin_note_check;
ALTER TABLE public.ideas_hub
  ADD CONSTRAINT ideas_hub_admin_note_check
  CHECK (admin_note IS NULL OR char_length(admin_note) <= 500);

ALTER TABLE public.ideas_hub
  DROP CONSTRAINT IF EXISTS ideas_hub_submitter_first_name_check;
ALTER TABLE public.ideas_hub
  ADD CONSTRAINT ideas_hub_submitter_first_name_check
  CHECK (submitter_first_name IS NULL OR char_length(submitter_first_name) <= 60);

ALTER TABLE public.ideas_hub
  DROP CONSTRAINT IF EXISTS ideas_hub_reward_note_check;
ALTER TABLE public.ideas_hub
  ADD CONSTRAINT ideas_hub_reward_note_check
  CHECK (reward_note IS NULL OR char_length(reward_note) <= 200);

-- Replace inline status check constraint on public.ideas_hub safely
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'ideas_hub'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.ideas_hub DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.ideas_hub
  ADD CONSTRAINT ideas_hub_status_check
  CHECK (status IN ('submitted', 'under_review', 'planned', 'in_progress', 'shipped', 'completed', 'declined', 'duplicate'));

CREATE TABLE IF NOT EXISTS public.idea_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idea_id uuid NOT NULL REFERENCES public.ideas_hub(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (idea_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_idea_votes_user_idea
  ON public.idea_votes (user_id, idea_id);

-- Backfill any existing votes from legacy ideas_hub_votes
INSERT INTO public.idea_votes (idea_id, user_id, created_at)
SELECT iv.idea_id, iv.user_id, COALESCE(iv.created_at, now())
FROM public.ideas_hub_votes iv
ON CONFLICT (idea_id, user_id) DO NOTHING;

-- Lock down legacy ideas_hub_votes & drop old trigger
DROP TRIGGER IF EXISTS trigger_sync_idea_votes ON public.ideas_hub_votes;
DROP POLICY IF EXISTS "Users can view and cast votes" ON public.ideas_hub_votes;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.ideas_hub_votes FROM anon, authenticated;

-- Sync authoritative upvotes_count from idea_votes
UPDATE public.ideas_hub ih
SET upvotes_count = sub.cnt
FROM (
  SELECT i.id, COUNT(v.id)::integer AS cnt
  FROM public.ideas_hub i
  LEFT JOIN public.idea_votes v ON v.idea_id = i.id
  GROUP BY i.id
) sub
WHERE ih.id = sub.id;

ALTER TABLE public.idea_votes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own idea votes" ON public.idea_votes;
CREATE POLICY "Users can view own idea votes"
  ON public.idea_votes FOR SELECT TO authenticated
  USING (user_id = auth.uid());


REVOKE ALL ON FUNCTION public.check_and_increment_coach_notification_limits(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_coach_notification_limits(uuid, uuid, text) TO service_role;

-- Update ideas_hub SELECT RLS to include shipped & super admins
DROP POLICY IF EXISTS "Authenticated users can view own or curated ideas" ON public.ideas_hub;
CREATE POLICY "Authenticated users can view own or curated ideas"
  ON public.ideas_hub FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR status IN ('planned', 'in_progress', 'shipped', 'completed')
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.is_super_admin = true
        AND COALESCE(p.is_banned, false) = false
    )
  );

-- Atomic vote toggle RPC (single source of truth for vote counts)
CREATE OR REPLACE FUNCTION public.toggle_idea_vote(p_idea_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_banned boolean := false;
  v_idea_visible boolean := false;
  v_voted boolean := false;
  v_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(is_banned, false)
  INTO v_banned
  FROM public.profiles
  WHERE id = v_uid;

  IF v_banned THEN
    RAISE EXCEPTION 'Account access is restricted.' USING ERRCODE = '42501';
  END IF;

  IF p_idea_id IS NULL THEN
    RAISE EXCEPTION 'Idea ID is required.' USING ERRCODE = '22023';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.ideas_hub i
    WHERE i.id = p_idea_id
      AND (
        i.user_id = v_uid
        OR i.status IN ('planned', 'in_progress', 'shipped', 'completed')
      )
  ) INTO v_idea_visible;

  IF NOT v_idea_visible THEN
    RAISE EXCEPTION 'Idea not found or not available for voting.' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.idea_votes
    WHERE idea_id = p_idea_id AND user_id = v_uid
  ) THEN
    DELETE FROM public.idea_votes
    WHERE idea_id = p_idea_id AND user_id = v_uid;
    v_voted := false;
  ELSE
    INSERT INTO public.idea_votes (idea_id, user_id)
    VALUES (p_idea_id, v_uid)
    ON CONFLICT (idea_id, user_id) DO NOTHING;
    v_voted := true;
  END IF;

  SELECT COUNT(*)::integer INTO v_count
  FROM public.idea_votes
  WHERE idea_id = p_idea_id;

  UPDATE public.ideas_hub
  SET upvotes_count = v_count, updated_at = now()
  WHERE id = p_idea_id;

  RETURN jsonb_build_object(
    'voted', v_voted,
    'upvotes_count', v_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_idea_vote(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_idea_vote(uuid) TO authenticated;

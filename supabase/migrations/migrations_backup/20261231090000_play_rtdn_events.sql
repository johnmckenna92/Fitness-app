-- ==============================================================================
-- TD-024: GOOGLE PLAY RTDN IDEMPOTENCY TABLE & BILLING EVENTS HARDENING
-- Manual execution only in Supabase SQL Editor. Idempotent & safe to re-run.
-- ==============================================================================

-- 1. PLAY RTDN EVENTS (SERVICE_ROLE ONLY — PUB/SUB MESSAGE IDEMPOTENCY)
CREATE TABLE IF NOT EXISTS public.play_rtdn_events (
  message_id text PRIMARY KEY,
  notification_type integer,
  subscription_id text,
  purchase_token_hash text,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  outcome text NOT NULL CHECK (
    outcome = ANY (
      ARRAY[
        'processed'::text,
        'ignored_test'::text,
        'ignored_unknown_user'::text,
        'ignored_non_play_provider'::text,
        'ignored_pending_deletion'::text,
        'ignored_non_subscription'::text,
        'ignored_invalid_payload'::text
      ]
    )
  ),
  processed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_play_rtdn_events_token_processed
  ON public.play_rtdn_events (purchase_token_hash, processed_at DESC);

ALTER TABLE public.play_rtdn_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.play_rtdn_events FROM PUBLIC, anon, authenticated;

-- 2. DEFENCE-IN-DEPTH ON PUBLIC.PLAY_BILLING_EVENTS (ZERO CLIENT ACCESS)
ALTER TABLE public.play_billing_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.play_billing_events FROM PUBLIC, anon, authenticated;

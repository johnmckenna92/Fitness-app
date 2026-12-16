-- ==============================================================================
-- TRAINING DAYS, ADAPTIVE BLUEPRINT & DYNAMIC ACTIVITY LEVEL
-- Migration: 20261203000000_training_days_and_dynamic_activity.sql
-- ==============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS training_days smallint[] NOT NULL DEFAULT '{1,3,5}',
  ADD COLUMN IF NOT EXISTS training_day_mode text NOT NULL DEFAULT 'manual'
    CHECK (training_day_mode IN ('manual', 'adaptive')),
  ADD COLUMN IF NOT EXISTS dynamic_activity_enabled boolean NOT NULL DEFAULT false;

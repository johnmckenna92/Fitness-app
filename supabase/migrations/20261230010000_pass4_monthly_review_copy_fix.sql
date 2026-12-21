-- Pass 4 (Corrected): Fix mid-sentence "Consistency" capitalisation in monthly_reviews & compute_monthly_review_for_user
-- Manual execution ONLY in Supabase SQL Editor. Idempotent.

-- 1. Normalise already-persisted monthly_reviews rows (PostgreSQL \y word boundary + key-existence guard)
UPDATE public.monthly_reviews
SET
  next_month_focus = CASE
    WHEN next_month_focus IS NULL THEN next_month_focus
    ELSE (
      CASE
        WHEN next_month_focus ? 'metric_label' THEN
          jsonb_set(
            CASE
              WHEN next_month_focus ? 'detail' THEN
                jsonb_set(
                  next_month_focus,
                  '{detail}',
                  to_jsonb(regexp_replace(next_month_focus->>'detail', '(\S+\s+)Consistency\y', '\1consistency', 'g')),
                  false
                )
              ELSE next_month_focus
            END,
            '{metric_label}',
            to_jsonb(regexp_replace(next_month_focus->>'metric_label', '\yConsistency\y', 'consistency', 'g')),
            false
          )
        WHEN next_month_focus ? 'detail' THEN
          jsonb_set(
            next_month_focus,
            '{detail}',
            to_jsonb(regexp_replace(next_month_focus->>'detail', '(\S+\s+)Consistency\y', '\1consistency', 'g')),
            false
          )
        ELSE next_month_focus
      END
    )
  END,
  headline = CASE
    WHEN headline IS NOT NULL THEN regexp_replace(headline, '(\S+\s+)Consistency\y', '\1consistency', 'g')
    ELSE headline
  END
WHERE
  (next_month_focus->>'detail' ~ 'Consistency'
   OR next_month_focus->>'metric_label' ~ 'Consistency'
   OR headline ~ 'Consistency');

-- 2. Update compute_monthly_review_for_user() in place so future months emit lowercase mid-sentence "consistency"
DO $$
DECLARE
  v_def text;
  v_updated text;
BEGIN
  SELECT pg_get_functiondef('public.compute_monthly_review_for_user(uuid, date)'::regprocedure)
  INTO v_def;

  IF v_def IS NULL THEN
    RAISE EXCEPTION 'compute_monthly_review_for_user(uuid, date) not found';
  END IF;

  v_updated := v_def;
  v_updated := replace(v_updated, 'weekly Consistency high', 'weekly consistency high');
  v_updated := replace(v_updated, '%s%% overall Consistency', '%s%% overall consistency');
  v_updated := replace(v_updated, '(%s%% Consistency)', '(%s%% consistency)');
  v_updated := replace(v_updated, 'Strong %s%% Consistency', 'Strong %s%% consistency');

  IF v_updated <> v_def THEN
    EXECUTE v_updated;
  END IF;
END;
$$;
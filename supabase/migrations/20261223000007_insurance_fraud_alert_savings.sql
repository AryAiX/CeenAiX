-- QA-604 (backlog B-I03): "Savings found" from real amounts.
--
-- QA-360 removed the "Savings found" card from Risk Analytics: it added up the amount at risk of
-- every fraud alert (resolved ones too, and seeded figures) and called it savings. Now the reviewer
-- who resolves an alert may record the amount actually recovered or prevented, and the card adds up
-- only those recorded amounts.
--
-- * insurance_fraud_alerts.savings_amount_aed: numeric(12,2), NULL = not recorded. Only a resolved
--   alert can have one, and it is 0 or more (CHECK constraints, added only if missing).
-- * insurance_update_fraud_alert_status(p_alert_id, p_status, p_resolution_note, p_savings_amount_aed):
--   same rules as QA-328 / QA-354 (members of the alert's insurer only; open -> investigating /
--   resolved; investigating -> resolved; resolved is final; note required to resolve), plus the
--   amount: only when resolving, 0 or more, at most 9,999,999,999.99, rounded to fils (2 decimals).
--   The 4th argument has no default, so calls with 3 arguments still reach the existing function.
-- * The existing 3-argument function now calls the 4-argument one with no amount (same signature
--   and return type, so CREATE OR REPLACE keeps its grants).
-- No DROP. Safe to run twice. Table writes stay super-admin only (RLS unchanged).

ALTER TABLE public.insurance_fraud_alerts
  ADD COLUMN IF NOT EXISTS savings_amount_aed numeric(12, 2);

COMMENT ON COLUMN public.insurance_fraud_alerts.savings_amount_aed IS
  'QA-604 (B-I03): amount recovered or prevented, recorded by the reviewer when resolving (AED). NULL = not recorded.';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'insurance_fraud_alerts_savings_chk'
      AND conrelid = 'public.insurance_fraud_alerts'::regclass
  ) THEN
    ALTER TABLE public.insurance_fraud_alerts
      ADD CONSTRAINT insurance_fraud_alerts_savings_chk
      CHECK (savings_amount_aed IS NULL OR (savings_amount_aed >= 0 AND status = 'resolved'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.insurance_update_fraud_alert_status(
  p_alert_id uuid,
  p_status text,
  p_resolution_note text,
  p_savings_amount_aed numeric
)
RETURNS public.insurance_fraud_alerts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.insurance_fraud_alerts;
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_note text := NULLIF(btrim(coalesce(p_resolution_note, '')), '');
  v_savings numeric := round(p_savings_amount_aed, 2);
BEGIN
  SELECT *
  INTO v_row
  FROM public.insurance_fraud_alerts
  WHERE id = p_alert_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fraud alert not found.' USING ERRCODE = 'P0001';
  END IF;

  IF public.is_current_user_ops_org(v_row.organization_id, 'insurance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only insurance members for this organization can update fraud alerts.' USING ERRCODE = 'P0001';
  END IF;

  IF v_status NOT IN ('open', 'investigating', 'resolved') THEN
    RAISE EXCEPTION 'Unsupported fraud alert status: %', p_status USING ERRCODE = 'P0001';
  END IF;

  IF v_row.status = 'resolved' THEN
    RAISE EXCEPTION 'This fraud alert has already been resolved.' USING ERRCODE = 'P0001';
  END IF;

  IF NOT (
    (v_row.status = 'open' AND v_status IN ('investigating', 'resolved'))
    OR (v_row.status = 'investigating' AND v_status = 'resolved')
  ) THEN
    RAISE EXCEPTION 'This fraud alert cannot move from % to %.', v_row.status, v_status USING ERRCODE = 'P0001';
  END IF;

  IF v_note IS NOT NULL AND char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'The note is too long (1,000 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  IF v_status = 'resolved' AND v_note IS NULL THEN
    RAISE EXCEPTION 'A note is required to resolve a fraud alert.' USING ERRCODE = 'P0001';
  END IF;

  IF v_savings IS NOT NULL AND v_status <> 'resolved' THEN
    RAISE EXCEPTION 'An amount saved can only be recorded when resolving a fraud alert.' USING ERRCODE = 'P0001';
  END IF;

  IF v_savings IS NOT NULL AND (v_savings < 0 OR v_savings > 9999999999.99) THEN
    RAISE EXCEPTION 'The amount saved must be between 0 and 9,999,999,999.99 AED.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.insurance_fraud_alerts
  SET
    status = v_status,
    updated_by = auth.uid(),
    resolved_at = CASE WHEN v_status = 'resolved' THEN now() ELSE NULL END,
    resolution_note = CASE WHEN v_status = 'resolved' THEN v_note ELSE NULL END,
    savings_amount_aed = CASE WHEN v_status = 'resolved' THEN v_savings ELSE NULL END,
    updated_at = now()
  WHERE id = v_row.id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.insurance_update_fraud_alert_status(uuid, text, text, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_update_fraud_alert_status(uuid, text, text, numeric) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_update_fraud_alert_status(uuid, text, text, numeric) TO authenticated;

COMMENT ON FUNCTION public.insurance_update_fraud_alert_status(uuid, text, text, numeric) IS
  'QA-604 (B-I03): move a fraud alert (QA-328 / QA-354 rules) and, when resolving, record the amount recovered or prevented.';

-- The 3-argument version (older app builds) keeps working: same rules, no amount.
CREATE OR REPLACE FUNCTION public.insurance_update_fraud_alert_status(
  p_alert_id uuid,
  p_status text,
  p_resolution_note text DEFAULT NULL
)
RETURNS public.insurance_fraud_alerts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN public.insurance_update_fraud_alert_status(p_alert_id, p_status, p_resolution_note, NULL::numeric);
END;
$$;

REVOKE ALL ON FUNCTION public.insurance_update_fraud_alert_status(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_update_fraud_alert_status(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_update_fraud_alert_status(uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

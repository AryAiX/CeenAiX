-- QA-354: a resolved fraud alert is final.
--
-- Before: insurance_update_fraud_alert_status let any insurance member of the
-- organization move a "resolved" alert back to open or investigating, and doing
-- so wiped the resolution note, the resolution date and who resolved it. An
-- alert under investigation could also be put back to "open".
--
-- Now only these moves are allowed:
--   open          -> investigating
--   open          -> resolved       (note required, as in QA-328)
--   investigating -> resolved       (note required, as in QA-328)
-- A resolved alert cannot change; any other move is refused.
--
-- Same signature and return type, so CREATE OR REPLACE keeps the existing
-- grants (authenticated only). No DROP. Table writes stay super-admin only (RLS).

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
DECLARE
  v_row public.insurance_fraud_alerts;
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_note text := NULLIF(btrim(coalesce(p_resolution_note, '')), '');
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

  UPDATE public.insurance_fraud_alerts
  SET
    status = v_status,
    updated_by = auth.uid(),
    resolved_at = CASE WHEN v_status = 'resolved' THEN now() ELSE NULL END,
    resolution_note = CASE WHEN v_status = 'resolved' THEN v_note ELSE NULL END,
    updated_at = now()
  WHERE id = v_row.id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.insurance_update_fraud_alert_status(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_update_fraud_alert_status(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_update_fraud_alert_status(uuid, text, text) TO authenticated;

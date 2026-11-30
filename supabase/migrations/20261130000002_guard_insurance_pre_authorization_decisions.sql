-- QA-318: pre-authorization decisions are checked in the database.
--
-- Before: insurance_decide_pre_authorization accepted any decision on any row.
-- A denied pre-auth could be approved, an approved one reopened with "review",
-- the approved amount could be any value (negative or above the request), and a
-- denial needed no reason.
--
-- Now:
-- - only open pre-auths (status review / overdue) can be decided;
--   approved and denied are final (a change of decision needs an appeal flow);
-- - "review" keeps the open status and only records the note;
-- - the approved amount must be above 0 and at most the requested amount;
-- - a denial needs a reason; notes are at most 1,000 characters.
--
-- Same signature and return type, so CREATE OR REPLACE keeps the existing
-- grants (authenticated only). No DROP.

CREATE OR REPLACE FUNCTION public.insurance_decide_pre_authorization(
  p_pre_authorization_id uuid,
  p_decision text,
  p_approved_amount_aed numeric DEFAULT NULL,
  p_decision_note text DEFAULT NULL
)
RETURNS public.insurance_pre_authorizations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.insurance_pre_authorizations;
  v_decision text := lower(btrim(coalesce(p_decision, '')));
  v_note text := NULLIF(btrim(coalesce(p_decision_note, '')), '');
  v_amount numeric;
BEGIN
  SELECT *
  INTO v_row
  FROM public.insurance_pre_authorizations
  WHERE id = p_pre_authorization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pre-authorization not found.' USING ERRCODE = 'P0001';
  END IF;

  IF public.is_current_user_ops_org(v_row.organization_id, 'insurance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only insurance members for this organization can decide pre-authorizations.' USING ERRCODE = 'P0001';
  END IF;

  IF v_decision NOT IN ('approve', 'review', 'deny') THEN
    RAISE EXCEPTION 'Unsupported pre-authorization decision: %', p_decision USING ERRCODE = 'P0001';
  END IF;

  IF v_row.status NOT IN ('review', 'overdue') THEN
    RAISE EXCEPTION 'This pre-authorization has already been decided.' USING ERRCODE = 'P0001';
  END IF;

  IF v_note IS NOT NULL AND char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'The decision note is too long (1,000 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  IF v_decision = 'deny' AND v_note IS NULL THEN
    RAISE EXCEPTION 'A reason is required to deny a pre-authorization.' USING ERRCODE = 'P0001';
  END IF;

  IF v_decision = 'approve' THEN
    v_amount := COALESCE(p_approved_amount_aed, v_row.requested_amount_aed);
    IF v_amount IS NULL OR v_amount <= 0 OR v_amount > v_row.requested_amount_aed THEN
      RAISE EXCEPTION 'The approved amount must be above 0 and at most the requested amount.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  UPDATE public.insurance_pre_authorizations
  SET
    status = CASE v_decision
      WHEN 'approve' THEN 'approved'
      WHEN 'deny' THEN 'denied'
      ELSE v_row.status
    END,
    approved_amount_aed = CASE v_decision
      WHEN 'approve' THEN v_amount
      WHEN 'deny' THEN 0
      ELSE approved_amount_aed
    END,
    decision_at = CASE WHEN v_decision IN ('approve', 'deny') THEN now() ELSE decision_at END,
    decision_by = auth.uid(),
    decision_note = v_note,
    updated_at = now()
  WHERE id = v_row.id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.insurance_decide_pre_authorization(uuid, text, numeric, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_decide_pre_authorization(uuid, text, numeric, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_decide_pre_authorization(uuid, text, numeric, text) TO authenticated;

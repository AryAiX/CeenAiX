-- QA-340: claim decisions are checked in the database (same idea as QA-318 for pre-auths).
--
-- Before: insurance_adjudicate_claim accepted any decision on any claim. An approved claim
-- could be denied (and the reverse), "review" reopened a decided claim, the insurer could
-- mark a claim "appealed" (an appeal comes from the patient or provider), and a denial
-- needed no reason.
--
-- Now:
-- - approve / deny only while the claim is open (submitted, under review or appealed);
--   approved and denied are final;
-- - review moves an open claim to "under review" (a decided claim cannot be reopened);
-- - "appeal" is refused here: the insurer cannot appeal its own decision;
-- - a denial needs a reason; notes are at most 1,000 characters.
--
-- Same signature and return type, so CREATE OR REPLACE keeps the existing grants
-- (authenticated only). No DROP.

CREATE OR REPLACE FUNCTION public.insurance_adjudicate_claim(
  p_claim_id uuid,
  p_decision text,
  p_adjudication_note text DEFAULT NULL
)
RETURNS public.insurance_claims
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.insurance_claims;
  v_decision text := lower(btrim(coalesce(p_decision, '')));
  v_note text := NULLIF(btrim(coalesce(p_adjudication_note, '')), '');
BEGIN
  SELECT *
  INTO v_row
  FROM public.insurance_claims
  WHERE id = p_claim_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Claim not found.' USING ERRCODE = 'P0001';
  END IF;

  IF public.is_current_user_ops_org(v_row.organization_id, 'insurance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only insurance members for this organization can adjudicate claims.' USING ERRCODE = 'P0001';
  END IF;

  IF v_decision = 'appeal' THEN
    RAISE EXCEPTION 'Only the patient or the provider can appeal a claim.' USING ERRCODE = 'P0001';
  END IF;

  IF v_decision NOT IN ('approve', 'deny', 'review') THEN
    RAISE EXCEPTION 'Unsupported claim decision: %', p_decision USING ERRCODE = 'P0001';
  END IF;

  IF v_row.status NOT IN ('submitted', 'under_review', 'appealed') THEN
    RAISE EXCEPTION 'This claim has already been decided.' USING ERRCODE = 'P0001';
  END IF;

  IF v_note IS NOT NULL AND char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'The decision note is too long (1,000 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  IF v_decision = 'deny' AND v_note IS NULL THEN
    RAISE EXCEPTION 'A reason is required to deny a claim.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.insurance_claims
  SET
    status = CASE v_decision
      WHEN 'approve' THEN 'approved'
      WHEN 'deny' THEN 'denied'
      ELSE 'under_review'
    END,
    adjudicated_at = CASE WHEN v_decision IN ('approve', 'deny') THEN now() ELSE adjudicated_at END,
    adjudicated_by = auth.uid(),
    adjudication_note = v_note,
    updated_at = now()
  WHERE id = v_row.id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.insurance_adjudicate_claim(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_adjudicate_claim(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_adjudicate_claim(uuid, text, text) TO authenticated;

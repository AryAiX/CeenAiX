-- QA-617 (Q5, B-I07): claim payment targets.
--
-- Manager decision (Parnia, 24 Dec 2026), from Dubai's claims rules (DHIC Claims Management Policy
-- Directive PD-05-2025): an insurer pays a claim within 45 days of its first submission, and within
-- 30 days of a resubmission. The values are to be checked against the original directive before
-- release; until then the app shows them as targets and never as "DHA requires".
--
-- The portal had no payment step: a claim ended at "approved". Now:
-- 1. insurance_claims.payment_due_at: submitted_at + 45 days. When a claim is resubmitted (it moves
--    to "appealed", which only the patient or provider can do), resubmitted_at is set and the due
--    date becomes resubmitted_at + 30 days. Worked out by trigger trg_insurance_claim_payment_due;
--    any other change keeps it, so nobody can loosen it by hand.
-- 2. insurance_claims.paid_at / paid_by: recorded by insurance_mark_claim_paid(claim, paid_on).
--    Staff of that insurer only, approved claims only, once; the date can't be in the future
--    (Dubai) or before the claim was submitted. Audited.
-- 3. A denied claim has nothing to pay; the page shows payment as overdue when a claim that is not
--    denied is unpaid after its due date.
--
-- New columns, functions and a trigger only: safe to run twice, no DROP.

ALTER TABLE public.insurance_claims
  ADD COLUMN IF NOT EXISTS resubmitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS payment_due_at timestamptz,
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS paid_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_insurance_claims_payment_due
  ON public.insurance_claims (organization_id, payment_due_at)
  WHERE paid_at IS NULL AND status <> 'denied';

CREATE OR REPLACE FUNCTION public.fn_insurance_claim_payment_due()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'appealed' THEN
      NEW.resubmitted_at := coalesce(NEW.resubmitted_at, NEW.submitted_at);
      NEW.payment_due_at := NEW.resubmitted_at + interval '30 days';
    ELSE
      NEW.resubmitted_at := NULL;
      NEW.payment_due_at := NEW.submitted_at + interval '45 days';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status = 'appealed' AND OLD.status IS DISTINCT FROM 'appealed' THEN
    -- A resubmission starts a new 30-day payment target.
    NEW.resubmitted_at := now();
    NEW.payment_due_at := NEW.resubmitted_at + interval '30 days';
  ELSE
    -- Claims saved as appealed before this migration count as resubmitted when last changed.
    NEW.resubmitted_at := coalesce(
      OLD.resubmitted_at,
      CASE WHEN OLD.status = 'appealed' THEN OLD.updated_at END
    );
    IF OLD.payment_due_at IS NULL THEN
      NEW.payment_due_at := CASE
        WHEN NEW.resubmitted_at IS NULL THEN NEW.submitted_at + interval '45 days'
        ELSE NEW.resubmitted_at + interval '30 days'
      END;
    ELSIF NEW.resubmitted_at IS NULL AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
      NEW.payment_due_at := NEW.submitted_at + interval '45 days';
    ELSE
      NEW.payment_due_at := OLD.payment_due_at;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_insurance_claim_payment_due() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_insurance_claim_payment_due() FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_insurance_claim_payment_due'
      AND tgrelid = 'public.insurance_claims'::regclass
  ) THEN
    CREATE TRIGGER trg_insurance_claim_payment_due
      BEFORE INSERT OR UPDATE ON public.insurance_claims
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_insurance_claim_payment_due();
  END IF;
END
$$;

-- Existing claims: the trigger fills payment_due_at (and resubmitted_at for appealed ones).
UPDATE public.insurance_claims
   SET updated_at = updated_at
 WHERE payment_due_at IS NULL;

CREATE OR REPLACE FUNCTION public.insurance_mark_claim_paid(p_claim_id uuid, p_paid_on date DEFAULT NULL)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.insurance_claims%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_paid_at timestamptz;
BEGIN
  SELECT * INTO v_row FROM public.insurance_claims WHERE id = p_claim_id FOR UPDATE;
  IF NOT FOUND OR public.is_current_user_ops_org(v_row.organization_id, 'insurance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only staff of this insurer can record a payment.' USING ERRCODE = '42501';
  END IF;
  IF v_row.status <> 'approved' THEN
    RAISE EXCEPTION 'Only an approved claim can be marked as paid.' USING ERRCODE = 'P0001';
  END IF;
  IF v_row.paid_at IS NOT NULL THEN
    RAISE EXCEPTION 'This claim is already marked as paid.' USING ERRCODE = 'P0001';
  END IF;
  IF p_paid_on IS NOT NULL AND (
       p_paid_on > v_today
       OR p_paid_on < (coalesce(v_row.resubmitted_at, v_row.submitted_at) AT TIME ZONE 'Asia/Dubai')::date
     ) THEN
    RAISE EXCEPTION 'The payment date must be between the submission date and today.' USING ERRCODE = '22023';
  END IF;

  -- A date given by hand is kept as midday in Dubai, so it shows as that day everywhere in the app.
  v_paid_at := CASE
    WHEN p_paid_on IS NULL OR p_paid_on = v_today THEN now()
    ELSE (p_paid_on + time '12:00') AT TIME ZONE 'Asia/Dubai'
  END;

  UPDATE public.insurance_claims
     SET paid_at = v_paid_at, paid_by = auth.uid(), updated_at = now()
   WHERE id = p_claim_id;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(), 'update', 'insurance_claims', p_claim_id,
    jsonb_build_object('paid_at', NULL, 'payment_due_at', v_row.payment_due_at),
    jsonb_build_object('event', 'claim_paid', 'paid_at', v_paid_at, 'payment_due_at', v_row.payment_due_at)
  );
  RETURN v_paid_at;
END;
$$;

REVOKE ALL ON FUNCTION public.insurance_mark_claim_paid(uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_mark_claim_paid(uuid, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_mark_claim_paid(uuid, date) TO authenticated;

NOTIFY pgrst, 'reload schema';

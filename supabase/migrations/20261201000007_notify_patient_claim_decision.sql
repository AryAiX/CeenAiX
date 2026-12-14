-- QA-342: tell the patient when their insurance claim is approved or denied.
--
-- Patients see their claims on their insurance page (patient_insurance /
-- insurance_members link), but nothing told them when the insurer decided one.
-- Now, when a claim moves from open (submitted / under review / appealed) to approved
-- or denied, the linked patient gets one notification in their own inbox:
--   - "Insurance claim approved" — provider and amount;
--   - "Insurance claim denied" — provider, and to contact the insurer or clinic.
--     The officer's reason is NOT copied: it is written for internal use.
-- The texts are English, like the other patient notifications (open question:
-- patient-language notifications). Decisions are final (QA-340); an appealed claim that is
-- decided again gets a new notification for the new decision.
-- Uses public.fn_format_aed_amount (QA-333, 20261201000005).
-- Only the database writes them (the function runs as its owner; app users cannot call it).
-- Safe to run more than once. No DROP.

CREATE OR REPLACE FUNCTION public.fn_notify_patient_claim_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_patient_id uuid;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status
     OR NEW.status NOT IN ('approved', 'denied')
     OR OLD.status NOT IN ('submitted', 'under_review', 'appealed') THEN
    RETURN NEW;
  END IF;

  -- The patient linked directly, otherwise through the insurer's member record.
  SELECT pi.patient_id
    INTO v_patient_id
    FROM public.patient_insurance pi
   WHERE pi.id = NEW.patient_insurance_id;

  IF v_patient_id IS NULL AND NEW.insurance_member_id IS NOT NULL THEN
    SELECT pi.patient_id
      INTO v_patient_id
      FROM public.insurance_members im
      JOIN public.patient_insurance pi ON pi.id = im.patient_insurance_id
     WHERE im.id = NEW.insurance_member_id;
  END IF;

  IF v_patient_id IS NULL THEN
    RETURN NEW;  -- not linked to a CeenAiX patient
  END IF;

  IF NEW.status = 'approved' THEN
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (
      v_patient_id,
      'system',
      'Insurance claim approved',
      left('Your claim from ' || NEW.provider_name || ' for AED ' || public.fn_format_aed_amount(NEW.amount_aed) || ' was approved.', 2000),
      '/patient/insurance'
    );
  ELSE
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (
      v_patient_id,
      'system',
      'Insurance claim denied',
      left('Your claim from ' || NEW.provider_name || ' for AED ' || public.fn_format_aed_amount(NEW.amount_aed)
           || ' was not approved. Contact your insurer or clinic for details.', 2000),
      '/patient/insurance'
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_notify_patient_claim_decision() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_notify_patient_claim_decision() FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgname = 'trg_notify_patient_claim_decision'
       AND tgrelid = 'public.insurance_claims'::regclass
  ) THEN
    CREATE TRIGGER trg_notify_patient_claim_decision
      AFTER UPDATE OF status ON public.insurance_claims
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_notify_patient_claim_decision();
  END IF;
END $$;

COMMENT ON FUNCTION public.fn_notify_patient_claim_decision() IS
  'QA-342: one notification to the linked patient when an insurance claim is approved or denied.';

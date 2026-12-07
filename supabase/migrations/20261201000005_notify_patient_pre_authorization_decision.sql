-- QA-333: tell the patient when their pre-authorization is approved or denied.
--
-- Patients see their pre-authorizations on their insurance page (patient_insurance /
-- insurance_members link), but nothing told them when the insurer decided one.
-- Now, when a pre-authorization moves from open (review / overdue) to approved or
-- denied, the linked patient gets one notification in their own inbox:
--   - "Pre-authorization approved" — procedure, provider and the approved amount
--     (with "of <requested>" when less than requested was approved);
--   - "Pre-authorization denied" — procedure and provider, and to contact the insurer
--     or clinic. The officer's reason is NOT copied: it is written for internal use.
-- The texts are English, like the other patient notifications (open question:
-- patient-language notifications). Decisions are final (QA-318), so this fires once.
-- Only the database writes them (the function runs as its owner; app users cannot call it).
-- Safe to run more than once. No DROP.

-- "1,000" for whole amounts, "1,000.50" otherwise.
CREATE OR REPLACE FUNCTION public.fn_format_aed_amount(p_amount numeric)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN p_amount = trunc(p_amount) THEN to_char(p_amount, 'FM999,999,999,990')
    ELSE to_char(p_amount, 'FM999,999,999,990.00')
  END
$$;

REVOKE ALL ON FUNCTION public.fn_format_aed_amount(numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_format_aed_amount(numeric) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_notify_patient_pre_authorization_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_patient_id uuid;
  v_amount text;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status
     OR NEW.status NOT IN ('approved', 'denied')
     OR OLD.status NOT IN ('review', 'overdue') THEN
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
    v_amount := 'AED ' || public.fn_format_aed_amount(coalesce(NEW.approved_amount_aed, NEW.requested_amount_aed));
    IF NEW.approved_amount_aed IS NOT NULL AND NEW.approved_amount_aed < NEW.requested_amount_aed THEN
      v_amount := v_amount || ' of AED ' || public.fn_format_aed_amount(NEW.requested_amount_aed);
    END IF;
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (
      v_patient_id,
      'system',
      'Pre-authorization approved',
      left(NEW.procedure_name || ' at ' || NEW.provider_name || ': approved ' || v_amount || '.', 2000),
      '/patient/insurance'
    );
  ELSE
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (
      v_patient_id,
      'system',
      'Pre-authorization denied',
      left(NEW.procedure_name || ' at ' || NEW.provider_name || ' was not approved. Contact your insurer or clinic for details.', 2000),
      '/patient/insurance'
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_notify_patient_pre_authorization_decision() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_notify_patient_pre_authorization_decision() FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgname = 'trg_notify_patient_pre_authorization_decision'
       AND tgrelid = 'public.insurance_pre_authorizations'::regclass
  ) THEN
    CREATE TRIGGER trg_notify_patient_pre_authorization_decision
      AFTER UPDATE OF status ON public.insurance_pre_authorizations
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_notify_patient_pre_authorization_decision();
  END IF;
END $$;

COMMENT ON FUNCTION public.fn_notify_patient_pre_authorization_decision() IS
  'QA-333: one notification to the linked patient when a pre-authorization is approved or denied.';

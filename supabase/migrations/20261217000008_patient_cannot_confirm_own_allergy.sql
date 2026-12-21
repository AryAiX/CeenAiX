-- QA-584 (backlog A-026, decided by Parnia 17 Dec): a patient could tick "Confirmed by
-- doctor" on their own allergy.
--
-- Before: rule patients_own_allergies lets the patient write every column of their own
-- allergies, including confirmed_by_doctor, and the patient's forms had a tick for it.
-- No doctor screen or server function can confirm an allergy, so every "confirmed" mark
-- was set by a patient.
--
-- Now: when the signed-in user is the patient, a new allergy is saved as not confirmed
-- and an edit keeps the confirmed value as it was. Patients can still add, edit and remove
-- their own allergies. Changes not made by the patient (service, admin) are unchanged.
-- Existing marks are NOT changed here (Parnia asked for the count first).
--
-- CREATE OR REPLACE and a trigger created only if missing: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.allergies_patient_cannot_confirm()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.patient_id THEN
    IF TG_OP = 'INSERT' THEN
      NEW.confirmed_by_doctor := false;
    ELSE
      NEW.confirmed_by_doctor := OLD.confirmed_by_doctor;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.allergies'::regclass
      AND tgname = 'trg_allergies_patient_cannot_confirm'
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_allergies_patient_cannot_confirm
      BEFORE INSERT OR UPDATE ON public.allergies
      FOR EACH ROW
      EXECUTE FUNCTION public.allergies_patient_cannot_confirm();
  END IF;
END $$;

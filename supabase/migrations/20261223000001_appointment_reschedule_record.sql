-- QA-596 (backlog B-C02): record real reschedules so the clinic can show a "Rescheduled" badge.
--
-- Before: nothing recorded that a visit's time had moved. The clinic page used to guess
-- "Rescheduled" from any later edit (updated_at), so a visit that was only confirmed or had
-- its notes changed showed the badge. QA-196 removed that guess.
--
-- Now: three columns on appointments, owned by a trigger (clients cannot set them):
--   rescheduled_at         when the visit time last changed
--   previous_scheduled_at  the time it had before that change
--   reschedule_count       how many times the time changed
-- The trigger fills them whenever scheduled_at changes, whoever changes it (patient
-- reschedule function, clinic, doctor, admin). A new visit starts with none. Older visits
-- stay empty: we do not know whether they were moved.
--
-- ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE and a trigger created only if missing:
-- safe to run twice, no DROP.

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS rescheduled_at timestamptz,
  ADD COLUMN IF NOT EXISTS previous_scheduled_at timestamptz,
  ADD COLUMN IF NOT EXISTS reschedule_count integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.appointments.rescheduled_at IS
  'When scheduled_at last changed (set by trg_appointments_record_reschedule; NULL = never moved or unknown for visits before 2026-12-23).';
COMMENT ON COLUMN public.appointments.previous_scheduled_at IS
  'scheduled_at before the last change (set by trg_appointments_record_reschedule).';
COMMENT ON COLUMN public.appointments.reschedule_count IS
  'How many times scheduled_at changed (set by trg_appointments_record_reschedule).';

CREATE OR REPLACE FUNCTION public.appointments_record_reschedule()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.rescheduled_at := NULL;
    NEW.previous_scheduled_at := NULL;
    NEW.reschedule_count := 0;
  ELSIF NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at THEN
    NEW.rescheduled_at := now();
    NEW.previous_scheduled_at := OLD.scheduled_at;
    NEW.reschedule_count := COALESCE(OLD.reschedule_count, 0) + 1;
  ELSE
    -- Any other edit keeps the record as it was (a client cannot write these columns).
    NEW.rescheduled_at := OLD.rescheduled_at;
    NEW.previous_scheduled_at := OLD.previous_scheduled_at;
    NEW.reschedule_count := OLD.reschedule_count;
  END IF;
  RETURN NEW;
END;
$function$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.appointments'::regclass
      AND tgname = 'trg_appointments_record_reschedule'
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_appointments_record_reschedule
      BEFORE INSERT OR UPDATE ON public.appointments
      FOR EACH ROW
      EXECUTE FUNCTION public.appointments_record_reschedule();
  END IF;
END $$;

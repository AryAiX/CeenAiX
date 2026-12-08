-- QA-445: lab NABIDH events were marked "submitted" without being sent.
--
-- Before: the lab portal's "Submit All Pending" and "Notify First" buttons updated
-- lab_portal_nabidh_events directly (status 'submitted', submitted_at now, reason cleared),
-- allowed by lab_portal_nabidh_update_lab. Nothing was sent to NABIDH, so the page showed
-- results as submitted to the national exchange that NABIDH never received.
--
-- Now: a BEFORE UPDATE trigger refuses, for a signed-in user, any change that marks an
-- event submitted, changes submitted_at, or changes a submitted event's status. Only
-- server-side code without a user (the service role, as the NABIDH worker uses for the
-- clinic pipeline; database jobs; migrations) can record a submission, after a real
-- reply from NABIDH. Other updates by lab staff are unchanged.
--
-- New function and trigger only: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.lab_portal_nabidh_events_submitted_by_server_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF (NEW.status = 'submitted' AND OLD.status IS DISTINCT FROM 'submitted')
     OR (OLD.status = 'submitted' AND NEW.status IS DISTINCT FROM 'submitted')
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
    RAISE EXCEPTION 'Only the NABIDH service can record a submission.' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_portal_nabidh_events_submitted_by_server_only() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_portal_nabidh_events_submitted_by_server_only() FROM anon;
REVOKE ALL ON FUNCTION public.lab_portal_nabidh_events_submitted_by_server_only() FROM authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_lab_portal_nabidh_events_submitted_by_server_only'
      AND tgrelid = 'public.lab_portal_nabidh_events'::regclass
  ) THEN
    CREATE TRIGGER trg_lab_portal_nabidh_events_submitted_by_server_only
      BEFORE UPDATE ON public.lab_portal_nabidh_events
      FOR EACH ROW
      EXECUTE FUNCTION public.lab_portal_nabidh_events_submitted_by_server_only();
  END IF;
END
$$;

-- QA-431: an imaging study could skip steps, be released without an impression,
-- and be changed after release, with no record of who saved or signed the report.
--
-- Before: lab_set_imaging_study_status moved a study to any status from any status
-- (ordered -> released, released -> reported), released a report with no impression,
-- and recorded no person. Lab staff can also update lab_portal_imaging_studies
-- directly (lab_portal_imaging_update_lab), so the same was possible without the
-- function.
--
-- Now: a BEFORE UPDATE trigger on lab_portal_imaging_studies (every path: the
-- functions and direct updates):
-- - allows only these steps: ordered -> scheduled or rejected, scheduled -> scanning,
--   scanning -> report_pending, report_pending -> reported or released,
--   reported -> reported (saved again) or released;
-- - needs an impression to release;
-- - keeps findings, impression and recommendations to 2000 characters (as the page);
-- - refuses any change to the report, its status or its signer once released (the
--   doctor's review, reviewed_at / reviewed_by, still works);
-- - records who last saved the report (reported_by, reported_at) and who signed it
--   (released_by, released_at), from the signed-in user, never from the client.
-- Database jobs and migrations (no signed-in user) are not blocked.
--
-- New columns, function and trigger only: safe to run twice, no DROP.

ALTER TABLE public.lab_portal_imaging_studies
  ADD COLUMN IF NOT EXISTS reported_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reported_at timestamptz,
  ADD COLUMN IF NOT EXISTS released_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.lab_portal_imaging_studies_report_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- Who saved and who signed come from the signed-in user only.
  NEW.reported_by := OLD.reported_by;
  NEW.reported_at := OLD.reported_at;
  NEW.released_by := OLD.released_by;

  IF OLD.status = 'released' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.report_status IS DISTINCT FROM OLD.report_status
       OR NEW.findings IS DISTINCT FROM OLD.findings
       OR NEW.impression IS DISTINCT FROM OLD.impression
       OR NEW.recommendations IS DISTINCT FROM OLD.recommendations
       OR NEW.report_checklist IS DISTINCT FROM OLD.report_checklist
       OR NEW.released_at IS DISTINCT FROM OLD.released_at
       OR NEW.is_deleted IS DISTINCT FROM OLD.is_deleted THEN
      RAISE EXCEPTION 'This report is released and can no longer be changed.' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (
       (OLD.status = 'ordered' AND NEW.status IN ('scheduled', 'rejected'))
       OR (OLD.status = 'scheduled' AND NEW.status = 'scanning')
       OR (OLD.status = 'scanning' AND NEW.status = 'report_pending')
       OR (OLD.status = 'report_pending' AND NEW.status IN ('reported', 'released'))
       OR (OLD.status = 'reported' AND NEW.status = 'released')
     ) THEN
    RAISE EXCEPTION 'This imaging step is not allowed (% to %).', OLD.status, NEW.status USING ERRCODE = 'P0001';
  END IF;

  IF (NEW.findings IS DISTINCT FROM OLD.findings OR NEW.impression IS DISTINCT FROM OLD.impression
      OR NEW.recommendations IS DISTINCT FROM OLD.recommendations)
     AND NEW.status NOT IN ('reported', 'released') THEN
    RAISE EXCEPTION 'A report can only be written once the study is waiting for its report.' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(coalesce(NEW.findings, '')) > 2000
     OR char_length(coalesce(NEW.impression, '')) > 2000
     OR char_length(coalesce(NEW.recommendations, '')) > 2000 THEN
    RAISE EXCEPTION 'The report text is too long (2000 characters at most each).' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.status = 'reported' AND (
       NEW.status IS DISTINCT FROM OLD.status
       OR NEW.report_status IS DISTINCT FROM OLD.report_status
       OR NEW.findings IS DISTINCT FROM OLD.findings
       OR NEW.impression IS DISTINCT FROM OLD.impression
       OR NEW.recommendations IS DISTINCT FROM OLD.recommendations
       OR NEW.report_checklist IS DISTINCT FROM OLD.report_checklist
     ) THEN
    NEW.reported_by := auth.uid();
    NEW.reported_at := now();
  END IF;

  IF NEW.status = 'released' THEN
    IF nullif(btrim(coalesce(NEW.impression, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Enter the impression before signing the report.' USING ERRCODE = 'P0001';
    END IF;
    NEW.report_status := 'final';
    NEW.released_by := auth.uid();
    NEW.released_at := now();
    IF OLD.reported_by IS NULL THEN
      NEW.reported_by := auth.uid();
      NEW.reported_at := now();
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_portal_imaging_studies_report_rules() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_portal_imaging_studies_report_rules() FROM anon;
REVOKE ALL ON FUNCTION public.lab_portal_imaging_studies_report_rules() FROM authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_lab_portal_imaging_studies_report_rules'
      AND tgrelid = 'public.lab_portal_imaging_studies'::regclass
  ) THEN
    CREATE TRIGGER trg_lab_portal_imaging_studies_report_rules
      BEFORE UPDATE ON public.lab_portal_imaging_studies
      FOR EACH ROW
      EXECUTE FUNCTION public.lab_portal_imaging_studies_report_rules();
  END IF;
END
$$;

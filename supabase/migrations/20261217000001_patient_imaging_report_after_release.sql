-- QA-572 (backlog A-003): a patient could read an imaging report before radiology
-- released it.
--
-- Before: rule patients_read_own_imaging_studies let a patient read every column of
-- their own studies at any step. The patient Imaging page only shows the report once
-- the study is released, but the API returned findings, impression, recommendations
-- and alerts while the radiologist was still writing them (status reported, not
-- signed).
--
-- Now:
-- - patients_read_own_imaging_studies only matches released studies, so a direct
--   read of the table gives a patient released reports only;
-- - patient_list_imaging_studies() gives the patient their own studies at every step
--   (the page lists upcoming scans), with the report columns (findings, impression,
--   recommendations, alerts, report_status) empty until the study is released.
--   Lab-only columns (checklist, signer, insurance, codes) are not returned.
--
-- ALTER POLICY / CREATE OR REPLACE only: safe to run twice, no DROP.

ALTER POLICY "patients_read_own_imaging_studies"
  ON public.lab_portal_imaging_studies
  USING (
    patient_id = auth.uid()
    AND NOT COALESCE(is_deleted, false)
    AND status = 'released'
  );

CREATE OR REPLACE FUNCTION public.patient_list_imaging_studies()
RETURNS TABLE (
  id uuid,
  accession text,
  patient_id uuid,
  doctor_id uuid,
  patient_name text,
  doctor_name text,
  clinic_name text,
  modality text,
  study_name text,
  priority text,
  status text,
  room text,
  scheduled_at timestamptz,
  released_at timestamptz,
  reviewed_at timestamptz,
  findings text,
  impression text,
  recommendations text,
  report_status text,
  alerts text[],
  is_deleted boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    s.id,
    s.accession,
    s.patient_id,
    s.doctor_id,
    s.patient_name,
    s.doctor_name,
    s.clinic_name,
    s.modality,
    s.study_name,
    s.priority,
    s.status,
    s.room,
    s.scheduled_at,
    s.released_at,
    s.reviewed_at,
    CASE WHEN s.status = 'released' THEN s.findings END,
    CASE WHEN s.status = 'released' THEN s.impression END,
    CASE WHEN s.status = 'released' THEN s.recommendations END,
    CASE WHEN s.status = 'released' THEN s.report_status END,
    CASE WHEN s.status = 'released' THEN s.alerts ELSE '{}'::text[] END,
    false
  FROM public.lab_portal_imaging_studies s
  WHERE auth.uid() IS NOT NULL
    AND s.patient_id = auth.uid()
    AND NOT COALESCE(s.is_deleted, false)
  ORDER BY s.scheduled_at DESC, s.released_at DESC;
$$;

REVOKE ALL ON FUNCTION public.patient_list_imaging_studies() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.patient_list_imaging_studies() FROM anon;
GRANT EXECUTE ON FUNCTION public.patient_list_imaging_studies() TO authenticated;

NOTIFY pgrst, 'reload schema';

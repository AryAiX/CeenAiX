-- QA-425: reviewing a failed QC.
--
-- Before: lab_review_qc_failure accepted empty notes, and a second review silently
-- replaced the first one (notes, action, reviewer and time), so the record of the
-- corrective action could be lost.
--
-- Now (same function, same signature, same grants):
-- - notes are required (trimmed, 1000 characters at most);
-- - a failed run is reviewed once: a run that already has a review is refused
--   ("This QC failure was already reviewed.");
-- - otherwise unchanged (lab member, failed runs only, reviewer and time saved,
--   "maintenance" puts the instrument in maintenance).
--
-- CREATE OR REPLACE only: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.lab_review_qc_failure(
  p_run_id uuid,
  p_failure_notes text,
  p_action text
)
RETURNS public.lab_portal_qc_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_lab uuid;
  target_run public.lab_portal_qc_runs%ROWTYPE;
  updated_row public.lab_portal_qc_runs%ROWTYPE;
  v_notes text := NULLIF(btrim(coalesce(p_failure_notes, '')), '');
BEGIN
  current_lab := public.require_current_user_lab_id();

  IF p_action IS NULL OR p_action NOT IN ('maintenance', 'replacement') THEN
    RAISE EXCEPTION 'Invalid action. Must be maintenance or replacement.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO target_run
  FROM public.lab_portal_qc_runs
  WHERE id = p_run_id
    AND lab_id = current_lab
    AND status = 'failed'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QC run not found or not a failed run from your lab.' USING ERRCODE = 'P0001';
  END IF;

  IF target_run.reviewed_at IS NOT NULL THEN
    RAISE EXCEPTION 'This QC failure was already reviewed.' USING ERRCODE = 'P0001';
  END IF;

  IF v_notes IS NULL THEN
    RAISE EXCEPTION 'Describe the corrective action.' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'The notes are too long (1000 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.lab_portal_qc_runs
  SET failure_notes = v_notes,
      failure_action = p_action,
      reviewed_at = now(),
      reviewed_by = auth.uid()
  WHERE id = target_run.id
  RETURNING * INTO updated_row;

  IF p_action = 'maintenance' THEN
    UPDATE public.lab_portal_equipment
    SET status = 'maintenance',
        updated_at = now()
    WHERE lab_id = current_lab
      AND department = updated_row.department
      AND name = updated_row.instrument_name;
  END IF;

  RETURN updated_row;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_review_qc_failure(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_review_qc_failure(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_review_qc_failure(uuid, text, text) TO authenticated;

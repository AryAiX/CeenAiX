-- QA-424: a QC run recorded no person, could be backdated, and could bring an
-- instrument out of maintenance.
--
-- Before: lab_log_qc_run saved no logged_by, took the run time from the browser
-- (p_run_at), accepted any instrument name and unlimited text, and set the
-- instrument's status from the QC result: "passed" -> online, "warning" -> warning,
-- so a passing QC took an instrument out of maintenance (or offline) with no
-- maintenance record.
--
-- Now (same function, same signature, same grants):
-- - logged_by = the signed-in user; run_at = now() (p_run_at is ignored);
-- - the instrument must be one of the lab's instruments in that department;
-- - lot (60), level (40) and result label (200) required, trimmed, length-limited;
-- - a "failed" QC still puts the instrument in maintenance; "passed" / "warning"
--   only change an instrument that is online or warning (never one in
--   maintenance or offline).
--
-- New column and CREATE OR REPLACE only: safe to run twice, no DROP.

ALTER TABLE public.lab_portal_qc_runs
  ADD COLUMN IF NOT EXISTS logged_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.lab_log_qc_run(
  p_instrument_name text,
  p_department text,
  p_lot_number text,
  p_level_label text,
  p_result_label text,
  p_status text,
  p_result_value numeric DEFAULT NULL,
  p_target_value numeric DEFAULT NULL,
  p_sd_value numeric DEFAULT NULL,
  p_unit text DEFAULT NULL,
  p_run_at timestamptz DEFAULT now()
)
RETURNS public.lab_portal_qc_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_lab uuid;
  new_row public.lab_portal_qc_runs%ROWTYPE;
  v_instrument text := NULLIF(btrim(coalesce(p_instrument_name, '')), '');
  v_lot text := NULLIF(btrim(coalesce(p_lot_number, '')), '');
  v_level text := NULLIF(btrim(coalesce(p_level_label, '')), '');
  v_result text := NULLIF(btrim(coalesce(p_result_label, '')), '');
  v_unit text := NULLIF(btrim(coalesce(p_unit, '')), '');
BEGIN
  current_lab := public.require_current_user_lab_id();

  IF p_status IS NULL OR p_status NOT IN ('passed', 'warning', 'failed') THEN
    RAISE EXCEPTION 'Invalid status. Must be passed, warning, or failed.' USING ERRCODE = 'P0001';
  END IF;

  IF p_department IS NULL OR p_department NOT IN ('laboratory', 'radiology') THEN
    RAISE EXCEPTION 'Invalid department. Must be laboratory or radiology.' USING ERRCODE = 'P0001';
  END IF;

  IF v_instrument IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.lab_portal_equipment e
    WHERE e.lab_id = current_lab AND e.department = p_department AND e.name = v_instrument
  ) THEN
    RAISE EXCEPTION 'Choose one of your lab''s instruments.' USING ERRCODE = 'P0001';
  END IF;

  IF v_lot IS NULL OR v_level IS NULL OR v_result IS NULL THEN
    RAISE EXCEPTION 'Enter the QC lot, level and result.' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(v_lot) > 60 OR char_length(v_level) > 40 OR char_length(v_result) > 200
     OR char_length(coalesce(v_unit, '')) > 20 THEN
    RAISE EXCEPTION 'A QC field is too long.' USING ERRCODE = 'P0001';
  END IF;

  -- A failed QC takes the instrument out of use. A passed or warning QC never brings an
  -- instrument back from maintenance or offline (that is the maintenance log's job).
  UPDATE public.lab_portal_equipment e
  SET status = CASE p_status WHEN 'passed' THEN 'online' WHEN 'warning' THEN 'warning' ELSE 'maintenance' END,
      updated_at = now()
  WHERE e.lab_id = current_lab
    AND e.department = p_department
    AND e.name = v_instrument
    AND (p_status = 'failed' OR e.status IN ('online', 'warning'));

  INSERT INTO public.lab_portal_qc_runs (
    lab_id, department, instrument_name, lot_number, level_label, result_label, status,
    result_value, target_value, sd_value, unit, run_at, logged_by
  ) VALUES (
    current_lab, p_department, v_instrument, v_lot, v_level, v_result, p_status,
    p_result_value, p_target_value, p_sd_value, v_unit, now(), auth.uid()
  )
  RETURNING * INTO new_row;

  RETURN new_row;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_log_qc_run(text, text, text, text, text, text, numeric, numeric, numeric, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_log_qc_run(text, text, text, text, text, text, numeric, numeric, numeric, text, timestamptz) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_log_qc_run(text, text, text, text, text, text, numeric, numeric, numeric, text, timestamptz) TO authenticated;

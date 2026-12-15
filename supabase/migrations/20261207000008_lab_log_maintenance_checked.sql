-- QA-440: logging maintenance had no limits.
--
-- Before: lab_log_maintenance took any length of reason, "performed by" and notes, saved
-- "performed by" and notes untrimmed, and accepted an expected return in the past.
--
-- Now (same function, same signature, same grants):
-- - reason required, trimmed, 500 characters at most;
-- - "performed by" trimmed, 100 characters at most; notes trimmed, 1000 at most;
-- - the expected return, when given, must be in the future;
-- - otherwise unchanged (lab member, the lab's own instrument, status set to
--   maintenance, log saved with the signed-in user as logged_by).
--
-- CREATE OR REPLACE only: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.lab_log_maintenance(
  p_equipment_id uuid,
  p_maintenance_type text,
  p_reason text,
  p_performed_by text DEFAULT NULL,
  p_expected_return_at timestamptz DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS public.lab_equipment_maintenance_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_lab uuid;
  equipment_row public.lab_portal_equipment%ROWTYPE;
  new_log public.lab_equipment_maintenance_logs%ROWTYPE;
  v_reason text := NULLIF(btrim(coalesce(p_reason, '')), '');
  v_performed_by text := NULLIF(btrim(coalesce(p_performed_by, '')), '');
  v_notes text := NULLIF(btrim(coalesce(p_notes, '')), '');
BEGIN
  current_lab := public.require_current_user_lab_id();

  IF p_maintenance_type IS NULL OR p_maintenance_type NOT IN ('scheduled', 'unscheduled') THEN
    RAISE EXCEPTION 'Invalid maintenance type. Must be scheduled or unscheduled.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'Maintenance reason is required.' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long (500 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(coalesce(v_performed_by, '')) > 100 THEN
    RAISE EXCEPTION 'The name of who does the maintenance is too long (100 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(coalesce(v_notes, '')) > 1000 THEN
    RAISE EXCEPTION 'The notes are too long (1000 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  IF p_expected_return_at IS NOT NULL AND p_expected_return_at <= now() THEN
    RAISE EXCEPTION 'The expected return must be in the future.' USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO equipment_row
  FROM public.lab_portal_equipment
  WHERE id = p_equipment_id
    AND lab_id = current_lab;

  IF equipment_row.id IS NULL THEN
    RAISE EXCEPTION 'Equipment not found or not assigned to your lab.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.lab_portal_equipment
  SET status = 'maintenance',
      is_running = false,
      updated_at = now()
  WHERE id = p_equipment_id
    AND lab_id = current_lab;

  INSERT INTO public.lab_equipment_maintenance_logs (
    lab_id,
    equipment_id,
    equipment_name,
    maintenance_type,
    reason,
    performed_by,
    expected_return_at,
    notes,
    logged_by
  ) VALUES (
    current_lab,
    p_equipment_id,
    equipment_row.name,
    p_maintenance_type,
    v_reason,
    v_performed_by,
    p_expected_return_at,
    v_notes,
    auth.uid()
  )
  RETURNING * INTO new_log;

  RETURN new_log;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_log_maintenance(uuid, text, text, text, timestamptz, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_log_maintenance(uuid, text, text, text, timestamptz, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_log_maintenance(uuid, text, text, text, timestamptz, text) TO authenticated;

-- QA-439: an instrument could go back online without a passing QC.
--
-- Before: lab_mark_equipment_online set any instrument to "online" (also one put in
-- maintenance by a failed QC) with no passing QC since, and recorded no person. Lab
-- staff can also update lab_portal_equipment directly (lab_portal_equipment_update_lab),
-- so the same was possible without the function. Patient samples could then run on an
-- analyser that failed QC.
--
-- Now:
-- - a BEFORE UPDATE trigger on lab_portal_equipment (every path) refuses to move an
--   instrument from "maintenance" or "offline" to "online" unless a QC run of that
--   instrument passed after it went out of use: after the start of its open maintenance
--   and after its latest failed or warning QC run;
-- - the trigger records who brought it back and when (online_confirmed_by,
--   online_confirmed_at), from the signed-in user, never from the client;
-- - lab_mark_equipment_online (same signature, same grants) also records who closed the
--   open maintenance records (completed_by) and keeps the notes to 1000 characters.
-- QC runs are only written by lab_log_qc_run (no insert policy), which never brings an
-- instrument out of maintenance (QA-424). "warning" -> "online" is not blocked (a passed
-- QC does that itself). Database jobs and migrations (no signed-in user) are not blocked.
--
-- New columns, functions and trigger only: safe to run twice, no DROP.

ALTER TABLE public.lab_portal_equipment
  ADD COLUMN IF NOT EXISTS online_confirmed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS online_confirmed_at timestamptz;

ALTER TABLE public.lab_equipment_maintenance_logs
  ADD COLUMN IF NOT EXISTS completed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.lab_portal_equipment_online_needs_passed_qc()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  out_of_use_since timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- Who confirmed it comes from the signed-in user only.
  NEW.online_confirmed_by := OLD.online_confirmed_by;
  NEW.online_confirmed_at := OLD.online_confirmed_at;

  IF NEW.status = 'online' AND OLD.status IN ('maintenance', 'offline') THEN
    SELECT greatest(
      (SELECT max(m.started_at)
         FROM public.lab_equipment_maintenance_logs m
        WHERE m.equipment_id = OLD.id AND m.completed_at IS NULL),
      (SELECT max(q.run_at)
         FROM public.lab_portal_qc_runs q
        WHERE q.lab_id = OLD.lab_id AND q.department = OLD.department
          AND q.instrument_name = OLD.name AND q.status IN ('failed', 'warning'))
    ) INTO out_of_use_since;

    IF NOT EXISTS (
      SELECT 1
      FROM public.lab_portal_qc_runs q
      WHERE q.lab_id = OLD.lab_id
        AND q.department = OLD.department
        AND q.instrument_name = OLD.name
        AND q.status = 'passed'
        AND q.run_at > coalesce(out_of_use_since, '-infinity'::timestamptz)
    ) THEN
      RAISE EXCEPTION 'Run a passing QC on this instrument before bringing it back online.'
        USING ERRCODE = 'P0001';
    END IF;

    NEW.online_confirmed_by := auth.uid();
    NEW.online_confirmed_at := now();
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_portal_equipment_online_needs_passed_qc() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_portal_equipment_online_needs_passed_qc() FROM anon;
REVOKE ALL ON FUNCTION public.lab_portal_equipment_online_needs_passed_qc() FROM authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_lab_portal_equipment_online_needs_passed_qc'
      AND tgrelid = 'public.lab_portal_equipment'::regclass
  ) THEN
    CREATE TRIGGER trg_lab_portal_equipment_online_needs_passed_qc
      BEFORE UPDATE ON public.lab_portal_equipment
      FOR EACH ROW
      EXECUTE FUNCTION public.lab_portal_equipment_online_needs_passed_qc();
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.lab_mark_equipment_online(
  p_equipment_id uuid,
  p_notes text DEFAULT NULL
)
RETURNS public.lab_portal_equipment
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_lab uuid;
  v_notes text := NULLIF(btrim(coalesce(p_notes, '')), '');
  updated_row public.lab_portal_equipment%ROWTYPE;
BEGIN
  current_lab := public.require_current_user_lab_id();

  IF char_length(coalesce(v_notes, '')) > 1000 THEN
    RAISE EXCEPTION 'The notes are too long (1000 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  -- The trigger refuses this when no QC passed since the instrument went out of use.
  UPDATE public.lab_portal_equipment
  SET status = 'online',
      updated_at = now()
  WHERE id = p_equipment_id
    AND lab_id = current_lab
  RETURNING * INTO updated_row;

  IF updated_row.id IS NULL THEN
    RAISE EXCEPTION 'Equipment not found or not assigned to your lab.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.lab_equipment_maintenance_logs
  SET completed_at = now(),
      completed_by = auth.uid(),
      notes = COALESCE(v_notes, notes),
      updated_at = now()
  WHERE equipment_id = p_equipment_id
    AND lab_id = current_lab
    AND completed_at IS NULL;

  RETURN updated_row;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_mark_equipment_online(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_mark_equipment_online(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_mark_equipment_online(uuid, text) TO authenticated;

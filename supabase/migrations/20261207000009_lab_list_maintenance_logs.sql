-- QA-441: the maintenance log was saved but never shown.
--
-- Before: lab_equipment_maintenance_logs held every maintenance record (type, reason,
-- who logged it, start, expected return, back online), but no page read it. Lab staff
-- can't read their colleagues' names (user_profiles is limited to patients and doctors
-- of the lab's orders), so the page could not say who logged or closed a record.
--
-- Now: lab_list_maintenance_logs() returns the signed-in user's lab's maintenance
-- records, newest first, with the names of who logged and who closed each one (only
-- when that person is staff of the same lab). Read only; lab members only.
--
-- New function only: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.lab_list_maintenance_logs()
RETURNS TABLE (
  id uuid,
  equipment_id uuid,
  equipment_name text,
  maintenance_type text,
  reason text,
  performed_by text,
  started_at timestamptz,
  expected_return_at timestamptz,
  completed_at timestamptz,
  notes text,
  logged_by_name text,
  completed_by_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_lab uuid;
BEGIN
  current_lab := public.require_current_user_lab_id();

  RETURN QUERY
  SELECT
    m.id,
    m.equipment_id,
    m.equipment_name,
    m.maintenance_type,
    m.reason,
    m.performed_by,
    m.started_at,
    m.expected_return_at,
    m.completed_at,
    m.notes,
    (SELECT up.full_name FROM public.user_profiles up
      WHERE up.user_id = m.logged_by
        AND EXISTS (SELECT 1 FROM public.lab_staff s WHERE s.user_id = m.logged_by AND s.lab_id = current_lab)),
    (SELECT up.full_name FROM public.user_profiles up
      WHERE up.user_id = m.completed_by
        AND EXISTS (SELECT 1 FROM public.lab_staff s WHERE s.user_id = m.completed_by AND s.lab_id = current_lab))
  FROM public.lab_equipment_maintenance_logs m
  WHERE m.lab_id = current_lab
  ORDER BY m.started_at DESC, m.id;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_list_maintenance_logs() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_list_maintenance_logs() FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_list_maintenance_logs() TO authenticated;

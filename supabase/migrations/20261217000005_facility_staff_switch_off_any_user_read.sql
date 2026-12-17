-- QA-579 (backlog A-017): on dev, any signed-in user could read every approved doctor-clinic
-- link of every clinic.
--
-- Before: dev has a rule that is not in this repository's migrations,
-- "authenticated_read_active_staff_links" on facility_staff (from the old branch
-- bug-fixing-v2, file 20260613000001). It lets any signed-in user, whatever their role
-- (clinic, doctor, pharmacy, lab, insurance, patient), read every accepted and active link,
-- with all its columns (fees included). The clinic test account read 3 links of other
-- clinics through it (dev check, 17 Dec).
--
-- Now: where that rule exists, it matches nothing (ALTER POLICY ... USING (false)). Where it
-- does not exist, nothing happens. The rules from this repository stay as they are: clinics read
-- their own clinic's links, doctors their own links, patients the approved links of active
-- doctors (patient_read_active_doctor_facility_links), super admins all. Booking and Find a
-- Doctor read clinics through SECURITY DEFINER functions and are not affected.
--
-- No DROP; safe to run twice.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'facility_staff'
      AND policyname = 'authenticated_read_active_staff_links'
  ) THEN
    ALTER POLICY "authenticated_read_active_staff_links"
      ON public.facility_staff
      USING (false);
  END IF;
END
$$;

-- clinic_member_read_doctor_profiles (user_profiles) reads facility_staff, so
-- facility_staff policies must not query user_profiles directly or Postgres
-- raises "infinite recursion detected in policy for relation user_profiles".
DROP POLICY IF EXISTS "patient_read_active_doctor_facility_links" ON public.facility_staff;
CREATE POLICY "patient_read_active_doctor_facility_links"
  ON public.facility_staff
  FOR SELECT
  TO authenticated
  USING (
    is_active = true
    AND invitation_status = 'accepted'
    AND public.current_user_app_role() = 'patient'
  );

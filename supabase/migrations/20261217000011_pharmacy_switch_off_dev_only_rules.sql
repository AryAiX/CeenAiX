-- QA-587 (backlog A-018): switch off the pharmacy rules that exist only on dev.
--
-- Before: dev has three things that are not in this repository's migrations:
--   * a hand-made rule "patients_read_active_pharmacies" that lets signed-in users read every
--     active pharmacy with all its columns;
--   * from the old branch 6-portal-review (file 20260717000002_pharmacy_self_registration):
--     the function self_register_pharmacy(text), which lets a pharmacy account with no
--     organisation create its own active pharmacy organisation and join it, and the rule
--     "pharmacy_facility_profiles_ops_insert", which lets pharmacy members add a pharmacy profile.
-- The app on main uses none of them: patients list pharmacies through list_active_pharmacies()
-- (only the fields the patient needs), and the pharmacy Profile page only updates its profile.
-- Production has none of them (read-only check, 17 Dec), so there this migration changes nothing.
--
-- Now: where they exist, the two rules match nothing (ALTER POLICY ... false) and the function
-- can no longer be called by app users (REVOKE EXECUTE). Where they do not exist, nothing happens.
-- Super admins keep their own rules. No DROP; safe to run twice.

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT tablename, policyname, cmd
    FROM pg_policies
    WHERE schemaname = 'public'
      AND policyname = 'patients_read_active_pharmacies'
  LOOP
    IF r.cmd = 'INSERT' THEN
      EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (false)', r.policyname, r.tablename);
    ELSIF r.cmd IN ('ALL', 'UPDATE') THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING (false) WITH CHECK (false)', r.policyname, r.tablename);
    ELSE
      EXECUTE format('ALTER POLICY %I ON public.%I USING (false)', r.policyname, r.tablename);
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'pharmacy_facility_profiles'
      AND policyname = 'pharmacy_facility_profiles_ops_insert'
  ) THEN
    ALTER POLICY "pharmacy_facility_profiles_ops_insert"
      ON public.pharmacy_facility_profiles
      WITH CHECK (false);
  END IF;

  IF to_regprocedure('public.self_register_pharmacy(text)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.self_register_pharmacy(text) FROM PUBLIC, anon, authenticated;
  END IF;
END
$$;

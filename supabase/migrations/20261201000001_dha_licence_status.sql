-- QA-238 (product decision, Slack #aryaix_ceenaix 2026-11-30): one DHA licence status for doctors
-- and clinics.
--
--   * New enum public.dha_licence_status: pending | active | expired | suspended | rejected.
--   * doctor_profiles gets dha_status, license_expiry, dha_verification_evidence and
--     dha_verified_by (dha_verified_at already exists). Doctors verified before this file start as
--     'active'; their licence expiry is unknown, so their badge stays off until a super admin
--     records the expiry.
--   * facilities.dha_status (free text, licensed only when 'licensed') becomes the enum:
--     'licensed' / 'active' / 'verified' -> active, the other enum words keep their meaning,
--     everything else -> pending. facilities also gets the verification fields.
--   * doctor_profiles.dha_license_verified is now worked out by the guard trigger: true only when
--     dha_status = 'active' and license_expiry is today (Dubai) or later. Every screen that shows
--     the doctor's licence badge already reads that column.
--   * admin_set_dha_licence_status: the only way to record a decision. Super admins only;
--     'active' needs the licence number, an expiry that has not passed, and evidence. Writes
--     audit_logs.
--   * expire_dha_licences(): sets 'expired' when the expiry date has passed. Scheduled nightly
--     (00:05 Dubai) with pg_cron where the database has it; otherwise a NOTICE is raised and the
--     function must be scheduled another way.
-- No DROP of tables or columns. Safe to run more than once.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'dha_licence_status'
  ) THEN
    CREATE TYPE public.dha_licence_status AS ENUM ('pending', 'active', 'expired', 'suspended', 'rejected');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Doctors
-- ---------------------------------------------------------------------------

ALTER TABLE public.doctor_profiles
  ADD COLUMN IF NOT EXISTS dha_status public.dha_licence_status NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS license_expiry date,
  ADD COLUMN IF NOT EXISTS dha_verification_evidence text,
  ADD COLUMN IF NOT EXISTS dha_verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_doctor_profiles_dha_verified_by ON public.doctor_profiles (dha_verified_by);
CREATE INDEX IF NOT EXISTS idx_doctor_profiles_dha_status_expiry ON public.doctor_profiles (dha_status, license_expiry);

CREATE OR REPLACE FUNCTION public.guard_doctor_licence_verification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_trusted boolean;
BEGIN
  -- No signed-in user (SQL editor, migrations, cron) or the service role: trusted.
  -- Otherwise only a super admin may set the licence status and its verification fields.
  IF auth.uid() IS NULL OR coalesce(auth.role(), '') = 'service_role' THEN
    v_trusted := true;
  ELSE
    v_trusted := public.is_current_user_super_admin();
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_trusted THEN
      NEW.dha_status := 'pending';
      NEW.license_expiry := NULL;
      NEW.dha_verification_evidence := NULL;
      NEW.dha_verified_by := NULL;
      NEW.dha_verified_at := NULL;
    END IF;
  ELSE
    IF NOT v_trusted THEN
      NEW.dha_status := OLD.dha_status;
      NEW.license_expiry := OLD.license_expiry;
      NEW.dha_verification_evidence := OLD.dha_verification_evidence;
      NEW.dha_verified_by := OLD.dha_verified_by;
      NEW.dha_verified_at := OLD.dha_verified_at;
    END IF;

    -- A new licence number needs a new decision, unless the same update records it.
    IF NEW.license_number IS DISTINCT FROM OLD.license_number
       AND NEW.dha_status IS NOT DISTINCT FROM OLD.dha_status
       AND NEW.dha_verified_at IS NOT DISTINCT FROM OLD.dha_verified_at THEN
      NEW.dha_status := 'pending';
      NEW.license_expiry := NULL;
      NEW.dha_verification_evidence := NULL;
      NEW.dha_verified_by := NULL;
      NEW.dha_verified_at := NULL;
    END IF;
  END IF;

  NEW.dha_license_verified := NEW.dha_status = 'active'
    AND NEW.license_expiry IS NOT NULL
    AND NEW.license_expiry >= (now() AT TIME ZONE 'Asia/Dubai')::date;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_doctor_licence_verification() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_doctor_licence_verification() FROM anon;

CREATE OR REPLACE TRIGGER trg_doctor_profiles_guard_licence_verification
  BEFORE INSERT OR UPDATE ON public.doctor_profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_doctor_licence_verification();

COMMENT ON FUNCTION public.guard_doctor_licence_verification() IS
  'QA-168 / QA-238: only super admins or server-side code can set the DHA licence status and its verification fields; a new licence number resets them; dha_license_verified = active and not expired.';

-- Doctors verified before this file: keep the decision, badge waits for an expiry.
UPDATE public.doctor_profiles
SET dha_status = 'active'
WHERE dha_license_verified = true
  AND dha_status = 'pending';

-- ---------------------------------------------------------------------------
-- Clinics (facilities)
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'facilities'
      AND column_name = 'dha_status' AND udt_name <> 'dha_licence_status'
  ) THEN
    ALTER TABLE public.facilities
      ALTER COLUMN dha_status DROP DEFAULT;
    ALTER TABLE public.facilities
      ALTER COLUMN dha_status TYPE public.dha_licence_status
      USING (
        CASE lower(btrim(coalesce(dha_status::text, '')))
          WHEN 'licensed' THEN 'active'
          WHEN 'active' THEN 'active'
          WHEN 'verified' THEN 'active'
          WHEN 'expired' THEN 'expired'
          WHEN 'suspended' THEN 'suspended'
          WHEN 'rejected' THEN 'rejected'
          ELSE 'pending'
        END
      )::public.dha_licence_status;
  END IF;
END $$;

ALTER TABLE public.facilities
  ALTER COLUMN dha_status SET DEFAULT 'pending';

UPDATE public.facilities SET dha_status = 'pending' WHERE dha_status IS NULL;

ALTER TABLE public.facilities
  ALTER COLUMN dha_status SET NOT NULL;

ALTER TABLE public.facilities
  ADD COLUMN IF NOT EXISTS dha_verification_evidence text,
  ADD COLUMN IF NOT EXISTS dha_verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS dha_verified_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_facilities_dha_verified_by ON public.facilities (dha_verified_by);

-- guard_facility_protected_columns (20261124000005) also protects the new verification fields.
CREATE OR REPLACE FUNCTION public.guard_facility_protected_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user <> 'authenticated' OR public.is_current_user_super_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.is_deleted IS DISTINCT FROM OLD.is_deleted
     OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
     OR NEW.dha_status IS DISTINCT FROM OLD.dha_status
     OR NEW.dha_verification_evidence IS DISTINCT FROM OLD.dha_verification_evidence
     OR NEW.dha_verified_by IS DISTINCT FROM OLD.dha_verified_by
     OR NEW.dha_verified_at IS DISTINCT FROM OLD.dha_verified_at
     OR NEW.license_number IS DISTINCT FROM OLD.license_number
     OR NEW.license_expiry IS DISTINCT FROM OLD.license_expiry
     OR NEW.rating IS DISTINCT FROM OLD.rating
     OR NEW.total_reviews IS DISTINCT FROM OLD.total_reviews
     OR NEW.facility_type IS DISTINCT FROM OLD.facility_type
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'Only CeenAiX can change the clinic status, licence, rating, type or organisation.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_facility_protected_columns() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_facility_protected_columns() FROM anon;

-- ---------------------------------------------------------------------------
-- Super admin decision
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_set_dha_licence_status(
  p_subject_type text,
  p_subject_id uuid,
  p_status public.dha_licence_status,
  p_license_number text DEFAULT NULL,
  p_license_expiry date DEFAULT NULL,
  p_evidence text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_number text := nullif(btrim(coalesce(p_license_number, '')), '');
  v_evidence text := nullif(btrim(coalesce(p_evidence, '')), '');
  v_old jsonb;
  v_new jsonb;
  v_record_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_current_user_super_admin() THEN
    RAISE EXCEPTION 'Only a super admin can record a DHA licence decision.' USING ERRCODE = '42501';
  END IF;

  IF p_subject_type NOT IN ('doctor', 'facility') THEN
    RAISE EXCEPTION 'Unknown licence holder type: %', p_subject_type USING ERRCODE = '22023';
  END IF;

  IF p_status = 'active' THEN
    IF v_number IS NULL THEN
      RAISE EXCEPTION 'An active licence needs the licence number.' USING ERRCODE = '22023';
    END IF;
    IF p_license_expiry IS NULL OR p_license_expiry < v_today THEN
      RAISE EXCEPTION 'An active licence needs an expiry date that has not passed.' USING ERRCODE = '22023';
    END IF;
    IF v_evidence IS NULL THEN
      RAISE EXCEPTION 'An active licence needs evidence of the check.' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_subject_type = 'doctor' THEN
    SELECT id, jsonb_build_object(
             'dha_status', dha_status, 'license_number', license_number,
             'license_expiry', license_expiry, 'dha_verification_evidence', dha_verification_evidence)
    INTO v_record_id, v_old
    FROM public.doctor_profiles
    WHERE user_id = p_subject_id
    FOR UPDATE;

    IF v_record_id IS NULL THEN
      RAISE EXCEPTION 'Doctor profile not found.' USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.doctor_profiles
    SET dha_status = p_status,
        license_number = coalesce(v_number, license_number),
        license_expiry = coalesce(p_license_expiry, license_expiry),
        dha_verification_evidence = coalesce(v_evidence, dha_verification_evidence),
        dha_verified_by = auth.uid(),
        dha_verified_at = now(),
        updated_at = now()
    WHERE user_id = p_subject_id
    RETURNING jsonb_build_object(
      'dha_status', dha_status, 'license_number', license_number,
      'license_expiry', license_expiry, 'dha_verification_evidence', dha_verification_evidence)
    INTO v_new;

    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (auth.uid(), 'update', 'doctor_profiles', v_record_id, v_old, v_new);
  ELSE
    SELECT id, jsonb_build_object(
             'dha_status', dha_status, 'license_number', license_number,
             'license_expiry', license_expiry, 'dha_verification_evidence', dha_verification_evidence)
    INTO v_record_id, v_old
    FROM public.facilities
    WHERE id = p_subject_id
    FOR UPDATE;

    IF v_record_id IS NULL THEN
      RAISE EXCEPTION 'Clinic not found.' USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.facilities
    SET dha_status = p_status,
        license_number = coalesce(v_number, license_number),
        license_expiry = coalesce(p_license_expiry, license_expiry),
        dha_verification_evidence = coalesce(v_evidence, dha_verification_evidence),
        dha_verified_by = auth.uid(),
        dha_verified_at = now(),
        updated_at = now()
    WHERE id = p_subject_id
    RETURNING jsonb_build_object(
      'dha_status', dha_status, 'license_number', license_number,
      'license_expiry', license_expiry, 'dha_verification_evidence', dha_verification_evidence)
    INTO v_new;

    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (auth.uid(), 'update', 'facilities', v_record_id, v_old, v_new);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_dha_licence_status(text, uuid, public.dha_licence_status, text, date, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_set_dha_licence_status(text, uuid, public.dha_licence_status, text, date, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_set_dha_licence_status(text, uuid, public.dha_licence_status, text, date, text) TO authenticated;

COMMENT ON FUNCTION public.admin_set_dha_licence_status(text, uuid, public.dha_licence_status, text, date, text) IS
  'QA-238: super admin records a DHA licence decision for a doctor or clinic (who and when are recorded; active needs number, future expiry and evidence).';

-- Real doctors for the super admin licence review (the /admin/doctors table is seeded demo data).
CREATE OR REPLACE FUNCTION public.admin_list_dha_licences()
RETURNS TABLE (
  subject_type text,
  subject_id uuid,
  display_name text,
  dha_status public.dha_licence_status,
  license_number text,
  license_expiry date,
  dha_verification_evidence text,
  dha_verified_at timestamptz,
  dha_verified_by_name text,
  badge_visible boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT 'doctor'::text, dp.user_id, coalesce(up.full_name, ''), dp.dha_status, dp.license_number,
         dp.license_expiry, dp.dha_verification_evidence, dp.dha_verified_at, vb.full_name,
         dp.dha_license_verified
  FROM public.doctor_profiles dp
  LEFT JOIN public.user_profiles up ON up.user_id = dp.user_id
  LEFT JOIN public.user_profiles vb ON vb.user_id = dp.dha_verified_by
  WHERE public.is_current_user_super_admin()
  UNION ALL
  SELECT 'facility'::text, f.id, coalesce(f.name, ''), f.dha_status, f.license_number,
         f.license_expiry, f.dha_verification_evidence, f.dha_verified_at, vb.full_name,
         f.dha_status = 'active' AND f.license_expiry IS NOT NULL
           AND f.license_expiry >= (now() AT TIME ZONE 'Asia/Dubai')::date
  FROM public.facilities f
  LEFT JOIN public.user_profiles vb ON vb.user_id = f.dha_verified_by
  WHERE public.is_current_user_super_admin()
    AND coalesce(f.is_deleted, false) = false
  ORDER BY 1, 3;
$$;

REVOKE ALL ON FUNCTION public.admin_list_dha_licences() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_dha_licences() FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_dha_licences() TO authenticated;

-- ---------------------------------------------------------------------------
-- Nightly expiry
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.expire_dha_licences()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_doctors integer;
  v_facilities integer;
BEGIN
  UPDATE public.doctor_profiles
  SET dha_status = 'expired', updated_at = now()
  WHERE dha_status = 'active' AND license_expiry IS NOT NULL AND license_expiry < v_today;
  GET DIAGNOSTICS v_doctors = ROW_COUNT;

  -- Badges of active doctors with no recorded expiry stay off (the trigger works it out on write).
  UPDATE public.doctor_profiles
  SET updated_at = updated_at
  WHERE dha_license_verified = true
    AND (dha_status <> 'active' OR license_expiry IS NULL OR license_expiry < v_today);

  UPDATE public.facilities
  SET dha_status = 'expired', updated_at = now()
  WHERE dha_status = 'active' AND license_expiry IS NOT NULL AND license_expiry < v_today;
  GET DIAGNOSTICS v_facilities = ROW_COUNT;

  RETURN v_doctors + v_facilities;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_dha_licences() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.expire_dha_licences() FROM anon;
REVOKE ALL ON FUNCTION public.expire_dha_licences() FROM authenticated;

COMMENT ON FUNCTION public.expire_dha_licences() IS
  'QA-238: nightly job; sets expired on doctor and clinic licences whose expiry date has passed (Dubai date).';

-- Recompute the badge for every doctor now (expiry rule), then expire anything already past.
UPDATE public.doctor_profiles SET updated_at = updated_at;
SELECT public.expire_dha_licences();

DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron is not available (%); schedule public.expire_dha_licences() nightly another way.', SQLERRM;
    RETURN;
  END;

  -- 20:05 UTC = 00:05 Dubai. Scheduling by name replaces an existing job with the same name.
  PERFORM cron.schedule('expire-dha-licences', '5 20 * * *', 'SELECT public.expire_dha_licences();');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not schedule expire-dha-licences (%); schedule public.expire_dha_licences() nightly another way.', SQLERRM;
END $$;

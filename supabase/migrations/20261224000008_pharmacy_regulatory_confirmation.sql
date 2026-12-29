-- QA-623 / B-P06: the super admin confirms a pharmacy's licence and its DHA / NABIDH connection.
--
-- Manager decision (Parnia, 24 Dec 2026, Q8): the super admin confirms licences.
--
-- Before: a pharmacy could not change its licence number, licence expiry or DHA / NABIDH flags
-- (guard_pharmacy_facility_profile_regulatory), but no screen let the super admin set them either,
-- so they stayed empty. Doctors and clinics already have admin_set_dha_licence_status.
--
-- This migration:
--   * adds who confirmed, when, and the evidence of the check to pharmacy_facility_profiles;
--   * keeps those new columns out of the pharmacy's own hands (same guard, three more columns);
--   * adds admin_set_pharmacy_regulatory(): super admin only. A licence number, an expiry date that
--     has not passed, and evidence of the check are required. It creates the profile if the pharmacy
--     has none yet, writes the old and new values to the audit log and tells the pharmacy.
-- Safe to run more than once.

ALTER TABLE public.pharmacy_facility_profiles
  ADD COLUMN IF NOT EXISTS regulatory_confirmed_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS regulatory_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS regulatory_evidence text;

CREATE OR REPLACE FUNCTION public.guard_pharmacy_facility_profile_regulatory()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_current_user_super_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.license_number := '';
    NEW.license_valid_until := NULL;
    NEW.dha_connected := false;
    NEW.nabidh_connected := false;
    NEW.regulatory_confirmed_by := NULL;
    NEW.regulatory_confirmed_at := NULL;
    NEW.regulatory_evidence := NULL;
    RETURN NEW;
  END IF;

  IF NEW.license_number IS DISTINCT FROM OLD.license_number
     OR NEW.license_valid_until IS DISTINCT FROM OLD.license_valid_until
     OR NEW.dha_connected IS DISTINCT FROM OLD.dha_connected
     OR NEW.nabidh_connected IS DISTINCT FROM OLD.nabidh_connected
     OR NEW.regulatory_confirmed_by IS DISTINCT FROM OLD.regulatory_confirmed_by
     OR NEW.regulatory_confirmed_at IS DISTINCT FROM OLD.regulatory_confirmed_at
     OR NEW.regulatory_evidence IS DISTINCT FROM OLD.regulatory_evidence THEN
    RAISE EXCEPTION 'The licence and the DHA / NABIDH status are set by a CeenAiX administrator.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_pharmacy_regulatory(
  p_organization_id uuid,
  p_license_number text,
  p_license_valid_until date,
  p_dha_connected boolean,
  p_nabidh_connected boolean,
  p_evidence text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_number text := nullif(btrim(coalesce(p_license_number, '')), '');
  v_evidence text := nullif(btrim(coalesce(p_evidence, '')), '');
  v_org_name text;
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_current_user_super_admin() THEN
    RAISE EXCEPTION 'Only a super admin can confirm a pharmacy licence.' USING ERRCODE = '42501';
  END IF;

  SELECT name INTO v_org_name FROM public.organizations WHERE id = p_organization_id AND kind = 'pharmacy';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pharmacy not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_number IS NULL OR char_length(v_number) > 64 THEN
    RAISE EXCEPTION 'Enter the licence number (at most 64 characters).' USING ERRCODE = '22023';
  END IF;
  IF p_license_valid_until IS NULL OR p_license_valid_until < v_today THEN
    RAISE EXCEPTION 'Enter a licence expiry date that has not passed.' USING ERRCODE = '22023';
  END IF;
  IF v_evidence IS NULL OR char_length(v_evidence) > 1000 THEN
    RAISE EXCEPTION 'Describe how the licence was checked (at most 1000 characters).' USING ERRCODE = '22023';
  END IF;
  IF p_dha_connected IS NULL OR p_nabidh_connected IS NULL THEN
    RAISE EXCEPTION 'Choose whether DHA and NABIDH are connected.' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_build_object(
           'license_number', license_number, 'license_valid_until', license_valid_until,
           'dha_connected', dha_connected, 'nabidh_connected', nabidh_connected,
           'regulatory_evidence', regulatory_evidence)
  INTO v_old
  FROM public.pharmacy_facility_profiles
  WHERE organization_id = p_organization_id
  FOR UPDATE;

  INSERT INTO public.pharmacy_facility_profiles (
    organization_id, display_name, license_number, license_valid_until, address, operating_hours,
    dha_connected, nabidh_connected, regulatory_confirmed_by, regulatory_confirmed_at, regulatory_evidence
  )
  VALUES (
    p_organization_id, v_org_name, v_number, p_license_valid_until, '', '',
    p_dha_connected, p_nabidh_connected, auth.uid(), now(), v_evidence
  )
  ON CONFLICT (organization_id) DO UPDATE
  SET license_number = EXCLUDED.license_number,
      license_valid_until = EXCLUDED.license_valid_until,
      dha_connected = EXCLUDED.dha_connected,
      nabidh_connected = EXCLUDED.nabidh_connected,
      regulatory_confirmed_by = EXCLUDED.regulatory_confirmed_by,
      regulatory_confirmed_at = EXCLUDED.regulatory_confirmed_at,
      regulatory_evidence = EXCLUDED.regulatory_evidence,
      updated_at = now()
  RETURNING jsonb_build_object(
    'license_number', license_number, 'license_valid_until', license_valid_until,
    'dha_connected', dha_connected, 'nabidh_connected', nabidh_connected,
    'regulatory_evidence', regulatory_evidence)
  INTO v_new;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (auth.uid(), CASE WHEN v_old IS NULL THEN 'create' ELSE 'update' END::public.audit_action,
          'pharmacy_facility_profiles', p_organization_id, v_old, v_new);

  PERFORM public.notify_pharmacy_members(
    p_organization_id,
    'system'::public.notification_type,
    'Licence confirmed',
    format('CeenAiX confirmed your pharmacy licence %s, valid until %s.', v_number,
           to_char(p_license_valid_until, 'FMMon FMDD, YYYY')),
    '/pharmacy/profile'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_pharmacy_regulatory(uuid, text, date, boolean, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_pharmacy_regulatory(uuid, text, date, boolean, boolean, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

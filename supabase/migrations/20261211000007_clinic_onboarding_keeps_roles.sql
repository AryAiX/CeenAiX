-- QA-493: onboarding a clinic never changes anyone's role, and is recorded in the audit log.
--
-- Before: admin_onboard_clinic looked up the "admin email" and, when it matched any account
-- (a doctor, a patient, even another super admin), silently set that account's role to
-- 'clinic' and overwrote its name. No confirmation, no reason, no audit row, and the login
-- token role was left as it was (QA-470).
--
-- Now (same signature):
--   * the admin email must belong to an active account that already has the clinic role;
--     any other account is refused before anything is created (change the role on the
--     Users page first: that change needs a reason and is audited, QA-472);
--   * an email that matches no account still creates the clinic without an admin, as before;
--   * the account's role and name are never changed here;
--   * an audit row (create, facilities) records the clinic and the linked admin.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_onboard_clinic(p_name_en text, p_name_ar text DEFAULT NULL::text, p_address text DEFAULT NULL::text, p_city text DEFAULT 'Dubai'::text, p_phone text DEFAULT NULL::text, p_email text DEFAULT NULL::text, p_license_number text DEFAULT NULL::text, p_admin_email text DEFAULT NULL::text, p_admin_name text DEFAULT NULL::text, p_organization_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_org public.organizations;
  v_facility_id uuid;
  v_admin_user_id uuid;
  v_org_name text;
  v_admin_role text;
  v_admin_status text;
  v_admin_email text := nullif(btrim(lower(coalesce(p_admin_email, ''))), '');
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can onboard clinics.' USING ERRCODE = 'P0001';
  END IF;

  IF nullif(btrim(coalesce(p_name_en, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Clinic name (English) is required.' USING ERRCODE = '22023';
  END IF;

  -- QA-493: find the clinic admin first, and refuse before anything is created when the
  -- account is not a clinic account or is not active. Onboarding never changes a role.
  IF v_admin_email IS NOT NULL THEN
    SELECT up.user_id, up.role::text, up.account_status
    INTO v_admin_user_id, v_admin_role, v_admin_status
    FROM public.user_profiles up
    LEFT JOIN auth.users au ON au.id = up.user_id
    WHERE lower(btrim(COALESCE(up.email, au.email))) = v_admin_email
    LIMIT 1;
    IF v_admin_user_id IS NOT NULL AND v_admin_role IS DISTINCT FROM 'clinic' THEN
      RAISE EXCEPTION 'The clinic admin email belongs to an account that is not a clinic account.' USING ERRCODE = 'P0001';
    END IF;
    IF v_admin_user_id IS NOT NULL AND v_admin_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'The clinic admin account is not active.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_org_name := nullif(btrim(coalesce(p_organization_name, p_name_en, '')), '');

  v_org := public.admin_create_organization(
    in_name := v_org_name,
    in_kind := 'clinic',
    in_city := nullif(btrim(coalesce(p_city, '')), ''),
    in_primary_contact_name := nullif(btrim(coalesce(p_admin_name, '')), ''),
    in_primary_contact_email := nullif(btrim(lower(coalesce(p_admin_email, ''))), ''),
    in_notes := 'Onboarded via Super Admin Clinics portal',
    in_slug := NULL,
    in_status := 'active',
    in_seats_allocated := 5
  );

  INSERT INTO public.facilities (
    name,
    name_en,
    name_ar,
    facility_type,
    address,
    city,
    phone,
    email,
    license_number,
    organization_id,
    is_active,
    branding
  )
  VALUES (
    v_org_name,
    btrim(p_name_en),
    nullif(btrim(coalesce(p_name_ar, p_name_en, '')), ''),
    'clinic',
    coalesce(nullif(btrim(coalesce(p_address, '')), ''), 'Address pending'),
    coalesce(nullif(btrim(coalesce(p_city, '')), ''), 'Dubai'),
    nullif(btrim(coalesce(p_phone, '')), ''),
    nullif(btrim(lower(coalesce(p_email, ''))), ''),
    nullif(btrim(coalesce(p_license_number, '')), ''),
    v_org.id,
    true,
    jsonb_build_object('primary_color', '#0D9488')
  )
  RETURNING id INTO v_facility_id;

  IF v_admin_user_id IS NOT NULL THEN
    INSERT INTO public.clinic_portal_members (facility_id, user_id, portal_role, is_active)
    VALUES (v_facility_id, v_admin_user_id, 'clinic_admin', true)
    ON CONFLICT (facility_id, user_id) DO UPDATE
    SET portal_role = 'clinic_admin', is_active = true, updated_at = now();
  END IF;

  -- QA-493: record the onboarding (the organization row is audited by admin_create_organization).
  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    'create',
    'facilities',
    v_facility_id,
    NULL,
    jsonb_build_object(
      'name_en', btrim(p_name_en),
      'license_number', nullif(btrim(coalesce(p_license_number, '')), ''),
      'organization_id', v_org.id,
      'clinic_admin_user_id', v_admin_user_id,
      'clinic_admin_email', v_admin_email
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'facility_id', v_facility_id,
    'organization_id', v_org.id,
    'organization_slug', v_org.slug,
    'admin_linked', v_admin_user_id IS NOT NULL
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_onboard_clinic(text, text, text, text, text, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_onboard_clinic(text, text, text, text, text, text, text, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_onboard_clinic(text, text, text, text, text, text, text, text, text, text) TO authenticated;
